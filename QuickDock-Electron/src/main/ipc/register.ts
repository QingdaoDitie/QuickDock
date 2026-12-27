import { readFile, writeFile } from 'node:fs/promises'
import { app, globalShortcut } from 'electron'
import { installed, loginEnabled } from '../profile'
import { update } from '../updates'
import { previousDraft } from '../config/previous'
import { toolKey } from '../../shared/prefs'
import { layout } from '../dock/controller'
import { encode, decode } from '../config/codec'
import { scan, dropped, loadIcon, toolItem } from '../config/imported'
import { widgets } from '../widgets'
import { cities } from '../widgets/weather'
import type { readImported } from '../config/imported'
import { ipcMain, dialog, type IpcMainInvokeEvent, type IpcMainEvent } from 'electron'
import type { Windows, Role } from '../windows/factory'
import type { ConfigStore } from '../config/store'
import type { Snapshot } from '../../shared/contracts'
import { normalizeItem, ok, fail, errorText, validId } from '../../shared/model'
import { check, launch } from '../launch/launch'

export function registerIpc(
  w: Windows,
  store: ConfigStore,
  hide: () => void,
  imported: Awaited<ReturnType<typeof readImported>>,
  relocate: () => void,
  preview: () => void,
) {
  const channels: string[] = []
  const launching = new Set<string>()
  let snapshot = imported.decorate(store.current())
  const dashboard = widgets((data) => w.send('dock', 'widgets', data), w.toast)
  const applySettings = () => {
    layout.prefs = snapshot.prefs!
    layout.count = snapshot.items.length
    dashboard.configure(layout.prefs)
    globalShortcut.unregisterAll()
    if (layout.prefs.shortcut && !globalShortcut.register(layout.prefs.shortcut, preview))
      w.toast('快捷键已被占用')
    const source = snapshot
    void (async () => {
      for (const item of source.items) {
        if (source !== snapshot) return
        const icon = await imported.icon(item, source.prefs!.iconUpscale)
        if (icon) source.icons![item.id] = icon
      }
      for (const t of source.prefs!.tools) {
        if (source !== snapshot) return
        if (!t.enabled && !t.icon) continue
        const icon = t.icon
          ? await loadIcon(t.icon, source.prefs!.iconUpscale)
          : await imported.toolIcons.get(t.path, source.prefs!.iconUpscale)
        if (icon) source.icons![t.id] = icon
      }
      if (snapshot === source) publish()
    })()
  }
  applySettings()
  let refreshJob: Promise<void> | undefined
  function publish() {
    w.send('dock', 'snapshotChanged', snapshot)
  }
  function refresh() {
    if (refreshJob) return
    const source = snapshot
    const queue = source.items.slice()
    const worker = async () => {
      while (queue.length && source === snapshot) {
        const item = queue.shift()!
        const result = await check(item)
        if (source === snapshot) {
          snapshot.checks[item.id] = result
          publish()
        }
      }
    }
    refreshJob = Promise.all([worker(), worker()])
      .then(() => {})
      .finally(() => {
        refreshJob = undefined
        if (source !== snapshot) refresh()
      })
  }
  function role(e: IpcMainInvokeEvent | IpcMainEvent) {
    if (e.senderFrame === e.sender.mainFrame) return w.role(e.sender)
  }
  function handle(name: string, allowed: Role[], action: (input: unknown, caller: Role) => unknown) {
    const channel = 'qd:' + name
    channels.push(channel)
    ipcMain.handle(channel, async (e, value: unknown) => {
      try {
        const r = role(e)
        if (!r || !allowed.includes(r)) return fail('DENIED', '调用来源无效')
        return await action(value, r)
      } catch (e) {
        return fail('INVALID', errorText(e))
      }
    })
  }
  const ready = (e: IpcMainEvent) => {
    const r = role(e)
    if (r) {
      w.ready(r)
      if (r === 'dock') dashboard.visible(w.isShown())
    }
  }
  ipcMain.on('qd:ready', ready)
  handle('panel', ['dock'], (height) => {
    if (typeof height !== 'number' || !Number.isInteger(height) || height < 64 || height > 480)
      return fail('INVALID', '尺寸无效')
    w.resize(height)
    return ok(null)
  })
  handle('media', ['dock'], async (action) => {
    const result = await dashboard.media(action)
    if (!result.ok) w.toast(result.message)
    return result
  })
  const launchingTools = new Set<string>()
  handle('tool', ['dock', 'editor'], async (id) => {
    const tool = snapshot.prefs!.tools.find((t) => t.enabled && t.id === id)
    if (!tool) return fail('NOT_FOUND', '工具不存在')
    if (launchingTools.has(tool.id)) return fail('CONFLICT', '工具正在启动')
    launchingTools.add(tool.id)
    const result = await launch(toolItem(tool)).finally(() => launchingTools.delete(tool.id))
    if (result.ok) hide()
    else w.toast(result.message)
    return result
  })
  let chosenRoot = ''
  async function scanWithIcons(root: string, upscale: boolean) {
    const result = await scan(root)
    const icons = await imported.toolIcons.refresh(
      result.tools.map((t) => t.path),
      upscale,
    )
    const source = snapshot
    for (const t of source.prefs!.tools) {
      if (!t.enabled || t.icon || !icons[toolKey(t.path)]) continue
      source.icons![t.id] = await imported.toolIcons.get(t.path, source.prefs!.iconUpscale)
    }
    if (source === snapshot) publish()
    return ok({ ...result, icons })
  }
  handle('scan', ['editor'], async (input) => {
    const { root, upscale } = input as { root?: unknown; upscale?: boolean }
    if (root) {
      if (
        typeof root !== 'string' ||
        (root !== snapshot.prefs?.root && root !== chosenRoot) ||
        !/^[a-z]:[\\/]/i.test(root)
      )
        return fail('INVALID', '请先选择本机工具目录')
      return scanWithIcons(root, upscale === true)
    }
    const choice = await dialog.showOpenDialog(w.editor()!, {
      properties: ['openDirectory'],
      title: '扫描工具目录（含一级子目录）',
    })
    if (choice.canceled) return ok(null)
    chosenRoot = choice.filePaths[0]
    if (!/^[a-z]:[\\/]/i.test(chosenRoot)) return fail('INVALID', '请选择本机工具目录')
    return scanWithIcons(chosenRoot, upscale === true)
  })
  handle('city', ['editor'], async (input) => {
    const { name, source } = input as { name: unknown; source: unknown }
    if (source !== 'openmeteo' && source !== 'xiaomi') return fail('INVALID', '天气来源无效')
    if (typeof name !== 'string' || !name.trim() || name.length > 80)
      return fail('INVALID', '请输入城市')
    return ok(await cities(name.trim(), source))
  })
  handle('icon', ['editor'], async (input) => {
    const { path, upscale, itemId } = input as { path: unknown; upscale?: unknown; itemId?: unknown }
    if (typeof path !== 'string') return ok('')
    if (itemId == null && /\.(exe|lnk)$/i.test(path))
      return ok(await imported.toolIcons.get(path, upscale === true))
    const row = snapshot.items.find((x) => x.id === itemId && x.target === path)
    return ok(
      row
        ? await imported.icon({ ...row, icon: '' }, upscale === true)
        : await loadIcon(path, upscale === true),
    )
  })
  const newDrops = new Map<string, Snapshot['items'][number]>()
  handle('drop', ['dock', 'editor'], async (files, caller) => {
    if (!Array.isArray(files) || files.length > 32 || files.some((f) => typeof f !== 'string'))
      throw Error('请分批拖入')
    const rows = await Promise.all(files.map(dropped))
    if (caller === 'editor') return ok(rows)
    if (w.editor()) {
      if (saving) return fail('CONFLICT', '正在保存，请稍后再拖入')
      w.send('editor', 'dropItems', rows)
      w.openEditor('manage')
      hide()
      return ok([])
    }
    newDrops.clear()
    for (const row of rows) newDrops.set(row.id, row)
    return ok(rows)
  })
  handle('update', ['editor'], async (action) => {
    if (saving && action === 'install') return fail('CONFLICT', '请等待保存完成')
    return ok(await update(action))
  })
  handle('login', ['editor'], (value) => {
    if (typeof value !== 'boolean' || !installed) return fail('INVALID', '请在安装版设置开机启动')
    if (!value && !loginEnabled()) return ok(false)
    app.setLoginItemSettings({
      openAtLogin: value,
      name: 'QuickDock',
      path: process.execPath,
      args: ['--autostart'],
    })
    snapshot.autoStart = loginEnabled()
    if (snapshot.autoStart !== value) return fail('IO', '未能切换自启，请检查 Windows 启动应用设置')
    return ok(snapshot.autoStart)
  })
  handle('exportConfig', ['editor'], async () => {
    const result = await dialog.showSaveDialog(w.editor()!, {
      defaultPath: 'QuickDock-export.json',
      filters: [{ name: '配置', extensions: ['json'] }],
    })
    if (result.canceled || !result.filePath) return ok(false)
    await writeFile(result.filePath, encode(snapshot.items, snapshot.prefs))
    return ok(true)
  })
  handle('previous', ['editor'], async () =>
    ok(await previousDraft(app.getPath('appData'), store.directory)),
  )
  handle('importConfig', ['editor'], async () => {
    const result = await dialog.showOpenDialog(w.editor()!, {
      properties: ['openFile'],
      filters: [{ name: '配置', extensions: ['json'] }],
    })
    if (result.canceled) return ok(null)
    const parsed = decode(await readFile(result.filePaths[0], 'utf8'))
    return ok({
      ...snapshot,
      items: parsed.items,
      prefs: parsed.prefs ?? snapshot.prefs,
      icons: {},
      checks: {},
    })
  })
  handle('snapshot', ['dock', 'editor'], async (_, caller) => {
    const source = snapshot
    if (caller !== 'editor') return ok(source)
    // Include warm previews in a single editor response, never in Dock broadcasts.
    const icons = { ...source.icons }
    for (const t of source.prefs!.tools) {
      if (!t.icon && imported.toolIcons.has(t.path))
        icons[t.id] = await imported.toolIcons.get(t.path, source.prefs!.iconUpscale)
    }
    return ok({ ...source, icons })
  })
  handle('editorMode', ['editor'], () => ok(w.mode()))
  handle('edit', ['dock'], (mode) => {
    if (mode !== 'add' && mode !== 'manage' && mode !== 'search' && mode !== 'settings')
      return fail('INVALID', '操作无效')
    w.openEditor(mode)
    return ok(null)
  })
  handle('windowAction', ['editor'], (action) => {
    const win = w.editor()!
    if (action === 'minimize') win.minimize()
    else if (action === 'toggleMaximize') {
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    } else return fail('INVALID', '操作无效')
    return ok(null)
  })
  handle('closeEditor', ['editor'], () => {
    setImmediate(() => w.editor()?.close())
    return ok(null)
  })
  handle('pick', ['editor'], async (kind) => {
    if (kind !== 'folder' && kind !== 'workingDirectory' && kind !== 'app' && kind !== 'icon')
      return fail('INVALID', '选择类型无效')
    const result = await dialog.showOpenDialog(w.editor()!, {
      properties: [kind === 'app' || kind === 'icon' ? 'openFile' : 'openDirectory'],
      filters:
        kind === 'icon'
          ? [{ name: '图标', extensions: ['png', 'jpg', 'jpeg', 'ico'] }]
          : kind === 'app'
            ? [
                { name: '应用与快捷方式', extensions: ['exe', 'com', 'lnk'] },
                { name: '所有文件', extensions: ['*'] },
              ]
            : [],
    })
    if (!result.canceled && kind === 'icon' && result.filePaths[0]) {
      const path = result.filePaths[0]
      const { join, extname } = await import('node:path')
      const { randomUUID } = await import('node:crypto')
      const { mkdir, copyFile } = await import('node:fs/promises')
      const ext = extname(path).toLowerCase()
      if (!['.png', '.jpg', '.jpeg', '.ico'].includes(ext) || !(await loadIcon(path)))
        return fail('INVALID', '无法读取图标')
      const folder = join(store.directory, 'icons')
      await mkdir(folder, { recursive: true })
      const copy = join(folder, randomUUID() + ext)
      await copyFile(path, copy)
      return ok(copy)
    }
    return ok(result.canceled ? null : (result.filePaths[0] ?? null))
  })
  let checks = Promise.resolve()
  handle('check', ['editor'], (item) => {
    const row = normalizeItem(item)
    const result = checks.then(async () => ok(await check(row)))
    checks = result.then(
      () => {},
      () => {},
    )
    return result
  })
  handle('reorderTools', ['dock'], async (data) => {
    const { from, to, revision } = data as { from: string; to: string; revision: number }
    if (saving || revision !== snapshot.revision) return fail('CONFLICT', '工具已改变，请重试')
    const prefs = structuredClone(snapshot.prefs!)
    const a = prefs.tools.findIndex((t) => t.enabled && t.id === from)
    const b = prefs.tools.findIndex((t) => t.enabled && t.id === to)
    if (a < 0 || b < 0) return fail('NOT_FOUND', '未找到工具')
    prefs.tools.splice(b, 0, prefs.tools.splice(a, 1)[0])
    saving = true
    try {
      const result = await store.save({ revision, items: snapshot.items, prefs })
      if (!result.ok) return result
      snapshot = {
        ...result.value,
        icons: snapshot.icons,
        defaultIcon: snapshot.defaultIcon,
        checks: snapshot.checks,
        autoStart: snapshot.autoStart,
      }
      layout.prefs = prefs
      publish()
      return ok(null)
    } finally {
      saving = false
    }
  })
  let saving = false
  handle('save', ['editor', 'dock'], async (data, caller) => {
    if (saving) return fail('CONFLICT', '正在保存')
    const input = data as Partial<Snapshot>
    if (!Number.isSafeInteger(input?.revision) || !Array.isArray(input.items))
      return fail('INVALID', '提交内容不完整')
    if (caller === 'dock') {
      if (input.prefs || !snapshot.items.every((x) => input.items?.some((r) => r.id === x.id)))
        return fail('DENIED', '仅支持添加与排序')
      input.items = input.items.map((x) => {
        const row = snapshot.items.find((old) => old.id === x.id) ?? newDrops.get(x.id)
        if (!row) throw Error('未知入口')
        return row
      })
      newDrops.clear()
    }
    saving = true
    w.saving(true)
    try {
      const result = await store.save({
        revision: input.revision!,
        items: input.items,
        prefs: input.prefs ?? snapshot.prefs,
      })
      if (result.ok) {
        snapshot = imported.decorate(result.value)
        applySettings()
        relocate()
        publish()
        refresh()
      }
      return result
    } finally {
      saving = false
      w.saving(false)
    }
  })
  handle('launch', ['dock', 'editor'], async (id) => {
    const item = validId(id) && snapshot.items.find((x) => x.id === id)
    if (!item) return fail('NOT_FOUND', '入口不存在')
    if (launching.has(item.id)) return fail('CONFLICT', '正在启动')
    launching.add(item.id)
    try {
      const result = await launch(item)
      if (result.ok) hide()
      else w.toast(result.message)
      refresh()
      return result
    } finally {
      launching.delete(item.id)
    }
  })
  return {
    refresh,
    visible: dashboard.visible,
    dispose() {
      globalShortcut.unregisterAll()
      dashboard.dispose()
      ipcMain.off('qd:ready', ready)
      for (const channel of channels) ipcMain.removeHandler(channel)
    },
  }
}
