import { computed, ref, onUnmounted, watch, nextTick } from 'vue'
import { defaults, validatePrefs, toolKey } from '../../../shared/prefs'
import type { Item, Check, Tool } from '../../../shared/contracts'
import { MAX_ITEMS, validateDraft, errorText } from '../../../shared/model'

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
      for (const r of result.value)
        if (
          r.type === 'App' &&
          /\.(exe|lnk)$/i.test(r.target) &&
          !prefs.value.tools.some((t) => toolKey(t.path) === toolKey(r.target))
        )
          prefs.value.tools.push({ id: r.id, path: r.target, name: r.name, enabled: true })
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
    items.value.push(...rows)
    selected.value = rows[0].id
    message.value = '已添加到草稿，保存后显示在 Dock'
    tab.value = 'items'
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
    delete row.icon
    delete icons.value[row.id]
    const image = await api.icon(row.path, prefs.value.iconUpscale)
    if (image.ok && !row.icon) icons.value[row.id] = image.value
  }
  async function importData(previous = false) {
    if (
      previous &&
      !confirm('从本机旧版读取入口、工具、设置和图标？当前草稿会被替换，检查后点击保存才会生效。')
    )
      return
    const r = previous ? await api.importPrevious() : await api.importConfig()
    if (!r.ok) {
      message.value = r.message
      return
    }
    if (!r.value || (!previous && !confirm('导入会替换当前草稿，保存后生效。请确认配置来源可信。')))
      return
    items.value = r.value.items
    selected.value = items.value[0]?.id ?? ''
    checks.value = {}
    icons.value = r.value.icons ?? {}
    if (r.value.prefs) {
      prefs.value = r.value.prefs
      savedPrefs.value = structuredClone(r.value.prefs)
    }
    tab.value = 'items'
    message.value = '已导入草稿，请检查启动目标后保存'
  }
  async function exportData() {
    const r = await api.exportConfig()
    message.value = r.ok ? (r.value ? '已导出上次保存的配置' : '') : r.message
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
  watch(
    () => baseline.value !== undefined && draft.value !== baseline.value,
    (dirty) => void api.setDraftDirty(dirty),
  )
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
    () => (tab.value === 'tools' ? prefs.value.tools.map((t) => [t.id, t.icon || t.path] as const) : []),
    async (rows, _, onCleanup) => {
      let stale = false
      onCleanup(() => {
        stale = true
      })
      const queue = rows.filter(([id]) => !icons.value[id])
      const upscale = prefs.value.iconUpscale
      async function worker() {
        while (!stale && queue.length) {
          const [id, path] = queue.shift()!
          const result = await api.icon(path, upscale)
          if (!stale && result.ok && result.value && !icons.value[id]) icons.value[id] = result.value
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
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
  const message = ref(''),
    saving = ref(false),
    loaded = ref(false),
    conflict = ref(false)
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
  function add() {
    if (!loaded.value || saving.value) return
    if (items.value.length >= MAX_ITEMS) {
      message.value = '最多添加 ' + MAX_ITEMS + ' 个入口'
      return
    }
    message.value = ''
    tab.value = 'items'
    const id = crypto.randomUUID()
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
  function remove() {
    const i = index.value
    if (i < 0) return
    clearTimeout(timers.get(selected.value))
    items.value.splice(i, 1)
    selected.value = items.value[Math.min(i, items.value.length - 1)]?.id ?? ''
  }
  function move(offset: number) {
    const i = index.value,
      j = i + offset
    if (i < 0 || j < 0 || j >= items.value.length) return
    const [row] = items.value.splice(i, 1)
    items.value.splice(j, 0, row)
    nextTick(() => document.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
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
  async function save() {
    if (saving.value || !loaded.value) return
    message.value = ''
    for (const item of items.value) {
      try {
        validateDraft([item])
      } catch {
        tab.value = 'items'
        selected.value = item.id
        message.value = '请填写有效目标，网页需以 http 或 https 开头'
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
      baseline.value = submitted
      revision.value = result.value.revision
      await nextTick()
      if (draft.value === submitted) await api.closeEditor()
      else message.value = '保存期间有新的修改，请再次保存'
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
    saved.value = [
      ...data.items.map((x) => ({ id: x.id, name: x.name || x.target, path: x.target, tool: false })),
      ...(data.prefs?.tools ?? [])
        .filter((t) => t.enabled)
        .map((t) => ({ id: t.id, name: t.name, path: t.path, tool: true })),
    ]
    revision.value = data.revision
    autoStart.value = !!data.autoStart
    defaultIcon.value = data.defaultIcon ?? ''
    if (data.prefs) {
      savedPrefs.value = structuredClone(data.prefs)
      prefs.value = data.prefs
    }
    items.value = data.items.map((x) => ({ ...x }))
    icons.value = data.icons ?? {}
    checks.value = data.checks
    message.value = data.warning ?? ''
    selected.value = items.value[0]?.id ?? ''
    conflict.value = false
    baseline.value = draft.value
    loaded.value = true
    items.value.forEach((item, i) => {
      if (i && !checks.value[item.id]) schedule(item)
    })
  }
  async function reload() {
    if (confirm('放弃未保存的内容并重新加载？')) await load()
  }
  const saved = ref<{ id: string; name: string; tool: boolean; path: string }[]>([])
  onUnmounted(api.onDropItems(addDropped))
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
  async function init() {
    await load()
    const mode = await api.editorMode()
    if (mode.ok && mode.value === 'add') add()
    else if (mode.ok && (mode.value === 'search' || mode.value === 'settings')) tab.value = mode.value
    api.ready()
    if (mode.ok && mode.value === 'previous') await importData(true)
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
    exportData,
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
    loaded,
    saving,
    conflict,
    nameInput,
    add,
    remove,
    move,
    pick,
    save,
    reload,
    cancel: () => api.closeEditor(),
  }
}
