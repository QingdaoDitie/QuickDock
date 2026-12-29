import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { widgets, type WidgetDeps } from '../src/main/widgets'
import { MediaBridge } from '../src/main/widgets/media'
import { WeatherPlugin } from '../src/main/widgets/plugins/weather'
import { DevicePlugin } from '../src/main/widgets/plugins/device'
import { MusicPlugin } from '../src/main/widgets/plugins/music'
import { QuotaPlugin } from '../src/main/widgets/plugins/quota'
import { defaults } from '../src/shared/prefs'
import type { Prefs, WidgetData, WidgetKind } from '../src/shared/contracts'

const settle = () => new Promise<void>((r) => setImmediate(() => setImmediate(r)))
function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (e?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
const prefs = (p: Partial<Prefs>): Prefs => ({
  ...defaults,
  device: false,
  weather: false,
  music: false,
  quota: false,
  rainChanges: false,
  weatherAlerts: false,
  ...p,
})

function harness(extra: Partial<WidgetDeps> = {}) {
  const sent: WidgetData[] = []
  const notices: string[] = []
  const timers = new Map<number, { fn: () => void; ms: number }>()
  const bridgeCalls: string[] = []
  let closes = 0
  let nextTimer = 1
  let clock = 1_000_000
  let usageCalls = 0
  let cpuUsage = { idle: 900, total: 1000 }
  const responses: Record<string, object> = {
    status: { connected: true, title: '歌', artist: '手', duration: 120, position: 0 },
    gpu: { gpu: 7 },
  }
  const deps: WidgetDeps = {
    bridge: {
      async run(action: string) {
        bridgeCalls.push(action)
        return { ...responses[action.split(':')[0]] } as never
      },
      close() {
        closes++
      },
    },
    limits: async () => [],
    forecast: async () => ({ source: 'openmeteo', temp: 1, code: 0, humidity: 40, wind: 2, time: '', days: [], hours: [] }),
    lyrics: async () => [],
    usage: () => {
      usageCalls++
      return cpuUsage
    },
    memory: () => 40,
    musicFolder: 'X:\\Lyrics',
    now: () => clock,
    setTimer: (fn, ms) => {
      const id = nextTimer++
      timers.set(id, { fn, ms })
      return id
    },
    clearTimer: (handle) => {
      timers.delete(handle as number)
    },
    ...extra,
  }
  const w = widgets((d) => sent.push(structuredClone(d)), (m) => notices.push(m), deps)
  return {
    w,
    sent,
    notices,
    timers,
    bridgeCalls,
    responses,
    closes: () => closes,
    usageCalls: () => usageCalls,
    setUsage(u: { idle: number; total: number }) {
      cpuUsage = u
    },
    advance(ms: number) {
      clock += ms
    },
    fireTimers() {
      const pending = [...timers.entries()]
      timers.clear()
      for (const [, t] of pending) t.fn()
    },
    dispose: w.dispose,
  }
}

test('内置插件模块导出明确的 WidgetPlugin 实现', () => {
  const host = {
    deps: { usage: () => ({ idle: 900, total: 1000 }) } as never,
    getData: () => ({}),
    publish() {},
    clear() {},
    notify() {},
    bridgeLease() {},
  }
  const kinds = [
    new WeatherPlugin(host).kind,
    new DevicePlugin(host).kind,
    new MusicPlugin(host).kind,
    new QuotaPlugin(host).kind,
  ]
  assert.deepEqual(kinds, ['weather', 'device', 'music', 'quota'])
  for (const k of kinds) assert.ok(k)
})

test('按插件启停独立定时器与桥租约：全部关闭无定时器并释放共享桥，重开可恢复', async () => {
  const h = harness()
  h.w.configure(prefs({}))
  h.w.visible(true)
  assert.equal(h.timers.size, 0, '组件全关时不得保留任何定时器')
  assert.equal(h.closes(), 0)

  h.w.configure(prefs({ device: true, music: true }))
  await settle()
  assert.equal(h.timers.size, 2, 'device 与 music 各自独立调度')
  assert.ok(h.bridgeCalls.includes('status'))
  assert.ok(h.bridgeCalls.includes('gpu'))

  h.w.configure(prefs({ device: true }))
  assert.equal(h.timers.size, 1)
  assert.equal(h.closes(), 0, 'device 仍在使用共享桥时不能关闭')
  h.w.configure(prefs({}))
  assert.equal(h.timers.size, 0)
  assert.equal(h.closes(), 1, '最后一个桥使用方关闭时立即释放辅助进程')

  h.w.configure(prefs({ device: true }))
  h.w.visible(false)
  assert.equal(h.timers.size, 0, '隐藏 Dock 后 device 定时器停止')
  assert.equal(h.closes(), 2)
  h.w.visible(true)
  assert.equal(h.timers.size, 1)
  h.w.dispose()
  h.w.dispose()
  assert.equal(h.timers.size, 0)
})

test('天气仅在开启且可见或需要后台预警监控时按刷新间隔持有定时器', async () => {
  const h = harness()
  h.w.configure(prefs({ weather: true, interval: 10 }))
  assert.equal(h.timers.size, 0, '隐藏且无需监控时不启动天气定时器')
  h.w.configure(prefs({ weather: true, rainChanges: true, interval: 10 }))
  assert.equal(h.timers.size, 0, '请求进行中不保留轮询定时器')
  await settle()
  assert.equal(h.timers.size, 1, '隐藏但降雨监控开启时保留按到期时间调度的天气定时器')
  assert.equal([...h.timers.values()][0].ms, 10 * 60000)
  h.w.configure(prefs({ weather: false, rainChanges: true }))
  assert.equal(h.timers.size, 0)
  h.dispose()
})

test('device 竞态：禁用再开启后旧 GPU 结果与回调失效，且不清除新任务状态', async () => {
  const gpus = [deferred<{ gpu: number }>(), deferred<{ gpu: number }>()]
  let gpuCalls = 0
  const h = harness({
    bridge: {
      async run(action: string) {
        if (action === 'gpu') return gpus[gpuCalls++].promise
        return { connected: false, error: true }
      },
      close() {},
    },
  })
  const p = prefs({ device: true })
  h.w.configure(p)
  h.w.visible(true)
  assert.equal(gpuCalls, 1)

  h.w.configure(prefs({ device: false }))
  h.w.configure(p)
  assert.equal(gpuCalls, 2, '旧 GPU 请求未完成也不能阻塞重启后的新采样')
  const before = h.sent.length
  gpus[0].resolve({ gpu: 99 })
  await settle()
  assert.equal(h.sent.length, before, '旧 GPU 结果不得发送')
  assert.ok(!h.sent.some((d) => d.gpu === 99))

  const conflict = await h.w.retry('device')
  assert.equal(conflict.code, 'CONFLICT', '旧请求 finally 不得把新 gpuJob 提前清掉')
  gpus[1].resolve({ gpu: 55 })
  await settle()
  assert.equal(h.sent.at(-1)?.gpu, 55)
  assert.equal((await h.w.retry('device')).ok, true)
  h.dispose()
})

test('quota 竞态：禁用、重启或销毁中止旧请求并忽略迟到结果，旧 finally 不释放新锁', async () => {
  const jobs: { signal?: AbortSignal; d: ReturnType<typeof deferred<{ provider: string; period: string; left: number; reset: number }[]>> }[] = []
  const h = harness({
    limits: (signal) => {
      const d = deferred<{ provider: string; period: string; left: number; reset: number }[]>()
      jobs.push({ signal, d })
      return d.promise
    },
  })
  const p = prefs({ quota: true })
  h.w.configure(p)
  h.w.visible(true)
  assert.equal(jobs.length, 1)

  h.w.configure(prefs({ quota: false }))
  assert.equal(jobs[0].signal?.aborted, true)
  h.w.configure(p)
  assert.equal(jobs.length, 2)
  const rowOld = [{ provider: 'Old', period: '5h', left: 1, reset: 9999999999 }]
  const rowNew = [{ provider: 'New', period: '5h', left: 80, reset: 9999999999 }]
  jobs[0].d.resolve(rowOld)
  await settle()
  assert.ok(!h.sent.some((s) => s.limits?.[0]?.provider === 'Old'))
  assert.equal((await h.w.retry('quota')).code, 'CONFLICT', '旧任务结束不能清除新 quotaJob')

  jobs[1].d.resolve(rowNew)
  await settle()
  assert.equal(h.sent.at(-1)?.limits?.[0]?.provider, 'New')

  // 销毁后迟到的结果同样不得发送。
  h.w.retry('quota')
  assert.equal(jobs.length, 3)
  h.dispose()
  jobs[2].d.resolve(rowOld)
  await settle()
  assert.ok(!h.sent.some((s) => s.limits?.[0]?.provider === 'Old'))
})

test('天气与音乐在禁用或销毁后忽略迟到的成功、失败和歌词副作用', async () => {
  const weatherJobs: { signal?: AbortSignal; d: ReturnType<typeof deferred<NonNullable<WidgetData['weather']>>> }[] = []
  const statusJobs: { d: ReturnType<typeof deferred<{ connected: boolean; title: string; artist: string; duration: number }>> }[] = []
  let lyricCalls = 0
  const h = harness({
    forecast: (_p, signal) => {
      const d = deferred<NonNullable<WidgetData['weather']>>()
      weatherJobs.push({ signal, d })
      return d.promise
    },
    bridge: {
      async run(action: string) {
        if (action === 'status') {
          const d = deferred<{ connected: boolean; title: string; artist: string; duration: number }>()
          statusJobs.push({ d })
          return d.promise
        }
        return { gpu: 1 }
      },
      close() {},
    },
    lyrics: async () => {
      lyricCalls++
      return [{ time: 0, text: '不该出现' }]
    },
  })
  h.w.configure(prefs({ weather: true, music: true }))
  h.w.visible(true)
  assert.equal(weatherJobs.length, 1)
  assert.equal(statusJobs.length, 1)

  h.w.configure(prefs({}))
  assert.equal(weatherJobs[0].signal?.aborted, true)
  weatherJobs[0].d.resolve({ source: 'openmeteo', temp: 99, code: 95, humidity: 1, wind: 1, time: '', days: [], hours: [], alerts: [{ id: 'a', title: '迟到预警', detail: '', time: new Date().toISOString() }] })
  statusJobs[0].d.resolve({ connected: true, title: '迟到歌', artist: 'x', duration: 100 })
  await settle()
  assert.equal(h.sent.some((s) => s.weather?.temp === 99), false)
  assert.equal(h.sent.some((s) => s.media?.title === '迟到歌'), false)
  assert.equal(h.notices.includes('迟到预警'), false)
  assert.equal(lyricCalls, 0)

  // 销毁后 reject 也不能触发 weatherError 或 media 更新。
  h.w.configure(prefs({ weather: true, music: true }))
  h.w.visible(true)
  const wLast = weatherJobs.at(-1)!, mLast = statusJobs.at(-1)!
  h.dispose()
  wLast.d.reject(new Error('late fail'))
  mLast.d.resolve({ connected: true, title: '销毁后歌', artist: 'x', duration: 100 })
  await settle()
  assert.equal(h.sent.some((s) => s.weatherError), false)
  assert.equal(h.sent.some((s) => s.media?.title === '销毁后歌'), false)
})

test('音乐控制请求在禁用或销毁后完成不得回写 media', async () => {
  const nextJob = deferred<{ connected: boolean; accepted: boolean; title: string; artist: string; duration: number }>()
  const h = harness({
    bridge: {
      async run(action: string) {
        if (action === 'status') return { connected: true, title: '初始', artist: 'x', duration: 100 }
        return nextJob.promise as never
      },
      close() {},
    },
  })
  h.w.configure(prefs({ music: true }))
  h.w.visible(true)
  await settle()
  const pendingControl = h.w.media('next')
  h.w.configure(prefs({ music: false }))
  const before = h.sent.length
  nextJob.resolve({ connected: true, accepted: true, title: '迟到控制结果', artist: 'x', duration: 100 })
  await pendingControl
  await settle()
  assert.equal(h.sent.length, before)
  h.dispose()
})

type FakeChild = EventEmitter & {
  stdin: PassThrough
  stdout: PassThrough
  stderr: PassThrough
  killed: number
  kill(): boolean
}
function fakeChild(): FakeChild {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    killed: 0,
    kill() {
      child.killed++
      return true
    },
  })
  child.stdin.resume()
  return child as unknown as FakeChild
}

