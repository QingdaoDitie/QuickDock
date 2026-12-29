import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { discoverPlugins, pluginDirectory } from '../src/main/widgets/pluginFiles'
import { widgets } from '../src/main/widgets'
import { builtinPluginManifests, configurePluginManifests, defaults } from '../src/shared/plugins'
import { MAX_RESPONSE_BYTES, resolvePointer, validatePluginManifest } from '../src/shared/pluginManifest'
import type { WidgetData, WidgetKind } from '../src/shared/contracts'
import weather from '../plugins/examples/coastal-weather.plugin.json'
import sample from '../plugins/examples/coastal-weather.response.json'
import focus from '../plugins/examples/focus.plugin.json'

test('用户清单不执行代码，拒绝保留 ID、未声明变量、动态域名和非本机 HTTP', () => {
  for (const row of [
    { ...focus, id: 'weather' }, { ...focus, id: 'tools' }, { ...focus, script: 'run.js' },
    { ...focus, view: { button: '{{city}}' } }, { ...focus, manifestVersion: 2 },
    { ...focus, preferences: [...focus.preferences, ...focus.preferences] },
    ...['http://example.org/', 'file:///C:/a', 'https://{{windUnit}}/data', 'https://a:b@example.org/'].map(url =>
      ({ ...weather, source: { ...weather.source, url } })),
  ]) assert.throws(() => validatePluginManifest(row))
  assert.equal(resolvePointer({ 'a/b': [{ '~': 3 }] }, '/a~1b/0/~0'), 3)
  assert.throws(() => resolvePointer({}, '/constructor'))
})

test('首次写入后移除全部内置清单会保持空目录，错误文件与冲突 ID 独立报告', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'qd-files-'))
  const dir = pluginDirectory(profile)
  try {
    const initial = await discoverPlugins(profile)
    assert.equal(initial.manifests.length, 4)
    for (const m of initial.manifests) await rm(join(dir, m.id + '.plugin.json'))
    assert.deepEqual(await discoverPlugins(profile), { manifests: [], issues: [] })
    await writeFile(join(dir, 'ok.plugin.json'), JSON.stringify({ ...focus, defaultEnabled: true }))
    await writeFile(join(dir, 'bad.plugin.json'), '{')
    await writeFile(join(dir, 'reserved.plugin.json'), JSON.stringify({ ...focus, id: 'city' }))
    await writeFile(join(dir, 'other.plugin.json'), JSON.stringify(focus))
    await writeFile(join(dir, 'fake.plugin.json'), JSON.stringify(initial.manifests[0]))
    const loaded = await discoverPlugins(profile)
    assert.equal(loaded.issues.length, 4)
    assert.equal(loaded.manifests.length, 1)
    assert.equal(loaded.manifests[0].defaultEnabled, false)
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
})

test('外部插件按需请求，超限保留旧值，取消后忽略迟到响应，离线插件互不影响', async t => {
  configurePluginManifests([validatePluginManifest(weather), validatePluginManifest(focus)])
  t.after(() => configurePluginManifests(builtinPluginManifests))
  const requests: { signal: AbortSignal; finish: (response: Response) => void }[] = []
  t.mock.method(globalThis, 'fetch', (_url: URL, init: RequestInit) => new Promise<Response>(finish => {
    assert.equal(init.redirect, 'error')
    assert.equal(init.credentials, 'omit')
    requests.push({ signal: init.signal!, finish })
  }))
  let last: WidgetData = {}
  const w = widgets(data => { last = data }, () => {}, { bridge: { close() {}, async run() { throw Error() } } })
  t.after(() => w.dispose())
  const id = weather.id as WidgetKind
  const prefs = { ...defaults, [weather.id]: true, focus: true }
  w.configure(prefs)
  assert.equal(requests.length, 0)
  w.visible(true)
  assert.equal(requests.length, 1)
  assert.equal((await w.retry(id)).ok, false)
  requests[0].finish(Response.json(sample))
  await setImmediate()
  assert.equal(last.plugins?.[id].text, '青岛 21.3°')
  const retry = w.retry(id)
  requests[1].finish(new Response(' '.repeat(MAX_RESPONSE_BYTES + 1) + '{}'))
  assert.equal((await retry).ok, false)
  assert.ok(last.plugins?.[id].stale)
  assert.equal(last.plugins?.[id].text, '青岛 21.3°')
  const pending = w.retry(id)
  w.visible(false)
  assert.ok(requests[2].signal.aborted)
  w.configure({ ...prefs, [weather.id]: false })
  requests[2].finish(Response.json(sample))
  assert.equal((await pending).ok, false)
  w.visible(true)
  assert.equal(last.plugins?.[id], undefined)
  assert.equal(last.plugins?.focus.text, '专注 25 分')
  assert.equal(requests.length, 3)
})
