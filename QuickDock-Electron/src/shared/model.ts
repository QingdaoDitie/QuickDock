import type { Item, EntryType, FailureCode, Result } from './contracts'
import { normalizeAccelerator } from './shortcuts'
export const MAX_ITEMS = 32
export const labels: Record<EntryType, string> = {
  App: '应用',
  Folder: '文件夹',
  Url: '网页',
  Command: '命令',
}
export const ok = <T>(value: T): Result<T> => ({ ok: true, value })
export const fail = (code: FailureCode, message: string): Result<never> => ({ ok: false, code, message })
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
export function validId(x: unknown): x is string {
  return (
    typeof x === 'string' &&
    !!x.trim() &&
    x.length <= 128 &&
    !(x in Object.prototype) &&
    !x.includes('\0')
  )
}
export function normalizeItem(raw: unknown): Item {
  if (!raw || typeof raw !== 'object') throw Error('入口格式错误')
  const row = raw as Record<string, unknown>
  const field = (k: string) => {
    const value = row[k]
    if (typeof value !== 'string' || value.includes('\0') || value.length > 32767)
      throw Error('字段无效 ' + k)
    return value
  }
  const id = field('id'),
    type = field('type')
  if (!validId(id) || !Object.hasOwn(labels, type)) throw Error('入口 ID 或类型无效')
  return {
    id,
    type: type as EntryType,
    name: field('name').trim(),
    target: field('target').trim(),
    arguments: field('arguments'),
    workingDirectory: field('workingDirectory').trim(),
    admin: type === 'App' && row.admin === true,
    append: (type === 'App' || type === 'Url') && row.append === true,
    icon: row.icon ? field('icon') : '',
    aliases: list(row.aliases),
    tags: list(row.tags),
    // Search metadata is optional: an unusable value is dropped instead of locking the whole config.
    shortcut: normalizeAccelerator(typeof row.shortcut === 'string' ? row.shortcut : ''),
  }
}
// Semicolons, commas or new lines separate entries. The separator is normalized to "; ".
function list(value: unknown) {
  if (typeof value !== 'string' || value.includes('\0')) return ''
  const seen = new Set<string>(),
    out: string[] = []
  for (const part of value.split(/[;；,，\n]/)) {
    const text = part.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 64)
    if (!text || seen.has(text.toLowerCase())) continue
    seen.add(text.toLowerCase())
    out.push(text)
    if (out.join('; ').length > 512) break
  }
  return out.join('; ')
}
export function webUrl(target: string) {
  try {
    const u = new URL(target)
    return !!u.host && ['https:', 'http:'].includes(u.protocol)
  } catch {
    return false
  }
}
export function displayName(item: Item) {
  if (item.name.trim()) return item.name.trim()
  if (item.type === 'Url' && webUrl(item.target)) return new URL(item.target).host
  const base =
    item.target
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() || item.target
  return (item.type === 'Folder' ? base : base.replace(/\.[^.]+$/, '')) || base || '新入口'
}
const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
export function initial(item: Item) {
  return (
    segmenter.segment(displayName(item))[Symbol.iterator]().next().value?.segment.toUpperCase() || '?'
  )
}
export function validateDraft(raw: unknown, importing = false): Item[] {
  if (!Array.isArray(raw) || raw.length > MAX_ITEMS) throw Error('入口必须为数组且最多 32 项')
  const ids = new Set<string>()
  return raw.map((v, i) => {
    const x = normalizeItem(v)
    if (ids.has(x.id)) throw Error('入口 ID 重复')
    ids.add(x.id)
    if (!importing) {
      if (!x.target || (x.type === 'Url' && !webUrl(x.target)))
        throw Error('第 ' + (i + 1) + ' 项的目标无效')
      x.name = displayName(x)
    }
    return x
  })
}
