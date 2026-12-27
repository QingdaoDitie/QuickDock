// Run after electron-vite build with pnpm exec electron tests/editor-close.cjs.
const { app, BrowserWindow, dialog } = require('electron')
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const base = mkdtempSync(join(tmpdir(), 'qd-editor-'))
for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, base)
let prompts = 0
let answer = 0
dialog.showMessageBoxSync = () => {
  prompts++
  return answer
}
process.argv.push('--manage')
require('../out/main/index.js')
async function until(read) {
  for (let i = 0; i < 100; i++) {
    const result = read()
    if (result) return result
    await wait(50)
  }
  throw Error('等待窗口状态超时')
}
async function run() {
  await app.whenReady()
  const find = (role) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('#' + role))
  const editor = () => until(() => find('editor')?.isVisible() && find('editor'))
  let win = await editor()
  const runJS = (code) => win.webContents.executeJavaScript(code).catch(error => {
    console.error('Editor action failed:', code)
    throw error
  })
  await runJS("document.querySelector('.empty button').click()")
  await runJS(`document.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', bubbles: true, cancelable: true
  }))`)
  await wait(100)
  assert.equal(prompts, 0)
  await runJS("document.querySelector('footer .primary').click()")
  assert.match(await runJS("document.querySelector('[role=alert]').textContent"), /有效目标/)
  await runJS("document.querySelector('[title=关闭]').click()")
  await until(() => prompts === 1)
  app.once('will-quit', () => app.exit(1))
  app.quit()
  assert.equal(prompts, 2)
  assert.ok(win.isVisible())
  assert.ok((await runJS('window.quickDock.snapshot()')).ok)
  await runJS(`{
    const field = document.querySelector('[aria-label=目标]')
    field.value = ${JSON.stringify(process.execPath)}
    field.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('footer .primary').click()
  }`)
  await until(() => win.isDestroyed())
  assert.equal(prompts, 2)
  const dock = find('dock')
  await dock.webContents.executeJavaScript("window.quickDock.edit('manage')")
  win = await editor()
  const original = await runJS("document.querySelector('input').value")
  for (const value of ['changed', original]) {
    await runJS(`{
      const field = document.querySelector('input')
      field.value = ${JSON.stringify(value)}
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }`)
  }
  await wait(100)
  win.close()
  await until(() => win.isDestroyed())
  assert.equal(prompts, 2)
  await dock.webContents.executeJavaScript("window.quickDock.edit('add')")
  win = await editor()
  answer = 1
  win.close()
  await until(() => win.isDestroyed())
  assert.equal(prompts, 3)
  console.log('editor close OK')
}
run().then(() => app.exit(0), (error) => {
  console.error(error)
  app.exit(1)
})
