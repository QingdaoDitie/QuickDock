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
        if (p.music) publish({ media: await bridge.run('status') })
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
      prefs = p
      void sample()
    },
    async media(action: unknown) {
      if (!active || !prefs.music) return fail('DENIED', '音乐面板未开启')
      if (action === 'open') return openMusic()
      if (action !== 'next' && action !== 'prev' && action !== 'toggle')
        return fail('INVALID', '无效操作')
      const media = await bridge.run(action)
      publish({ media })
      return media.connected && media.accepted ? ok(null) : fail('LAUNCH', 'QQ 音乐尚未提供此播放控制')
    },
    dispose() {
      active = false
      weatherJob = undefined
      clearInterval(timer)
      bridge.close()
    },
  }
}
