import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { discoverPlugins, pluginDirectory } from '../src/main/widgets/pluginFiles'
import { Extension } from '../src/main/widgets/extension'
import { builtinPluginManifests, configurePluginManifests, defaults, pluginKinds } from '../src/shared/plugins'

import { validatePrefs } from '../src/shared/prefs'
import { validatePluginManifest } from '../src/shared/pluginManifest'
import sample from '../plugins/examples/coastal-weather.plugin.json'
import sampleResponse from '../plugins/examples/coastal-weather.response.json'

const sampleJson = JSON.stringify(sample)

async function tempProfile() {
  const dir = await mkdtemp(join(tmpdir(), 'qd-plugins-'))
  return { dir, clean: () => rm(dir, { recursive: true, force: true }) }
}

test('首次启动写入内置清单，删除 weather.plugin.json 后不再注册且不补回', async () => {
  const { dir, clean } = await tempProfile()
  try {
    const first = await discoverPlugins(dir)
    assert.deepEqual(first.manifests.map(m => m.id).sort(), ['device', 'music', 'quota', 'weather'])
    assert.deepEqual(first.issues, [])

    const weatherPath = join(pluginDirectory(dir), 'weather.plugin.json')
    await rm(weatherPath)
    const afterDelete = await discoverPlugins(dir)
    configurePluginManifests(afterDelete.manifests)
    assert.deepEqual(afterDelete.manifests.map(m => m.id).sort(), ['device', 'music', 'quota'])
    assert.equal('weather' in defaults, false)
    assert.equal('interval' in defaults, false)
    assert.equal('city' in defaults, false)

    // Deleted file must not be recreated by later launches.
    await discoverPlugins(dir)
    assert.equal(await readFile(weatherPath, 'utf8').then(() => true, () => false), false)
  } finally {
    configurePluginManifests(builtinPluginManifests)
    await clean()
  }
})

test('外部插件按文件安装/移除：默认关闭、拒绝内置后端与保留 ID、坏文件不阻断其他插件', async () => {
  const { dir, clean } = await tempProfile()
  try {
    await discoverPlugins(dir)
    const directory = pluginDirectory(dir)
    await writeFile(join(directory, 'coastal-weather.plugin.json'), sampleJson)
    await writeFile(join(directory, 'evil.plugin.json'), JSON.stringify({
      ...sample, id: 'evil', engine: 'builtin', backend: 'weather',
    }))
    await writeFile(join(directory, 'broken.plugin.json'), '{ not json')
    await writeFile(join(directory, 'weather-copy.plugin.json'), sampleJson.replace('coastal-weather', 'weather'))
    await mkdir(join(directory, 'ignored.plugin.json'))

    const found = await discoverPlugins(dir)
    assert.deepEqual(found.manifests.map(m => m.id).sort(), ['coastal-weather', 'device', 'music', 'quota', 'weather'])
    assert.equal(found.manifests.find(m => m.id === 'coastal-weather')!.defaultEnabled, false)
    assert.equal(found.issues.length, 3)

    // Removing the file unregisters it; previously persisted config is normalized to active plugins.
    configurePluginManifests(found.manifests)
    assert.deepEqual(pluginKinds, ['weather', 'device', 'music', 'quota', 'coastal-weather'])
    const validated = validatePrefs({ ...defaults, 'coastal-weather': true, widgetRight: 'weather,coastal-weather' })
    assert.equal(validated['coastal-weather'], true)
    assert.equal(validated['plugin.coastal-weather.windUnit'], 'ms')

    await rm(join(directory, 'coastal-weather.plugin.json'))
    const removed = await discoverPlugins(dir)
    configurePluginManifests(removed.manifests)
    const next = validatePrefs({ ...validated, widgetRight: 'weather,coastal-weather' })
    assert.equal('coastal-weather' in next, false)
    assert.equal('plugin.coastal-weather.windUnit' in next, false)
    assert.equal(next.widgetRight, 'weather')
  } finally {
    configurePluginManifests(builtinPluginManifests)
    await clean()
  }
})

