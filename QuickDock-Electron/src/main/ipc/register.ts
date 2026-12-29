import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { pluginDirectory } from '../widgets/pluginFiles'
import { existsSync } from 'node:fs'
import { app, clipboard, dialog, shell } from 'electron'
import { installed, loginEnabled } from '../profile'
import { installingUpdate, update } from '../updates'
import { previousDraft } from '../config/previous'
import { exclusionMatcher, splitRules } from '../../shared/draftTools'
import { toolKey } from '../../shared/prefs'
import { activePluginManifests, normalizeWidgetRight, pluginKinds, pluginOrder } from '../../shared/plugins'
import { layout } from '../dock/controller'
import { trackDialog } from '../dock/dialogs'
import { encode, decode } from '../config/codec'
import { scan, dropped, loadIcon, toolItem } from '../config/imported'
import { widgets } from '../widgets'
import { playerProblem } from '../widgets/media'
import { cities } from '../widgets/weather'
import type { readImported } from '../config/imported'
import { ipcMain, type IpcMainInvokeEvent, type IpcMainEvent } from 'electron'
import type { Windows, Role } from '../windows/factory'
import type { ConfigStore } from '../config/store'
import type { Diagnostics } from '../diagnostics'
import type { Shortcuts } from '../shortcuts'
import type { DraftState, DraftToken, EditorMode, EditorRequest, Prefs, Snapshot, TileAction } from '../../shared/contracts'
import { normalizeItem, ok, fail, errorText, validId, displayName } from '../../shared/model'
import { acceleratorProblem, formatAccelerator, normalizeAccelerator } from '../../shared/shortcuts'
import { check, launch, expandEnv } from '../launch/launch'
import { refreshChecks } from './refreshChecks'

