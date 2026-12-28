// B04 / C01 / C03 / C05 / C06: closing and quitting while edits or writes are in flight.
// Every scene needs its own process (the main bundle loads once), so this file re-executes
// itself per scene and aggregates the results.
// Run after electron-vite build: pnpm exec electron tests/quit-guard.cjs
const { app, ipcMain } = require('electron')
const fs = require('node:fs')
const Module = require('node:module')
const { EventEmitter } = require('node:events')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

// B04: the renderer's dirty flag arrives late. Closing and quitting must still ask.
async function staleFlag() {
  const h = launch({ delayIpc: { 'qd:setDraftState': 800 } })
  try {
    await h.run(async () => {
      let quit = false
      // Let the quit finish naturally so the scene process exits with code 0.
      app.once('will-quit', () => {
        quit = true
      })
      const win = await h.editor()
      await h.click(win, '.empty button')
      await h.type(win, 'input', '未同步的草稿')
      await wait(100)
      win.close()
      // The renderer vetoes the unload; the main process asks for the real state and retries.
      await until(() => h.prompts.count === 1, '延迟脏标记下窗口关闭仍弹出确认')
      assert.ok(win.isVisible() && !win.isDestroyed())
      assert.equal(await h.js(win, "document.querySelector('input').value"), '未同步的草稿')
      console.log('PASS B04 延迟脏标记：窗口关闭确认一次，草稿保留')

      // Give the entry a valid target so the later save can succeed.
      await h.type(win, '[aria-label=目标]', process.execPath)
      await wait(900)
      app.quit()
      await until(() => h.prompts.count === 2, 'app.quit 时再次确认')
      await wait(1200)
      assert.equal(quit, false, '选择继续编辑后应用保持运行')
      assert.ok(win.isVisible() && !win.isDestroyed())
      // The cancelled quit must not poison the next ordinary close (stale decision).
      await h.click(win, 'footer [data-action=save]')
      await until(async () => (await h.text(win, '[role=alert]'))?.includes('已保存'), '保存并继续', 6000)
      assert.equal(await h.js(win, "!!document.querySelector('[data-dirty]')"), false)
      await wait(1000) // the delayed state report reaches the main process before the close
      await h.click(win, '[title=关闭]')
      await until(() => win.isDestroyed(), '取消退出后，已保存的草稿可以正常关闭', 6000)
      assert.equal(h.prompts.count, 2, '干净草稿关闭不再确认')
      console.log('PASS C05 取消退出后无残留判定，之后的普通关闭正常')

      // A new edit, then quit with discard: the application really exits.
      await h.win('dock').webContents.executeJavaScript("window.quickDock.edit('add')")
      const second = await h.editor()
      await h.type(second, 'input', '再次修改')
      await until(async () => h.prompts.answer === 0 && h.prompts.count === 2, '就绪')
      await wait(900)
      h.prompts.answer = 1
      app.quit()
      await until(() => quit, '放弃修改后应用退出', 6000)
      assert.equal(h.prompts.count, 3)
      assert.equal(h.readProfile().items.length, 1, '第一次保存的内容已落盘')
      console.log('PASS B04 app.quit 路径：确认一次，放弃后退出')
    })
  } finally {
    if (!app.isReady()) app.exit()
  }
}

// C06: quitting while the editor is saving keeps the application and explains why.
async function quitDuringSave() {
  const h = launch({ delayIpc: { 'qd:save': 1500 } })
  try {
    await h.run(async () => {
      let quit = false
      // Let the quit finish naturally so the scene process exits with code 0.
      app.once('will-quit', () => {
        quit = true
      })
      const win = await h.editor()
      await h.click(win, '.empty button')
      await h.type(win, '[aria-label=目标]', process.execPath)
      await wait(900)
      // The save request is in flight on the renderer side; the main handler has not started.
      h.click(win, 'footer [data-action=save-close]')
      await wait(200)
      app.quit()
      await until(() => h.win('toast')?.isVisible(), '保存中退出给出提示')
      assert.match(await h.js('toast', 'document.body.textContent'), /正在保存/)
      assert.equal(h.prompts.count, 0, '保存中不弹确认')
      assert.ok(win.isVisible() && !win.isDestroyed())
      await until(() => win.isDestroyed(), '保存完成后编辑器按原请求关闭', 6000)
      await wait(500)
      assert.equal(quit, false, '保存中退出被阻止后不会自动退出')
      app.quit()
      await until(() => quit, '之后可以正常退出')
      assert.equal(h.readProfile().items.length, 1)
      console.log('PASS C06 保存中退出：阻止并提示，保存完成后内容完整')
    })
  } finally {
    app.exit()
  }
}

