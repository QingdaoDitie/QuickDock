import type { Prefs, WidgetKind } from './contracts'
import { coreDefaults } from './coreDefaults'
import { pluginPrefKey, validatePluginManifest, type DeclarativeView, type ManifestPreferenceField, type PluginManifest } from './pluginManifest'
import weatherJson from '../../plugins/builtin/weather.plugin.json'
import deviceJson from '../../plugins/builtin/device.plugin.json'
import musicJson from '../../plugins/builtin/music.plugin.json'
import quotaJson from '../../plugins/builtin/quota.plugin.json'

export type PluginSide = 'left' | 'right'

export type PluginPreferenceField = ManifestPreferenceField

export type PluginDescriptor = {
  label: string
  width: number
  compactWidth: number
  hint?: string
  enabledKey: WidgetKind
  preferences: readonly PluginPreferenceField[]
  engine?: 'builtin' | 'declarative'
  icon?: string
  order?: number
  view?: DeclarativeView
}

export const builtinPluginManifests = [weatherJson, deviceJson, musicJson, quotaJson].map(
  manifest => validatePluginManifest(manifest, { allowBuiltin: true }),
)

function toDescriptor(manifest: PluginManifest): PluginDescriptor {
  const builtin = manifest.engine === 'builtin'
  return {
    label: manifest.label,
    width: manifest.width,
    compactWidth: manifest.compactWidth,
    ...(manifest.hint !== undefined ? { hint: manifest.hint } : {}),
    enabledKey: manifest.id as WidgetKind,
    engine: manifest.engine,
    ...(manifest.icon ? { icon: manifest.icon } : {}),
    order: manifest.order,
    ...(manifest.view ? { view: manifest.view } : {}),
    preferences: manifest.preferences.map((field) => ({
      ...field,
      key: builtin ? field.key : pluginPrefKey(manifest.id, field.key),
    })),
  }
}

// Both objects are mutated in place so existing imports observe the active manifest set.
export const pluginRegistry: Record<string, PluginDescriptor> = Object.create(null)
export const pluginKinds: WidgetKind[] = []
export const defaults = {} as Prefs

let activeManifests: PluginManifest[] = []
let prefFields = new Map<string, PluginPreferenceField>()

export function activePluginManifests(): readonly PluginManifest[] {
  return activeManifests
}

export function pluginPreferenceFields(): ReadonlyMap<string, PluginPreferenceField> {
  return prefFields
}

export function configurePluginManifests(manifests: readonly PluginManifest[]): void {
  const sorted = [...manifests].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  activeManifests = sorted
  for (const key of Object.keys(pluginRegistry)) delete pluginRegistry[key]
  pluginKinds.splice(0, pluginKinds.length, ...sorted.map((m) => m.id as WidgetKind))
  const values: Record<string, unknown> = defaults
  for (const key of Object.keys(defaults)) {
    if (!(key in coreDefaults)) delete values[key]
  }
  Object.assign(defaults, coreDefaults)
  defaults.tools = []
  const nextFields = new Map<string, PluginPreferenceField>()
  for (const manifest of sorted) {
    const descriptor = toDescriptor(manifest)
    pluginRegistry[manifest.id] = descriptor
    values[manifest.id] = manifest.defaultEnabled
    for (const field of descriptor.preferences) {
      values[field.key] = field.default
      nextFields.set(field.key, field)
    }
    Object.assign(values, manifest.defaults)
  }
  defaults.widgetOrder = pluginKinds.join(',')
  defaults.widgetRight = ''
  prefFields = nextFields
}

configurePluginManifests(builtinPluginManifests)

export function pluginOrder(value: unknown): string {
  const parts = typeof value === 'string' ? value.toLowerCase().split(',') : []
  const known = pluginKinds as string[]
  const saved = [...new Set(parts.map((p) => p.trim()))].filter((p) => known.includes(p))
  return [...saved, ...pluginKinds.filter((k) => !saved.includes(k))].join(',')
}

export function normalizeWidgetRight(value: unknown, order?: unknown): string {
  const parts = typeof value === 'string' ? value.toLowerCase().split(',') : []
  const known = new Set<string>(pluginKinds)
  const chosen = new Set(parts.map((p) => p.trim()).filter((p) => known.has(p)))
  return pluginOrder(order)
    .split(',')
    .filter((k) => chosen.has(k))
    .join(',')
}

export function pluginsOnSide(p: Prefs, side: PluginSide): WidgetKind[] {
  const rightText = normalizeWidgetRight(p.widgetRight, p.widgetOrder)
  const right = new Set<string>(rightText ? rightText.split(',') : [])
  return pluginOrder(p.widgetOrder)
    .split(',')
    .filter((k): k is WidgetKind => !!k && (side === 'right' ? right.has(k) : !right.has(k)))
}

export function movePlugin(p: Prefs, id: WidgetKind, side: PluginSide, before?: WidgetKind): void {
  if (!(pluginKinds as string[]).includes(id)) return
  const currentRight = new Set<string>(pluginsOnSide(p, 'right'))
  if (side === 'right') currentRight.add(id)
  else currentRight.delete(id)
  const order = pluginOrder(p.widgetOrder)
    .split(',')
    .filter((k) => k && k !== id)
  const onTarget = (k: string) => (side === 'right' ? currentRight.has(k) : !currentRight.has(k))
  let index = before && before !== id && onTarget(before) ? order.indexOf(before) : -1
  if (index < 0) {
    let last = -1
    order.forEach((k, i) => {
      if (onTarget(k)) last = i
    })
    index = last >= 0 ? last + 1 : order.length
  }
  order.splice(index, 0, id)
  p.widgetOrder = order.join(',')
  p.widgetRight = order.filter((k) => currentRight.has(k)).join(',')
}
