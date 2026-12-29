// Shared bootstrap for Electron window tests.
// Every test gets its own temporary profile; dialogs and selected IPC channels can be doubled.
// Call launch() before requiring the main bundle, as the existing scripts do inline.
const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const readProfile = require('../profile.cjs')

function describe() {
  return BrowserWindow.getAllWindows()
    .map((w) => {
      const role = w.webContents.getURL().split('#')[1] || '?'
      return role + (w.isVisible() ? '' : '(hidden)') + (w.isMinimized() ? '(min)' : '')
    })
    .join(', ')
}

// Poll until read() returns a truthy value. Timeouts name the stage and the live windows.
async function until(read, label, timeout = 8000) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    try {
      last = await read()
    } catch (e) {
      last = undefined
      if (!/Object has been destroyed|not ready|Target closed/.test(String(e))) throw e
    }
    if (last) return last
    await wait(40)
  }
  throw Error('等待超时：' + label + '；当前窗口：' + describe())
}

function launch(options = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-test-'))
  for (const key of ['appData', 'userData', 'sessionData']) app.setPath(key, base)
  const profile = path.join(base, 'profile')
  fs.mkdirSync(profile)
  if (options.config)
    fs.writeFileSync(
      path.join(profile, 'config.json'),
      JSON.stringify({ Version: 1, items: [], Settings: { tools: [] }, ...options.config }),
    )
  const prompts = { count: 0, answer: 0, last: undefined }
  dialog.showMessageBoxSync = (_window, box) => {
    prompts.count++
    prompts.last = box
    return prompts.answer
  }
  dialog.showMessageBox = async (_window, box) => {
    prompts.count++
    prompts.last = box
    return { response: prompts.answer, checkboxChecked: false }
  }
  for (const [name, value] of Object.entries(options.dialogs ?? {})) dialog[name] = value
  // Development-only seams of the main process (write pause, toast idle time).
  for (const [key, value] of Object.entries(options.env ?? {})) process.env[key] = String(value)
  if (options.delayIpc) {
    const handle = ipcMain.handle.bind(ipcMain)
    ipcMain.handle = (channel, listener) =>
      handle(channel, (event, ...args) => {
        const delay = options.delayIpc[channel]
        return delay
          ? wait(delay).then(() => listener(event, ...args))
          : listener(event, ...args)
      })
  }
  process.argv.push(...(options.argv ?? ['--manage']))
  options.prepare?.(profile)
  require('../../out/main/index.js')
  const win = (role) =>
    BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#' + role))
  const js = async (target, code) => {
    const w = typeof target === 'string' ? win(target) : target
    if (!w || w.isDestroyed()) throw Error('窗口不存在：' + String(target) + '；当前窗口：' + describe())
    return w.webContents.executeJavaScript(code).catch((error) => {
      console.error('页面脚本失败：' + code.slice(0, 200))
      throw error
    })
  }
  // Emulate typing into a Vue-controlled input through its native value setter.
  const type = (target, selector, value) =>
    js(
      target,
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) throw Error('找不到输入框 ' + ${JSON.stringify(selector)})
        el.focus()
        Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
        return el.value
      })()`,
    )
  const click = (target, selector) =>
    js(
      target,
      `(() => {
        const el = document.querySelector(${JSON.stringify(selector)})
        if (!el) throw Error('找不到元素 ' + ${JSON.stringify(selector)})
        el.click()
        return true
      })()`,
    )
  const text = (target, selector) =>
    js(target, `document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? null`)
  const key = (target, init) =>
    js(
      target,
      `(function(){
        const init = ${JSON.stringify(init)}
        const target = init.selector ? document.querySelector(init.selector) : document.activeElement
        target.dispatchEvent(new KeyboardEvent(init.type || 'keydown', { bubbles: true, cancelable: true, ...init }))
        return true
      })()`,
    )
  const editor = () =>
    until(async () => {
      const w = win('editor')
      return w && w.isVisible() && !w.webContents.isLoading() && w
    }, '编辑器窗口可见且加载完成')
  const dock = () =>
    until(async () => {
      const w = win('dock')
      return w && w.isVisible() && !w.webContents.isLoading() && w
    }, 'Dock 窗口可见且加载完成')
  return {
    base,
    profile,
    prompts,
    win,
    js,
    type,
    click,
    text,
    key,
    editor,
    dock,
    until,
    describe,
    readProfile: () => readProfile(profile),
    // Guard against a hung test so CI reports a stage instead of waiting forever.
    deadline(ms = options.deadline ?? 90000) {
      const timer = setTimeout(() => {
        console.error('测试超时；当前窗口：' + describe())
        app.exit(2)
      }, ms)
      return () => clearTimeout(timer)
    },
    async run(body) {
      await app.whenReady()
      return body()
    },
    async finish(error) {
      if (error) console.error(error)
      if (!options.keep) {
        // Chromium still holds profile files until exit; leftovers in the temp folder are harmless.
        try {
          fs.rmSync(base, { recursive: true, force: true })
        } catch {}
      } else console.log('测试目录', base)
      app.exit(error ? 1 : 0)
    },
  }
}
module.exports = { launch, until, assert, wait, describe }
