import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigStore } from '../src/main/config/store'
import { builtinPluginManifests, configurePluginManifests } from '../src/shared/plugins'
import { pluginPrefKey, validatePluginManifest } from '../src/shared/pluginManifest'
import sample from '../plugins/examples/coastal-weather.plugin.json'

test('更新或删除独立插件后仍可打开与保存已有 SQLite 配置，移除天气会清理两侧排序', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'qd-upgrade-'))
  const key = pluginPrefKey(sample.id, 'windUnit')
  const entry = { id: 'first', type: 'App', target: 'C:\\Windows\\notepad.exe', name: '记事本', arguments: '', workingDirectory: '' }
  try {
    configurePluginManifests([...builtinPluginManifests, validatePluginManifest(sample)])
    const store = new ConfigStore(directory)
    const initial = await store.load()
    const prefs = { ...initial.prefs, [key]: 'kmh', [sample.id]: true, weather: true, widgetRight: 'weather,' + sample.id }
    assert.ok((await store.save({ revision: 0, items: [entry], prefs })).ok)
    const next = { ...sample, preferences: [{ ...sample.preferences[0], options: [{ value: 'ms', label: '米/秒' }] }] }
    const withoutWeather = builtinPluginManifests.filter(m => m.id !== 'weather')
    configurePluginManifests([...withoutWeather, validatePluginManifest(next)])
    const updated = new ConfigStore(directory)
    const loaded = await updated.load()
    assert.equal(loaded.warning, undefined)
    assert.equal(loaded.items[0].name, entry.name)
    assert.equal(loaded.prefs![key], 'ms')
    assert.equal(loaded.prefs!.widgetRight, sample.id)
    assert.equal(loaded.prefs!.widgetOrder.split(',').includes('weather'), false)
    assert.equal((await updated.save({ ...loaded, prefs: { ...loaded.prefs, [key]: 'kmh' } })).ok, false)
    assert.ok((await updated.save(loaded)).ok)
    configurePluginManifests(withoutWeather)
    const removed = new ConfigStore(directory)
    const clean = await removed.load()
    assert.equal(clean.items[0].name, entry.name)
    assert.equal(clean.prefs!.widgetRight, '')
    assert.equal(key in clean.prefs!, false)
    assert.ok((await removed.save(clean)).ok)
  } finally {
    configurePluginManifests(builtinPluginManifests)
    await rm(directory, { recursive: true, force: true })
  }
})
