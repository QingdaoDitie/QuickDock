// pnpm exec electron tests/packaged-plugins.cjs dist/preview/win-unpacked
// Run the packaged ASAR in Electron, keeping profile, cache and single-instance lock isolated.
const { app, BrowserWindow, dialog } = require('electron')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { assert, until } = require('./helpers/harness.cjs')
const resources = path.resolve(process.argv[2], 'resources')
const kit = path.join(resources, 'plugin-kit')
const stage = process.argv[3]
const base = stage ? process.argv[4] : fs.mkdtempSync(path.join(os.tmpdir(), 'qd-packaged-'))
for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, base)
const dir = path.join(base, 'QuickDock', 'portable', 'profile', 'plugins')
const weather = path.join(dir, 'weather.plugin.json')
const focus = path.join(dir, 'focus.plugin.json')

function parent() {
  const run = phase => {
    const result = spawnSync(process.execPath, [__filename, path.dirname(resources), phase, base], {
      timeout: 20000, encoding: 'utf8',
    })
    assert.equal(result.status, 0, `${phase} ${result.error ?? ''} ${result.stdout} ${result.stderr}`)
    console.log(result.stdout.trim())
  }
  assert.ok(fs.existsSync(path.join(kit, 'README.md')))
  run('first')
  fs.unlinkSync(weather)
  fs.copyFileSync(path.join(kit, 'examples', 'focus.plugin.json'), focus)
  run('install')
  assert.equal(fs.existsSync(weather), false)
  run('restart')
  fs.unlinkSync(focus)
  fs.copyFileSync(path.join(kit, 'builtin', 'weather.plugin.json'), weather)
  run('restore')
}

async function child() {
  app.on('web-contents-created', (_, contents) => {
    contents.on('console-message', (e, ...args) => { if (e.level === 'error' || args[0] === 3) console.error(e.message || args[1]) })
    contents.on('preload-error', (_e, _path, error) => console.error(error))
    contents.on('did-fail-load', (_e, code, message) => console.error(code, message))
  })
  Object.defineProperty(app, 'isPackaged', { value: true })
  Object.defineProperty(process, 'resourcesPath', { value: resources })
  dialog.showErrorBox = (title, message) => { console.error(title, message); app.exit(2) }
  process.argv.push(stage === 'restart' ? '--preview' : '--settings')
  require(path.join(resources, 'app.asar', 'out', 'main', 'index.js'))
  await app.whenReady()
  const role = stage === 'restart' ? 'dock' : 'editor'
  const w = await until(() => BrowserWindow.getAllWindows().find(w => w.isVisible() && w.webContents.getURL().endsWith('#' + role)), role)
  const js = code => w.webContents.executeJavaScript(code)
  const click = s => js(`document.querySelector('${s}').click()`)
  const exists = s => js(`!!document.querySelector('${s}')`)
  const manifests = await js('window.quickDock.pluginManifests().then(r => r.value.map(m => m.id))')
  assert.equal(manifests.includes('weather'), ['first', 'restore'].includes(stage))
  assert.equal(manifests.includes('focus'), ['install', 'restart'].includes(stage))
  if (role === 'editor') {
    await until(() => exists('[data-group=widgets]'), '设置页')
    assert.equal(await exists('[data-group=weather]'), stage !== 'install')
    if (await exists('[data-action=close-guide]')) await click('[data-action=close-guide]')
    await click('[data-group=widgets]')
    assert.equal(await exists('[data-plugin=focus]'), stage === 'install')
    if (stage === 'install') {
      assert.equal(await js(`document.querySelector('[name=focus]').checked`), false)
      await click('[name=focus]')
      await click('[data-action=save]')
      await until(() => js('window.quickDock.snapshot().then(r => r.value.prefs.focus)'), '保存离线插件')
    }
  } else {
    await until(() => js(`document.querySelector('[data-widget=focus]')?.textContent.includes('25')`), '持久化的专注插件')
    await click('[data-widget=focus]')
    await until(() => js(`document.querySelector('section.extension')?.textContent.includes('休息 5 分钟')`), '专注详情')
  }
  console.log('PASS', stage, manifests.join(','))
}

Promise.resolve().then(stage ? child : parent).then(() => {
  if (!stage) try { fs.rmSync(base, { recursive: true, force: true }) } catch {}
  app.exit(0)
}, e => { console.error(e); app.exit(1) })