test('MediaBridge 关闭时终止未完成请求、忽略迟到行，并允许后续重新拉起', async () => {
  const children: FakeChild[] = []
  const bridge = new MediaBridge((() => {
    const c = fakeChild()
    children.push(c)
    return c as unknown as ChildProcessWithoutNullStreams
  }) as never)

  const first = bridge.run('status')
  await settle()
  assert.equal(children.length, 1)
  bridge.close()
  assert.deepEqual(await first, { connected: false, error: true })
  assert.equal(children[0].killed, 1)

  // close 前排队、close 后才执行的任务不得重新拉起旧代进程。
  const queued = bridge.run('status')
  bridge.close()
  await settle()
  assert.deepEqual(await queued, { connected: false, error: true })
  assert.equal(children.length, 1)

  const second = bridge.run('gpu')
  await settle()
  assert.equal(children.length, 2, '桥释放后再次使用可按需重启辅助进程')
  children[1].stdout.write(JSON.stringify({ gpu: 42 }) + '\n')
  assert.deepEqual(await second, { gpu: 42 })
  bridge.close()
})

test('retry 对全部 WidgetKind 在禁用后一致拒绝且不产生桥调用', async () => {
  const h = harness()
  h.w.configure(prefs({}))
  h.w.visible(true)
  for (const kind of ['weather', 'device', 'music', 'quota'] as WidgetKind[])
    assert.equal((await h.w.retry(kind)).code, 'DENIED')
  assert.deepEqual(h.bridgeCalls, [])
  h.dispose()
  for (const kind of ['weather', 'device', 'music', 'quota'] as WidgetKind[])
    assert.equal((await h.w.retry(kind)).code, 'DENIED')
})

