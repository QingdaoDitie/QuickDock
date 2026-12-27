import test from 'node:test'
import assert from 'node:assert/strict'
import { defaults, validatePrefs } from '../src/shared/prefs'
import { parseXiaomi, xiaomiCity } from '../src/main/widgets/xiaomi'
import { presets, selected, levels, detail } from '../src/renderer/src/editor/presets'
import { themes, themeVars } from '../src/renderer/src/theme'

test('旧配置保留自定义参数，选择档位时只更新这一组', () => {
  const p = validatePrefs({ tools: [], size: 37, toolsSize: 23, gap: 8, delay: 435, showMs: 189 })
  assert.equal(p.weatherSource, 'openmeteo')
  assert.equal(selected(p, presets.density), -1)
  for (const preset of Object.values(presets)) {
    preset.options.forEach(([, values], i) => {
      const next = validatePrefs({ ...p, ...values })
      assert.equal(selected(next, preset), i)
      assert.deepEqual(next, { ...p, ...values })
    })
  }
  assert.throws(() => validatePrefs({ ...p, theme: 'unknown' }))
  assert.throws(() => validatePrefs({ ...p, weatherSource: 'invalid' }))
})
test('原值在同一排中可选，切换后可精确恢复保存参数', () => {
  const saved = { ...defaults, delay: 435, showMs: 175, hideMs: 185, size: 37 }
  for (const [key, preset] of Object.entries(presets)) {
    const choices = levels(key, saved)
    assert.equal(choices.options.length, preset.options.length)
    assert.equal(selected(saved, choices), choices.original)
    const changed = { ...saved, ...choices.options[(choices.original + 1) % choices.options.length][1] }
    Object.assign(changed, choices.options[choices.original][1])
    assert.deepEqual(changed, saved)
  }
  assert.equal(detail(saved, 'delay'), '435 ms')
  assert.match(detail(saved, 'animation'), /175 \/ 185 ms/)
  assert.equal(levels('density', defaults).original, 1)
})
test('整套主题在深浅两种模式下主文字和按钮均有足够对比度', () => {
  function luminance(hex: string) {
    const [r, g, b] = hex
      .slice(1)
      .match(/../g)!
      .map((s) => parseInt(s, 16) / 255)
      .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  for (const theme of Object.keys(themes) as (keyof typeof themes)[])
    for (const dark of [false, true]) {
      const v = themeVars(validatePrefs({ ...defaults, theme, dark }))
      for (const [a, b] of [
        ['--primary', '--onPrimary'],
        ['--surface', '--onSurface'],
        ['--primaryContainer', '--onPrimaryContainer'],
        ['--surfaceContainer', '--onSurfaceVariant'],
      ] as const) {
        const x = luminance(v[a]),
          y = luminance(v[b])
        assert.ok((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) >= 4.5)
      }
    }
})
test('小米城市定位、日期、温度、雪天和缺失降水字段', () => {
  const place = xiaomiCity({
    latitude: '39.904',
    longitude: '116.4',
    locationKey: 'weathercn:101010100',
    name: '北京',
  })
  assert.equal(place.lat, 39.904)
  const value = parseXiaomi({
    current: {
      pubTime: '2026-12-31T23:50:00+08:00',
      temperature: { value: '-3' },
      humidity: { value: '61' },
      weather: '14',
      wind: { speed: { value: '9.5' } },
    },
    forecastDaily: {
      temperature: { value: [{ from: '1', to: '-6' }] },
      weather: { value: [{ from: '0', to: '1' }] },
      sunRiseSet: { value: [{ from: '2026-12-31T07:32:00+08:00', to: '' }] },
    },
  })
  assert.equal(value.time, '2026-12-31T23:50')
  assert.equal(value.code, 73)
  assert.deepEqual(value.days, [{ date: '12-31', min: -6, max: 1, code: 0, rain: null }])
  assert.deepEqual(value.hours, [])
})
