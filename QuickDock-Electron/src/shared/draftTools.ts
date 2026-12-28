import type { Item, Prefs, WidgetKind } from './contracts'
import { displayName, normalizeItem } from './model'

// A row that cannot be normalized is compared exactly as it is.
function canonical(item: Item): Item {
  try {
    return normalizeItem(item)
  } catch {
    return item
  }
}
const same = (a: Item, b: Item) => {
  const x = canonical(a),
    y = canonical(b)
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every(
    (k) => x[k as keyof Item] === y[k as keyof Item],
  )
}
// Keys of either side are reported when their JSON differs; tools count as one key.
function diffPrefs(current: Prefs | undefined, incoming: Prefs | undefined) {
  const a = (current ?? {}) as Record<string, unknown>,
    b = (incoming ?? {}) as Record<string, unknown>
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
    (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
  )
}
export type DraftDiff = {
  added: Item[]
  changed: { before: Item; after: Item }[]
  removed: Item[]
  unchanged: number
  prefsChanged: string[]
}
export function diffDraft(
  current: { items: Item[]; prefs?: Prefs },
  incoming: { items: Item[]; prefs?: Prefs },
): DraftDiff {
  const before = new Map<string, Item>()
  for (const item of current.items) if (!before.has(item.id)) before.set(item.id, item)
  const matched = new Set<string>()
  const diff: DraftDiff = {
    added: [],
    changed: [],
    removed: [],
    unchanged: 0,
    prefsChanged: diffPrefs(current.prefs, incoming.prefs),
  }
  for (const item of incoming.items) {
    const old = matched.has(item.id) ? undefined : before.get(item.id)
    matched.add(item.id)
    if (!old) diff.added.push(item)
    else if (same(old, item)) diff.unchanged++
    else diff.changed.push({ before: old, after: item })
  }
  for (const item of current.items) if (!matched.has(item.id)) diff.removed.push(item)
  return diff
}