test('device 惰性初始化 CPU 基准：纯启动器不采样，禁用/重开不跨窗口平均，deviceGpu 关闭不占用桥', () => {
  const h = harness()
  assert.equal(h.usageCalls(), 0, '构造阶段不得读取 CPU 使用率')
  h.w.configure(prefs({ device: false }))
  h.w.visible(true)
  assert.equal(h.usageCalls(), 0, '纯启动器模式不得采样 CPU')

  h.setUsage({ idle: 0, total: 1000 })
  h.w.configure(prefs({ device: true, deviceGpu: false }))
  assert.equal(h.usageCalls(), 1)
  assert.deepEqual(h.sent.at(-1), { mem: 40 }, '首次仅建立基准，不发布跨启动的 CPU 均值')
  assert.deepEqual(h.bridgeCalls, [], 'deviceGpu=false 时不得请求 GPU')

  h.advance(2500)
  h.setUsage({ idle: 500, total: 2000 })
  h.fireTimers()
  assert.deepEqual(h.sent.at(-1), { cpu: 50, mem: 40 })

  // 禁用前 CPU 很忙，禁用期间空闲变化，重开后第一拍只重建基准，不产生长窗口平均。
  h.w.configure(prefs({ device: false }))
  h.setUsage({ idle: 99000, total: 100000 })
  h.w.configure(prefs({ device: true, deviceGpu: false }))
  assert.ok(!h.sent.at(-1)?.cpu, '重开首拍不得携带禁用前的 CPU 差值')
  assert.equal(h.bridgeCalls.length, 0)
  assert.equal(h.timers.size, 1)
  h.dispose()
  assert.equal(h.timers.size, 0)
})

