import test from 'node:test'
import assert from 'node:assert/strict'
import { defaults } from '../src/shared/prefs'
import { pluginRegistry, pluginsOnSide } from '../src/shared/plugins'
import { autoCompact, dockWindowSize } from '../src/shared/dockLayout'
import type { Prefs } from '../src/shared/contracts'
import { enabledOnSide, planPluginMove } from '../src/renderer/src/dock/layout'
import { dockWindowSize as mainDockWindowSize } from '../src/main/dock/controller'

function prefs(patch: Partial<Prefs> = {}): Prefs {
  return { ...defaults, widgetOrder: 'weather,device,music,quota', widgetRight: '', ...patch }
}

test('Dock 分区渲染过滤关闭项，pluginsOnSide 仍保留关闭项', () => {
  const p = prefs({ weather: true, device: false, music: true, quota: false, widgetRight: 'music' })
  assert.deepEqual(enabledOnSide(p, 'left'), ['weather'])
  assert.deepEqual(enabledOnSide(p, 'right'), ['music'])
  assert.deepEqual(pluginsOnSide(p, 'left'), ['weather', 'device', 'quota'])
  assert.deepEqual(pluginsOnSide(p, 'right'), ['music'])
})

test('插件移动支持同侧排序、跨应用区移动、空侧追加与 lockLayout', () => {
  const base = prefs({ weather: true, device: true, music: true })
  // Reorder left side: move weather before music.
  const reorder = planPluginMove(base, 'weather', 'left', 'music')!
  assert.ok(reorder)
  assert.deepEqual(pluginsOnSide({ ...base, ...reorder }, 'left'), ['device', 'weather', 'music', 'quota'])
  assert.deepEqual(enabledOnSide({ ...base, ...reorder }, 'left'), ['device', 'weather', 'music'])
  assert.equal(reorder.widgetRight, '')

  // Move quota (disabled but positionable) or weather across the app area to an empty right side.
  const cross = planPluginMove(base, 'weather', 'right')!
  assert.deepEqual(pluginsOnSide({ ...base, ...cross }, 'right'), ['weather'])
  assert.deepEqual(enabledOnSide({ ...base, ...cross, weather: true }, 'left'), ['device', 'music'])

  // Insert before an existing right-side item.
  const two = prefs({ weather: true, device: true, music: true, quota: true, widgetRight: 'quota' })
  const inserted = planPluginMove(two, 'device', 'right', 'quota')!
  assert.deepEqual(pluginsOnSide({ ...two, ...inserted }, 'right'), ['device', 'quota'])

  // Locked layout or no-op drops produce nothing to save.
  assert.equal(planPluginMove(prefs({ lockLayout: true }), 'weather', 'right'), null)
  assert.equal(planPluginMove(base, 'quota', 'left'), null)
  assert.equal(planPluginMove(base, 'weather', 'left', 'weather'), null)
})

test('窗口宽度使用 pluginRegistry 尺寸元数据并自动紧凑，主进程与渲染端一致', () => {
  const p = prefs({
    weather: true,
    device: true,
    music: true,
    quota: true,
    compactWidgets: false,
    size: 40,
    gap: 10,
    largeTargets: true,
  })
  const fullWidth = 3 * (40 + 10 + 12 + 8) + pluginRegistry.weather.width + pluginRegistry.device.width + pluginRegistry.music.width + pluginRegistry.quota.width + 40 + 90 + 74
  const max = Math.min(1920, 1100)
  assert.equal(autoCompact(p, 3, 1920), fullWidth > max)

  // Narrow screen forces automatic compact; manual compactWidgets also forces it.
  assert.equal(autoCompact(p, 3, 520), true)
  assert.equal(autoCompact(prefs({ weather: true, compactWidgets: true }), 1, 1920), true)

  // showTools hides the toolbox button and reduces required width.
  const withTools = dockWindowSize(p, 3, 1920)
  const withoutTools = dockWindowSize({ ...p, showTools: false }, 3, 1920)
  assert.equal(withTools.width - withoutTools.width, 40)

  // Renderer and main process share the exact same function reference from shared/dockLayout.
  assert.equal(mainDockWindowSize, dockWindowSize)
  for (const avail of [420, 520, 900, 1920]) {
    for (const compactPref of [false, true]) {
      const q = { ...p, compactWidgets: compactPref, showTools: compactPref }
      assert.deepEqual(dockWindowSize(q, 5, avail), mainDockWindowSize(q, 5, avail))
    }
  }
})
