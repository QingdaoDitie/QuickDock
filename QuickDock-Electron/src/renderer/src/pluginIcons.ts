import { Activity, ChartPie, Clock, CloudSun, Cpu, EighthNote, Globe, Info, Puzzle } from '@lucide/vue'
import type { Component } from 'vue'
import { pluginRegistry } from '../../shared/plugins'
import type { WidgetKind } from '../../shared/contracts'

const glyphs: Record<string, Component> = {
  activity: Activity, chart: ChartPie, clock: Clock, cloud: CloudSun, cpu: Cpu,
  globe: Globe, info: Info, music: EighthNote, puzzle: Puzzle,
}

export function pluginIcon(id: WidgetKind): Component {
  return glyphs[pluginRegistry[id]?.icon ?? 'puzzle'] ?? Puzzle
}
