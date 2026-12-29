import type { Prefs, WidgetKind } from './contracts'
import { pluginKinds, pluginRegistry } from './plugins'

export const MIN_DOCK_WIDTH = 490
export const MAX_DOCK_WIDTH = 1100

export function pluginWidth(id: WidgetKind, compact: boolean): number {
  const meta = pluginRegistry[id]
  return compact ? meta.compactWidth : meta.width
}

export function maxBarWidth(availableWidth: number): number {
  return Math.max(1, Math.min(availableWidth, MAX_DOCK_WIDTH))
}

// Unclamped natural header width. Keeps the legacy button/strip allowances in sync with the bar CSS.
export function desiredBarWidth(p: Prefs, count: number, compact: boolean): number {
  const plugins = pluginKinds.reduce(
    (sum, id) => sum + (p[id] ? pluginWidth(id, compact) : 0),
    0,
  )
  const tools = p.showTools === false ? 0 : 40
  const actions = tools + 90 + (Number(p.showSearch) + Number(p.showAdd)) * 37
  const apps = Math.max(1, count) * (p.size + p.gap + 12 + (p.largeTargets ? 8 : 0))
  return apps + plugins + actions
}

export function autoCompact(p: Prefs, count: number, availableWidth: number): boolean {
  return Boolean(p.compactWidgets) || desiredBarWidth(p, count, false) > maxBarWidth(availableWidth)
}

export function dockWindowSize(
  p: Prefs,
  count: number,
  availableWidth: number,
): { width: number; compact: boolean } {
  const compact = autoCompact(p, count, availableWidth)
  const max = maxBarWidth(availableWidth)
  const min = Math.min(MIN_DOCK_WIDTH, max)
  const raw = desiredBarWidth(p, count, compact)
  return { width: Math.min(max, Math.max(min, raw)), compact }
}
