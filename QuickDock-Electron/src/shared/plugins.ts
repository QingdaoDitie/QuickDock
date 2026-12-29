import type { Prefs, WidgetKind } from './contracts'

export type PluginSide = 'left' | 'right'

type KeysOfType<T> = { [K in keyof Prefs]: Prefs[K] extends T ? K : never }[keyof Prefs]
type SelectField = {
  [K in KeysOfType<string>]: {
    kind: 'select'
    key: K
    default: Prefs[K]
    options: readonly { value: Prefs[K]; label: string }[]
  }
}[KeysOfType<string>]
export type PluginPreferenceField = { label: string; hint?: string } & (
  | { kind: 'switch'; key: KeysOfType<boolean>; default: boolean }
  | { kind: 'number'; key: KeysOfType<number>; default: number; min: number; max: number; unit?: string }
  | SelectField
)

export type PluginDescriptor = {
  label: string
  width: number
  compactWidth: number
  hint?: string
  // Flat legacy boolean on Prefs; kept so existing snapshots, IPC and migrations stay compatible.
  enabledKey: WidgetKind
  preferences: readonly PluginPreferenceField[]
}

// Registration order is also the initial order for a new profile.
export const pluginRegistry: Record<WidgetKind, PluginDescriptor> = {
  weather: {
    label: '天气预报',
    width: 100,
    compactWidth: 50,
    hint: '城市、天气接口与气象预警在「天气」设置页配置',
    enabledKey: 'weather',
    preferences: [
      {
        key: 'interval',
        label: '天气刷新间隔',
        kind: 'number',
        default: 30,
        min: 5,
        max: 180,
        unit: '分钟',
      },
      {
        key: 'rainChanges',
        label: '降雨变化提醒',
        kind: 'switch',
        default: true,
        hint: '开启后即使 Dock 隐藏也会后台检查降雨变化',
      },
    ],
  },
  device: {
    label: '设备状态',
    width: 100,
    compactWidth: 64,
    hint: '显示 CPU 与内存占用，可单独关闭 GPU 监控',
    enabledKey: 'device',
    preferences: [
      {
        key: 'deviceGpu',
        label: '监控 GPU 占用',
        kind: 'switch',
        default: true,
        hint: '关闭后不再通过媒体桥读取显卡占用，可减少后台调用',
      },
    ],
  },
  music: {
    label: '系统媒体',
    width: 46,
    compactWidth: 46,
    hint: '控制正在播放的音乐并显示同步歌词',
    enabledKey: 'music',
    preferences: [
      {
        key: 'onlineLyrics',
        label: '在线同步歌词',
        kind: 'switch',
        default: false,
        hint: '缺少本地歌词时向 LRCLIB 查询',
      },
    ],
  },
  quota: {
    label: 'AI 额度',
    width: 88,
    compactWidth: 64,
    hint: '读取本机 Codex / Claude 登录状态与剩余额度',
    enabledKey: 'quota',
    preferences: [
      {
        key: 'quotaProvider',
        label: '额度来源',
        kind: 'select',
        default: 'auto',
        options: [
          { value: 'auto', label: '自动（优先 Codex）' },
          { value: 'Codex', label: '仅 Codex' },
          { value: 'Claude', label: '仅 Claude' },
        ],
      },
      {
        key: 'quotaInterval',
        label: '刷新间隔',
        kind: 'number',
        default: 2,
        min: 1,
        max: 30,
        unit: '分钟',
      },
    ],
  },
}

export const pluginKinds: readonly WidgetKind[] = Object.keys(pluginRegistry) as WidgetKind[]

// Complete permutation with saved items first, unknowns dropped and duplicates removed.
export function pluginOrder(value: unknown): string {
  const parts = typeof value === 'string' ? value.toLowerCase().split(',') : []
  const saved = [...new Set(parts.map((p) => p.trim()))].filter((p): p is WidgetKind =>
    pluginKinds.includes(p as WidgetKind),
  )
  return [...saved, ...pluginKinds.filter((k) => !saved.includes(k))].join(',')
}

// Canonical comma-separated right-side IDs, ordered to match the global plugin order.
export function normalizeWidgetRight(value: unknown, order?: unknown): string {
  const parts = typeof value === 'string' ? value.toLowerCase().split(',') : []
  const chosen = new Set(
    parts.map((p) => p.trim()).filter((p): p is WidgetKind => pluginKinds.includes(p as WidgetKind)),
  )
  return pluginOrder(order)
    .split(',')
    .filter((k) => chosen.has(k as WidgetKind))
    .join(',')
}

// Both sides include disabled plugins so layout can be arranged before enabling.
export function pluginsOnSide(p: Prefs, side: PluginSide): WidgetKind[] {
  const rightText = normalizeWidgetRight(p.widgetRight, p.widgetOrder)
  const right = new Set<string>(rightText ? rightText.split(',') : [])
  return pluginOrder(p.widgetOrder)
    .split(',')
    .filter((k) => (side === 'right' ? right.has(k) : !right.has(k))) as WidgetKind[]
}

// Mutates p.widgetOrder and p.widgetRight in place. Omit before to append to that side's end.
// Untouched plugins keep their relative positions in the global widgetOrder.
export function movePlugin(p: Prefs, id: WidgetKind, side: PluginSide, before?: WidgetKind): void {
  if (!pluginKinds.includes(id)) return
  const currentRight = new Set(pluginsOnSide(p, 'right'))
  if (side === 'right') currentRight.add(id)
  else currentRight.delete(id)
  const order = pluginOrder(p.widgetOrder)
    .split(',')
    .filter((k) => k !== id)
  const onTarget = (k: string) => (side === 'right' ? currentRight.has(k as WidgetKind) : !currentRight.has(k as WidgetKind))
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
  p.widgetRight = order.filter((k) => currentRight.has(k as WidgetKind)).join(',')
}
