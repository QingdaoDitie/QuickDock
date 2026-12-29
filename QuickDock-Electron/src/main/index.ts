import { configureProfile } from './profile'
import { writeFile } from 'node:fs/promises'
import { app, dialog, session } from 'electron'
import { join } from 'node:path'
import { readImported } from './config/imported'
import { ConfigStore } from './config/store'
import { layout, controller } from './dock/controller'
import { hotzonePause } from './dock/pause'
import { createDiagnostics } from './diagnostics'
import { registerIpc } from './ipc/register'
import { shortcutManager } from './shortcuts'
import { createWindows } from './windows/factory'
import { createTray } from './tray'
import { installInterrupted, takeDiscardAuthorization } from './updates'
import { errorText } from '../shared/model'
import { configurePluginManifests } from '../shared/plugins'
import { discoverPlugins } from './widgets/pluginFiles'

let tray: ReturnType<typeof createTray> | undefined
let pendingEditor = false
let importRequested = process.argv.includes('--import-previous')
let windows: ReturnType<typeof createWindows> | undefined
let controls: ReturnType<typeof controller> | undefined
let ipc: ReturnType<typeof registerIpc> | undefined
let quitting = false
// A quit that was cancelled keeps the session alive; the update stage is reset so it can be retried.
function cancelQuit() {
  quitting = false
  installInterrupted('已保留当前会话。保存或放弃修改后，可再次点击“重启并更新”。')
}

async function start() {
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  const diagnostics = createDiagnostics({
    version: app.getVersion(),
    file: join(app.getPath('userData'), 'logs', 'main.log'),
  })
  // Development-only pause point so window tests can hold a write open (C01).
  const writePause = !app.isPackaged ? Number(process.env.QD_WRITE_PAUSE) : 0
  const store = new ConfigStore(
    join(app.getPath('userData'), 'profile'),
    writePause > 0 ? (stage) => (stage === 'write' ? new Promise((r) => setTimeout(r, writePause)) : undefined) : undefined,
  )
  const plugins = await discoverPlugins(store.directory)
  configurePluginManifests(plugins.manifests)
  const imported = await readImported(store.directory)
  const data = await store.load(imported.decorate)
  if (data.warning) {
    const fatal = store.locked
    diagnostics.record('startup', fatal ? 'startup.failed' : 'config.recovered', {
      detail: { code: fatal ? 'LOCKED' : 'RECOVERED' },
      result: fatal ? 'blocked' : 'recovered',
    })
  }
  const toastIdleMs =
    !app.isPackaged && process.env.QD_TOAST_IDLE_MS ? Number(process.env.QD_TOAST_IDLE_MS) : undefined
  const w = (windows = createWindows(
    (active) => {
      controls?.edit(active)
      if (!active && (quitting || !tray)) app.quit()
    },
    { toastIdleMs },
  ))
  const pause = hotzonePause(w.toast, () => tray?.refresh())
  const tools = () => {
    controls?.preview(3500)
    w.send('dock', 'openTools', true)
  }
  const icon = imported.defaultIcon
  if (!icon.isEmpty()) w.setIcon(icon)
  ipc = registerIpc(w, store, () => controls?.hide(), imported, () => controls?.move(), () => controls?.preview(), {
    shortcuts: shortcutManager(),
    diagnostics,
    pluginIssues: plugins.issues,
  })
  const dock = w.start()
  controls = controller(
    (visible) => {
      ipc?.visible(visible)
      w.motion(visible)
      if (visible) ipc?.refresh()
    },
    w.relocate,
    w.toast,
    pause.active,
  )
  try {
    tray = createTray(w.openEditor, store.directory, icon, tools, () => controls?.preview(), pause)
  } catch (e) {
    dialog.showErrorBox('无法创建托盘，关闭管理窗口即可退出', errorText(e))
    pendingEditor = true
  }
  if (importRequested) w.openEditor('previous')
  else if (process.argv.includes('--settings')) w.openEditor('settings')
  else if (pendingEditor || process.argv.includes('--manage')) w.openEditor('manage')
  else if (process.argv.includes('--autostart')) {
    ipc.refresh()
    return
  }
  else if (process.argv.includes('--preview') || layout.prefs.previewMs > 0)
    controls.preview(process.argv.includes('--preview') ? 60000 : layout.prefs.previewMs)
  if (data.warning) w.toast(data.warning)
  else if (!data.items.length)
    w.toast(
      layout.prefs.showAdd ? '将鼠标停在主屏顶部中央，点击 ＋ 添加入口' : '右键托盘图标，选择“添加入口”',
    )
  ipc.refresh()
  diagnostics.record('startup', 'startup.ready', {
    detail: { items: data.items.length, tools: data.prefs?.tools.length ?? 0, revision: data.revision },
  })
  if (process.argv.includes('--show-tools'))
    dock.webContents.once('did-finish-load', () => setTimeout(tools, 400))
  if (process.argv.includes('--export-preview')) {
    dock.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        if (dock.isDestroyed() || !dock.isVisible()) return
        try {
          const image = await dock.webContents.capturePage()
          await writeFile(join(store.directory, 'dock-preview.png'), image.toPNG())
          console.info('QuickDock tray bounds', tray?.tray.getBounds())
        } catch (e) {
          console.warn(e)
        }
      }, 3500)
    })
  }
}

configureProfile()
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_, argv) => {
    if (argv.includes('--autostart')) return
    if (argv.includes('--import-previous')) {
      if (windows) windows.openEditor('previous')
      else importRequested = true
      return
    }
    if (windows) windows.openEditor(argv.includes('--settings') ? 'settings' : 'manage')
    else pendingEditor = true
  })
  app.on('activate', () => windows?.openEditor('manage'))
  app.on('window-all-closed', () => {
    if (!tray) app.quit()
  })
  app.on('before-quit', (event) => {
    // A write in progress always wins: Dock reorders and drops must finish before anything is torn down.
    if (ipc?.writing()) {
      event.preventDefault()
      if (quitting) cancelQuit()
      windows?.toast('正在保存，请稍后再退出')
      return
    }
    if (windows?.editor()) {
      // Unsaved edits only live in the editor. It must close through its own guard, otherwise
      // a stale dirty flag would let destroy() skip the renderer's unload protection.
      event.preventDefault()
      if (quitting) return
      quitting = true
      if (!windows.quitEditor(takeDiscardAuthorization(), cancelQuit)) cancelQuit()
      return
    }
    controls?.dispose()
    ipc?.dispose()
    tray?.tray.destroy()
    windows?.dispose()
  })
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      dialog.showErrorBox('QuickDock 启动失败', errorText(e))
      app.quit()
    })
}
