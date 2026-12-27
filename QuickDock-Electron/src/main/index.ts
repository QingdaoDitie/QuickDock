import { configureProfile } from './profile'
import { writeFile } from 'node:fs/promises'
import { app, dialog, session, type Tray } from 'electron'
import { join } from 'node:path'
import { readImported } from './config/imported'
import { ConfigStore } from './config/store'
import { layout, controller } from './dock/controller'
import { registerIpc } from './ipc/register'
import { createWindows } from './windows/factory'
import { createTray } from './tray'
import { installingUpdate } from './updates'
import { errorText } from '../shared/model'

let tray: Tray | undefined
let pendingEditor = false
let importRequested = process.argv.includes('--import-previous')
let windows: ReturnType<typeof createWindows> | undefined
let controls: ReturnType<typeof controller> | undefined
let ipc: ReturnType<typeof registerIpc> | undefined

async function start() {
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  const store = new ConfigStore(join(app.getPath('userData'), 'profile'))
  const imported = await readImported(store.directory)
  const data = await store.load(imported.decorate)
  const w = (windows = createWindows((active) => {
    controls?.edit(active)
    if (!active && !tray) app.quit()
  }))
  const tools = () => {
    controls?.preview(3500)
    w.send('dock', 'openTools', true)
  }
  const icon = imported.defaultIcon
  if (!icon.isEmpty()) w.setIcon(icon)
  ipc = registerIpc(
    w,
    store,
    () => controls?.hide(),
    imported,
    () => controls?.move(),
    () => controls?.preview(),
  )
  const dock = w.start()
  controls = controller(
    (visible) => {
      ipc?.visible(visible)
      w.motion(visible)
      if (visible) ipc?.refresh()
    },
    w.relocate,
    w.toast,
  )
  try {
    tray = createTray(w.openEditor, store.directory, icon, tools, () => controls?.preview())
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
  if (process.argv.includes('--show-tools'))
    dock.webContents.once('did-finish-load', () => setTimeout(tools, 400))
  if (process.argv.includes('--export-preview')) {
    dock.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        if (dock.isDestroyed() || !dock.isVisible()) return
        try {
          const image = await dock.webContents.capturePage()
          await writeFile(join(store.directory, 'dock-preview.png'), image.toPNG())
          console.info('QuickDock tray bounds', tray?.getBounds())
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
    // Updates.vue already confirms discarding edits. Keep dirty state if installation fails.
    if (windows && !windows.canCloseEditor(installingUpdate())) {
      event.preventDefault()
      return
    }
    controls?.dispose()
    ipc?.dispose()
    tray?.destroy()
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