// C01: a Dock write in progress holds the application together; afterwards the order is intact.
async function writeInProgress() {
  const tools = [
    { id: 'a', name: 'A', path: 'C:\\Windows\\System32\\notepad.exe', enabled: true },
    { id: 'b', name: 'B', path: 'C:\\Windows\\System32\\calc.exe', enabled: true },
  ]
  const h = launch({
    argv: ['--preview'],
    env: { QD_WRITE_PAUSE: 1500 },
    config: { Settings: { tools, weather: false, device: false, music: false, quota: false, previewMs: 0 } },
  })
  try {
    await h.run(async () => {
      let quit = false
      // Let the quit finish naturally so the scene process exits with code 0.
      app.once('will-quit', () => {
        quit = true
      })
      const dock = await h.dock()
      await wait(300)
      void h.js(dock, "window.quickDock.reorderTools({ from: 'b', to: 'a', revision: 0 })")
      await wait(300)
      app.quit()
      await until(() => h.win('toast')?.isVisible(), '写入中退出给出提示')
      assert.match(await h.js('toast', 'document.body.textContent'), /正在保存/)
      await wait(700)
      assert.equal(quit, false, '写入完成前不销毁资源')
      assert.deepEqual(h.readProfile().Settings.tools.map((t) => t.id), ['a', 'b'], '写入完成前磁盘仍是旧顺序')
      await until(
        () => h.readProfile().Settings.tools.map((t) => t.id).join() === 'b,a',
        '写入完成后新顺序落盘',
        6000,
      )
      app.quit()
      await until(() => quit, '写入完成后可以退出')
      console.log('PASS C01 写入中退出：阻止并提示，完成后顺序完整')
    })
  } finally {
    app.exit()
  }
}

// C01 + C03: with the editor open, a paused save blocks quitting and the installer cannot start.
async function pausedSaveWithEditor() {
  const h = launch({ argv: ['--manage'], env: { QD_WRITE_PAUSE: 1500 } })
  try {
    await h.run(async () => {
      let quit = false
      // Let the quit finish naturally so the scene process exits with code 0.
      app.once('will-quit', () => {
        quit = true
      })
      const win = await h.editor()
      await h.click(win, '.empty button')
      await h.type(win, '[aria-label=目标]', process.execPath)
      await wait(200)
      h.click(win, 'footer [data-action=save-close]')
      await until(
        () => h.js(win, "document.querySelector('[data-action=save]').textContent.includes('保存中')"),
        '保存开始',
      )
      await wait(300)
      // The main-process write is paused: quit is refused with feedback and no dialog.
      app.quit()
      await until(() => h.win('toast')?.isVisible(), '写入中退出给出提示')
      assert.equal(h.prompts.count, 0)
      assert.ok(win.isVisible() && !win.isDestroyed())
      // Install must not run in parallel with the write.
      const install = await h.js(win, "window.quickDock.update('install')")
      assert.equal(install.ok, false)
      assert.equal(install.code, 'CONFLICT')
      await until(() => win.isDestroyed(), '写入完成后窗口关闭', 6000)
      await wait(300)
      assert.equal(quit, false)
      app.quit()
      await until(() => quit, '之后可以正常退出')
      console.log('PASS C01/C03 保存中：退出被阻止并提示，安装请求被拒绝')
    })
  } finally {
    app.exit()
  }
}

