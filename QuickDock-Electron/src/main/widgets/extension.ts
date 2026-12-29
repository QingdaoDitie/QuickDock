import type { DeclarativePluginData, Prefs, WidgetKind } from '../../shared/contracts'
import { fail, ok } from '../../shared/model'
import { assertSafeHttpUrl, MAX_RESPONSE_BYTES, pluginPrefKey, renderUrlTemplate, type PluginManifest } from '../../shared/pluginManifest'
import { renderPlugin } from '../../shared/pluginView'
import type { PluginHost, WidgetPlugin } from './plugin'

async function readJson(url: string, signal: AbortSignal) {
  const result = await fetch(assertSafeHttpUrl(url), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    headers: { accept: 'application/json' }, redirect: 'error', credentials: 'omit',
  })
  if (!result.ok || !result.body || Number(result.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
    await result.body?.cancel()
    throw Error('接口响应无效')
  }
  const reader = result.body.getReader()
  const bytes: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel()
      throw Error('接口响应过大')
    }
    bytes.push(value)
  }
  return JSON.parse(Buffer.concat(bytes).toString('utf8').replace(/^\uFEFF/, ''))
}

export class Extension implements WidgetPlugin {
  readonly kind: WidgetKind
  private preferences?: Record<string, unknown>
  private active = false
  private timer?: unknown
  private job?: AbortController
  private next = 0

  constructor(private host: PluginHost, private manifest: PluginManifest) {
    this.kind = manifest.id as WidgetKind
  }

  private publish(update?: DeclarativePluginData) {
    const plugins = { ...this.host.getData().plugins }
    if (update) plugins[this.kind] = update
    else delete plugins[this.kind]
    if (Object.keys(plugins).length) this.host.publish({ plugins })
    else this.host.clear(['plugins'])
  }

  configure(prefs: Prefs) {
    const fields: Record<string, unknown> = prefs
    const preferences = prefs[this.kind] ? Object.fromEntries(this.manifest.preferences.map(field =>
      [field.key, fields[pluginPrefKey(this.kind, field.key)] ?? field.default],
    )) : undefined
    if (JSON.stringify(preferences) === JSON.stringify(this.preferences)) return
    this.cancel()
    this.preferences = preferences
    this.next = 0
    this.publish()
    this.schedule()
  }

  private cancel() {
    if (this.timer !== undefined) this.host.deps.clearTimer(this.timer)
    this.timer = undefined
    this.job?.abort()
    this.job = undefined
  }

  setActive(active: boolean) {
    if (this.active === active) return
    this.active = active
    if (active) this.schedule()
    else this.cancel()
  }

  private schedule() {
    if (!this.active || !this.preferences || this.job || this.next === Infinity) return
    const wait = this.next - this.host.deps.now()
    if (wait <= 0) void this.retry()
    else this.timer = this.host.deps.setTimer(() => { void this.retry() }, wait)
  }

  async retry() {
    if (!this.preferences || !this.active || this.job) return fail('DENIED', '插件未开启或正在刷新')
    this.cancel()
    const job = this.job = new AbortController()
    const source = this.manifest.source
    try {
      const body = source ? await readJson(renderUrlTemplate(source.url, this.preferences), job.signal) : undefined
      if (job.signal.aborted) return fail('DENIED', '刷新已取消')
      this.publish({ ...renderPlugin(this.manifest, this.preferences, body), updatedAt: this.host.deps.now() })
      return ok(null)
    } catch {
      if (job.signal.aborted) return fail('DENIED', '刷新已取消')
      const previous = this.host.getData().plugins?.[this.kind]
      const error = '刷新失败，请检查插件地址与响应格式'
      this.publish({ text: this.manifest.label, lines: [], ...previous, stale: !!previous?.updatedAt, error })
      return fail('IO', error)
    } finally {
      if (this.job === job) {
        this.job = undefined
        this.next = source ? this.host.deps.now() + source.intervalSec * 1000 : Infinity
        this.schedule()
      }
    }
  }

  dispose() {
    this.active = false
    this.preferences = undefined
    this.cancel()
  }
}
