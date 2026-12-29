import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { widgets, type WidgetDeps } from '../src/main/widgets'
import { playerProblem } from '../src/main/widgets/media'
import { defaults } from '../src/shared/prefs'
import type { Prefs, WidgetData } from '../src/shared/contracts'

type Forecast = NonNullable<WidgetData['weather']>
const weather: Forecast = {
  source: 'openmeteo',
  temp: 5,
  code: 0,
  humidity: 50,
  wind: 3,
  time: '2026-12-28T08:00',
  days: [],
  hours: [],
}
const settle = () => new Promise<void>((r) => setImmediate(() => setImmediate(r)))

// A fully fake environment: timers are driven by the test, nothing touches the machine.
function harness(extra: Partial<WidgetDeps> = {}) {
  const sent: WidgetData[] = [],
    notices: string[] = [],
    bridgeCalls: string[] = []
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let nextHandle = 1
  let cpu = { idle: 0, total: 0 },
    mem = 40,
    clock = 1_000_000
  const responses: Record<string, object> = { status: { connected: false, error: true }, gpu: { gpu: 7 } }
  const bridge = {
    async run(action: string) {
      bridgeCalls.push(action)
      return { ...responses[action.split(':')[0]] } as never
    },
    close() {},
  }
  const deps: WidgetDeps = {
    bridge,
    limits: async () => [],
    forecast: async () => weather,
    lyrics: async () => [],
    usage: () => cpu,
    memory: () => mem,
    musicFolder: 'X:\\Lyrics',
    now: () => clock,
    setTimer: (fn, ms) => {
      const id = nextHandle++
      timers.set(id, { fn, ms })
      return id
    },
    clearTimer: (handle) => {
      timers.delete(handle as number)
    },
    ...extra,
  }
  const w = widgets((d) => sent.push(structuredClone(d)), (m) => notices.push(m), deps)
  const prefs = (p: Partial<Prefs>): Prefs => ({ ...defaults, device: false, weather: false, music: false, quota: false, rainChanges: false, weatherAlerts: false, ...p })
  return {
    w, sent, notices, bridgeCalls, prefs, responses, timers,
    set(num: { cpu?: { idle: number; total: number }; mem?: number; clock?: number }) {
      if (num.cpu) cpu = num.cpu
      if (num.mem !== undefined) mem = num.mem
      if (num.clock !== undefined) clock = num.clock
    },
    async tick(times = 1) {
      for (let i = 0; i < times; i++) {
        for (const [id, timer] of [...timers]) {
          timers.delete(id)
          timer.fn()
        }
        await settle()
      }
    },
    dispose: w.dispose,
  }
}
const idle = (n: number) => ({ idle: 900 * n, total: 1000 * n })

test('E06 组件全关时可见 60 秒只发一次完整状态，不再每 2.5 秒重发相同载荷', async () => {
  const h = harness()
  h.w.configure(h.prefs({}))
  h.w.visible(true)
  await h.tick(24)
  assert.equal(h.sent.length, 1)
  assert.deepEqual(h.sent[0], {})
  assert.deepEqual(h.bridgeCalls, [])
  h.dispose()
})

test('数值不变不重发，变化时恰好发一次并带新值；重新显示后强制补发完整状态', async () => {
  const h = harness()
  h.w.configure(h.prefs({ device: true }))
  h.set({ cpu: idle(1) })
  h.w.visible(true)
  await settle()
  // The first sample establishes a lazy CPU baseline; the next delta produces CPU usage.
  assert.deepEqual(h.sent[0], { mem: 40 })
  assert.deepEqual(h.sent.at(-1), { mem: 40, gpu: 7 })
  h.set({ cpu: idle(2), mem: 61 })
  await h.tick(6)
  assert.equal(h.sent.length, 3)
  assert.deepEqual(h.sent[2], { cpu: 10, mem: 61, gpu: 7 })
  h.w.visible(false)
  h.set({ mem: 70 })
  await h.tick(3)
  assert.equal(h.sent.length, 3, '隐藏时不发送')
  h.w.visible(true)
  await settle()
  assert.equal(h.sent.length, 4)
  assert.deepEqual(h.sent[3], { cpu: 10, mem: 70, gpu: 7 })
  h.dispose()
})

test('I01 仅设备开时桥只被要求采样 GPU（隔次一次），仅音乐开时只查询状态，都关时不启动', async () => {
  const device = harness()
  device.w.configure(device.prefs({ device: true }))
  device.w.visible(true)
  await settle()
  await device.tick(6)
  // Samples 0, 2, 4 and 6 ask for GPU; the odd ones do not.
  assert.deepEqual(device.bridgeCalls, ['gpu', 'gpu', 'gpu', 'gpu'])
  device.dispose()
  const music = harness()
  music.responses.status = { connected: true, title: 'A', artist: 'B', duration: 100, position: 0, playing: false }
  music.w.configure(music.prefs({ music: true }))
  music.w.visible(true)
  await settle()
  await music.tick(3)
  // Every sample asks for the media status, GPU is never requested.
  assert.deepEqual(music.bridgeCalls, ['status', 'status', 'status', 'status'])
  music.dispose()
  const none = harness()
  none.w.configure(none.prefs({}))
  none.w.visible(true)
  await none.tick(3)
  assert.deepEqual(none.bridgeCalls, [])
  none.dispose()
})

