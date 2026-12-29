import type { Component } from 'vue'
import type { WidgetKind } from '../../../shared/contracts'
import WeatherButton from './widgets/WeatherButton.vue'
import WeatherPanel from './widgets/WeatherPanel.vue'
import DeviceButton from './widgets/DeviceButton.vue'
import DevicePanel from './widgets/DevicePanel.vue'
import MusicButton from './widgets/MusicButton.vue'
import MusicPanel from './widgets/MusicPanel.vue'
import QuotaButton from './widgets/QuotaButton.vue'
import QuotaPanel from './widgets/QuotaPanel.vue'

export type DockPluginUI = {
  button: Component
  panel: Component
}

// Button receives { prefs, data, active, compact } and emits toggle.
// Panel receives { prefs, data } and renders inside the shared popup <section>.
export const dockPluginUI: Record<WidgetKind, DockPluginUI> = {
  weather: { button: WeatherButton, panel: WeatherPanel },
  device: { button: DeviceButton, panel: DevicePanel },
  music: { button: MusicButton, panel: MusicPanel },
  quota: { button: QuotaButton, panel: QuotaPanel },
}