// C05: discard grant is bound to install request + editor instance + draft version.
// Uses a fake electron-updater and fake install marker; quitAndInstall only calls app.quit().
async function installGrant() {
  const path = require('node:path')
  const os = require('node:os')
  const { DatabaseSync } = require('node:sqlite')
  const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'qd-fake-bin-'))
  fs.writeFileSync(path.join(fakeBin, 'QuickDock.installed'), '')
  Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })
  process.execPath = path.join(fakeBin, 'electron.exe')
  // Keep configureProfile() from moving userData away from the harness profile.
  const origSetPath = app.setPath.bind(app)
  let baseUserData = ''
  app.setPath = (name, value) => {
    if (name === 'userData') {
      if (!baseUserData) baseUserData = value
      else return
    }
    return origSetPath(name, value)
  }
  const updaterState = { installs: 0 }
  const fakeUpdater = new EventEmitter()
  fakeUpdater.autoDownload = false
  fakeUpdater.autoInstallOnAppQuit = false
  fakeUpdater.checkForUpdates = async () => ({ updateInfo: { version: '9.9.9' }, isUpdateAvailable: true })
  fakeUpdater.downloadUpdate = async () => ({})
  fakeUpdater.quitAndInstall = () => {
    updaterState.installs++
    app.quit()
  }
  const origLoad = Module._load
  Module._load = function (request, parent, isMain) {
    if (request === 'electron-updater') return { autoUpdater: fakeUpdater }
    return origLoad.call(this, request, parent, isMain)
  }
  const config = {
    items: [{ Id: 'g1', Type: 'App', Name: '原名称', Target: process.execPath, Arguments: '', WorkingDirectory: '' }],
    Settings: { tools: [], weather: false, device: false, music: false, quota: false, previewMs: 0 },
  }
  // execPath is replaced above only for the installed marker; keep a valid target in config.
  config.items[0].Target = 'C:\\Windows\\System32\\notepad.exe'
  const h = launch({ argv: ['--manage'], config })
  try {
    await h.run(async () => {
      let quit = false
      app.on('will-quit', (event) => {
        event.preventDefault()
        quit = true
      })
      let activeWin = await h.editor()
      const openSystem = async () => {
        await h.js(activeWin, "([...document.querySelectorAll('.tabs button')].find((b) => b.textContent.includes('设置'))).click()")
        await until(async () => (await h.text(activeWin, '.tabs button.chosen'))?.includes('设置'), '打开设置标签')
        await h.click(activeWin, '[data-group=system]')
        await until(async () => h.js(activeWin, `document.querySelector('[data-group=system]').classList.contains('selected')`), '打开系统与备份分组')
      }
      await openSystem()
      await h.js(activeWin, 'window.__confirmCount = 0; window.confirm = () => { window.__confirmCount++; return true }; true')
      const hasButton = (label) =>
        h.js(activeWin, `!![...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`)
      const clickButton = (label) =>
        h.js(activeWin, `([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})).click()`)
      const status = () => h.js(activeWin, "window.quickDock.update('status').then((r) => r.value)")
      const install = async () => {
        await until(async () => (await hasButton('重启并更新')) || (await hasButton('检查更新')), '更新卡片就绪', 15000)
        if (!(await hasButton('重启并更新'))) {
          await clickButton('检查更新')
          await until(() => hasButton('下载更新'), '检查完成出现下载按钮')
          await clickButton('下载更新')
          await until(() => hasButton('重启并更新'), '下载完成出现安装按钮')
        }
        await clickButton('重启并更新')
      }
      const diskNames = () => {
        const db = new DatabaseSync(path.join(app.getPath('userData'), 'profile', 'quickdock.sqlite'), { readOnly: true })
        try { return db.prepare('SELECT name FROM entries ORDER BY position').all().map((r) => r.name) }
        finally { db.close() }
      }
      const dirtyName = async (value) => {
        await h.click(activeWin, '.tabs button:first-child')
        await until(() => h.js(activeWin, "!!document.querySelector('.pair input')"), '入口名称输入框可见')
        await h.type(activeWin, '.pair input', value)
        await until(() => h.js(activeWin, "!!document.querySelector('[data-dirty]')"), '草稿已标脏')
        await openSystem()
      }

      // 0) Clean at confirm time, edited to dirty while prepareDiscard is held.
      const prompts0 = h.prompts.count
      let heldClean = null
      const origSendClean = activeWin.webContents.send.bind(activeWin.webContents)
      activeWin.webContents.send = (channel, ...args) => {
        if (channel === 'qd:prepareDiscard') heldClean = args[0]
        else origSendClean(channel, ...args)
      }
      await install()
      await until(() => heldClean, '干净草稿安装发送 prepareDiscard', 8000)
      await h.click(activeWin, '.tabs button:first-child')
      await h.type(activeWin, '.pair input', '确认后才输入的脏内容')
      await wait(200)
      origSendClean('qd:prepareDiscard', heldClean)
      heldClean = null
      activeWin.webContents.send = origSendClean
      await until(async () => (await status()).stage === 'ready' && h.prompts.count === prompts0 + 1, '干净变脏拒绝安装退出并取消')
      assert.equal(quit, false)
      assert.equal(await h.js(activeWin, "document.querySelector('.pair input').value"), '确认后才输入的脏内容')
      await h.click(activeWin, 'footer [data-action=save]')
      await until(async () => (await h.text(activeWin, 'footer [role=alert]'))?.includes('已保存'), '干净变脏取消后可保存')
      console.log('PASS C05 干净变脏（确认时干净、握手期间改脏）：授权失效，草稿保留且可保存')

      // The timed-out preparation may arrive after main has already cancelled the quit.
      await dirtyName('超时后保留')
      let delayed
      activeWin.webContents.send = (channel, ...args) => {
        if (channel === 'qd:prepareDiscard') delayed = args[0]
        else origSendClean(channel, ...args)
      }
      await install()
      await until(() => delayed, '截获安装退出握手')
      await until(async () => (await status()).stage === 'ready', '等待握手超时取消')
      activeWin.webContents.send = origSendClean
      origSendClean('qd:prepareDiscard', delayed)
      assert.equal(await h.js(activeWin, "window.dispatchEvent(new Event('beforeunload', {cancelable:true}))"), false,
        '过期握手不得授权卸载')
      assert.equal(quit, false)

      // 1) Dirty A confirmed, changed to dirty B while prepareDiscard is in flight (delayed report).
      const prompts1 = h.prompts.count
      const confirm1 = await h.js(activeWin, 'window.__confirmCount')
      await dirtyName('草稿A')
      let heldPrepare = null
      const origSend = activeWin.webContents.send.bind(activeWin.webContents)
      activeWin.webContents.send = (channel, ...args) => {
        if (channel === 'qd:prepareDiscard') heldPrepare = args[0]
        else origSend(channel, ...args)
      }
      await install()
      await until(() => heldPrepare, '主进程发送 prepareDiscard 握手', 8000)
      await h.click(activeWin, '.tabs button:first-child')
      await h.type(activeWin, '.pair input', '草稿B')
      await wait(200) // let the newer version report reach main before answering the attempt
      const payload = heldPrepare
      heldPrepare = null
      origSend('qd:prepareDiscard', payload)
      activeWin.webContents.send = origSend
      await until(async () => (await status()).stage === 'ready' && h.prompts.count === prompts1 + 1, '脏 A 变脏 B 拒绝沿用旧授权并重新判断')
      assert.equal(quit, false)
      assert.ok(activeWin.isVisible() && !activeWin.isDestroyed())
      assert.equal(await h.js(activeWin, "document.querySelector('.pair input').value"), '草稿B')
      assert.equal(await h.js(activeWin, 'window.__confirmCount'), confirm1 + 1, '安装确认只弹一次')
      console.log('PASS C05 脏 A 变脏 B（含确认消息延迟）：旧授权失效，草稿保留，未自动退出')

      // New edits remain editable and saveable after the cancelled install quit.
      await h.click(activeWin, '.tabs button:first-child')
      await h.type(activeWin, '.pair input', '草稿B-取消后可保存')
      await h.click(activeWin, 'footer [data-action=save]')
      await until(async () => (await h.text(activeWin, 'footer [role=alert]'))?.includes('已保存'), '取消退出后保存成功')
      assert.deepEqual(diskNames(), ['草稿B-取消后可保存'])
      await openSystem()

      // 2) Draft changed after main verified the echo, right before actual editor close.
      const prompts2 = h.prompts.count
      await dirtyName('草稿C')
      let closeCalled = false
      const origClose = activeWin.close.bind(activeWin)
      activeWin.close = () => { closeCalled = true }
      await install()
      await until(() => closeCalled, '主进程核对令牌后发起窗口关闭', 8000)
      await h.click(activeWin, '.tabs button:first-child')
      await until(() => h.js(activeWin, "!!document.querySelector('.pair input')"), '切换回入口标签')
      // Edit synchronously and close immediately, before any newer report can round-trip.
      await h.js(activeWin, `(() => {
        const el = document.querySelector('.pair input')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '草稿C-最后一刻')
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
      origClose()
      await until(async () => (await status()).message.includes('已保留当前会话'), '卸载保护拦截最后一刻修改并取消安装退出')
      await wait(300)
      assert.equal(quit, false)
      assert.ok(activeWin.isVisible() && !activeWin.isDestroyed())
      assert.equal(await h.js(activeWin, "document.querySelector('.pair input').value"), '草稿C-最后一刻')
      assert.equal(h.prompts.count, prompts2, '卸载保护直接拦下，不再弹丢弃确认')
      activeWin.close = origClose
      await h.click(activeWin, 'footer [data-action=save]')
      await until(async () => (await h.text(activeWin, 'footer [role=alert]'))?.includes('已保存'), '最后一刻取消后仍可保存')
      await openSystem()
      console.log('PASS C05 核对后、关闭前最后一刻改稿：beforeunload 拒绝卸载，退出取消且内容保留')

      // 3) Reopened editor instance must not inherit an old grant; unchanged draft quits once.
      activeWin.close()
      await until(() => !h.win('editor'), '保存后关闭编辑器窗口')
      await h.js('dock', "window.quickDock.edit('manage')")
      activeWin = await h.editor()
      await until(() => h.js(activeWin, "!!document.querySelector('.pair input')"), '重开编辑器加载完成')
      await h.js(activeWin, 'window.__confirmCount = 0; window.confirm = () => { window.__confirmCount++; return true }; true')
      await dirtyName('重开后未保存')
      h.prompts.answer = 0
      const promptsQuit = h.prompts.count
      app.quit()
      await until(() => h.prompts.count === promptsQuit + 1, '重开编辑器后的普通退出重新询问，不复用旧授权')
      assert.equal(quit, false)
      await h.click(activeWin, '.tabs button:first-child')
      await until(() => h.js(activeWin, "!!document.querySelector('.pair input')"), '取消普通退出后切回入口标签')
      assert.equal(await h.js(activeWin, "document.querySelector('.pair input').value"), '重开后未保存')
      await openSystem()
      await install()
      await until(() => quit, '草稿未变化时一次确认完成安装退出链路', 10000)
      assert.equal(h.prompts.count, promptsQuit + 1, '未变化草稿无需二次弹窗确认')
      assert.equal(updaterState.installs, 5, '五次确认各只触发一次安装器替身')
      console.log('PASS C05 编辑器重开不复用旧授权；未变化草稿经完整窗口链路确认一次退出')
      fs.rmSync(fakeBin, { recursive: true, force: true })
    })
  } finally {
    app.setPath = origSetPath
    Module._load = origLoad
    app.exit()
  }
}

const scenes = { stale: staleFlag, save: quitDuringSave, write: writeInProgress, editor: pausedSaveWithEditor, grant: installGrant }
const scene = process.argv.find((arg) => arg.startsWith('--scene='))?.slice(8)
if (scene) {
  scenes[scene]()
    .then(() => app.exit(0))
    .catch((error) => {
      console.error('场景 ' + scene + ' 失败')
      console.error(error)
      app.exit(1)
    })
} else {
  const { spawn } = require('node:child_process')
  const runScene = (name) =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [__filename, '--scene=' + name], { env: process.env })
      const timer = setTimeout(() => child.kill(), 60000)
      child.stdout.on('data', (d) => process.stdout.write(d))
      child.stderr.on('data', (d) => process.stderr.write(d))
      child.on('exit', (code) => {
        clearTimeout(timer)
        resolve({ name, code })
      })
    })
  app.whenReady().then(async () => {
    const results = []
    for (const name of Object.keys(scenes)) results.push(await runScene(name))
    const failed = results.filter((r) => r.code !== 0)
    console.log(
      failed.length
        ? 'quit guard FAILED ' + JSON.stringify(failed)
        : 'quit guard OK ' + results.map((r) => r.name).join(','),
    )
    app.exit(failed.length ? 1 : 0)
  })
}
