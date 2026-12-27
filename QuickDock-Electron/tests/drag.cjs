// Test only the isolated build, with a real disk-backed .lnk and no live user configuration.
const { app, BrowserWindow, shell } = require('electron')
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'QuickDock-drop-'))
for (const key of ['userData', 'sessionData', 'appData']) app.setPath(key, base)
const dir = path.join(base, 'profile')
fs.mkdirSync(dir)
const readProfile = require('./profile.cjs')
const config = path.join(dir, 'config.json')
fs.writeFileSync(
  config,
  JSON.stringify({
    Version: 1,
    items: [],
    Settings: { tools: [], weather: false, device: false, quota: false, music: false },
  }),
)
process.argv.push('--preview')
require('../out/main/index.js')
async function run() {
  await app.whenReady()
  const link = path.join(base, '测试 快捷方式.lnk')
  assert.ok(shell.writeShortcutLink(link, 'create', { target: process.execPath }))
  await wait(1600)
  const dock = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#dock'))
  assert.ok(dock?.isVisible())
  const client = dock.webContents.debugger
  client.attach('1.3')
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await client.sendCommand('Input.dispatchDragEvent', {
      type,
      x: 240,
      y: 18,
      data: { items: [], files: [link], dragOperationsMask: 1 },
    })
    await wait(120)
  }
  client.detach()
  for (let i = 0; i < 30 && !readProfile(dir).items.length; i++) await wait(100)
  const items = readProfile(dir).items
  assert.equal(items.length, 1)
  assert.equal(items[0].Target, link)
  assert.equal(items[0].Type, 'App')
  console.log(
    'PASS native shortcut drop to Dock saved once, shortcut still exists:',
    fs.existsSync(link),
  )
}
run().then(
  () => app.quit(),
  (e) => {
    console.error(e)
    app.exit(1)
  },
)
