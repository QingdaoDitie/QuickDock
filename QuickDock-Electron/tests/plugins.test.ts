import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaults, validatePrefs, widgetOrder } from '../src/shared/prefs'
import {
  movePlugin,
  normalizeWidgetRight,
  pluginKinds,
  pluginOrder,
  pluginRegistry,
  pluginsOnSide,
} from '../src/shared/plugins'
import { decode, encode } from '../src/main/config/codec'
import { ConfigStore } from '../src/main/config/store'
import { openDatabase, writeDatabase } from '../src/main/config/database'
import type { Prefs } from '../src/shared/contracts'

function prefs(patch: Partial<Prefs> = {}): Prefs {
  return { ...defaults, ...patch }
}

async function isolated(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'qd-plugins-'))
  try {
    await fn(dir)
  } finally {
    for (let i = 0; i < 6; i++) {
      try {
        await rm(dir, { recursive: true, force: true })
        break
      } catch (e) {
        if (i === 5 || (e as NodeJS.ErrnoException).code !== 'EBUSY') break
        await new Promise((r) => setTimeout(r, 100))
      }
    }
  }
}

test('pluginRegistry 元数据完整且宽度与原主进程常量一致', () => {
  assert.deepEqual(Object.keys(pluginRegistry), ['weather', 'device', 'music', 'quota'])
  assert.deepEqual(pluginKinds, ['weather', 'device', 'music', 'quota'])
  assert.deepEqual(
    Object.fromEntries(pluginKinds.map((k) => [k, [pluginRegistry[k].width, pluginRegistry[k].compactWidth]])),
    { weather: [100, 50], device: [100, 64], music: [46, 46], quota: [88, 64] },
  )
  for (const kind of pluginKinds) {
    const d = pluginRegistry[kind]
    assert.ok(d.label)
    assert.equal(d.enabledKey, kind)
    for (const field of d.preferences) {
      assert.ok(field.key in defaults, field.key)
      assert.equal(field.default, defaults[field.key])
    }
  }
})

test('新安装默认四个插件全关、工具箱开启且 widgetRight 为空；原扁平开关兼容', () => {
  for (const kind of pluginKinds) assert.equal(defaults[kind], false, kind)
  assert.equal(defaults.showTools, true)
  assert.equal(defaults.showSearch, true)
  assert.equal(defaults.showAdd, true)
  assert.equal(defaults.widgetRight, '')
  assert.equal(defaults.widgetOrder, 'weather,device,music,quota')

  const p = validatePrefs({ tools: [], weather: true, device: false, music: true, quota: true })
  assert.equal(p.weather, true)
  assert.equal(p.music, true)
  assert.equal(p.quota, true)
  assert.equal(p.device, false)
  assert.equal(p.deviceGpu, true)
  assert.equal(p.quotaProvider, 'auto')
  assert.equal(p.quotaInterval, 2)
})

test('validatePrefs 规范化 widgetOrder/widgetRight 并校验插件独立偏好范围', () => {
  const p = validatePrefs({
    tools: [],
    widgetOrder: 'quota,music,bogus,quota',
    widgetRight: 'device,music,unknown,music',
    quotaProvider: 'Claude',
    quotaInterval: 10,
  })
  assert.equal(p.widgetOrder, 'quota,music,weather,device')
  assert.equal(p.widgetRight, 'music,device')
  assert.equal(p.quotaProvider, 'Claude')
  assert.equal(p.quotaInterval, 10)

  assert.throws(() => validatePrefs({ ...defaults, quotaProvider: 'Gemini' }), /额度来源/)
  assert.throws(() => validatePrefs({ ...defaults, quotaInterval: 0 }), /超出范围/)
  assert.throws(() => validatePrefs({ ...defaults, quotaInterval: 31 }), /超出范围/)
  assert.throws(() => validatePrefs({ ...defaults, deviceGpu: 'yes' }), /类型/)
  assert.throws(() => validatePrefs({ ...defaults, showTools: 1 }), /类型/)
  assert.equal(normalizeWidgetRight('QUOTA, quota, device', 'weather,device,music,quota'), 'device,quota')
  assert.equal(widgetOrder('music'), 'music,weather,device,quota')
  assert.equal(pluginOrder(''), 'weather,device,music,quota')
})

