// Exercise the renderer with synthetic widget data. No local accounts or weather calls are needed.
const { launch, until, assert } = require('./helpers/harness.cjs')
const h = launch({
  argv: ['--preview'],
  config: { Settings: { tools: [], widgetOrder: 'weather,device,quota,music', widgetRight: 'music', quotaInterval: 12 } },
})
const stop = h.deadline()
async function run() {
  const dock = await h.dock()
  const state = await h.js(dock, 'window.quickDock.snapshot().then(r => r.value)')
  dock.webContents.send('qd:snapshotChanged', {
    ...state, revision: state.revision + 1,
    prefs: { ...state.prefs, quota: true, music: true, weather: true, device: true, expandMs: 0, collapseMs: 0 },
  })
  dock.webContents.send('qd:widgets', { limits: [
    { provider: 'Codex', period: '5h', left: 52, reset: Date.now() / 1000 + 3600 },
    { provider: 'Codex', period: '7d', left: 76, reset: Date.now() / 1000 + 86400 },
  ], cpu: 37, mem: 75, gpu: 28, weather: {
    source: state.prefs.weatherSource, temp: 2, code: 1, humidity: 67, wind: 12,
    days: [], alerts: [], hours: [], time: '2026-12-29T09:35',
  } })
  await until(() => h.js(dock, `!!document.querySelector('[data-widget=quota]')`), '显示模拟额度')
  assert.equal(await h.js(dock, `document.querySelector('[data-widget=music] svg').getAttribute('fill')`), 'none')
  await h.click(dock, '[data-widget=quota]')
  await until(() => h.text(dock, 'section.quota .heading small'), '显示更新间隔')
  assert.equal(await h.text(dock, 'section.quota .heading small'), '每 12 分钟更新')
  assert.ok(await h.js(dock, `(() => {
    const rect = s => document.querySelector('section.quota ' + s).getBoundingClientRect()
    return rect('.refresh').left >= rect('.heading small').right + 6 && rect('.refresh').bottom <= rect('.account').top
  })()`), '刷新按钮在文字右侧且不遮挡额度')
  for (const [id, selector] of [['weather', '.summary'], ['device', '.device-panel'], ['music', '.player']]) {
    await h.click(dock, '[data-widget=' + id + ']')
    await until(() => h.js(dock, `!!document.querySelector('section.${id} ${selector}')`), id + ' 面板')
    assert.ok(await h.js(dock, `(() => {
      const panel = document.querySelector('section.${id}')
      const content = panel.querySelector('${selector}')
      return content.getBoundingClientRect().right <= panel.querySelector('.refresh').getBoundingClientRect().left - 6
        && content.scrollWidth <= content.clientWidth + 1
    })()`), id + ' 面板为刷新按钮预留空间')
  }
  await h.js(dock, `window.quickDock.edit('settings')`)
  const win = await h.editor()
  await until(() => h.js(win, `!!document.querySelector('[data-group=widgets]')`), '打开设置')
  if (await h.js(win, `!!document.querySelector('[data-action=close-guide]')`)) await h.click(win, '[data-action=close-guide]')
  await h.click(win, '[data-group=widgets]')
  const order = side => h.js(win, `Array.from(document.querySelectorAll('[data-plugin-zone=${side}] [data-plugin-kind]'), b => b.dataset.pluginKind)`)
  const drag = (id, dest) => h.js(win, `(() => {
    const src = document.querySelector('[data-plugin-kind=${id}]')
    const to = document.querySelector('${dest}')
    const dataTransfer = new DataTransfer()
    const clientY = to.getBoundingClientRect().top + 1
    for (const type of ['dragstart', 'dragover', 'drop', 'dragend']) {
      const el = type === 'dragstart' || type === 'dragend' ? src : to
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientY }))
    }
  })()`)
  await drag('music', '[data-plugin-kind=device]')
  assert.deepEqual(await order('left'), ['weather', 'music', 'device', 'quota'])
  assert.deepEqual(await order('right'), [])
  await drag('quota', '[data-plugin-zone=right]')
  await drag('device', '[data-plugin-kind=weather]')
  assert.deepEqual(await order('left'), ['device', 'weather', 'music'])
  await h.key(win, { selector: '[data-plugin-kind=device]', key: 'ArrowDown' })
  assert.deepEqual(await order('left'), ['weather', 'device', 'music'])
  assert.deepEqual(await order('right'), ['quota'])
  assert.equal(h.readProfile().Settings.widgetRight, 'music', '未保存时布局只写入草稿')
  await h.click(win, '[data-action=save-close]')
  await until(() => win.isDestroyed(), '保存插件位置')
  assert.equal(h.readProfile().Settings.widgetRight, 'quota')
  console.log('PASS 额度刷新布局、音乐图标、设置中拖放排序、空侧放置、键盘调整与保存')
}
h.run(run).finally(stop).then(() => h.finish(), error => h.finish(error))
