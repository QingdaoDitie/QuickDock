import { computed, ref, onUnmounted, watch, nextTick } from 'vue'
import { defaults, validatePrefs, toolKey } from '../../../shared/prefs'
import type { Item, Check, Tool, Snapshot, DraftToken } from '../../../shared/contracts'
import { MAX_ITEMS, validateDraft, errorText, displayName } from '../../../shared/model'
import {
  DraftHistory,
  diffDraft,
  findDuplicates,
  previewReplacePrefix,
  relocateItem,
  type DraftDiff,
  type PrefixChange,
} from '../../../shared/draftTools'

export function useDraft() {
  const api = window.quickDock
  const savedPrefs = ref(structuredClone(defaults))
  const prefs = ref(structuredClone(defaults)),
    autoStart = ref(false)
  const tab = ref<'items' | 'tools' | 'settings' | 'search'>('items')
  async function dropFiles(event: DragEvent) {
    if (!event.dataTransfer?.files.length || saving.value) return
    const result = await api.drop(Array.from(event.dataTransfer.files))
    if (!result.ok) {
      message.value = result.message
      return
    }
    if (tab.value === 'tools') {
      const added: string[] = []
      for (const r of result.value)
        if (
          r.type === 'App' &&
          /\.(exe|lnk)$/i.test(r.target) &&
          !prefs.value.tools.some((t) => toolKey(t.path) === toolKey(r.target))
        ) {
          prefs.value.tools.push({ id: r.id, path: r.target, name: r.name, enabled: true })
          added.push(r.name)
        }
      if (added.length) {
        record('拖入 ' + added.length + ' 个工具')
      }
      return
    }
    addDropped(result.value)
  }
  function addDropped(rows: Item[]) {
    if (!rows.length || saving.value) return
    if (items.value.length + rows.length > MAX_ITEMS) {
      message.value = '超出入口上限'
      return
    }
    record('添加 ' + rows.length + ' 个入口')
    items.value.push(...rows)
    selected.value = rows[0].id
    message.value = '已添加到草稿，保存后显示在 Dock' + duplicateNotice()
    tab.value = 'items'
  }
  // P39: exact duplicates are reported, never removed automatically.
  const duplicates = computed(() => findDuplicates(items.value))
  const duplicateIds = computed(
    () => new Set(duplicates.value.flatMap((g) => g.items.slice(1).map((x) => x.id))),
  )
  function duplicateNotice() {
    return duplicates.value.length ? '；发现 ' + duplicates.value.length + ' 组重复入口' : ''
  }
  function removeDuplicates() {
    const drop = duplicateIds.value
    if (!drop.size) return
    record('移除 ' + drop.size + ' 个重复入口')
    items.value = items.value.filter((x) => !drop.has(x.id))
    if (!items.value.some((x) => x.id === selected.value))
      selected.value = items.value[0]?.id ?? ''
    message.value = '已移除 ' + drop.size + ' 个重复入口（每组保留第一个）'
  }
  const defaultIcon = ref('')
  async function chooseIcon(row: Item | Tool | undefined = current.value) {
    if (!row || saving.value) return
    const file = await api.pick('icon')
    if (!file.ok) {
      message.value = file.message
      return
    }
    if (!file.value) return
    row.icon = file.value
    const image = await api.icon(file.value, prefs.value.iconUpscale)
    if (image.ok && row.icon === file.value) icons.value[row.id] = image.value
  }
  async function resetToolIcon(row: Tool) {
    record('恢复工具图标')
    delete row.icon
    delete icons.value[row.id]
    const image = await api.icon(row.path, prefs.value.iconUpscale)
    if (image.ok && !row.icon) icons.value[row.id] = image.value
  }
  // P05: imports are reviewed as a diff and only then applied to the draft.
  const pendingImport = ref<{ diff: DraftDiff; incoming: Snapshot; source: string }>()
  async function importData(previous = false) {
    if (
      previous &&
      !confirm('从本机旧版读取入口、工具、设置和图标？检查差异后才会替换当前草稿，保存后生效。')
    )
      return
    const r = previous ? await api.importPrevious() : await api.importConfig()
    if (!r.ok) {
      message.value = r.message
      return
    }
    if (!r.value) return
    pendingImport.value = {
      diff: diffDraft(
        { items: items.value, prefs: prefs.value },
        { items: r.value.items, prefs: r.value.prefs },
      ),
      incoming: r.value,
      source: previous ? '旧版数据' : '配置文件',
    }
  }
  function applyImport() {
    const p = pendingImport.value
    if (!p) return
    record('导入' + p.source)
    items.value = p.incoming.items.map((x) => ({ ...x }))
    selected.value = items.value[0]?.id ?? ''
    checks.value = {}
    icons.value = p.incoming.icons ?? {}
    if (p.incoming.prefs) prefs.value = p.incoming.prefs
    tab.value = 'items'
    message.value = '已导入草稿，请检查启动目标后保存' + duplicateNotice()
    pendingImport.value = undefined
  }
  function cancelImport() {
    pendingImport.value = undefined
    message.value = '已取消导入，草稿未改变'
  }
  async function exportData() {
    const r = await api.exportConfig()
    message.value = r.ok ? (r.value ? '已导出上次保存的配置' : '') : r.message
  }
  const diagCategories: [string, string][] = [
    ['all', '全部'],
    ['startup', '启动'],
    ['window', '窗口'],
    ['renderer', '渲染'],
    ['save', '保存'],
    ['update', '更新'],
    ['launch', '启动项'],
    ['widget', '组件'],
    ['shortcut', '快捷键'],
    ['ipc', 'IPC'],
  ]
  const diagPreview = ref({ open: false, category: 'all', text: '', count: 0 })
  async function loadDiagPreview(category = diagPreview.value.category) {
    const r = await api.previewDiagnostics(category)
    if (!r.ok) {
      message.value = r.message
      return
    }
    diagPreview.value = { open: true, category, ...r.value }
  }
  async function exportDiagnostics() {
    const r = await api.exportDiagnostics(diagPreview.value.category)
    diagPreview.value.open = false
    message.value = r.ok ? (r.value ? '已导出脱敏诊断' : '已取消导出') : r.message
  }
  async function login() {
    const result = await api.login(!autoStart.value)
    if (result.ok) autoStart.value = result.value
    else message.value = result.message
  }
  const items = ref<Item[]>([]),
    selected = ref(''),
    revision = ref(0)
  // Only persisted fields belong to the draft. Importing is an edit, not a new baseline.
  const baseline = ref<string>()
  const draft = computed(() => JSON.stringify([items.value, prefs.value]))
  const dirty = computed(() => baseline.value !== undefined && draft.value !== baseline.value)
  // instanceId identifies this editor page; version bumps on every content edit (not saves or tabs).
  const instanceId = crypto.randomUUID()
  const version = ref(0)
  watch(draft, () => version.value++, { flush: 'sync' })
  const draftToken = (): DraftToken => ({ instanceId, version: version.value })
  const message = ref(''),
    saving = ref(false),
    loaded = ref(false),
    conflict = ref(false)
  let dirtySync: Promise<unknown> = Promise.resolve()
  let unloadPermit: { expiresAt: number; version: number } | undefined
  // The main process only caches what the editor last reported; it asks again before closing.
  // attemptId is echoed only when a one-time unload permit was armed for the live version.
  function report(attemptId?: string) {
    dirtySync = api.setDraftState({
      dirty: dirty.value,
      saving: saving.value,
      instanceId,
      version: version.value,
      attemptId,
    })
    return dirtySync
  }
  report()
  watch([dirty, saving, version], () => report())
  const current = computed(() => items.value.find((x) => x.id === selected.value))
  const index = computed(() => items.value.findIndex((x) => x.id === selected.value))
  const icons = ref<Record<string, string>>({})
  function scanned(images: Record<string, string>) {
    for (const t of prefs.value.tools) {
      const image = images[toolKey(t.path)]
      if (image && !t.icon) icons.value[t.id] = image
    }
  }
  // The Dock snapshot omits disabled tools. Resolve missing previews only in
  // the tools editor, including unsaved additions from scan, drop and pick.
  watch(
    () => (tab.value === 'tools' ? prefs.value.tools.map((t) => [t.id, t.icon, t.path] as const) : []),
    async (rows, _, onCleanup) => {
      let stale = false
      onCleanup(() => {
        stale = true
      })
      const queue = rows.filter(([id]) => !icons.value[id])
      const upscale = prefs.value.iconUpscale
      async function worker() {
        while (!stale && queue.length) {
          const [id, custom, path] = queue.shift()!
          let result = await api.icon(custom || path, upscale)
          if (!stale && custom && (!result.ok || !result.value)) result = await api.icon(path, upscale)
          if (!stale && result.ok && result.value && !icons.value[id]) icons.value[id] = result.value
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
    },
  )
  // Keep entry icons in sync when manually added, retargeted or reset to the default icon.
  const entrySources = new Map<string, string>()
  watch(
    () => ({
      active: tab.value === 'items',
      upscale: prefs.value.iconUpscale,
      rows: items.value.map(({ id, icon, target }) => ({ id, icon, target })),
    }),
    ({ active, upscale, rows }, _, onCleanup) => {
      if (!active) return
      for (const id of entrySources.keys()) if (!rows.some(row => row.id === id)) entrySources.delete(id)
      const queue = rows.filter(({ id, icon, target }) => {
        const source = icon || target
        const key = `${icon ?? ''}\u0000${target}\u0000${upscale}`
        const previous = entrySources.get(id)
        if (previous && previous !== key) delete icons.value[id]
        entrySources.set(id, key)
        return !icons.value[id] && /^\s*"?(?:[a-z]:[\\/]|%[^%]+%[\\/])/i.test(source)
      })
      if (!queue.length) return
      let stale = false
      async function worker() {
        while (!stale && queue.length) {
          const { id, icon, target } = queue.shift()!
          let r = await api.icon(icon || target, upscale, icon ? undefined : id)
          if (!stale && icon && (!r.ok || !r.value)) r = await api.icon(target, upscale, id)
          if (!stale && r.ok && r.value) icons.value[id] = r.value
        }
      }
      // Let edits settle before asking the shell to inspect a partially typed path.
      const timer = window.setTimeout(() => {
        void Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
      }, 150)
      onCleanup(() => {
        stale = true
        clearTimeout(timer)
      })
    },
  )
  // Preview the draft setting without writing configuration or changing the live Dock.
  watch([() => prefs.value.iconUpscale, tab], async ([upscale, page], _, onCleanup) => {
    if (page !== 'settings') return
    let stale = false
    onCleanup(() => {
      stale = true
    })
    const candidates = [...items.value, ...prefs.value.tools.filter((t) => t.enabled)]
    for (const row of candidates.slice(0, 4)) {
      const path = row.icon || ('target' in row ? row.target : row.path)
      const r = await api.icon(path, upscale, row.icon ? undefined : row.id)
      if (stale) return
      if (r.ok && r.value) icons.value[row.id] = r.value
    }
  })
  const checks = ref<Record<string, Check>>({})
  function guardReload(event: BeforeUnloadEvent) {
    const permit = unloadPermit
    unloadPermit = undefined
    if (permit && Date.now() < permit.expiresAt && !saving.value && permit.version === version.value) return
    if (dirty.value || saving.value) {
      event.preventDefault()
      event.returnValue = false
    }
  }
  window.addEventListener('beforeunload', guardReload)
  onUnmounted(() => window.removeEventListener('beforeunload', guardReload))
  const nameInput = ref<HTMLInputElement>()
  const timers = new Map<string, number>(),
    seq = new Map<string, number>()
  function schedule(item: Item) {
    const row = { ...item },
      id = row.id,
      n = (seq.get(id) ?? 0) + 1
    seq.set(id, n)
    clearTimeout(timers.get(id))
    checks.value[id] = { state: 'unknown', message: '正在检查…' }
    timers.set(
      id,
      window.setTimeout(async () => {
        const response = await api.check(row)
        if (seq.get(id) === n && items.value.some((x) => x.id === id)) {
          checks.value[id] = response.ok
            ? response.value
            : { state: 'missing', message: response.message }
        }
      }, 250),
    )
  }
  watch(
    () => [
      current.value?.id,
      current.value?.type,
      current.value?.target,
      current.value?.workingDirectory,
      current.value?.arguments,
    ],
    () => {
      if (current.value) schedule(current.value)
    },
  )
  watch(
    () => current.value?.type,
    () => {
      const row = current.value
      if (!row) return
      if (row.type !== 'App') row.admin = false
      if (row.type !== 'App' && row.type !== 'Url') row.append = false
    },
  )
  // P04: snapshots taken before destructive or bulk edits; restoring brings back order and flags.
  const history = new DraftHistory()
  const depth = ref(0)
  const undoLabel = ref('')
  function syncHistory() {
    depth.value = history.size
    undoLabel.value = history.labels[0] ?? ''
  }
  function record(label: string) {
    history.record(label, items.value, prefs.value)
    syncHistory()
  }
  function undo() {
    if (saving.value) return
    const snapshot = history.undo()
    if (!snapshot) return
    items.value = snapshot.items
    prefs.value = snapshot.prefs
    syncHistory()
    toolSelection.value = new Set()
    if (!items.value.some((x) => x.id === selected.value))
      selected.value = items.value[0]?.id ?? ''
    message.value = '已撤销：' + snapshot.label
  }
  function add() {
    if (!loaded.value || saving.value) return
    if (items.value.length >= MAX_ITEMS) {
      message.value = '最多添加 ' + MAX_ITEMS + ' 个入口'
      return
    }
    message.value = ''
    tab.value = 'items'
    const id = crypto.randomUUID()
    record('新增入口')
    items.value.push({
      id,
      name: '新入口',
      type: 'App',
      target: '',
      arguments: '',
      workingDirectory: '',
    })
    selected.value = id
    nextTick(() => {
      nameInput.value?.select()
      document.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
    })
  }
  function removeById(id: string) {
    clearTimeout(timers.get(id))
    const i = items.value.findIndex((x) => x.id === id)
    if (i < 0) return
    items.value.splice(i, 1)
    selected.value = items.value[Math.min(i, items.value.length - 1)]?.id ?? ''
  }
  function remove() {
    const row = current.value
    if (!row) return
    record('删除“' + displayName(row) + '”')
    removeById(row.id)
  }
  function move(offset: number) {
    const i = index.value,
      j = i + offset
    if (i < 0 || j < 0 || j >= items.value.length) return
    const [row] = items.value.splice(i, 1)
    items.value.splice(j, 0, row)
    nextTick(() => document.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
  }
  function reorder(from: number, to: number) {
    const n = items.value.length
    if (from === to || from < 0 || to < 0 || from >= n || to >= n) return
    record('调整入口顺序')
    const [row] = items.value.splice(from, 1)
    items.value.splice(to, 0, row)
  }
  async function pick(work = false) {
    const item = current.value
    if (!item) return
    const answer = await api.pick(work ? 'workingDirectory' : item.type === 'Folder' ? 'folder' : 'app')
    if (!answer.ok) {
      message.value = answer.message
      return
    }
    if (!answer.value) return
    if (work) item.workingDirectory = answer.value
    else {
      item.target = answer.value
      if (item.name === '新入口') item.name = ''
    }
  }
  // P06: a moved program keeps its name, arguments, working directory, icon and permissions.
  async function relocate() {
    const item = current.value
    if (!item || saving.value) return
    const answer = await api.pick(item.type === 'Folder' ? 'folder' : 'app')
    if (!answer.ok) {
      message.value = answer.message
      return
    }
    if (!answer.value) return
    record('重新定位“' + displayName(item) + '”')
    Object.assign(item, relocateItem(item, answer.value))
    delete checks.value[item.id]
    message.value = '已更新目标，名称、参数和图标保持不变'
  }
  // P40: preview first, then rewrite every matching path in one undoable step.
  const prefix = ref({ open: false, from: '', to: '', error: '', changes: [] as PrefixChange[] })
  function previewPrefix() {
    prefix.value.error = ''
    prefix.value.changes = []
    try {
      prefix.value.changes = previewReplacePrefix(items.value, prefix.value.from, prefix.value.to).changes
    } catch (e) {
      prefix.value.error = errorText(e)
    }
  }
  function applyPrefix() {
    try {
      const result = previewReplacePrefix(items.value, prefix.value.from, prefix.value.to)
      if (!result.changes.length) return
      record('替换路径前缀')
      items.value = result.items
      if (!items.value.some((x) => x.id === selected.value))
        selected.value = items.value[0]?.id ?? ''
      message.value = '已更新 ' + result.changes.length + ' 处路径，保存后生效；可用“撤销”恢复'
      prefix.value.open = false
    } catch (e) {
      prefix.value.error = errorText(e)
    }
  }
  // P07: bulk tool actions apply to the selection within the current filter.
  const toolFilter = ref(''),
    toolSelection = ref(new Set<string>()),
    toolFocus = ref('')
  const visibleTools = computed(() => {
    const needle = toolFilter.value.trim().toLowerCase()
    return prefs.value.tools.filter(
      (t) => !needle || (t.name + ' ' + t.path).toLowerCase().includes(needle),
    )
  })
  const selectedVisible = computed(
    () => visibleTools.value.filter((t) => toolSelection.value.has(t.id)).length,
  )
  function toggleTool(id: string, on?: boolean) {
    const next = new Set(toolSelection.value)
    if (on ?? !next.has(id)) next.add(id)
    else next.delete(id)
    toolSelection.value = next
  }
  const bulkLabels = { enable: '启用', disable: '禁用', top: '移到顶部', bottom: '移到底部' }
  function bulk(action: keyof typeof bulkLabels) {
    const ids = new Set(
      visibleTools.value.filter((t) => toolSelection.value.has(t.id)).map((t) => t.id),
    )
    if (!ids.size) return
    record(bulkLabels[action] + ' ' + ids.size + ' 个工具')
    const chosen = prefs.value.tools.filter((t) => ids.has(t.id)),
      rest = prefs.value.tools.filter((t) => !ids.has(t.id))
    if (action === 'enable' || action === 'disable')
      for (const t of chosen) t.enabled = action === 'enable'
    if (action === 'top') prefs.value.tools = [...chosen, ...rest]
    else if (action === 'bottom') prefs.value.tools = [...rest, ...chosen]
    toolSelection.value = new Set()
    message.value = '已' + bulkLabels[action] + ' ' + ids.size + ' 个工具，保存后生效'
  }
  async function save(options: { close?: boolean } = {}) {
    if (saving.value || !loaded.value) return
    message.value = ''
    for (const item of items.value) {
      try {
        validateDraft([item])
      } catch {
        tab.value = 'items'
        selected.value = item.id
        message.value = '请填写有效目标，网页需以 http 或 https 开头'
        // P02: point at the offending field instead of leaving the user to find it.
        nextTick(() => document.querySelector<HTMLInputElement>('[aria-label=目标]')?.focus())
        return
      }
    }
    saving.value = true
    try {
      const submitted = draft.value
      const result = await api.save({
        revision: revision.value,
        items: validateDraft(items.value),
        prefs: validatePrefs(prefs.value),
      })
      if (!result.ok) {
        message.value = result.message
        conflict.value = result.code === 'CONFLICT'
        return
      }
      syncSaved(result.value)
      baseline.value = submitted
      revision.value = result.value.revision
      await nextTick()
      if (options.close) {
        if (draft.value === submitted) {
          // The main process refuses to close while the editor reports a save in progress.
          saving.value = false
          await report()
          await api.closeEditor()
        } else message.value = '保存期间有新的修改，请再次保存'
      } else if (draft.value !== submitted)
        message.value = '已保存提交时的内容，保存期间的新修改尚未保存'
      else message.value = '已保存，可以继续编辑'
    } catch (e) {
      message.value = errorText(e)
    } finally {
      saving.value = false
    }
  }
  async function load() {
    loaded.value = false
    const result = await api.snapshot()
    if (!result.ok) {
      message.value = result.message
      return
    }
    const data = result.value
    syncSaved(data)
    revision.value = data.revision
    autoStart.value = !!data.autoStart
    defaultIcon.value = data.defaultIcon ?? ''
    if (data.prefs) prefs.value = data.prefs
    items.value = data.items.map((x) => ({ ...x }))
    icons.value = data.icons ?? {}
    checks.value = data.checks
    message.value = data.warning ?? ''
    selected.value = items.value[0]?.id ?? ''
    conflict.value = false
    history.clear()
    syncHistory()
    pendingImport.value = undefined
    baseline.value = draft.value
    loaded.value = true
    items.value.forEach((item, i) => {
      if (i && !checks.value[item.id]) schedule(item)
    })
  }
  async function reload() {
    if (confirm('放弃未保存的内容并重新加载？')) await load()
  }
  const saved = ref<{ id: string; name: string; tool: boolean; path: string; aliases?: string; tags?: string }[]>([])
  // Shared baseline refresh for load and successful save. Never touches the live draft or history.
  function syncSaved(data: Snapshot) {
    saved.value = [
      ...data.items.map((x) => ({ id: x.id, name: x.name || x.target, path: x.target, tool: false, aliases: x.aliases, tags: x.tags })),
      ...(data.prefs?.tools ?? [])
        .filter((t) => t.enabled)
        .map((t) => ({ id: t.id, name: t.name, path: t.path, tool: true, aliases: '', tags: '' })),
    ]
    if (data.prefs) savedPrefs.value = structuredClone(data.prefs)
  }
  // P34: editing from search opens the entry; the search tab keeps its query for the way back.
  function focusEntry(id: string) {
    if (!items.value.some((x) => x.id === id)) return false
    selected.value = id
    tab.value = 'items'
    nextTick(() => document.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
    return true
  }
  function editFromSearch(row: { id: string; tool: boolean }) {
    if (row.tool) {
      tab.value = 'tools'
      toolFocus.value = row.id
    } else focusEntry(row.id)
  }
  onUnmounted(api.onDropItems(addDropped))
  onUnmounted(api.onRemoveItem((id) => {
    const row = items.value.find((x) => x.id === id)
    if (!row || saving.value) return
    record('从 Dock 移除“' + displayName(row) + '”')
    removeById(id)
    message.value = '已从草稿移除“' + displayName(row) + '”，保存后生效'
  }))
  onUnmounted(api.onSyncDraft(() => report()))
  onUnmounted(
    api.onPrepareDiscard(({ attemptId }) => {
      unloadPermit = undefined
      report(attemptId)
    }),
  )
  onUnmounted(
    api.onPermitDiscard((permit) => {
      if (permit.instanceId === instanceId && permit.version === version.value && !saving.value)
        unloadPermit = permit
    }),
  )
  onUnmounted(
    api.onEditorRequest(({ select, action }) => {
      if (select) focusEntry(select)
      if (action === 'icon' && current.value) void chooseIcon(current.value)
    }),
  )
  const off = api.onEditorMode((mode) => {
    if (mode === 'previous') void importData(true)
    else if (mode === 'add') add()
    else if (mode === 'search' || mode === 'settings') tab.value = mode
    else tab.value = 'items'
  })
  onUnmounted(() => {
    off()
    timers.forEach((t) => clearTimeout(t))
  })
  // P45: "system" follows the OS light/dark setting until the user picks a mode explicitly.
  const scheme = matchMedia('(prefers-color-scheme: dark)')
  const systemDark = ref(scheme.matches)
  const onScheme = (event: MediaQueryListEvent) => (systemDark.value = event.matches)
  scheme.addEventListener('change', onScheme)
  onUnmounted(() => scheme.removeEventListener('change', onScheme))
  const dark = computed(() => (prefs.value.followSystem ? systemDark.value : prefs.value.dark))
  // P60: a replayable tour with no sample entries and no configuration change.
  const guide = ref(false)
  function closeGuide() {
    guide.value = false
    try {
      localStorage.setItem('qd:guide', '1')
    } catch {}
  }
  async function init() {
    await load()
    const mode = await api.editorMode()
    if (mode.ok && mode.value === 'add') add()
    else if (mode.ok && (mode.value === 'search' || mode.value === 'settings')) tab.value = mode.value
    // Opening directly in add mode creates a draft before the first paint.
    await nextTick()
    await dirtySync
    api.ready()
    if (mode.ok && mode.value === 'previous') await importData(true)
    try {
      if (!items.value.length && !localStorage.getItem('qd:guide')) guide.value = true
    } catch {}
  }
  init().catch((e) => {
    message.value = errorText(e)
    api.ready()
  })
  return {
    saved,
    prefs,
    savedPrefs,
    autoStart,
    tab,
    login,
    importData,
    applyImport,
    cancelImport,
    pendingImport,
    exportData,
    exportDiagnostics,
    diagCategories,
    diagPreview,
    loadDiagPreview,
    brandImage: defaultIcon,
    chooseIcon,
    resetToolIcon,
    scanned,
    dropFiles,
    icons,
    items,
    selected,
    index,
    current,
    checks,
    message,
    saving,
    loaded,
    conflict,
    dirty,
    dark,
    nameInput,
    add,
    remove,
    move,
    reorder,
    pick,
    relocate,
    duplicates,
    duplicateIds,
    removeDuplicates,
    prefix,
    previewPrefix,
    applyPrefix,
    toolFilter,
    toolSelection,
    toolFocus,
    visibleTools,
    selectedVisible,
    toggleTool,
    bulk,
    editFromSearch,
    undo,
    undoLabel,
    undoDepth: depth,
    guide,
    closeGuide,
    save,
    reload,
    draftToken,
    cancel: () => api.closeEditor(),
  }
}
