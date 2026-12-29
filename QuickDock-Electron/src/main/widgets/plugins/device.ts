import type { Prefs, Result, WidgetKind } from '../../../shared/contracts'
import { fail, ok } from '../../../shared/model'
import type { PluginHost, WidgetPlugin } from '../plugin'

export class DevicePlugin implements WidgetPlugin {
  readonly kind: WidgetKind = 'device'
  private prefs?: Prefs
  private active = false
  private timer?: unknown
  private last?: { idle: number; total: number }
  private cpu?: number
  private tickCount = 0
  private gpuJob = false
  private gpuSeq = 0
  private epoch = 0
  private leased = false
  private disposed = false

  constructor(private host: PluginHost) {}

  private gpuEnabled(p: Prefs) {
    return p.deviceGpu !== false
  }

  private syncTimer() {
    const want = !this.disposed && !!this.prefs?.device && this.active
    if (!want) {
      if (this.timer !== undefined) this.host.deps.clearTimer(this.timer)
      this.timer = undefined
    } else if (this.timer === undefined) {
      this.timer = this.host.deps.setTimer(() => {
        this.timer = undefined
        if (this.disposed || !this.prefs?.device || !this.active) return
        this.sample()
        this.syncTimer()
      }, 2500)
    }
    const lease = want && this.gpuEnabled(this.prefs!)
    if (lease !== this.leased) {
      this.leased = lease
      this.host.bridgeLease(this.kind, lease)
    }
  }

  private resetBaseline() {
    this.last = undefined
  }

  private invalidate() {
    this.epoch++
    this.gpuSeq++
    this.gpuJob = false
  }

  configure(prefs: Prefs) {
    if (this.disposed) return
    const prev = this.prefs
    this.prefs = prefs
    if (!prefs.device || prev?.device !== prefs.device) {
      this.invalidate()
      this.resetBaseline()
      this.cpu = undefined
      this.tickCount = 0
      this.host.clear(['cpu', 'mem', 'gpu'])
    } else if (!this.gpuEnabled(prefs) && this.gpuEnabled(prev ?? prefs)) {
      this.invalidate()
      this.host.clear(['gpu'])
    }
    this.syncTimer()
    if (!prefs.device || !this.active) return
    if (prev?.device !== true) this.sample()
    else if (this.gpuEnabled(prefs) && !this.gpuEnabled(prev ?? prefs) && !this.gpuJob)
      void this.sampleGpu(this.epoch)
  }

  setActive(active: boolean) {
    if (this.disposed || active === this.active) return
    this.active = active
    this.invalidate()
    this.resetBaseline()
    if (!active) this.cpu = undefined
    this.syncTimer()
    if (active) this.sample()
  }

  private readNumbers() {
    const next = this.host.deps.usage()
    const prev = this.last
    this.last = next
    if (prev && next.total > prev.total)
      this.cpu = Math.round(100 * (1 - (next.idle - prev.idle) / (next.total - prev.total)))
    const update: { cpu?: number; mem: number } = { mem: this.host.deps.memory() }
    if (this.cpu !== undefined) update.cpu = this.cpu
    return update
  }

  private sample() {
    if (this.disposed || !this.prefs?.device || !this.active) return
    this.host.publish(this.readNumbers())
    const slot = this.tickCount++
    if (this.gpuEnabled(this.prefs) && slot % 2 === 0 && !this.gpuJob) void this.sampleGpu(this.epoch)
  }

  private async sampleGpu(epoch: number) {
    if (!this.prefs || !this.gpuEnabled(this.prefs)) return
    const seq = ++this.gpuSeq
    this.gpuJob = true
    try {
      const result = await this.host.deps.bridge.run('gpu')
      if (
        this.disposed ||
        this.epoch !== epoch ||
        this.gpuSeq !== seq ||
        !this.active ||
        !this.prefs?.device ||
        !this.gpuEnabled(this.prefs)
      )
        return
      this.host.publish({ gpu: result.gpu })
    } catch {
      // A lost bridge reports an error through its own response; ignore unexpected rejections.
    } finally {
      if (this.gpuSeq === seq) this.gpuJob = false
    }
  }

  async retry(): Promise<Result<null>> {
    if (this.disposed || !this.prefs?.device || !this.active)
      return fail('DENIED', this.active ? '该组件未开启' : '请先显示 Dock')
    if (this.gpuJob) return fail('CONFLICT', '设备状态正在刷新')
    this.host.publish(this.readNumbers())
    return ok(null)
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.active = false
    this.syncTimer()
    this.invalidate()
    this.resetBaseline()
  }
}
