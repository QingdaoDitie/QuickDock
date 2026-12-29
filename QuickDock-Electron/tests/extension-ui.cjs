// Drive both windows with the real plugin metadata and an offline weather response.
const { shell } = require('electron')
const { launch, until, assert } = require('./helpers/harness.cjs')
const sample = require('../plugins/examples/coastal-weather.plugin.json')
const response = require('../plugins/examples/coastal-weather.response.json')
const path = require('node:path')
const fs = require('node:fs')
let opened
shell.openPath = async target => { opened = target; return '' }
const key = `plugin.${sample.id}.windUnit`
const unsafeText = '<img src=x onerror=alert(1)>'
const requests = []
global.fetch = async url => {
  requests.push(String(url))
  return Response.json({ ...response, rows: [{ title: unsafeText }] })
}
const h = launch({
  argv: ['--preview'],
  config: { Settings: { tools: [], weather: true, device: false, widgetRight: sample.id, [sample.id]: true } },
  prepare(profile) {
    fs.mkdirSync(path.join(profile, 'plugin-state'))
    fs.writeFileSync(path.join(profile, 'plugin-state', 'weather.seeded'), '1')
    const dir = path.join(profile, 'plugins')
    fs.mkdirSync(dir)
    const source = { ...sample.source, items: { pointer: '/rows', title: '{{title}}' } }
    fs.writeFileSync(path.join(dir, 'sample.plugin.json'), JSON.stringify({ ...sample, source }))
    fs.writeFileSync(path.join(dir, 'broken.plugin.json'), '{')
  },
})
const stop = h.deadline(20000)
async function run() {
  const dock = await h.dock()
  const text = `青岛 ${response.current.temperature_2m}°`
  const tile = `.right [data-widget="${sample.id}"]`
  await until(async () => (await h.text(dock, tile)) === text, '外部插件显示在应用右侧')
  await h.click(dock, tile)
  await until(async () => (await h.text(dock, 'section.extension'))?.includes('68%'), '列表与详情')
  assert.ok((await h.text(dock, 'section.extension')).includes(unsafeText))
  assert.equal(await h.js(dock, `document.querySelectorAll('section.extension img').length`), 0)
  assert.equal(requests.length, 1, '没有天气后台请求')
  assert.equal(new URL(requests[0]).searchParams.get('wind_speed_unit'), 'ms')
  await h.click(dock, 'section.extension .refresh')
  await until(() => requests.length === 2, '手动刷新当前插件')
  assert.equal((await h.js(dock, 'window.quickDock.openPluginDirectory()')).code, 'DENIED')
  await h.js(dock, `window.quickDock.edit('settings')`)
  const editor = await h.editor()
  await until(() => h.js(editor, `!!document.querySelector('[data-group=widgets]')`), '设置页')
  assert.equal(await h.js(editor, `!!document.querySelector('[data-group=weather]')`), false)
  await h.click(editor, '[data-action=close-guide]')
  await h.click(editor, '[data-group=widgets]')
  assert.equal(await h.js(editor, `!!document.querySelector('[data-plugin=weather]')`), false)
  await until(async () => (await h.text(editor, 'details.problem'))?.includes('broken.plugin.json'), '提示无效插件')
  assert.equal((await h.js(editor, `window.quickDock.city('北京', 'openmeteo')`)).code, 'NOT_FOUND')
  assert.equal(await h.js(editor, `document.querySelector('[name="${key}"]').value`), 'ms')
  assert.equal(await h.js(editor, `!!document.querySelector('[data-plugin="${sample.id}"] svg')`), true)
  await h.click(editor, '[data-action=open-plugins]')
  await until(() => opened, '打开用户插件目录')
  assert.ok(fs.statSync(opened).isDirectory() && opened.startsWith(h.base + path.sep))
  await h.js(editor, `(() => {
    const el = document.querySelector('[name="${key}"]')
    el.value = 'kmh'
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  await h.click(editor, '[data-plugin-kind="coastal-weather"]')
  await h.click(editor, '[data-action=save]')
  await until(() => h.readProfile().Settings[key] === 'kmh', '保存插件偏好')
  assert.equal(h.readProfile().Settings.widgetRight, '')
  assert.equal(h.readProfile().Settings.weather, undefined)
  console.log('PASS 外部插件左右布局、内置天气移除、显示文本隔离、目录与设置')
}
h.run(run).finally(stop).then(() => h.finish(), error => h.finish(error))
