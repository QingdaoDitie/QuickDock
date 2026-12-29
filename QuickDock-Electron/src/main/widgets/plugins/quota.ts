import type { Prefs, Result, WidgetData, WidgetKind } from '../../../shared/contracts'
import { fail, ok } from '../../../shared/model'
import type { PluginHost, WidgetPlugin } from '../plugin'

type Rows = NonNullable<WidgetData['limits']>
type Provider = NonNullable<Prefs['quotaProvider']>

export class QuotaPlugin implements WidgetPlugin {
  readonly kind: WidgetKind = 'quota'
  private prefs?: Prefs
  private active = false
  private timer?: unknown
  private timerDue?: number
  private limitTime = 0
  private job = 0
  private seq = 0
  private controller?: AbortController
  private epoch = 0
  private disposed = false

  constructor(private host: PluginHost) {}

  private provider(p?: Prefs): Provider {
    const value = p?.quotaProvider
    return value === 'Codex' || value === 'Claude' ? value : 'auto'
  }

  private intervalMs(p: Prefs) {
    const minutes = p.quotaInterval
    const valid = typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0 ? minutes : 2
    return Math.min(30, Math.max(1, valid)) * 60000
  }

  private select(rows: Rows, provider: Provider): Rows {
    // The compact tile prefers Codex. Keep both providers available in the expanded panel.
    return provider === 'auto' ? rows : rows.filter((r) => r.provider === provider)
  }

  private syncTimer() {
    const want = !this.disposed && !!this.prefs?.quota && this.active && !this.job
    if (!want) {
      this.cancelTimer()
      return
    }
    if (this.timer !== undefined && this.timerDue === this.limitTime) return
    this.cancelTimer()
    const now = this.host.deps.now()
    this.timerDue = this.limitTime
    this.timer = this.host.deps.setTimer(() => {
      this.timer = undefined
      this.timerDue = undefined
      this.sample()
    }, Math.max(this.limitTime, now) - now)
  }

  private cancelTimer() {
    if (this.timer !== undefined) this.host.deps.clearTimer(this.timer)
    this.timer = undefined
    this.timerDue = undefined
  }

  private invalidate() {
    this.epoch++
    this.job = 0
    this.controller?.abort()
    this.controller = undefined
  }

  configure(prefs: Prefs) {
    if (this.disposed) return
    const prev = this.prefs
    this.prefs = prefs
    let restart = prev?.quota !== true
    if (!prefs.quota || prev?.quota !== prefs.quota) {
      this.invalidate()
      this.limitTime = 0
      if (!prefs.quota) this.host.clear(['limits'])
    } else if (this.provider(prefs) !== this.provider(prev)) {
      restart = true
      this.invalidate()
      this.limitTime = 0
      this.host.clear(['limits'])
    }
    if (prefs.quotaInterval !== prev?.quotaInterval && prefs.quota) {
      // Keep an already scheduled refresh if a sample is cached and still fresh; never delay past due.
      this.limitTime = Math.min(this.limitTime, this.host.deps.now() + this.intervalMs(prefs))
    }
    this.syncTimer()
    if (prefs.quota && this.active && restart) this.sample()
  }

  setActive(active: boolean) {
    if (this.disposed || active === this.active) return
    this.active = active
    if (!active) {
      this.cancelTimer()
      this.invalidate()
    }
    this.syncTimer()
    if (active) this.sample()
  }

  private sample() {
    const p = this.prefs
    if (this.disposed || !p?.quota || !this.active || this.job) return
    if (this.host.deps.now() < this.limitTime) {
      this.syncTimer()
      return
    }
    void this.refresh()
  }

  private async refresh() {
    this.cancelTimer()
    const seq = ++this.seq
    this.job = seq
    const epoch = this.epoch
    const provider = this.provider(this.prefs)
    const controller = (this.controller = new AbortController())
    const current = () =>
      !this.disposed &&
      this.epoch === epoch &&
      this.job === seq &&
      this.active &&
      !!this.prefs?.quota &&
      !controller.signal.aborted
    try {
      const rows = await this.host.deps.limits(controller.signal, provider)
      if (!current()) return
      this.limitTime = this.host.deps.now() + this.intervalMs(this.prefs!)
      this.host.publish({ limits: this.select(rows, provider) })
    } catch {
      if (current()) this.limitTime = this.host.deps.now() + 60000
    } finally {
      if (this.job === seq) {
        this.job = 0
        this.controller = undefined
        this.syncTimer()
      }
    }
  }

  async retry(): Promise<Result<null>> {
    if (this.disposed || !this.prefs?.quota || !this.active)
      return fail('DENIED', this.active ? '该组件未开启' : '请先显示 Dock')
    if (this.job) return fail('CONFLICT', '额度正在刷新')
    void this.refresh()
    return ok(null)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.active = false
    this.cancelTimer()
    this.invalidate()
  }
}