test('天气成功与失败各发一次；P13 重试只刷新天气，进行中或组件关闭、Dock 隐藏时拒绝', async () => {
  let calls = 0, mode = 'ok'
  let release!: (v: Forecast) => void
  const pending = new Promise<Forecast>((r) => (release = r))
  const h = harness({
    forecast: async (p) => {
      calls++
      if (mode === 'slow') return pending
      if (mode === 'fail') throw Error('network')
      return { ...weather, temp: calls }
    },
  })
  const p = h.prefs({ weather: true, device: true })
  h.w.configure(p)
  h.w.visible(true)
  await h.tick(1)
  assert.equal(calls, 1)
  assert.equal(h.sent.at(-1)?.weather?.temp, 1)
  // Hidden Dock: retry is refused and nothing is requested.
  h.w.visible(false)
  assert.equal((await h.w.retry('weather')).code, 'DENIED')
  // In-flight job: refused without a second request. The clock jumps past the cache window.
  mode = 'slow'
  h.set({ clock: 10_000_000 })
  h.w.visible(true)
  await settle()
  assert.equal(calls, 2)
  assert.equal((await h.w.retry('weather')).code, 'CONFLICT')
  assert.equal(calls, 2)
  release(weather)
  await settle()
  // Retry after failure: exactly one new request.
  mode = 'fail'
  assert.equal((await h.w.retry('weather')).ok, true)
  await settle()
  assert.equal(calls, 3)
  assert.equal(h.sent.at(-1)?.weatherError, '天气暂不可用，稍后重试')
  mode = 'ok'
  assert.ok((await h.w.retry('weather')).ok)
  await settle()
  assert.equal(calls, 4)
  assert.equal(h.sent.at(-1)?.weatherError, undefined)
  assert.equal(h.sent.at(-1)?.weather?.temp, 4)
  // Disabled components are refused; a device retry only refreshes numbers.
  assert.equal((await h.w.retry('quota')).code, 'DENIED')
  assert.equal((await h.w.retry('music')).code, 'DENIED')
  const before = h.sent.length
  assert.ok((await h.w.retry('device')).ok)
  await settle()
  assert.equal(calls, 4)
  assert.equal(h.sent.length, before)
  h.dispose()
})

test('L06 在线歌词关闭时不联网；切歌后旧结果不覆盖新歌词，旧请求被中止', async () => {
  const lyricCalls: { title: string; signal: AbortSignal; online: boolean }[] = []
  const h = harness({
    lyrics: async (_folder, title, _artist, _duration, online, signal) => {
      const call = { title, signal, online }
      lyricCalls.push(call)
      if (title === '旧歌') return new Promise((r) => setTimeout(() => r([{ time: 0, text: '旧歌词' }]), 20))
      return [{ time: 0, text: title + '的歌词' }]
    },
  })
  const status = (title: string) => ({ connected: true, title, artist: 'x', duration: 100, position: 0 })
  const p = h.prefs({ music: true })
  h.responses.status = { ...status('旧歌'), error: false }
  h.w.configure(p)
  h.w.visible(true)
  await settle()
  await h.tick(1)
  // Online lyrics are off by default: the lookup stays local (online=false, no request).
  assert.equal(lyricCalls.length, 1)
  assert.equal(lyricCalls[0].online, false)
  h.w.configure({ ...p, onlineLyrics: true })
  await settle()
  assert.equal(lyricCalls.length, 2)
  assert.equal(lyricCalls[1].online, true)
  h.responses.status = { ...status('新歌'), error: false }
  await h.tick(1)
  assert.equal(lyricCalls.length, 3)
  assert.equal(lyricCalls[1].signal.aborted, true, '旧请求被中止')
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(h.sent.at(-1)?.media?.lyrics?.[0].text, '新歌的歌词')
  assert.ok(!JSON.stringify(h.sent).includes('旧歌词'), '迟到的旧歌词不得出现')
  h.dispose()
})

test('P12 播放器路径检查：空值与存在的 exe 可用，缺失或非 exe 给出原因', async () => {
  assert.equal(await playerProblem(''), '')
  assert.equal(await playerProblem(process.execPath), '')
  assert.match(await playerProblem('D:\\missing\\player.exe'), /找不到/)
  assert.match(await playerProblem('C:\\Windows\\notepad.txt'), /exe/)
  assert.match(await playerProblem('notepad.exe'), /完整路径/)
})
