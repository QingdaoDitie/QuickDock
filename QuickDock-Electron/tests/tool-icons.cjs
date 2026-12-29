// Run after pnpm build. All edits are confined to a temporary profile.
const { app, BrowserWindow, dialog, nativeImage, shell } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'QuickDock-tool-icons-'))
const dir = path.join(base, 'profile')
const root = path.join(base, 'tools')
fs.mkdirSync(dir)
fs.mkdirSync(root)
const exe = path.join(process.env.SystemRoot, 'System32', 'notepad.exe')
const copy = path.join(root, 'A-新程序.exe')
fs.copyFileSync(exe, copy)
const link = path.join(root, '新工具.lnk')
assert.ok(shell.writeShortcutLink(link, 'create', { target: exe }))
const stored = path.join(app.getPath('appData'), 'QuickDock', 'electron-v1')
const tools = process.argv.includes('--local')
  ? require('./profile.cjs')(stored).Settings.tools
  : [{ id: 'notepad', path: exe, name: 'Notepad', enabled: false }]
const config = path.join(dir, 'config.json')
const initial = JSON.stringify({
  Version: 1,
  items: [],
  Settings: {
    tools,
    weather: false,
    music: false,
    device: false,
    quota: false,
  },
})
fs.writeFileSync(config, initial)
for (const key of ['userData', 'sessionData', 'appData']) app.setPath(key, base)
process.argv.push('--manage')
require('../out/main/index.js')
async function run() {
  await app.whenReady()
  let editor
  for (let i = 0; i < 60; i++) {
    await wait(100)
    editor = BrowserWindow.getAllWindows().find(
      (w) => w.isVisible() && w.webContents.getURL().endsWith('#editor'),
    )
    if (editor) break
  }
  assert.ok(editor)
  const exec = (code) => editor.webContents.executeJavaScript(code)
  await exec("document.querySelector('[data-tab=tools]').click()")
  async function verify(expected) {
    let rows
    for (let i = 0; i < 50; i++) {
      await wait(100)
      rows = await exec(`Array.from(document.querySelectorAll('.tool'), el => ({
        enabled: el.querySelector('[role=switch]').checked,
        loaded: !!el.querySelector('.tool-icon img')?.naturalWidth,
      }))`)
      if (rows.length === expected.length && rows.every((row) => row.loaded)) break
    }
    assert.deepEqual(
      rows.map((r) => r.enabled),
      expected.map((t) => t.enabled),
    )
    const disabled = rows.filter((r) => !r.enabled)
    console.log('icons on disabled rows:', disabled.filter((r) => r.loaded).length, '/', disabled.length)
    for (const [i, t] of expected.entries()) {
      if (fs.existsSync(t.icon || t.path)) assert.ok(rows[i].loaded, 'missing icon on row ' + i)
    }
  }
  await verify(tools)
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
  await exec("document.querySelector('.scan').click()")
  await verify([...tools, { path: copy, enabled: false }, { path: link, enabled: false }])
  const preview = (name) => `Array.from(document.querySelectorAll('.tool')).find(el => el.querySelector('input[type=text]').value === ${JSON.stringify(name)}).querySelector('.tool-icon img').src`
  const last = preview('新工具')
  const before = await exec(last)
  assert.equal(await exec(preview('A-新程序')), before, '扫描新 EXE 和同目标快捷方式得到相同图标')
  assert.equal(nativeImage.createFromDataURL(before).getSize().width, 128)
  const folder = path.join(dir, 'tool-icons-v1')
  assert.ok(fs.readdirSync(folder).some((f) => f.endsWith('.png')))
  assert.ok(
    shell.writeShortcutLink(link, 'update', {
      icon: path.resolve(__dirname, '../build/QuickDock-Mint.ico'),
      iconIndex: 0,
    }),
  )
  const read = () => exec('window.quickDock.icon(' + JSON.stringify(link) + ',false)')
  assert.equal((await read()).value, before)
  await exec("document.querySelector('.rescan').click()")
  for (let i = 0; i < 60 && (await exec(last)) === before; i++) await wait(100)
  assert.notEqual(await exec(last), before)
  assert.equal((await read()).value, await exec(last))
  console.log('PASS cached until rescan; existing row refreshed without saving')
  await exec(`document.querySelector('[data-tab=items]').click()`)
  await exec(`document.querySelector('.actions button:first-child').click()`)
  const target = value => exec(`(() => {
    const input = document.querySelector('[aria-label=目标]')
    input.value = ${JSON.stringify(value)}
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  const entry = () => exec(`document.querySelector('nav .selected img')?.src`)
  await target('%SystemRoot%\\System32\\cmd.exe')
  await target('%SystemRoot%\\System32\\notepad.exe')
  for (let i = 0; i < 50 && (await entry()) !== before; i++) await wait(100)
  assert.equal(await entry(), before, '快速修改目标后显示最后一次选择的图标')
  await target('')
  assert.equal(await entry(), undefined, '清空目标不会保留旧图标')
  await exec(`document.querySelector('[data-tab=tools]').click()`)
  await exec("document.querySelector('.tool:last-child')?.scrollIntoView()")
  await wait(200)
  fs.writeFileSync(path.join(base, 'tool-icons.png'), (await editor.webContents.capturePage()).toPNG())
  console.log(base)
  assert.equal(fs.readFileSync(config, 'utf8'), initial)
}
// The scan marks the draft dirty; this test never saves, so exit without the quit prompt.
run().then(
  () => app.exit(0),
  (e) => {
    console.error(e)
    app.exit(1)
  },
)
