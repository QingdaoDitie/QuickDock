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
export function detail(p: Prefs, kind: string) {
  const ms = (n: number) => n + ' ms'
  switch (kind) {
    case 'density':
      return `主栏 ${p.size} px · 工具 ${p.toolsSize} px · 间距 ${p.gap} px`
    case 'opacity':
      return `不透明度 ${Number((p.opacity * 100).toFixed(2))}%`
    case 'area':
      return `宽度 ${p.hotWidth}% · 高度 ${p.edge} px`
    case 'delay':
      return ms(p.delay)
    case 'animation':
      return p.showMs === p.hideMs && p.expandMs === p.collapseMs
        ? `主栏 ${ms(p.showMs)} · 面板 ${ms(p.expandMs)}`
        : `显示 / 隐藏 ${p.showMs} / ${ms(p.hideMs)} · 展开 / 收起 ${p.expandMs} / ${ms(p.collapseMs)}`
    case 'startup':
      return p.previewMs / 1000 + ' 秒'
    case 'refresh':
      return p.interval + ' 分钟'
    default:
      return ''
  }
}
// Keep the saved values selectable after switching pages. Match each dimension
// relative to its preset range, so milliseconds and pixels don't bias the result.
export function levels(kind: string, saved: Prefs) {
  const preset = presets[kind]
  const options = preset.options.slice()
  let original = selected(saved, preset)
  if (original < 0) {
    const keys = Object.keys(options[0][1]) as (keyof Prefs)[]
    const old = Object.fromEntries(keys.map((k) => [k, saved[k]]))
    let distance = Infinity
    options.forEach(([label, v], i) => {
      if (label === '关闭') return
      const d = keys.reduce((sum, k) => {
        const values = options.map(([, x]) => Number(x[k]))
        const range = Math.max(...values) - Math.min(...values) || 1
        return sum + ((Number(saved[k]) - Number(v[k])) / range) ** 2
      }, 0)
      if (d < distance) {
        distance = d
        original = i
      }
    })
    options[original] = [kind === 'refresh' ? detail(saved, kind) : options[original][0], old]
  }
  return { ...preset, options, original }
}
