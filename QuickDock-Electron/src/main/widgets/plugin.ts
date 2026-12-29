import type { Prefs, Result, WidgetData, WidgetKind } from '../../shared/contracts'
import type { findLyrics } from './lyrics'

export type MediaPayload = NonNullable<WidgetData['media']>
export type Bridge = {
  run(action: string): Promise<MediaPayload & { gpu?: number | null; accepted?: boolean }>
  close(): void
}

export type PluginDeps = {
  bridge: Bridge
  limits: (
    signal?: AbortSignal,
    provider?: NonNullable<Prefs['quotaProvider']>,
  ) => Promise<NonNullable<WidgetData['limits']>>
  forecast: (p: Prefs, signal?: AbortSignal) => Promise<NonNullable<WidgetData['weather']>>
  lyrics: typeof findLyrics
  usage: () => { idle: number; total: number }
  memory: () => number
  musicFolder: () => string
  now: () => number
  setTimer: (fn: () => void, ms: number) => unknown
  clearTimer: (handle: unknown) => void
}

// Shared services owned by the host. Plugins only touch host state through these guards.
export type PluginHost = {
  deps: PluginDeps
  getData(): WidgetData
  publish(update: WidgetData): void
  clear(keys: (keyof WidgetData)[]): void
  notify(message: string): void
  bridgeLease(owner: WidgetKind, used: boolean): void
}

export interface WidgetPlugin {
  readonly kind: WidgetKind
  configure(prefs: Prefs): void
  setActive(active: boolean): void
  retry(): Promise<Result<null>>
  dispose(): void
}
