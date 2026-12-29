import type { Prefs, Result, WidgetKind } from '../../../shared/contracts'
import { fail, ok } from '../../../shared/model'
import type { Line } from '../lyrics'
import { openMusic } from '../media'
import type { PluginHost, WidgetPlugin } from '../plugin'

type Media = NonNullable<import('../../../shared/contracts').WidgetData['media']>

export class MusicPlugin implements WidgetPlugin {
  readonly kind: WidgetKind = 'music'
  private prefs?: Prefs
  private active = false
  private timer?: unknown
  private song = ''
  private lines: Line[] = []
  private lookup?: AbortController
  private statusJob = false
  private epoch = 0
  private leased = false
  private disposed = false

  constructor(private host: PluginHost) {}

  private syncTimer() {
    const want = !this.disposed && !!this.prefs?.music && this.active
    if (!want && this.timer !== undefined) {
      this.host.deps.clearTimer(this.timer)
      this.timer = undefined
    } else if (want && this.timer === undefined) {
      this.timer = this.host.deps.setTimer(() => {
        this.timer = undefined
        this.sample()
        this.syncTimer()
      }, 2500)
    }
    const lease = want
    if (lease !== this.leased) {
      this.leased = lease
      this.host.bridgeLease(this.kind, lease)
    }
  }

  private invalidate() {
    this.epoch++
    this.lookup?.abort()
    this.lookup = undefined
    this.statusJob = false
    this.song = ''
    this.lines = []
  }

  configure(prefs: Prefs) {
    if (this.disposed) return
    const prev = this.prefs
    this.prefs = prefs
    if (!prefs.music || prefs.onlineLyrics !== prev?.onlineLyrics || prev?.music !== prefs.music) {
      this.invalidate()
      if (!prefs.music || prefs.onlineLyrics !== prev?.onlineLyrics) this.host.clear(['media'])
    }
    this.syncTimer()
    if (prefs.music && this.active && (prev?.music !== true || prefs.onlineLyrics !== prev.onlineLyrics))
      this.sample()
  }

  setActive(active: boolean) {
    if (this.disposed || active === this.active) return
    this.active = active
    if (!active) this.invalidate()
    this.syncTimer()
    if (active) this.sample()
  }

  private sample() {
    if (this.disposed || !this.prefs?.music || !this.active || this.statusJob) return
    const epoch = this.epoch
    this.statusJob = true
    void this.host.deps.bridge
      .run('status')
      .then((media) => {
        if (this.current(epoch)) this.playback(media)
      })
      .catch(() => {})
      .finally(() => {
        if (this.epoch === epoch) this.statusJob = false
      })
  }

  private current(epoch: number) {
    return !this.disposed && this.epoch === epoch && this.active && !!this.prefs?.music
  }

  private playback(media: Media) {
    if (this.disposed || !this.active || !this.prefs?.music) return
    const prefs = this.prefs
    const { source, title, artist, duration } = media
    const key = JSON.stringify([source, title, artist, duration, prefs.onlineLyrics])
    if (key !== this.song) {
      this.song = key
      this.lines = []
      this.lookup?.abort()
      if (title && duration && duration > 0) {
        const request = (this.lookup = new AbortController())
        const epoch = this.epoch
        void this.host.deps
          .lyrics(
            this.host.deps.musicFolder(),
            title,
            artist || '',
            duration,
            prefs.onlineLyrics && !/^(Chrome|Edge|Firefox|brave|opera|vivaldi)$/i.test(source || ''),
            request.signal,
          )
          .then((result) => {
            if (request.signal.aborted || !this.current(epoch) || key !== this.song)
              return
            this.lines = result
            const current = this.host.getData().media
            if (current) this.host.publish({ media: { ...current, lyrics: this.lines } })
          })
          .catch(() => {})
      }
    }
    this.host.publish({ media: { ...media, sampledAt: this.host.deps.now(), lyrics: this.lines } })
  }

  async retry(): Promise<Result<null>> {
    if (this.disposed || !this.prefs?.music || !this.active)
      return fail('DENIED', this.active ? '该组件未开启' : '请先显示 Dock')
    if (this.statusJob) return fail('CONFLICT', '媒体状态正在刷新')
    const epoch = this.epoch
    this.statusJob = true
    try {
      const media = await this.host.deps.bridge.run('status')
      if (this.current(epoch)) this.playback(media)
    } catch {
      // Reported through the media payload on the next regular sample.
    } finally {
      if (this.epoch === epoch) this.statusJob = false
    }
    return ok(null)
  }

  async control(action: unknown): Promise<Result<null>> {
    if (this.disposed || !this.active || !this.prefs?.music)
      return fail('DENIED', '音乐面板未开启')
    if (action === 'open') return openMusic(this.prefs)
    const epoch = this.epoch
    if (action && typeof action === 'object' && 'seekMs' in action && 'trackId' in action) {
      const m = this.host.getData().media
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
      const next = await this.host.deps.bridge.run('seek:' + m.trackId + ':' + ms)
      if (this.current(epoch)) this.playback(next)
      return next.connected && next.accepted
        ? ok(null)
        : fail(
            'LAUNCH',
            m.qqSeek ? '未识别到 QQ 音乐进度条，请打开播放器主窗口后重试' : '播放器未接受跳转',
          )
    }
    if (action !== 'next' && action !== 'prev' && action !== 'toggle' && action !== 'source')
      return fail('INVALID', '无效操作')
    const media = await this.host.deps.bridge.run(action)
    if (this.current(epoch)) this.playback(media)
    return media.connected && media.accepted ? ok(null) : fail('LAUNCH', '当前播放器未提供此播放控制')
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.active = false
    this.syncTimer()
    this.invalidate()
  }
}
