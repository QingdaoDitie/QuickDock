import { app } from 'electron'
import { join } from 'node:path'
import { findLyrics, type Line } from './lyrics'
import { cpus, freemem, totalmem } from 'node:os'
import type { Prefs, Result, WidgetData, WidgetKind } from '../../shared/contracts'
import { fail, ok } from '../../shared/model'
import { limits } from './limits'
import { MediaBridge, openMusic } from './media'
import { WeatherChanges, currentAlerts } from './notifications'
import { forecast } from './weather'

type Media = NonNullable<WidgetData['media']>
type Forecast = NonNullable<WidgetData['weather']>
// Everything that touches the machine or the network is injectable, so the channel can be unit tested.
export type WidgetDeps = {
  bridge?: { run(action: string): Promise<Media & { gpu?: number | null; accepted?: boolean }>; close(): void }
  limits?: () => Promise<NonNullable<WidgetData['limits']>>
  forecast?: (p: Prefs) => Promise<Forecast>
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
  const changes = new WeatherChanges()
  const bridge = deps.bridge ?? new MediaBridge()
  const readUsage = deps.usage ?? usage
  const readMemory = deps.memory ?? (() => Math.round(100 * (1 - freemem() / totalmem())))
  const now = deps.now ?? Date.now
  const lyricsFolder = () => deps.musicFolder ?? join(app.getPath('music'), 'Lyrics')
  let last = readUsage(),
    active = false,
    previous = '',
    weatherTime = 0,
    limitTime = 0,
    tick = 0
  let weatherJob: object | undefined
  let quotaJob = false,
    mediaJob = false
  const data: WidgetData = {}
  // Identical payloads are dropped; a (re)shown Dock always receives the complete state first.
  let sent = '',
    force = true
  function publish(update: WidgetData) {
    Object.assign(data, update)
    if (!active) return
    const text = JSON.stringify(data)
    if (!force && text === sent) return
    force = false
    sent = text
    send(data)
  }
  let prefs: Prefs
  let song = '',
    lines: Line[] = []
  let lookup: AbortController | undefined
  function playback(media: Media) {
    if (!prefs.music) return
    const { source, title, artist, duration } = media
    const key = JSON.stringify([source, title, artist, duration, prefs.onlineLyrics])
    if (key !== song) {
      song = key
      lines = []
      lookup?.abort()
      if (title && duration && duration > 0) {
        const request = (lookup = new AbortController())
        void lookupLyrics(
          lyricsFolder(),
          title,
          artist || '',
          duration,
          prefs.onlineLyrics && !/^(Chrome|Edge|Firefox|brave|opera|vivaldi)$/i.test(source || ''),
          request.signal,
        )
          .then((result) => {
            if (request.signal.aborted || key !== song) return
            lines = result
            if (data.media) publish({ media: { ...data.media, lyrics: lines } })
          })
          .catch(() => {})
      }
    }
    publish({ media: { ...media, sampledAt: now(), lyrics: lines } })
  }
  const lookupLyrics = deps.lyrics ?? findLyrics
  async function refreshWeather(p: Prefs) {
    const job = (weatherJob = {})
    try {
      const weather = await (deps.forecast ?? forecast)(p)
      if (weatherJob !== job) return
      weatherTime = now() + (weather.stale ? 60000 : p.interval * 60000)
      weather.alerts = currentAlerts(weather.alerts ?? [])
      const messages = changes.update(p, weather)
      if (messages.length) notify(messages.slice(0, 3).join('　·　'))
      publish({ weather, weatherError: undefined })
    } catch {
      if (weatherJob !== job) return
      weatherTime = now() + 60000
      if (data.weather) data.weather.stale = true
      publish({ weatherError: '天气暂不可用，稍后重试' })
    } finally {
      if (weatherJob === job) weatherJob = undefined
    }
  }
  async function refreshLimits(p: Prefs) {
    quotaJob = true
    try {
      const rows = await (deps.limits ?? limits)()
      limitTime = now() + 120000
      publish({ limits: rows })
    } catch {
      limitTime = now() + 60000
    } finally {
      quotaJob = false
    }
  }
  function sampleDevice(p: Prefs) {
    if (!p.device) return
    const next = readUsage()
    if (next.total > last.total)
      data.cpu = Math.round(100 * (1 - (next.idle - last.idle) / (next.total - last.total)))
    last = next
    data.mem = readMemory()
  }
  async function sampleMedia(p: Prefs) {
    if (!mediaJob && (p.music || p.device)) {
      mediaJob = true
      try {
        if (p.music) playback(await bridge.run('status'))
        if (p.device && active && tick++ % 2 === 0) publish({ gpu: (await bridge.run('gpu')).gpu })
      } catch {
        // A lost bridge reports an error through its own response; ignore unexpected rejections.
      } finally {
        mediaJob = false
      }
    }
  }
  async function sample() {
    if (!prefs) return
    const p = prefs,
      time = now(),
      location = JSON.stringify([
        p.weather,
        p.weatherSource,
        p.locationKey,
        p.lat,
        p.lon,
        p.interval,
        p.weatherAlerts,
        p.rainChanges,
      ])
    if (previous !== location) {
      previous = location
      weatherTime = 0
      weatherJob = undefined
      delete data.weather
      delete data.weatherError
    }
    const monitor = p.rainChanges || (p.weatherSource === 'xiaomi' && p.weatherAlerts)
    if (p.weather && (active || monitor) && !weatherJob && time >= weatherTime) void refreshWeather(p)
    if (!active) return
    if (p.quota && !quotaJob && time >= limitTime) void refreshLimits(p)
    sampleDevice(p)
    publish({})
    await sampleMedia(p)
  }
  const timer = (deps.setTimer ?? setInterval)(() => void sample(), 2500) as NodeJS.Timeout
  return {
    visible(v: boolean) {
      active = v
      if (active) {
        force = true
        void sample()
      }
    },
    configure(p: Prefs) {
      if (!p.music || p.onlineLyrics !== prefs?.onlineLyrics) {
        lookup?.abort()
        song = ''
        delete data.media
      }
      prefs = p
      void sample()
    },
    // P13: one component refreshes without touching the others or the Dock window.
    async retry(kind: WidgetKind): Promise<Result<null>> {
      if (!active || !prefs) return fail('DENIED', '请先显示 Dock')
      if (!prefs[kind]) return fail('DENIED', '该组件未开启')
      if (kind === 'weather') {
        if (weatherJob) return fail('CONFLICT', '天气正在刷新')
        weatherTime = 0
        void refreshWeather(prefs)
      } else if (kind === 'quota') {
        if (quotaJob) return fail('CONFLICT', '额度正在刷新')
        void refreshLimits(prefs)
      } else if (kind === 'device') {
        if (mediaJob) return fail('CONFLICT', '设备状态正在刷新')
        sampleDevice(prefs)
        publish({})
      } else {
        if (mediaJob) return fail('CONFLICT', '媒体状态正在刷新')
        mediaJob = true
        try {
          playback(await bridge.run('status'))
        } catch {
          // Reported through the media payload on the next regular sample.
        } finally {
          mediaJob = false
        }
      }
      return ok(null)
    },
    async media(action: unknown) {
      if (!active || !prefs.music) return fail('DENIED', '音乐面板未开启')
      if (action === 'open') return openMusic(prefs)
      if (action && typeof action === 'object' && 'seekMs' in action && 'trackId' in action) {
        const m = data.media
        const ms = action.seekMs
        if (
          !m?.connected ||
          !m.canSeek ||
          !m.trackId ||
          m.trackId !== action.trackId ||
          typeof ms !== 'number' ||
          !Number.isSafeInteger(ms) ||
          ms < 0 ||
          ms > Math.ceil((m.duration || 0) * 1000)
        )
          return fail('INVALID', '曲目已切换或进度无效')
        const next = await bridge.run('seek:' + m.trackId + ':' + ms)
        playback(next)
        return next.connected && next.accepted
          ? ok(null)
          : fail(
              'LAUNCH',
              m.qqSeek ? '未识别到 QQ 音乐进度条，请打开播放器主窗口后重试' : '播放器未接受跳转',
            )
      }
      if (action !== 'next' && action !== 'prev' && action !== 'toggle' && action !== 'source')
        return fail('INVALID', '无效操作')
      const media = await bridge.run(action)
      playback(media)
      return media.connected && media.accepted ? ok(null) : fail('LAUNCH', '当前播放器未提供此播放控制')
    },
    dispose() {
      active = false
      weatherJob = undefined
      ;(deps.clearTimer ?? clearInterval)(timer)
      lookup?.abort()
      bridge.close()
    },
  }
}
