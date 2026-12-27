import type { Prefs } from '../../../shared/contracts'
export type Option = [string, Partial<Prefs>]
export type Preset = { label: string; options: Option[] }
const speed = (dock: number, tools: number) => ({
  showMs: dock,
  hideMs: dock,
  expandMs: tools,
  collapseMs: tools,
})
export const presets: Record<string, Preset> = {
  density: {
    label: '图标布局',
    options: [
      ['紧凑', { size: 26, toolsSize: 22, gap: 3 }],
      ['标准', { size: 32, toolsSize: 24, gap: 5 }],
      ['宽松', { size: 40, toolsSize: 32, gap: 9 }],
    ],
  },
  opacity: {
    label: '背景质感',
    options: [
      ['通透', { opacity: 0.76 }],
      ['微透', { opacity: 0.9 }],
      ['纯色', { opacity: 1 }],
    ],
  },
  area: {
    label: '顶部感应区',
    options: [
      ['窄', { hotWidth: 15, edge: 2 }],
      ['标准', { hotWidth: 30, edge: 4 }],
      ['宽', { hotWidth: 60, edge: 6 }],
    ],
  },
  delay: {
    label: '悬停唤出',
    options: [
      ['灵敏', { delay: 100 }],
      ['短停', { delay: 200 }],
      ['长停', { delay: 500 }],
    ],
  },
  animation: {
    label: '动画速度',
    options: [
      ['关闭', speed(0, 0)],
      ['快速', speed(100, 90)],
      ['标准', speed(180, 160)],
      ['舒缓', speed(320, 280)],
    ],
  },
  startup: {
    label: '启动预览',
    options: [
      ['关闭', { previewMs: 0 }],
      ['短暂', { previewMs: 1800 }],
      ['较长', { previewMs: 4500 }],
    ],
  },
  refresh: {
    label: '刷新间隔',
    options: [
      ['15 分钟', { interval: 15 }],
      ['30 分钟', { interval: 30 }],
      ['1 小时', { interval: 60 }],
    ],
  },
  source: {
    label: '天气接口',
    options: [
      ['Open-Meteo', { weatherSource: 'openmeteo' }],
      ['小米天气', { weatherSource: 'xiaomi' }],
    ],
  },
  screen: {
    label: '显示位置',
    options: [
      ['主屏幕', { screen: 'primary' }],
      ['跟随鼠标', { screen: 'cursor' }],
    ],
  },
}
export function selected(p: Prefs, preset: Preset) {
  return preset.options.findIndex(([, values]) =>
    Object.entries(values).every(([key, value]) => p[key as keyof Prefs] === value),
  )
}