test('天气按实际刷新间隔、失败退避与 stale 时间单次调度，重试立即触发且不改变显示语义', async () => {
  const seen: number[] = []
  let mode: 'ok' | 'fail' | 'stale' = 'ok'
  const h = harness({
    forecast: async () => {
      seen.push(1)
      if (mode === 'fail') throw Error('network')
      return {
        source: 'openmeteo',
        temp: seen.length,
        code: 0,
        humidity: 40,
        wind: 2,
        time: '',
        days: [],
        hours: [],
        ...(mode === 'stale' ? { stale: true } : {}),
      }
    },
  })
  h.w.configure(prefs({ weather: true, rainChanges: false, weatherAlerts: false, interval: 15 }))
  h.w.visible(true)
  await settle()
  assert.equal(seen.length, 1)
  assert.equal(h.timers.size, 1)
  assert.equal([...h.timers.values()][0].ms, 15 * 60000)

  // 不到到期时间即使手动触发定时器也不发请求，而是按剩余时间重排。
  h.advance(60000)
  h.fireTimers()
  await settle()
  assert.equal(seen.length, 1)
  assert.equal([...h.timers.values()][0].ms, 14 * 60000)

  h.advance(14 * 60000)
  h.fireTimers()
  await settle()
  assert.equal(seen.length, 2, '到达刷新间隔后才重新请求')

  mode = 'fail'
  assert.equal((await h.w.retry('weather')).ok, true)
  await settle()
  assert.equal(seen.length, 3)
  assert.equal([...h.timers.values()][0].ms, 60000, '失败后按 60 秒退避调度')

  mode = 'stale'
  assert.equal((await h.w.retry('weather')).ok, true)
  await settle()
  assert.equal([...h.timers.values()][0].ms, 60000, 'stale 缓存按 60 秒后重试调度')
  assert.equal(h.timers.size, 1, '任意时刻至多一个天气定时器')
  h.dispose()
})

