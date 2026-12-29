import type { Prefs, WidgetKind } from '../../../shared/contracts'
import { movePlugin, pluginKinds, pluginsOnSide } from '../../../shared/plugins'
import type { PluginSide } from '../../../shared/plugins'

export {
  MIN_DOCK_WIDTH,
  MAX_DOCK_WIDTH,
  pluginWidth,
  maxBarWidth,
  desiredBarWidth,
  autoCompact,
  dockWindowSize,
} from '../../../shared/dockLayout'

// pluginsOnSide includes disabled entries so layout can be arranged in advance; Dock hides them.
export function enabledOnSide(p: Prefs, side: PluginSide): WidgetKind[] {
  return pluginsOnSide(p, side).filter((id) => p[id] === true)
}

// Returns the payload for savePluginLayout, or null when nothing changes or the layout is locked.
export function planPluginMove(
  p: Prefs,
  id: WidgetKind,
  side: PluginSide,
  before?: WidgetKind,
): { widgetOrder: string; widgetRight: string } | null {
  if (p.lockLayout || !pluginKinds.includes(id) || before === id) return null
  const next = { ...p }
  movePlugin(next, id, side, before)
  if (next.widgetOrder === p.widgetOrder && next.widgetRight === p.widgetRight) return null
  return { widgetOrder: next.widgetOrder, widgetRight: next.widgetRight }
}