export type PrefixChange = {
  id: string
  name: string
  before: string
  after: string
  field: 'target' | 'workingDirectory'
}
const absolutePath = /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/:]+[\\/])/i
// Case and separator style are ignored; the prefix must end at a directory boundary.
function prefixPattern(from: string) {
  const core = from.replace(/[\\/]+$/, ''),
    root = /^[a-z]:$/i.test(core)
  const source = [...(root ? from : core)]
    .map((ch) =>
      /[\\/]/.test(ch) ? '[\\\\/]+' : /[.*+?^${}()|[\]\\]/.test(ch) ? '\\' + ch : ch,
    )
    .join('')
  return new RegExp('^' + source + (root ? '' : '(?=[\\\\/]|$)'), 'i')
}
function under(value: string, pattern: RegExp, to: string) {
  const m = pattern.exec(value)
  if (!m) return ''
  const sep = (value.match(/\\/g) ?? []).length < (value.match(/\//g) ?? []).length ? '/' : '\\'
  const rest = value.slice(m[0].length).replace(/^[\\/]+/, '').replace(/[\\/]/g, sep)
  const head = to.replace(/[\\/]/g, sep),
    bare = head.replace(/[\\/]+$/, '')
  return rest ? bare + sep + rest : /^[a-z]:$/i.test(bare) ? head : bare
}
export function previewReplacePrefix(items: Item[], from: string, to: string) {
  const old = typeof from === 'string' ? from.trim() : '',
    next = typeof to === 'string' ? to.trim() : ''
  if (!absolutePath.test(old) || !absolutePath.test(next))
    throw Error('请输入完整的旧目录和新目录')
  const pattern = prefixPattern(old),
    changes: PrefixChange[] = []
  const result = items.map((item) => {
    const copy = { ...item }
    const fields: ('target' | 'workingDirectory')[] =
      item.type === 'Url' ? ['workingDirectory'] : ['target', 'workingDirectory']
    for (const field of fields) {
      const value = item[field]
      const after = value ? under(value, pattern, next) : ''
      if (!after || after === value) continue
      copy[field] = after
      changes.push({ id: item.id, name: displayName(item), before: value, after, field })
    }
    return copy
  })
  return { items: result, changes }
}

export type DuplicateGroup = { key: string; items: Item[] }
const pathKey = (path: string) =>
  String(path ?? '')
    .trim()
    .replace(/[\\/]/g, '/')
    .toLowerCase()
function grouping(items: Item[], key: (item: Item) => string): DuplicateGroup[] {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    const k = key(item),
      list = groups.get(k)
    if (list) list.push(item)
    else groups.set(k, [item])
  }
  return [...groups]
    .filter(([, list]) => list.length > 1)
    .map(([key, list]) => ({ key, items: list }))
}
// Exact duplicates launch the same thing; names, icons and shortcuts do not matter.
export function findDuplicates(items: Item[]): DuplicateGroup[] {
  return grouping(items, (raw) => {
    const item = canonical(raw)
    return JSON.stringify([
      item.type,
      pathKey(item.target),
      item.arguments,
      pathKey(item.workingDirectory),
      item.admin,
      item.append,
    ])
  })
}
// Same target is only a candidate: type or arguments may still differ.
export function sameTarget(items: Item[]): DuplicateGroup[] {
  return grouping(items, (item) => pathKey(item.target))
}

function directory(path: string) {
  const i = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  if (i < 0) return ''
  const dir = path.slice(0, i)
  return /^[a-z]:$/i.test(dir) ? dir + path[i] : dir
}
const dirKey = (path: string) => pathKey(path).replace(/\/+$/, '')
// The working directory follows only when it was the old target's folder.
export function relocateItem(item: Item, target: string): Item {
  const next: Item = { ...item, target }
  if (item.workingDirectory && dirKey(item.workingDirectory) === dirKey(directory(item.target)))
    next.workingDirectory = directory(target)
  return next
}

export type DraftSnapshot = { label: string; items: Item[]; prefs: Prefs }
// Reactive proxies cannot be structured-cloned, so JSON is the fallback for them.
function snapshot<T>(value: T): T {
  try {
    return structuredClone(value)
  } catch {
    return JSON.parse(JSON.stringify(value))
  }
}
export class DraftHistory {
  private stack: DraftSnapshot[] = []
  record(label: string, items: Item[], prefs: Prefs) {
    this.stack.push(snapshot({ label, items, prefs }))
    if (this.stack.length > 50) this.stack.splice(0, this.stack.length - 50)
  }
  undo() {
    return this.stack.pop()
  }
  clear() {
    this.stack = []
  }
  get size() {
    return this.stack.length
  }
  get labels(): readonly string[] {
    return this.stack.map((s) => s.label).reverse()
  }
}

// Last line not later than the offset position; a blank line still counts as current.
export function lyricAt(
  lines: { time: number; text: string }[],
  position: number,
  offsetSeconds = 0,
) {
  const limit = position + offsetSeconds
  let latest = -Infinity,
    text = ''
  for (const line of lines) {
    if (line.time <= limit && line.time >= latest) {
      latest = line.time
      text = line.text
    }
  }
  return text
}

// Semicolons, commas (ASCII or full width) and line breaks separate rules.
export function splitRules(rules: string) {
  return (typeof rules === 'string' ? rules : '')
    .split(/[;；,，\r\n]+/)
    .map((rule) => rule.trim())
    .filter(Boolean)
}
const special = /[.*+?^${}()|[\]\\]/
function glob(rule: string) {
  const source = [...rule]
    .map((ch) =>
      ch === '*' ? '[^\\/]*' : ch === '?' ? '[^\\/]' : special.test(ch) ? '\\' + ch : ch,
    )
    .join('')
  return new RegExp('^' + source + '$', 'i')
}
// Returns the first rule (as typed, trimmed) that matches the whole name, or undefined.
export function exclusionMatcher(rules: string) {
  const list = splitRules(rules).map((text) => {
    const directoryOnly = /[\\/]$/.test(text)
    const body = directoryOnly ? text.slice(0, -1) : text
    return { text, directoryOnly, pattern: body ? glob(body) : null }
  })
  return (name: string, isDirectory: boolean) => {
    for (const rule of list) {
      if (rule.pattern && (!rule.directoryOnly || isDirectory) && rule.pattern.test(name))
        return rule.text
    }
    return undefined
  }
}

export class PauseState {
  private until = 0
  constructor(private now: () => number = Date.now) {}
  pause(ms: number) {
    this.until = this.now() + ms
  }
  resume() {
    this.until = 0
  }
  active(now: number) {
    return now < this.until
  }
  remaining(now: number) {
    const left = this.until - now
    return left > 0 ? left : 0
  }
}
export function pauseLabel(ms: number): string {
  if (!(ms > 0)) return ''
  const s = Math.floor(ms / 1000),
    h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    sec = s % 60
  return (
    [h && h + ' 小时', m && m + ' 分', sec && sec + ' 秒'].filter(Boolean).join(' ') || '0 秒'
  )
}

const widgetNames: Record<WidgetKind, string> = {
  weather: '天气',
  device: '设备状态',
  music: '系统媒体',
  quota: 'AI 额度',
}
export const widgetLabel = (kind: WidgetKind) => widgetNames[kind]