test('pluginsOnSide 包含关闭项并保持 widgetOrder 中的相对顺序', () => {
  const p = prefs({
    widgetOrder: 'quota,weather,music,device',
    widgetRight: 'music,device,quota',
    weather: true,
  })
  assert.deepEqual(pluginsOnSide(p, 'right'), ['quota', 'music', 'device'])
  assert.deepEqual(pluginsOnSide(p, 'left'), ['weather'])
  assert.deepEqual(pluginsOnSide(prefs({ widgetRight: '' }), 'left'), ['weather', 'device', 'music', 'quota'])
  assert.deepEqual(pluginsOnSide(prefs({ widgetRight: '' }), 'right'), [])
})

test('movePlugin 原地修改 widgetOrder 与 widgetRight，支持跨侧插入、同侧排序与省略 before 追加', () => {
  const p = prefs({ widgetOrder: 'weather,device,music,quota', widgetRight: 'music' })
  movePlugin(p, 'weather', 'right', 'music')
  assert.equal(p.widgetOrder, 'device,weather,music,quota')
  assert.equal(p.widgetRight, 'weather,music')
  assert.deepEqual(pluginsOnSide(p, 'right'), ['weather', 'music'])
  assert.deepEqual(pluginsOnSide(p, 'left'), ['device', 'quota'])

  // Append to the end of the target side, omitting before.
  movePlugin(p, 'device', 'right')
  assert.deepEqual(pluginsOnSide(p, 'right'), ['weather', 'music', 'device'])
  assert.equal(p.widgetRight, 'weather,music,device')

  // Foreign before (not on target side) falls back to append on the target side.
  movePlugin(p, 'quota', 'left', 'music')
  assert.deepEqual(pluginsOnSide(p, 'left'), ['quota'])
  assert.deepEqual([...pluginsOnSide(p, 'left'), ...pluginsOnSide(p, 'right')].sort(), [...pluginKinds].sort())

  // Unknown id is a no-op and p is mutated in place.
  const before = { order: p.widgetOrder, right: p.widgetRight }
  movePlugin(p, 'unknown' as never, 'right')
  assert.deepEqual([p.widgetOrder, p.widgetRight], [before.order, before.right])
})

test('movePlugin 同侧前移、后移与空侧追加保持相对顺序不变', () => {
  const p = prefs({ widgetOrder: 'weather,device,music,quota', widgetRight: '' })
  movePlugin(p, 'quota', 'left', 'device')
  assert.deepEqual(pluginsOnSide(p, 'left'), ['weather', 'quota', 'device', 'music'])
  assert.equal(p.widgetOrder, 'weather,quota,device,music')
  movePlugin(p, 'weather', 'left', 'music')
  assert.deepEqual(pluginsOnSide(p, 'left'), ['quota', 'device', 'weather', 'music'])
  movePlugin(p, 'quota', 'right')
  assert.deepEqual(pluginsOnSide(p, 'left'), ['device', 'weather', 'music'])
  assert.deepEqual(pluginsOnSide(p, 'right'), ['quota'])
})

test('旧 JSON 迁移：部分 Settings 缺省 device 时保留旧默认开启，显式配置与顺序原样保留', () => {
  const legacy = decode(
    JSON.stringify({
      Version: 1,
      items: [],
      Settings: { tools: [], weather: true, widgetOrder: 'music,quota,device,weather' },
    }),
  )
  assert.equal(legacy.prefs?.device, true)
  assert.equal(legacy.prefs?.weather, true)
  assert.equal(legacy.prefs?.widgetOrder, 'music,quota,device,weather')
  assert.equal(legacy.prefs?.widgetRight, '')
  assert.equal(legacy.prefs?.showTools, true)

  const explicit = decode(
    JSON.stringify({
      Version: 1,
      items: [],
      Settings: { tools: [], device: false, weather: false, music: true, widgetOrder: 'device,music,quota,weather' },
    }),
  )
  assert.equal(explicit.prefs?.device, false)
  assert.equal(explicit.prefs?.music, true)
  assert.equal(explicit.prefs?.widgetOrder, 'device,music,quota,weather')

  const fresh = decode(JSON.stringify({ Version: 1, items: [] }))
  assert.equal(fresh.prefs, undefined)
  const roundtrip = decode(encode(explicit.items, explicit.prefs))
  assert.deepEqual(roundtrip.prefs, explicit.prefs)
})

