// Pure search helpers for the editor search tab. No Vue, no DOM, no dictionary:
// pinyin matching is injected so tests can run without pinyin-pro.
export type SearchEntry = {
  id: string
  name: string
  path: string
  tool: boolean
  aliases?: string
  tags?: string
  target?: string
}
// Variants without tones, lowercase. Several variants cover polyphonic characters.
export type Pinyin = (text: string) => { full: string[]; initials: string[] }
export type Query = { text: string; tags: string[] }
export type Hit = { row: SearchEntry; score: number; why: string }
export const MAX_ROWS = 60

// Tags compare case-insensitively and ignore inner spaces, so "#VideoEditor" finds "Video Editor".
export const tagKey = (tag: string) => tag.replace(/\s+/g, '').toLowerCase()

export function splitTags(tags?: string): string[] {
  return (tags ?? '')
    .split(/[;；,，\n]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
}

// "#tag" tokens become filters; the rest is trimmed and lowercased.
export function parseQuery(raw: string): Query {
  const tags: string[] = []
  const text = raw.replace(/#[^\s#]*/g, (token) => {
    if (token.length > 1) tags.push(tagKey(token.slice(1)))
    return ' '
  })
  return { text: text.trim().replace(/\s+/g, ' ').toLowerCase(), tags: [...new Set(tags)] }
}

// Last two segments of a local path, e.g. "…\Tencent\QQMusic.exe". URLs are shown as they are.
export function pathTail(path: string): string {
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(path)) return path
  const parts = path.split(/[\\/]/)
  if (parts.length < 3) return path
  const sep = path.lastIndexOf('/') > path.lastIndexOf('\\') ? '/' : '\\'
  return '…' + sep + parts.slice(-2).join(sep)
}

// Same rule as the main process accepts for "show in folder": a drive letter or UNC share.
export function hasLocalPath(entry: SearchEntry): boolean {
  return /^[a-z]:[\\/]|^\\\\/i.test(entry.path)
}

// Unique tags in order of first appearance.
export function allTags(entries: SearchEntry[]): string[] {
  const seen = new Set<string>(),
    out: string[] = []
  for (const row of entries)
    for (const tag of splitTags(row.tags)) {
      const key = tagKey(tag)
      if (seen.has(key)) continue
      seen.add(key)
      out.push(tag)
    }
  return out
}

type Cache = Map<string, { full: string[]; initials: string[] }>

// Pinyin variants of the name and every alias, computed once per entry.
function variants(row: SearchEntry, pinyin: Pinyin, cache?: Cache) {
  const key = row.id + '\n' + row.name + '\n' + (row.aliases ?? '')
  const hit = cache?.get(key)
  if (hit) return hit
  const full: string[] = [],
    initials: string[] = []
  for (const text of [row.name, ...splitTags(row.aliases)]) {
    if (!text.trim()) continue
    const made = pinyin(text.trim())
    full.push(...made.full)
    initials.push(...made.initials)
  }
  const made = { full: [...new Set(full)], initials: [...new Set(initials)] }
  cache?.set(key, made)
  return made
}

function scoreText(
  row: SearchEntry,
  text: string,
  tags: string[],
  py?: { full: string[]; initials: string[] },
): [number, string] | undefined {
  const name = row.name.trim().toLowerCase()
  if (name === text) return [0, 'exact']
  if (name.startsWith(text)) return [1, 'name']
  const aliases = splitTags(row.aliases).map((alias) => alias.toLowerCase())
  if (aliases.some((alias) => alias.startsWith(text))) return [2, 'alias']
  if (py) {
    if (py.full.some((v) => v.startsWith(text))) return [3, 'pinyin']
    if (py.initials.some((v) => v.startsWith(text))) return [4, 'initials']
  }
  if (tags.includes(tagKey(text))) return [5, 'tag']
  if (name.includes(text)) return [6, 'name']
  if (aliases.some((alias) => alias.includes(text))) return [6, 'alias']
  if (row.path.toLowerCase().includes(text)) return [6, 'path']
  if (py?.full.some((v) => v.includes(text)) || py?.initials.some((v) => v.includes(text)))
    return [7, 'pinyin']
  return undefined
}

// Ranking, lower first and stable for ties: exact name 0, name prefix 1, alias prefix 2,
// pinyin prefix 3, initials prefix 4, exact tag 5, substring 6, pinyin substring 7.
// An empty query lists every entry unranked. Only plain letter queries consult the dictionary.
export function searchEntries(
  entries: SearchEntry[],
  raw: string,
  pinyin?: Pinyin,
  cache?: Cache,
): Hit[] {
  const query = parseQuery(raw)
  if (!query.text && !query.tags.length)
    return entries.slice(0, MAX_ROWS).map((row) => ({ row, score: 0, why: '' }))
  const convert = pinyin && /^[a-z]+$/.test(query.text) ? pinyin : undefined
  const hits: Hit[] = []
  for (const row of entries) {
    const tags = splitTags(row.tags).map(tagKey)
    if (!query.tags.every((tag) => tags.includes(tag))) continue
    let score = 5,
      why = 'tag'
    if (query.text) {
      const hit = scoreText(row, query.text, tags, convert && variants(row, convert, cache))
      if (!hit) continue
      score = hit[0]
      why = hit[1]
    }
    hits.push({ row, score, why })
  }
  return hits.sort((a, b) => a.score - b.score).slice(0, MAX_ROWS)
}