export function registerIpc(
  w: Windows,
  store: ConfigStore,
  hide: () => void,
  imported: Awaited<ReturnType<typeof readImported>>,
  relocate: () => void,
  preview: () => void,
  services: { shortcuts: Shortcuts; diagnostics: Diagnostics; pluginIssues: string[] },
) {
  const { shortcuts, diagnostics } = services
  const channels: string[] = []
  const launching = new Set<string>()
  let snapshot = imported.decorate(store.current())
  const dashboard = widgets((data) => w.send('dock', 'widgets', data), w.toast)
  let previousShortcut = ''
  async function launchItem(id: unknown) {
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
  }
  const applySettings = () => {
    layout.prefs = snapshot.prefs!
    layout.count = snapshot.items.length
    dashboard.configure(layout.prefs)
    const p = layout.prefs
    // One list for every global shortcut, so our own bindings never fight each other.
    const bindings = [
      { id: 'preview', label: '唤出 Dock', accelerator: p.shortcut, action: preview },
      {
        id: 'search',
        label: '快速搜索',
        accelerator: p.searchShortcut,
        action: () => w.openEditor('search'),
      },
      ...snapshot.items
        .filter((x) => x.shortcut)
        .map((x) => ({
          id: x.id,
          label: '入口“' + displayName(x) + '”',
          accelerator: x.shortcut!,
          action: () => void launchItem(x.id),
        })),
    ]
    const failures = shortcuts.apply(bindings)
    const previewFailed = failures.find((f) => f.id === 'preview')
    // The Dock hotkey falls back to the binding that worked before a failed change.
    if (previewFailed && previousShortcut && previousShortcut !== previewFailed.accelerator)
      shortcuts.fallback({ id: 'preview', label: '唤出 Dock', accelerator: previousShortcut, action: preview })
    else if (!previewFailed) previousShortcut = p.shortcut
    for (const f of failures) {
      w.toast(
        f.label + '的快捷键 ' + formatAccelerator(f.accelerator) + ' 不可用：' + f.reason + '，其他快捷键不受影响',
      )
      diagnostics.record('shortcut', 'shortcut.failed', { detail: { owner: f.id, reason: f.reason } })
    }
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
        const custom = t.icon && (await loadIcon(t.icon, source.prefs!.iconUpscale))
        const icon = custom || (await imported.toolIcons.get(t.path, source.prefs!.iconUpscale))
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
    refreshJob = refreshChecks(source, check, () => source === snapshot, publish)
      .finally(() => {
        refreshJob = undefined
        if (source !== snapshot) refresh()
      })
  }
  function role(e: IpcMainInvokeEvent | IpcMainEvent) {
    if (e.senderFrame === e.sender.mainFrame) return w.role(e.sender)
  }
  function handle(
    name: string,
    allowed: Role[],
    action: (input: unknown, caller: Role, extra: unknown[]) => unknown,
  ) {
    const channel = 'qd:' + name
    channels.push(channel)
    ipcMain.handle(channel, async (e, value: unknown, ...extra: unknown[]) => {
      let r: Role | undefined
      try {
        r = role(e)
        if (!r || !allowed.includes(r)) {
          diagnostics.record('ipc', 'ipc.denied', { role: r ?? 'main', detail: { channel: name } })
          return fail('DENIED', '调用来源无效')
        }
        return await action(value, r, extra)
      } catch (e) {
        diagnostics.record('ipc', 'ipc.invalid', { role: r, detail: { channel: name } })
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
  handle('pluginManifests', ['dock', 'editor'], () => ok(activePluginManifests()))
  handle('pluginIssues', ['editor'], () => ok(services.pluginIssues))
  handle('openPluginDirectory', ['editor'], async () => {
    const directory = pluginDirectory(store.directory)
    await mkdir(directory, { recursive: true })
    const problem = await shell.openPath(directory)
    return problem ? fail('IO', '无法打开插件目录') : ok(true)
  })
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
  handle('widgetRetry', ['dock'], async (input) => {
    const kind = pluginKinds.find((id) => id === input)
    if (!kind) return fail('INVALID', '插件无效')
    const result = await dashboard.retry(kind)
    diagnostics.record('widget', 'widget.retry', {
      role: 'dock',
      detail: { kind },
      result: result.ok ? 'accepted' : result.code.toLowerCase(),
    })
    if (!result.ok && result.code !== 'DENIED') w.toast(result.message)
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
  async function scanWithIcons(root: string, upscale: boolean, exclude: string) {
    const rules = splitRules(exclude)
    const result = await scan(root, rules.length ? exclusionMatcher(exclude) : undefined)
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
  const localRoot = (root: unknown): root is string =>
    typeof root === 'string' && /^[a-z]:[\\/]/i.test(root)
  handle('scan', ['editor'], async (input) => {
    const { root, upscale, exclude } = input as { root?: unknown; upscale?: unknown; exclude?: unknown }
    const rules = typeof exclude === 'string' ? exclude.slice(0, 1024) : ''
    if (root) {
      if (!localRoot(root) || (root !== snapshot.prefs?.root && root !== chosenRoot))
        return fail('INVALID', '请先选择本机工具目录')
      return scanWithIcons(root, upscale === true, rules)
    }
    const choice = await trackDialog(
      dialog.showOpenDialog(w.editor()!, {
        properties: ['openDirectory'],
        title: '扫描工具目录（含一级子目录）',
      }),
    )
    if (choice.canceled) return ok(null)
    chosenRoot = choice.filePaths[0]
    if (!localRoot(chosenRoot)) return fail('INVALID', '请选择本机工具目录')
    return scanWithIcons(chosenRoot, upscale === true, rules)
  })
  handle('city', ['editor'], async (input) => {
    if (!pluginKinds.includes('weather')) return fail('NOT_FOUND', '未安装天气插件')
    const { name, source } = input as { name: unknown; source: unknown }
    if (source !== 'openmeteo' && source !== 'xiaomi') return fail('INVALID', '天气来源无效')
    if (typeof name !== 'string' || !name.trim() || name.length > 80)
      return fail('INVALID', '请输入城市')
    return ok(await cities(name.trim(), source))
  })
  handle('icon', ['editor'], async (input) => {
    const { path, upscale, itemId } = input as { path?: unknown; upscale?: unknown; itemId?: unknown }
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
  // Locking the layout only guards direct Dock writes; the editor draft is the explicit path.
  async function confirmLocked(count: number) {
    if (!snapshot.prefs?.lockLayout) return true
    const { response } = await trackDialog(
      dialog.showMessageBox({
        type: 'question',
        buttons: ['取消', '仍然修改'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        message: '布局已锁定',
        detail: '这会直接改变主栏的 ' + count + ' 项内容。仍然修改？解锁可在设置的“唤出与动画”中进行。',
      }),
    )
    return response === 1
  }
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
    if (!(await confirmLocked(rows.length)))
      return fail('DENIED', '布局已锁定，未添加。可在设置中解锁后再试')
    newDrops.clear()
    for (const row of rows) newDrops.set(row.id, row)
    return ok(rows)
  })
  handle('update', ['editor'], async (action, _caller, extra) => {
    if (saving && action === 'install') return fail('CONFLICT', '请等待保存完成')
    let draft: DraftToken | undefined
    if (action === 'install') {
      const d = extra[0] as Partial<DraftToken> | undefined
      if (
        !d ||
        typeof d.instanceId !== 'string' ||
        !d.instanceId ||
        d.instanceId.length > 64 ||
        !Number.isSafeInteger(d.version) ||
        d.version! < 0
      )
        return fail('INVALID', '草稿状态已变化，请重新确认安装')
      draft = { instanceId: d.instanceId, version: d.version! }
    }
    return ok(await update(action, draft))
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
    const result = await trackDialog(
      dialog.showSaveDialog(w.editor()!, {
        defaultPath: 'QuickDock-export.json',
        filters: [{ name: '配置', extensions: ['json'] }],
      }),
    )
    if (result.canceled || !result.filePath) return ok(false)
    await writeFile(result.filePath, encode(snapshot.items, snapshot.prefs))
    return ok(true)
  })
  handle('previous', ['editor'], async () =>
    ok(await previousDraft(app.getPath('appData'), store.directory)),
  )
  handle('importConfig', ['editor'], async () => {
    const result = await trackDialog(
      dialog.showOpenDialog(w.editor()!, {
        properties: ['openFile'],
        filters: [{ name: '配置', extensions: ['json'] }],
      }),
    )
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
  const modes: EditorMode[] = ['add', 'manage', 'search', 'settings']
  handle('edit', ['dock'], (mode, _caller, [options]) => {
    if (!modes.includes(mode as EditorMode)) return fail('INVALID', '操作无效')
    const { select, action } = (options ?? {}) as EditorRequest
    if (select !== undefined && !(validId(select) && snapshot.items.some((x) => x.id === select)))
      return fail('INVALID', '入口不存在')
    if (action !== undefined && action !== 'icon') return fail('INVALID', '操作无效')
    w.edit(mode as EditorMode, { select, action })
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
  handle('setDraftState', ['editor'], (input) => {
    const state = input as DraftState
    if (
      typeof state?.dirty !== 'boolean' ||
      typeof state?.saving !== 'boolean' ||
      typeof state?.instanceId !== 'string' ||
      !state.instanceId ||
      state.instanceId.length > 64 ||
      !Number.isSafeInteger(state.version) ||
      state.version < 0 ||
      (state.attemptId !== undefined &&
        (typeof state.attemptId !== 'string' || !state.attemptId || state.attemptId.length > 64))
    )
      return fail('INVALID', '草稿状态无效')
    w.draftState(state)
    return ok(null)
  })
  handle('closeEditor', ['editor'], () => {
    setImmediate(() => w.editor()?.close())
    return ok(null)
  })
  handle('pick', ['editor'], async (kind) => {
    if (kind !== 'folder' && kind !== 'workingDirectory' && kind !== 'app' && kind !== 'icon')
      return fail('INVALID', '选择类型无效')
    const result = await trackDialog(
      dialog.showOpenDialog(w.editor()!, {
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
      }),
    )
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
  const localFile = (value: unknown): value is string =>
    typeof value === 'string' && /^[a-z]:[\\/]|^\\\\/i.test(value)
  handle('showInFolder', ['dock', 'editor'], async (input) => {
    const path = localFile(input) ? expandEnv(input) : ''
    if (!path || !existsSync(path)) return fail('NOT_FOUND', '路径不存在，可能已移动或需要联网访问')
    shell.showItemInFolder(path)
    return ok(null)
  })
  handle('copyText', ['dock', 'editor'], (input) => {
    if (typeof input !== 'string' || !input || input.length > 4096) return fail('INVALID', '内容无效')
    clipboard.writeText(input)
    return ok(null)
  })
  handle('shortcutProbe', ['editor'], (input, _caller, [ownerId]) => {
    if (acceleratorProblem(input)) return fail('INVALID', acceleratorProblem(input))
    if (ownerId !== undefined && typeof ownerId !== 'string') return fail('INVALID', '入口无效')
    const accelerator = normalizeAccelerator(input)
    if (!accelerator) return ok({ available: true, reason: '' })
    // The draft's own bindings are judged in the renderer; here the live configuration counts.
    const reserved: { id: string; label: string; shortcut: string }[] = [
      ...(ownerId === 'search' ? [] : [{ id: 'search', label: '快速搜索', shortcut: snapshot.prefs?.searchShortcut ?? '' }]),
      ...(ownerId === 'preview' ? [] : [{ id: 'preview', label: '唤出 Dock', shortcut: snapshot.prefs?.shortcut ?? '' }]),
      ...snapshot.items
        .filter((x) => x.shortcut && x.id !== ownerId)
        .map((x) => ({ id: x.id, label: '入口“' + displayName(x) + '”', shortcut: x.shortcut! })),
    ]
    const conflict = reserved.find((r) => r.shortcut === accelerator)
    if (conflict) return ok({ available: false, reason: '与“' + conflict.label + '”的快捷键冲突' })
    return ok(shortcuts.probe(accelerator, ownerId as string | undefined))
  })
  handle('playerTest', ['editor'], async (input) => {
    if (typeof input !== 'string' || input.length > 2048) return fail('INVALID', '路径无效')
    const problem = await playerProblem(input)
    return problem ? fail('INVALID', problem) : ok(null)
  })
  const diagCategories = [
    'startup',
    'window',
    'renderer',
    'save',
    'update',
    'launch',
    'widget',
    'shortcut',
    'ipc',
  ] as const
  const categoryOf = (value: unknown) => {
    if (value === undefined || value === '' || value === 'all') return undefined
    return (diagCategories as readonly string[]).includes(String(value))
      ? (value as (typeof diagCategories)[number])
      : null
  }
  handle('previewDiagnostics', ['editor'], (input) => {
    const category = categoryOf(input)
    if (category === null) return fail('INVALID', '诊断类别无效')
    const text = diagnostics.preview(category)
    return ok({ text: text || '当前类别暂无诊断记录', count: category ? diagnostics.entries(category).length : diagnostics.entries().length })
  })
  handle('exportDiagnostics', ['editor'], async (input) => {
    const category = categoryOf(input)
    if (category === null) return fail('INVALID', '诊断类别无效')
    const result = await trackDialog(
      dialog.showSaveDialog(w.editor()!, {
        defaultPath: 'QuickDock-diagnostics.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      }),
    )
    if (result.canceled || !result.filePath) return ok(false)
    await diagnostics.dispose()
    await writeFile(result.filePath, diagnostics.export(category))
    return ok(true)
  })
  const tileActions: TileAction[] = ['edit', 'folder', 'copy', 'icon', 'remove']
  handle('tileAction', ['dock'], async (id, _caller, [action]) => {
    if (!tileActions.includes(action as TileAction)) return fail('INVALID', '操作无效')
    const item = validId(id) && snapshot.items.find((x) => x.id === id)
    if (!item) return fail('NOT_FOUND', '入口不存在')
    if (action === 'folder') {
      if (!localFile(item.target) || item.type === 'Url')
        return fail('INVALID', '该入口没有可打开的本地位置')
      const path = expandEnv(item.target)
      if (!existsSync(path)) return fail('NOT_FOUND', '路径不存在，可能已移动')
      shell.showItemInFolder(path)
    } else if (action === 'copy') clipboard.writeText(item.target)
    else if (action === 'remove') {
      if (w.editor()) {
        // Never write past an open draft; the removal becomes part of it.
        if (saving) return fail('CONFLICT', '正在保存，请稍后再移除')
        w.send('editor', 'removeItem', item.id)
        w.openEditor('manage')
        hide()
        return ok(null)
      }
      if (!(await confirmLocked(1))) return fail('DENIED', '布局已锁定，未移除')
      const result = await commit(
        { revision: snapshot.revision, items: snapshot.items.filter((x) => x.id !== item.id) },
        'dock',
      )
      return result.ok ? ok(null) : result
    } else w.edit('manage', { select: item.id, action: action === 'icon' ? 'icon' : undefined })
    return ok(null)
  })
  handle('savePluginLayout', ['dock'], async (data) => {
    if (installingUpdate()) return fail('CONFLICT', '正在安装更新，无法保存')
    const input = data as Partial<Pick<Prefs, 'widgetOrder' | 'widgetRight'>> & { revision?: number }
    if (!Number.isSafeInteger(input?.revision)) return fail('INVALID', '缺少布局版本')
    const { revision, widgetOrder: order, widgetRight: right } = input
    if (saving || revision !== snapshot.revision) return fail('CONFLICT', '布局已改变，请重试')
    if (w.editor()) return fail('CONFLICT', '请在插件管理中调整位置，或先关闭编辑窗口')
    if (snapshot.prefs!.lockLayout) return fail('DENIED', '布局已锁定')
    if (
      typeof order !== 'string' ||
      order.length > 2048 ||
      pluginOrder(order) !== order ||
      typeof right !== 'string' ||
      right.length > order.length ||
      normalizeWidgetRight(right, order) !== right
    )
      return fail('INVALID', '插件布局无效')
    if (order === snapshot.prefs!.widgetOrder && right === snapshot.prefs!.widgetRight) return ok(snapshot)
    // A Dock drag may update only the two layout fields of the current saved preferences.
    return saveOrder(revision, { ...snapshot.prefs!, widgetOrder: order, widgetRight: right })
  })
  handle('reorderTools', ['dock'], async (data) => {
    if (installingUpdate()) return fail('CONFLICT', '正在安装更新，无法保存')
    const { from, to, revision } = data as { from: string; to: string; revision: number }
    if (saving || revision !== snapshot.revision) return fail('CONFLICT', '工具已改变，请重试')
    const prefs = structuredClone(snapshot.prefs!)
    const a = prefs.tools.findIndex((t) => t.enabled && t.id === from)
    const b = prefs.tools.findIndex((t) => t.enabled && t.id === to)
    if (a < 0 || b < 0) return fail('NOT_FOUND', '未找到工具')
    prefs.tools.splice(b, 0, prefs.tools.splice(a, 1)[0])
    const result = await saveOrder(revision, prefs)
    return result.ok ? ok(null) : result
  })
  // Reordering doesn't change enabled plugins, shortcuts, icons or the window size.
  function saveOrder(revision: number, prefs: Prefs) {
    return withWrite(async () => {
      const result = await store.save({ revision, items: snapshot.items, prefs })
      if (!result.ok) {
        diagnostics.record('save', 'save.failed', { role: 'dock', detail: { code: result.code } })
        return result
      }
      // Keep the same snapshot so in-flight icon loads and entry checks can finish.
      snapshot.revision = result.value.revision
      snapshot.prefs = result.value.prefs
      layout.prefs = snapshot.prefs!
      publish()
      diagnostics.record('save', 'save.done', { role: 'dock' })
      return ok(snapshot)
    })
  }
  let saving = false
  // Every write that must hold the editor open goes through here, so close and quit
  // guards see the same state no matter which handler started the write.
  async function withWrite<T>(work: () => Promise<T>): Promise<T> {
    saving = true
    w.saving(true)
    try {
      return await work()
    } finally {
      saving = false
      w.saving(false)
    }
  }
  async function commit(input: Partial<Snapshot>, caller: Role) {
    return withWrite(async () => {
      const result = await store.save({
        revision: input.revision!,
        items: input.items!,
        prefs: input.prefs ?? snapshot.prefs,
      })
      if (result.ok) {
        snapshot = imported.decorate(result.value)
        applySettings()
        relocate()
        publish()
        refresh()
        diagnostics.record('save', 'save.done', { role: caller })
      } else {
        diagnostics.record('save', 'save.failed', { role: caller, detail: { code: result.code } })
      }
      return result
    })
  }
  handle('save', ['editor', 'dock'], async (data, caller) => {
    if (installingUpdate()) return fail('CONFLICT', '正在安装更新，无法保存')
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
    return commit(input, caller)
  })
  handle('launch', ['dock', 'editor'], (id) => launchItem(id))
  return {
    refresh,
    visible: dashboard.visible,
    // True while any guarded write is running; quitting must wait for it.
    writing: () => saving,
    dispose() {
      shortcuts.dispose()
      dashboard.dispose()
      ipcMain.off('qd:ready', ready)
      for (const channel of channels) ipcMain.removeHandler(channel)
    },
  }
}
