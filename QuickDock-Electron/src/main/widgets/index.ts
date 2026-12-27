import { app } from 'electron'
import { join } from 'node:path'
import { findLyrics, type Line } from './lyrics'
import { cpus, freemem, totalmem } from 'node:os'
import type { Prefs, WidgetData } from '../../shared/contracts'
import { fail, ok } from '../../shared/model'
import { limits } from './limits'
import { MediaBridge, openMusic } from './media'
import { WeatherChanges, currentAlerts } from './notifications'
import { forecast } from './weather'
function usage() {
  let idle = 0,
    total = 0
  for (const cpu of cpus()) {
    idle += cpu.times.idle
    total += Object.values(cpu.times).reduce((a, b) => a + b, 0)
  }
  return { idle, total }
}
export function widgets(send: (d: WidgetData) => void, notify: (s: string) => void) {
  const changes = new WeatherChanges()
  const bridge = new MediaBridge()
  let last = usage(),
    active = false,
    previous = '',
    weatherTime = 0,
    limitTime = 0,
    tick = 0
  let weatherJob: object | undefined
  let quotaJob = false,
    mediaJob = false
  const data: WidgetData = {}
  function publish(update: WidgetData) {
    Object.assign(data, update)
    if (active) send(data)
  }
  let prefs: Prefs
  let song = '',
    lines: Line[] = []
  let lookup: AbortController | undefined
  function playback(media: NonNullable<WidgetData['media']>) {
    if (!prefs.music) return
    const { source, title, artist, duration } = media
    const key = JSON.stringify([source, title, artist, duration, prefs.onlineLyrics])
    if (key !== song) {
      song = key
      lines = []
      lookup?.abort()
      if (title && duration && duration > 0) {
        const request = (lookup = new AbortController())
        void findLyrics(
          join(app.getPath('music'), 'Lyrics'),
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
    publish({ media: { ...media, sampledAt: Date.now(), lyrics: lines } })
  }
  async function sample() {
    if (!prefs) return
    const p = prefs,
      now = Date.now(),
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
    if (p.weather && (active || monitor) && !weatherJob && now >= weatherTime) {
      const job = (weatherJob = {})
      forecast(p)
        .then((weather) => {
          if (weatherJob !== job) return
          weatherTime = Date.now() + (weather.stale ? 60000 : p.interval * 60000)
          weather.alerts = currentAlerts(weather.alerts ?? [])
          const messages = changes.update(p, weather)
          if (messages.length) notify(messages.slice(0, 3).join('　·　'))
          publish({ weather, weatherError: undefined })
        })
        .catch(() => {
          if (weatherJob !== job) return
          weatherTime = Date.now() + 60000
          if (data.weather) data.weather.stale = true
          publish({ weatherError: '天气暂不可用，稍后重试' })
        })
        .finally(() => {
          if (weatherJob === job) weatherJob = undefined
        })
    }
    if (!active) return
    if (p.quota && !quotaJob && now >= limitTime) {
      quotaJob = true
      limits()
        .then((limits) => {
          limitTime = Date.now() + 120000
          publish({ limits })
        })
        .finally(() => (quotaJob = false))
    }
    if (p.device) {
      const next = usage()
      if (next.total > last.total)
        data.cpu = Math.round(100 * (1 - (next.idle - last.idle) / (next.total - last.total)))
      last = next
      data.mem = Math.round(100 * (1 - freemem() / totalmem()))
    }
    publish({})
    if (!mediaJob && (p.music || p.device)) {
      mediaJob = true
      try {
        if (p.music) playback(await bridge.run('status'))
        if (p.device && active && tick++ % 2 === 0) publish({ gpu: (await bridge.run('gpu')).gpu })
      } finally {
        mediaJob = false
      }
    }
  }
  const timer = setInterval(sample, 2500)
  return {
    visible(v: boolean) {
      active = v
      if (active) void sample()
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
    async media(action: unknown) {
      if (!active || !prefs.music) return fail('DENIED', '音乐面板未开启')
      if (action === 'open') return openMusic()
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
      clearInterval(timer)
      lookup?.abort()
      bridge.close()
    },
  }
}
