// Simulate edge motion without moving the user's pointer or querying the foreground application.
const { app, screen } = require('electron')
const { launch, until, wait, assert } = require('./helpers/harness.cjs')
const koffi = require('koffi')
const load = koffi.load
let blocked = false
koffi.load = (file, ...args) => {
  if (file !== 'shell32.dll' && file !== 'user32.dll') return load(file, ...args)
  const library = load(file, ...args)
  return {
    func(signature, ...params) {
      if (signature.includes('GetAsyncKeyState')) return () => 0
      if (signature.includes('SHQueryUserNotificationState')) return out => {
        out[0] = blocked ? 3 : 5
        return 0
      }
      return library.func(signature, ...params)
    },
  }
}
let cursor, area, away, dismiss
app.once('ready', () => {
  area = screen.getPrimaryDisplay().workArea
  cursor = away = { x: area.x + 1, y: area.y + 150 }
  screen.getCursorScreenPoint = () => cursor
})
const h = launch({
  argv: ['--settings'],
  config: { Settings: { tools: [], hotWidth: 30, edge: 4, delay: 100, showMs: 0, hideMs: 0 } },
  dialogs: { showOpenDialog: () => new Promise(resolve => {
    dismiss = () => resolve({ canceled: true, filePaths: [] })
  }) },
})
const stop = h.deadline()
async function run() {
  const editor = await h.editor()
  const visible = () => h.win('dock')?.isVisible()
  await until(() => h.js(editor, `!!document.querySelector('[data-group=motion]')`), '显示设置分组')
  await h.click(editor, '[data-action=close-guide]')
  await h.click(editor, '[data-group=motion]')
  const width = () => h.js(editor, `document.querySelector('[name=hotWidth]').valueAsNumber`)
  assert.equal(await width(), 30, '保留旧版宽度')
  await h.type(editor, '[name=hotWidth]', '68')
  await h.click(editor, '[data-level=area] button:last-child')
  assert.equal(await width(), 68, '改变高度不会覆盖宽度')
  await h.click(editor, '[data-hot-width] button:last-child')
  await h.click(editor, '[data-action=save]')
  await until(() => h.readProfile().Settings.hotWidth === 100, '全宽设置写入 SQLite')
  assert.equal(h.readProfile().Settings.edge, 8)
  await wait(550)
  blocked = true
  cursor = { x: area.x, y: area.y }
  await wait(360)
  assert.equal(visible(), false, '全屏时保持收起')
  blocked = false
  await until(visible, '设置窗口打开时左端可以唤出')
  await wait(600)
  assert.ok(visible(), '尚未离开宽热区时保持展开')
  cursor = away
  await until(() => !visible(), '离开后收起')
  await wait(550)
  const dialog = h.js(editor, `window.quickDock.pick('app')`)
  await until(() => dismiss, '等待文件选择器')
  cursor = { x: area.x + area.width - 1, y: area.y + 6 }
  await wait(360)
  assert.equal(visible(), false, '文件选择期间不会误唤出')
  dismiss()
  await dialog
  await until(visible, '设置打开时在右端触发，新的高度生效')
  assert.ok(editor.isVisible())
  console.log('PASS 编辑时触碰唤出、全屏保护、左右边界、持续悬停、独立宽高与保存')
}
h.run(run).finally(stop).then(() => h.finish(), error => h.finish(error))
