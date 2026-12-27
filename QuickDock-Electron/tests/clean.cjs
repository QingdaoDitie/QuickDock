const { app, BrowserWindow } = require('electron')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict')
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-clean-'))
const old = path.join(base, 'QuickDock', 'electron-v1')
fs.mkdirSync(old, { recursive: true })
if (process.argv.includes('--local')) {
  const source = path.join(app.getPath('appData'), 'QuickDock', 'electron-v1')
  for (const file of ['quickdock.sqlite', 'imported-dock', 'icons']) {
    if (fs.existsSync(path.join(source, file)))
      fs.cpSync(path.join(source, file), path.join(old, file), { recursive: true })
  }
} else
  fs.writeFileSync(
    path.join(old, 'config.json'),
    JSON.stringify({ Version: 1, items: [], Settings: { music: true, tools: [] } }),
  )
const expected = require('./profile.cjs')(old)
for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, base)
process.argv.push('--manage')
require('../out/main/index.js')
async function run() {
  await app.whenReady()
  let win
  for (let i = 0; i < 80; i++) {
    await new Promise((resolve) => setTimeout(resolve, 150))
    win = BrowserWindow.getAllWindows().find(
      (w) => w.isVisible() && w.webContents.getURL().endsWith('#editor'),
    )
    if (win) break
  }
  assert.ok(win)
  async function get(method) {
    const result = await win.webContents.executeJavaScript('window.quickDock.' + method + '()')
    if (result.ok === false) throw Error(JSON.stringify(result))
    return result.value ?? result
  }
  const fresh = await get('snapshot')
  assert.equal(fresh.items.length, 0)
  assert.equal(fresh.prefs.tools.length, 0)
  for (const key of ['weather', 'music', 'quota']) assert.equal(fresh.prefs[key], false)
  const draft = await get('importPrevious')
  assert.equal(draft.items.length, expected.items.length)
  assert.deepEqual(
    draft.prefs.tools.map((t) => [t.id, t.enabled]),
    expected.Settings.tools.map((t) => [t.id, t.enabled]),
  )
  if (!process.argv.includes('--local')) assert.equal(draft.prefs.music, true)
  assert.deepEqual((await get('snapshot')).prefs, fresh.prefs)
  assert.deepEqual(require('./profile.cjs')(old), expected)
  console.log(
    'clean OK, preview',
    draft.items.length,
    draft.prefs.tools.length,
    Object.keys(draft.icons ?? {}).length,
  )
}
run().then(
  () => app.exit(0),
  (e) => {
    console.error(e)
    app.exit(1)
  },
)
