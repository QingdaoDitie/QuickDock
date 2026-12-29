import { app } from 'electron'
import { join } from 'node:path'
import { cpus, freemem, totalmem } from 'node:os'
import type { Prefs, Result, WidgetData, WidgetKind } from '../../shared/contracts'
import { fail } from '../../shared/model'
import { limits } from './limits'
import { findLyrics } from './lyrics'
import { MediaBridge } from './media'
import { forecast } from './weather'
import type { Bridge, PluginDeps, PluginHost, WidgetPlugin } from './plugin'
import { WeatherPlugin } from './plugins/weather'
import { DevicePlugin } from './plugins/device'
import { MusicPlugin } from './plugins/music'
import { QuotaPlugin } from './plugins/quota'
import { activePluginManifests } from '../../shared/plugins'
import { Extension } from './extension'

export type { WidgetPlugin } from './plugin'

// Everything that touches the machine or the network is injectable, so the channel can be unit tested.
export type WidgetDeps = {
  bridge?: Bridge
  limits?: (
    signal?: AbortSignal,
    provider?: NonNullable<Prefs['quotaProvider']>,
  ) => Promise<NonNullable<WidgetData['limits']>>
  forecast?: (p: Prefs, signal?: AbortSignal) => Promise<NonNullable<WidgetData['weather']>>
  lyrics?: typeof findLyrics
  usage?: () => { idle: number; total: number }
  memory?: () => number
  musicFolder?: string
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}
function usage() {
  let idle = 0,
    total = 0
  for (const cpu of cpus()) {
    idle += cpu.times.idle
    total += Object.values(cpu.times).reduce((a, b) => a + b, 0)
  }
  return { idle, total }
}

export function widgets(
  send: (d: WidgetData) => void,
  notify: (s: string) => void,
  deps: WidgetDeps = {},
) {
  const bridge: Bridge = deps.bridge ?? new MediaBridge()
  let active = false,
    disposed = false,
    bridgeClosed = false
  let prefs: Prefs | undefined
  const data: WidgetData = {}
  // Identical payloads are dropped; a (re)shown Dock always receives the complete state first.
  let sent = '',
    force = true
  function publish(update: WidgetData) {
    Object.assign(data, update)
    if (!active || disposed) return
    const text = JSON.stringify(data)
    if (!force && text === sent) return
    force = false
    sent = text
    send({ ...data })
  }

  function closeBridge() {
    if (bridgeClosed) return
    bridgeClosed = true
    bridge.close()
  }

  const leases = new Set<WidgetKind>()
  const pluginDeps: PluginDeps = {
    bridge,
    limits: deps.limits ?? limits,
    forecast: deps.forecast ?? forecast,
    lyrics: deps.lyrics ?? findLyrics,
    usage: deps.usage ?? usage,
    memory: deps.memory ?? (() => Math.round(100 * (1 - freemem() / totalmem()))),
    musicFolder: () => deps.musicFolder ?? join(app.getPath('music'), 'Lyrics'),
    now: deps.now ?? Date.now,
    setTimer: deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms)),
    clearTimer: deps.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout)),
  }
  const host: PluginHost = {
    deps: pluginDeps,
    getData: () => data,
    publish,
    clear(keys) {
      let changed = false
      for (const key of keys)
        if (key in data) {
          delete data[key]
          changed = true
        }
      if (changed) publish({})
    },
    notify(message) {
      if (!disposed) notify(message)
    },
    bridgeLease(owner, used) {
      if (used && !disposed) leases.add(owner)
      else leases.delete(owner)
      if (leases.size) bridgeClosed = false
      else closeBridge()
    },
  }

  const factories = { weather: WeatherPlugin, device: DevicePlugin, music: MusicPlugin, quota: QuotaPlugin }
  const plugins = new Map<string, WidgetPlugin>()
  for (const manifest of activePluginManifests()) {
    const Factory = factories[manifest.id as keyof typeof factories]
    if (manifest.engine === 'declarative') plugins.set(manifest.id, new Extension(host, manifest))
    else if (Factory) plugins.set(manifest.id, new Factory(host))
  }
  const list = [...plugins.values()]
  const music = plugins.get('music')

  function dispose() {
    if (disposed) return
    active = false
    disposed = true
    for (const plugin of list) plugin.dispose()
    leases.clear()
    closeBridge()
  }

  return {
    visible(v: boolean) {
      if (disposed) return
      active = v
      if (!v) {
        for (const plugin of list) plugin.setActive(false)
        return
      }
      force = true
      for (const plugin of list) plugin.setActive(true)
      const text = JSON.stringify(data)
      if (force || text !== sent) {
        force = false
        sent = text
        send({ ...data })
      }
    },
    configure(p: Prefs) {
      if (disposed) return
      prefs = p
      for (const plugin of list) plugin.configure(p)
    },
    // P13: one component refreshes without touching the others or the Dock window.
    async retry(kind: WidgetKind): Promise<Result<null>> {
      if (disposed || !active || !prefs) return fail('DENIED', '请先显示 Dock')
      const plugin = plugins.get(kind)
      if (!plugin || !prefs[kind]) return fail('DENIED', '该组件未开启')
      return plugin.retry()
    },
    async media(action: unknown) {
      if (disposed || !active || !prefs?.music || !(music instanceof MusicPlugin)) return fail('DENIED', '音乐面板未开启')
      return music.control(action)
    },
    dispose,
  }
}
