// Exercise the real Dock preload, SQLite store and settings draft using a temporary profile.
const { launch, until, assert } = require('./helpers/harness.cjs')

const h = launch({
  argv: ['--preview'],
  config: {
    items: [{ Id: 'e1', Name: '入口', Type: 'App', Target: 'C:\\Windows\\notepad.exe', Arguments: '', WorkingDirectory: '' }],
    Settings: { tools: [], device: true, music: true, widgetOrder: 'device,music,quota,weather', city: '青岛' },
  },
})
const stop = h.deadline()
async function run() {
  const dock = await h.dock()
  const read = () => h.js(dock, 'window.quickDock.snapshot().then(r => r.value)')
  const save = (data) => h.js(dock, `window.quickDock.savePluginLayout(${JSON.stringify(data)})`)
  const side = () => h.js(dock, `(() => {
    const plugin = document.querySelector('[data-widget=device]')
    const app = document.querySelector('.strip [data-id=e1]')
    if (!plugin || !app) return ''
    return plugin.getBoundingClientRect().left > app.getBoundingClientRect().left ? 'right' : 'left'
  })()`)
  await until(async () => (await side()) === 'left', '旧版配置启用设备插件，默认在应用左侧')
  const initial = await read()
  const layout = { revision: initial.revision, widgetOrder: 'music,quota,weather,device', widgetRight: 'device' }
  for (const data of [null, { ...layout, widgetOrder: 'device' }, { ...layout, widgetRight: 'device,device' },
    { ...layout, widgetRight: 'other' }, { ...layout, widgetRight: 1 }]) {
    assert.equal((await save(data)).code, 'INVALID')
  }
  const saved = await save({ ...layout, city: '覆盖', prefs: { device: false }, items: [] })
  assert.equal(saved.ok, true, saved.message)
  assert.equal(saved.value.revision, initial.revision + 1)
  assert.deepEqual(saved.value.items, initial.items)
  assert.deepEqual(saved.value.prefs, { ...initial.prefs, widgetOrder: layout.widgetOrder, widgetRight: 'device' })
  assert.equal((await save(layout)).code, 'CONFLICT')
  await until(async () => (await side()) === 'right', '设备插件跨过应用区')
  assert.equal(h.readProfile().Settings.widgetRight, 'device')
  assert.equal(h.readProfile().Settings.widgetOrder, layout.widgetOrder)

  // Real pointer-free HTML5 drag flow on the rendered Dock: only music & device are enabled.
  const zoneKinds = (side) =>
    h.js(dock, `[...document.querySelectorAll('.plugin-zone.${side} [data-widget]')].map((e) => e.dataset.widget)`)
  const dragPlugin = (kind, selector, position = 'end') =>
    h.js(dock, `(() => {
      const src = document.querySelector('.plugin-zone [data-widget="${kind}"]')
      const target = document.querySelector(${JSON.stringify(selector)})
      if (!src || !target) throw Error('缺少拖拽元素 ' + kind + ' -> ' + ${JSON.stringify(selector)})
      const dt = new DataTransfer()
      const r = target.getBoundingClientRect()
      const clientX = ${position === 'before' ? 'r.left + 3' : 'r.right - 3'}
      const clientY = r.top + r.height / 2
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }))
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY }))
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientX, clientY }))
      src.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dt }))
      return true
    })()`)
  assert.deepEqual(await zoneKinds('left'), ['music'])
  assert.deepEqual(await zoneKinds('right'), ['device'])

  // Cross the app area from left to right (right end), leaving the left side empty.
  assert.equal(await dragPlugin('music', '.plugin-zone.right'), true)
  await until(async () => (await zoneKinds('right')).join(',') === 'device,music' && (await zoneKinds('left')).length === 0, 'music 跨应用区拖到右侧')
  assert.equal((await read()).prefs.widgetRight, 'device,music')
  assert.equal(h.readProfile().Settings.widgetRight, 'device,music')

  // Move device into the now-empty left side; right side is left with music.
  assert.equal(await dragPlugin('device', '.plugin-zone.left'), true)
  await until(async () => (await zoneKinds('left')).join(',') === 'device' && (await zoneKinds('right')).join(',') === 'music', 'device 移入空左侧')
  assert.equal((await read()).prefs.widgetRight, 'music')
  assert.equal(h.readProfile().Settings.widgetRight, 'music')

  // Same-side ordering: put device at the end of the right side, then drag it before music.
  await dragPlugin('device', '.plugin-zone.right')
  await until(async () => (await zoneKinds('right')).join(',') === 'music,device' && (await zoneKinds('left')).length === 0, 'device 移到右侧末尾')
  await dragPlugin('device', '.plugin-zone.right [data-widget="music"]', 'before')
  await until(async () => (await zoneKinds('right')).join(',') === 'device,music', 'device 在右侧排到 music 前')
  const reordered = await read()
  assert.equal(reordered.prefs.widgetRight, 'device,music')
  assert.equal(h.readProfile().Settings.widgetRight, 'device,music')
  assert.equal(h.readProfile().Settings.widgetOrder, reordered.prefs.widgetOrder)
  console.log('PASS 插件真实拖拽：跨侧移动、移入空侧、同侧排序与 SQLite 持久化')

  await h.js(dock, "window.quickDock.edit('settings')")
  const editor = await h.editor()
  const beforeLock = await read()
  const back = { widgetOrder: beforeLock.prefs.widgetOrder, widgetRight: '', revision: beforeLock.revision }
  assert.equal((await save(back)).code, 'CONFLICT', '保护编辑窗口当前草稿')
  assert.equal((await h.js(editor, `window.quickDock.savePluginLayout(${JSON.stringify(back)})`)).code, 'DENIED')
  const locked = await h.js(editor, `(async () => {
    const { revision, items, prefs } = (await window.quickDock.snapshot()).value
    prefs.lockLayout = true
    return window.quickDock.save({ revision, items, prefs })
  })()`)
  assert.equal(locked.ok, true, locked.message)
  editor.close()
  await until(() => editor.isDestroyed(), '关闭设置窗口')
  assert.equal((await save({ ...back, revision: locked.value.revision })).code, 'DENIED')
  assert.equal(h.readProfile().Settings.widgetRight, beforeLock.prefs.widgetRight)
  console.log('PASS 插件布局迁移、左右切换、持久化、版本冲突、角色权限、草稿保护与锁定')
}
h.run(run).finally(stop).then(() => h.finish(), (error) => h.finish(error))
