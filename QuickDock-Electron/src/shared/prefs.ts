import type { Prefs, Tool } from './contracts'
import { validId } from './model'
import { acceleratorProblem, normalizeAccelerator } from './shortcuts'
export const widgetKinds = ['weather', 'device', 'music', 'quota'] as const
export const defaults: Prefs = {
  tools: [],
  root: '',
  theme: 'lagoon',
  weatherSource: 'openmeteo',
  locationKey: '',
  dark: true,
  color: '#181d24',
  opacity: 0.9,
  size: 32,
  gap: 5,
  hotWidth: 30,
  delay: 200,
  edge: 4,
  hover: true,
  iconUpscale: false,
  screen: 'primary',
  shortcut: '',
  weather: false,
  weatherAlerts: true,
  rainChanges: true,
  device: true,
  music: false,
  onlineLyrics: false,
  quota: false,
  showSearch: true,
  showAdd: true,
  city: '北京',
  lat: 39.9,
  lon: 116.4,
  interval: 30,
  toolsSize: 24,
  showMs: 180,
  hideMs: 180,
  expandMs: 160,
  collapseMs: 160,
  previewMs: 1800,
  followSystem: false,
  lockLayout: false,
  searchShortcut: '',
  playerPath: '',
  scanExclude: '',
  widgetOrder: widgetKinds.join(','),
  compactWidgets: false,
  alwaysShowLabels: false,
  largeTargets: false,
  hoverStrength: 'light',
}
// Any stored value becomes a complete permutation, so unknown or missing kinds cannot break rendering.
export function widgetOrder(value: unknown) {
  const parts = typeof value === 'string' ? value.toLowerCase().split(',') : []
  // Saved order first (duplicates dropped), then anything missing in the default order.
  const saved = [...new Set(parts.map((p) => p.trim()))].filter((p) =>
    (widgetKinds as readonly string[]).includes(p),
  )
  return [...saved, ...widgetKinds.filter((k) => !saved.includes(k))].join(',')
}
export function validatePrefs(input: unknown): Prefs {
  if (!input || typeof input !== 'object') throw Error('设置格式错误')
  const p = { ...defaults }
  const fields = input as Record<string, unknown>
  const bounds: Record<string, number[]> = {
    opacity: [0.45, 1],
    size: [20, 48],
    gap: [0, 20],
    hotWidth: [5, 100],
    delay: [0, 2000],
    edge: [1, 20],
    lat: [-90, 90],
    lon: [-180, 180],
    interval: [5, 180],
    toolsSize: [18, 40],
    showMs: [0, 1000],
    hideMs: [0, 1000],
    expandMs: [0, 1000],
    collapseMs: [0, 1000],
    previewMs: [0, 10000],
  }
  for (const [k, v] of Object.entries(defaults)) {
    if (k === 'tools' || !(k in fields)) continue
    const val = fields[k]
    if (typeof val !== typeof v) throw Error('设置类型无效 ' + k)
    if (typeof val === 'number' && (!Number.isFinite(val) || val < bounds[k][0] || val > bounds[k][1]))
      throw Error('设置超出范围 ' + k)
    if (typeof val === 'string' && (val.includes('\0') || val.length > 2048))
      throw Error('设置包含无效文字')
    Object.assign(p, { [k]: val })
  }
  if (
    !['primary', 'cursor'].includes(p.screen) ||
    acceleratorProblem(p.shortcut) ||
    acceleratorProblem(p.searchShortcut)
  )
    throw Error('快捷键或显示器设置无效')
  // Canonical forms make conflict checks reliable regardless of how the combo was typed.
  p.shortcut = normalizeAccelerator(p.shortcut)
  p.searchShortcut = normalizeAccelerator(p.searchShortcut)
  if (!['lagoon', 'blue', 'iris', 'apricot'].includes(p.theme)) throw Error('主题无效')
  if (!['openmeteo', 'xiaomi'].includes(p.weatherSource)) throw Error('天气来源无效')
  if (!['light', 'strong'].includes(p.hoverStrength)) throw Error('悬停放大档位无效')
  if (p.playerPath && !/^[a-z]:[\\/][^\0]+\.exe$/i.test(p.playerPath)) throw Error('播放器路径无效')
  p.widgetOrder = widgetOrder(p.widgetOrder)
  if (!/^[\w:.-]{0,120}$/.test(p.locationKey)) throw Error('天气地点编号无效')
  if (!/^#[a-f0-9]{6}$/i.test(p.color)) throw Error('颜色无效')
  const validIcon = (path: unknown) =>
    typeof path === 'string' && path.length <= 2048 && /^[a-z]:[\\/][^\0]*\.(ico|png|jpe?g)$/i.test(path)
  if (!Array.isArray(fields.tools) || fields.tools.length > 300) throw Error('工具数量不能超过 300')
  const ids = new Set<string>()
  p.tools = fields.tools.map((t: Tool) => {
    if (
      !validId(t?.id) ||
      ids.has(t.id) ||
      typeof t.name !== 'string' ||
      !t.name.trim() ||
      typeof t.path !== 'string' ||
      !/^[a-z]:[\\/][^\0]*\.(exe|lnk)$/i.test(t.path) ||
      (t.icon !== undefined && !validIcon(t.icon)) ||
      typeof t.enabled !== 'boolean'
    )
      throw Error('工具路径或名称无效')
    ids.add(t.id)
    return {
      id: t.id,
      name: t.name.trim(),
      path: t.path,
      enabled: t.enabled,
      ...(t.icon ? { icon: t.icon } : {}),
    }
  })
  return p
}

export function toolKey(path: string) {
  return path
    .trim()
    .replace(/[\\/]+/g, '/')
    .toLowerCase()
}

// Existing rows own their ID, order, display name, icon and enabled state.
export function mergeTools(existing: Tool[], scanned: Tool[]) {
  const known = new Set(existing.map((t) => toolKey(t.path)))
  const added: Tool[] = []
  let skipped = 0
  for (const row of scanned) {
    const key = toolKey(row.path)
    if (known.has(key)) continue
    known.add(key)
    if (existing.length + added.length >= 300) {
      skipped++
      continue
    }
    added.push({ ...row, enabled: false })
  }
  return { added, skipped }
}