test('quota 按 quotaInterval 与剩余到期时间调度，支持 quotaProvider 过滤、失败退避与重试', async () => {
  const calls: (string | undefined)[] = []
  let failNext = false
  const h = harness({
    limits: async (_signal, provider) => {
      calls.push(provider)
      if (failNext) {
        failNext = false
        throw Error('quota failed')
      }
      return [
        { provider: 'Codex', period: '5h', left: 70, reset: 9999999999 },
        { provider: 'Claude', period: '5h', left: 40, reset: 9999999999 },
      ]
    },
  })
  h.w.configure(prefs({ quota: true, quotaProvider: 'Codex', quotaInterval: 5 }))
  h.w.visible(true)
  await settle()
  assert.deepEqual(calls, ['Codex'])
  assert.deepEqual(h.sent.at(-1)?.limits?.map((r) => r.provider), ['Codex'])
  assert.equal([...h.timers.values()][0].ms, 5 * 60000)

  h.advance(2 * 60000)
  h.fireTimers()
  await settle()
  assert.equal(calls.length, 1, '未到期不重复请求')
  assert.equal([...h.timers.values()][0].ms, 3 * 60000, '按剩余到期时间重排')

  failNext = true
  h.advance(3 * 60000)
  h.fireTimers()
  await settle()
  assert.equal(calls.length, 2)
  assert.equal([...h.timers.values()][0].ms, 60000, '失败按 60 秒退避')

  assert.equal((await h.w.retry('quota')).ok, true)
  await settle()
  assert.equal(calls.length, 3, '手动重试不受退避限制')

  h.w.configure(prefs({ quota: true, quotaProvider: 'Claude', quotaInterval: 10 }))
  await settle()
  assert.deepEqual(h.sent.at(-1)?.limits?.map((r) => r.provider), ['Claude'], '切换来源立即生效并清理旧来源数据')
  h.w.configure(prefs({ quota: true, quotaProvider: 'auto', quotaInterval: 10 }))
  await settle()
  assert.deepEqual(h.sent.at(-1)?.limits?.map((r) => r.provider), ['Codex', 'Claude'], '自动模式保留所有可用来源')
  h.dispose()
})

test('隐藏且无后台提醒的天气在途请求被中止；无 shutdown 别名且 dispose 只关闭桥一次', async () => {
  const jobs: { signal?: AbortSignal; d: ReturnType<typeof deferred<NonNullable<WidgetData['weather']>>> }[] = []
  const h = harness({
    forecast: (_p, signal) => {
      const d = deferred<NonNullable<WidgetData['weather']>>()
      jobs.push({ signal, d })
      return d.promise
    },
  })
  h.w.configure(prefs({ weather: true, rainChanges: false, weatherAlerts: false }))
  h.w.visible(true)
  assert.equal(jobs.length, 1)
  h.w.visible(false)
  assert.equal(jobs[0].signal?.aborted, true, '隐藏且无后台监控时必须中止天气在途请求')
  assert.equal(h.timers.size, 0)
  jobs[0].d.resolve({ source: 'openmeteo', temp: 77, code: 0, humidity: 1, wind: 1, time: '', days: [], hours: [] })
  await settle()
  assert.equal(h.sent.some((s) => s.weather?.temp === 77), false)

  // device + music 持有租约时，插件 dispose 释放租约触发一次关闭，宿主 dispose 不得重复关闭。
  h.w.configure(prefs({ device: true, music: true }))
  h.w.visible(true)
  const closesBefore = h.closes()
  assert.equal('shutdown' in h.w, false)
  h.w.dispose()
  assert.equal(h.closes(), closesBefore + 1)
  h.w.dispose()
  assert.equal(h.closes(), closesBefore + 1)
})