test('损坏的设置不能被当成新安装或隐式启用监控', () => {
  for (const Settings of ['broken', [], { tools: [], device: null }]) {
    assert.throws(() => decode(JSON.stringify({ Version: 1, items: [], Settings })), /设置/)
  }
})

test('配置迁移：全新 SQLite 四插件全关；旧 config.json 迁移保留开关和顺序', async () => {
  await isolated(async (freshDir) => {
    const freshStore = new ConfigStore(freshDir)
    const fresh = await freshStore.load()
    for (const kind of pluginKinds) assert.equal(fresh.prefs?.[kind], false, kind)
    assert.equal(fresh.prefs?.showTools, true)

    await isolated(async (legacyDir) => {
      const legacyPrefs = validatePrefs({
        tools: [],
        device: true,
        weather: true,
        music: false,
        quota: false,
        widgetOrder: 'quota,music,weather,device',
      })
      await writeFile(join(legacyDir, 'config.json'), encode([], legacyPrefs), 'utf8')
      const legacyStore = new ConfigStore(legacyDir)
      const migrated = await legacyStore.load()
      assert.equal(migrated.warning?.includes('已迁移'), true)
      assert.equal(migrated.prefs?.device, true)
      assert.equal(migrated.prefs?.weather, true)
      assert.equal(migrated.prefs?.widgetOrder, 'quota,music,weather,device')

      // Saving only layout fields persists and survives a reload.
      const saved = await legacyStore.save({
        revision: migrated.revision,
        items: [],
        prefs: { ...migrated.prefs!, widgetRight: 'device', widgetOrder: 'device,quota,music,weather' },
      })
      assert.ok(saved.ok, saved.ok ? '' : saved.message)
      const reopened = await new ConfigStore(legacyDir).load()
      assert.equal(reopened.prefs?.widgetRight, 'device')
      assert.equal(reopened.prefs?.widgetOrder, 'device,quota,music,weather')
      assert.deepEqual(pluginsOnSide(reopened.prefs!, 'right'), ['device'])
      assert.deepEqual(pluginsOnSide(reopened.prefs!, 'left'), ['quota', 'music', 'weather'])
    })
  })
})

test('旧 SQLite 中缺少新增偏好行时回落默认值，已存插件开关不受影响', async () => {
  await isolated(async (dir) => {
    const { db } = openDatabase(join(dir, 'quickdock.sqlite'), true)
    const old = validatePrefs({ tools: [], device: true })
    writeDatabase(db, { revision: 3, items: [], prefs: old, checks: {} })
    db.exec('DELETE FROM settings WHERE key IN (\'deviceGpu\',\'quotaProvider\',\'quotaInterval\',\'showTools\',\'widgetRight\')')
    db.prepare('UPDATE settings SET value = ? WHERE key = ?').run('device,music', 'widgetOrder')
    db.exec('COMMIT')
    db.close()

    const store = new ConfigStore(dir)
    const loaded = await store.load()
    assert.equal(loaded.prefs?.device, true)
    assert.equal(loaded.prefs?.deviceGpu, true)
    assert.equal(loaded.prefs?.quotaProvider, 'auto')
    assert.equal(loaded.prefs?.quotaInterval, 2)
    assert.equal(loaded.prefs?.showTools, true)
    assert.equal(loaded.prefs?.widgetRight, '')
    assert.equal(loaded.prefs?.widgetOrder, 'device,music,weather,quota')
  })
})