test('清单安全边界：协议/内网/凭据、模板域名、原型链与保留偏好键', () => {
  const base = { ...sample }
  const invalidUrls = [
    'http://example.com/api',
    'https://127.0.0.1/api',
    'https://user:pass@example.com/api',
    'https://192.168.1.5/api',
    'file:///etc/passwd',
    'https://{{windUnit}}.example.com/api',
  ]
  for (const url of invalidUrls) {
    assert.throws(() => validatePluginManifest({ ...base, source: { ...sample.source, url } }), url)
  }
  assert.doesNotThrow(() => validatePluginManifest({
    ...base, source: { ...sample.source, url: 'http://127.0.0.1:8080/api?unit={{windUnit}}' },
  }))
  assert.throws(() => validatePluginManifest({
    ...base, source: { ...sample.source, bindings: { ['__proto__']: '/a' } },
  }))
  assert.throws(() => validatePluginManifest({
    ...base, source: { ...sample.source, bindings: { x: '/__proto__/polluted' } },
  }))
  assert.throws(() => validatePluginManifest({ ...base, view: { ...base.view, button: '{{unknownVar}}' } }))
})

test('声明式运行时：仅开启且 Dock 可见时请求，隐藏中止在途请求并清理定时器，渲染纯文本', async () => {
  const manifest = validatePluginManifest({
    ...sample,
    view: { button: sample.view.button, lines: ['<b>{{temperature}}</b>'] },
  })
  const timers = new Map<number, { fn: () => void; ms: number }>()
  let timerId = 0
  const cleared: number[] = []
  const state: { plugins?: Record<string, { text: string; lines: string[] }> } = {}
  const host = {
    deps: {
      now: () => 1000,
      setTimer: (fn: () => void, ms: number) => {
        const id = ++timerId
        timers.set(id, { fn, ms })
        return id
      },
      clearTimer: (h: unknown) => {
        timers.delete(h as number)
        cleared.push(h as number)
      },
    },
    getData: () => state,
    publish(update: Record<string, unknown>) { Object.assign(state, update) },
    clear(keys: string[]) { for (const k of keys) delete (state as Record<string, unknown>)[k] },
    notify() {},
    bridgeLease() {},
  } as never

  const originalFetch = globalThis.fetch
  const calls: { url: string; signal: AbortSignal }[] = []
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const signal = init?.signal as AbortSignal
    calls.push({ url: String(input), signal })
    if (calls.length === 1) {
      return new Response(JSON.stringify(sampleResponse), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    // Second call hangs until aborted.
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    })
  }) as typeof fetch

  try {
    const ext = new Extension(host, manifest)
    const prefs = { ...defaults, [manifest.id]: true, 'plugin.coastal-weather.windUnit': 'kmh' } as never
    // Disabled and hidden: no requests.
    ext.configure({ ...prefs, [manifest.id]: false })
    ext.setActive(true)
    assert.equal(calls.length, 0)
    ext.configure(prefs)
    assert.equal(calls.length, 1, 'Dock 可见且已开启立即请求')
    await setImmediate()
    assert.match(calls[0].url, /wind_speed_unit=kmh/)
    assert.equal(state.plugins?.[manifest.id].text, '青岛 21.3°')
    assert.equal(state.plugins?.[manifest.id].lines[0], '<b>21.3</b>')
    assert.ok(timers.size > 0)

    // Hide cancels scheduled timer.
    ext.setActive(false)
    assert.equal(timers.size, 0)
    assert.ok(cleared.length > 0)

    // Manual retry on enabled+active only, and dispose aborts in-flight request.
    ext.setActive(true)
    const pending = [...timers.values()][0]
    assert.equal(pending.ms, sample.source.intervalSec * 1000)
    pending.fn()
    assert.equal(calls.length, 2)
    ext.dispose()
    assert.equal(calls[1].signal.aborted, true)
    assert.equal(timers.size, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})
