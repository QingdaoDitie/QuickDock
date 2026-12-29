import type { Prefs, Result, WidgetData, WidgetKind } from '../../../shared/contracts'
import { ok } from '../../../shared/model'
import { WeatherChanges, currentAlerts } from '../notifications'
import type { PluginHost, WidgetPlugin } from '../plugin'

type Forecast = NonNullable<WidgetData['weather']>
const siteKey = (p: Prefs) =>
  JSON.stringify([
    p.weather,
    p.weatherSource,
    p.locationKey,
    p.lat,
    p.lon,
    p.interval,
    p.weatherAlerts,
    p.rainChanges,
  ])

export class WeatherPlugin implements WidgetPlugin {
  readonly kind: WidgetKind = 'weather'
  private changes = new WeatherChanges()
  private prefs?: Prefs
  private active = false
  private timer?: unknown
  private timerDue?: number
  private site = ''
  private weatherTime = 0
  private job?: object
  private controller?: AbortController
  private epoch = 0
  private disposed = false

  constructor(private host: PluginHost) {}

  private monitor(p: Prefs) {
    return p.rainChanges || (p.weatherSource === 'xiaomi' && p.weatherAlerts)
  }

  private syncTimer() {
    const p = this.prefs
    const want = !this.disposed && !!p?.weather && (this.active || this.monitor(p)) && !this.job
    if (!want) {
      this.cancelTimer()
      return
    }
    if (this.timer !== undefined && this.timerDue === this.weatherTime) return
    this.cancelTimer()
    const now = this.host.deps.now()
    this.timerDue = this.weatherTime
    this.timer = this.host.deps.setTimer(() => {
      this.timer = undefined
      this.timerDue = undefined
      this.sample()
    }, Math.max(this.weatherTime, now) - now)
  }

  private cancelTimer() {
    if (this.timer !== undefined) this.host.deps.clearTimer(this.timer)
    this.timer = undefined
    this.timerDue = undefined
  }

  private invalidate(clearData: boolean) {
    this.epoch++
    this.controller?.abort()
    this.controller = undefined
    this.job = undefined
    if (clearData) this.host.clear(['weather', 'weatherError'])
  }

  configure(prefs: Prefs) {
    if (this.disposed) return
    const prev = this.prefs
    const site = siteKey(prefs)
    const changed = site !== this.site
    this.prefs = prefs
    if (changed || (!prefs.weather && !!prev?.weather)) {
      this.site = site
      this.weatherTime = 0
      this.invalidate(!prefs.weather || changed)
    }
    this.syncTimer()
    if (prefs.weather && (changed || !prev?.weather) && (this.active || this.monitor(prefs)))
      this.sample()
  }

  setActive(active: boolean) {
    if (this.disposed || active === this.active) return
    this.active = active
    if (!active) {
      this.cancelTimer()
      if (!this.prefs || !this.monitor(this.prefs)) this.invalidate(false)
    }
    this.syncTimer()
    if (active) this.sample()
  }

  private sample() {
    const p = this.prefs
    if (this.disposed || !p?.weather || this.job) return
    if (!(this.active || this.monitor(p))) return
    if (this.host.deps.now() < this.weatherTime) {
      this.syncTimer()
      return
    }
    void this.refresh()
  }

  private async refresh() {
    this.cancelTimer()
    const prefs = this.prefs!
    const job = (this.job = {})
    const epoch = this.epoch
    const controller = (this.controller = new AbortController())
    const current = () =>
      !this.disposed && this.epoch === epoch && this.job === job && !controller.signal.aborted && !!this.prefs?.weather
    try {
      const weather: Forecast = await this.host.deps.forecast(prefs, controller.signal)
      if (!current()) return
      this.weatherTime = this.host.deps.now() + (weather.stale ? 60000 : this.prefs!.interval * 60000)
      weather.alerts = currentAlerts(weather.alerts ?? [])
      const messages = this.changes.update(this.prefs!, weather)
      if (!current()) return
      if (messages.length) this.host.notify(messages.slice(0, 3).join('　·　'))
      this.host.publish({ weather, weatherError: undefined })
    } catch {
      if (!current()) return
      this.weatherTime = this.host.deps.now() + 60000
      const cached = this.host.getData().weather
      this.host.publish({
        ...(cached ? { weather: { ...cached, stale: true } } : {}),
        weatherError: '天气暂不可用，稍后重试',
      })
    } finally {
      if (this.job === job) {
        this.job = undefined
        this.controller = undefined
        this.syncTimer()
      }
    }
  }

  async retry(): Promise<Result<null>> {
    if (this.disposed || !this.prefs?.weather) return { ok: false, code: 'DENIED', message: '该组件未开启' }
    if (this.job) return { ok: false, code: 'CONFLICT', message: '天气正在刷新' }
    void this.refresh()
    return ok(null)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.active = false
    this.cancelTimer()
    this.invalidate(false)
  }
}
