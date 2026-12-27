const { app, shell, BrowserWindow, nativeImage } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'QuickDock-icon-'))
for (const key of ['userData', 'sessionData', 'appData']) app.setPath(key, base)
const dir = path.join(base, 'electron-v1')
fs.mkdirSync(dir)
const target = path.join(process.env.SystemRoot, 'System32', 'notepad.exe')
const icon = path.resolve(__dirname, '../build/QuickDock-Mint.ico')
const items = [{ target }, { target, icon, iconIndex: 0 }, { target: path.join(base, 'removed.exe') }].map(
  (opts, i) => {
    const link = path.join(base, '测试 快捷方式' + i + '.lnk')
    assert.ok(shell.writeShortcutLink(link, 'create', opts))
    return { Id: require('node:crypto').randomUUID(), Name: 'Link' + i, Type: 'App', Target: link }
  },
)
const real = process.env.QUICKDOCK_TEST_LINK
if (real) items.push({ Id: require('node:crypto').randomUUID(), Name: 'Real', Type: 'App', Target: real })
fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
  Version: 1, items, Settings: { tools: [], weather: false, device: false, quota: false, music: false },
}))
process.argv.push('--preview')
require('../out/main/index.js')
async function run() {
  await app.whenReady()
  const baseline = await app.getFileIcon(items[0].Target, { size: 'large' })
  let rows
  for (let i = 0; i < 60; i++) {
    await wait(100)
    const dock = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('#dock'))
    if (!dock) continue
    rows = await dock.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.strip .tile'), el => ({
      src: el.querySelector('img')?.src, status: el.querySelector('.status')?.className
    }))`)
    if (rows.length === items.length && rows.every(r => r.status) && rows.every((r, i) => i === 2 || r.src)) break
  }
  assert.equal(rows?.length, items.length)
  const icons = rows.map(row => nativeImage.createFromDataURL(row.src || ''))
  const generic = icons.map(img => img.toBitmap().equals(baseline.toBitmap()))
  console.log('generic:', generic, 'sizes:', icons.map(img => img.getSize().width), rows.map(r => r.status))
  assert.equal(generic[0], false)
  assert.equal(generic[1], false)
  assert.equal(icons[0].getSize().width, 128)
  assert.equal(icons[1].getSize().width, 128)
  assert.ok(!icons[0].toBitmap().equals(icons[1].toBitmap()))
  assert.match(rows[0].status, /ok/)
  assert.match(rows[2].status, /missing/)
  if (real) {
    assert.match(rows[3].status, /ok/)
    assert.ok(!generic[3] && !icons[3].isEmpty())
    const preview = path.join(base, 'shortcut.png')
    fs.writeFileSync(preview, icons[3].toPNG())
    console.log(preview)
  }
}
run().then(() => app.quit(), e => { console.error(e); app.exit(1) })
