// E01 / E05 / E06 / P13: widget IPC counting by channel and window role, payload dedup when nothing
// changes, full payload on re-show, and per-widget retry without restarting the Dock.
// Run after electron-vite build: pnpm exec electron tests/widgets-channel.cjs
const { app, Menu } = require('electron')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

async function main() {
  // Capture the tray template so the test can click "显示启动栏" deterministically.
  const origBuild = Menu.buildFromTemplate.bind(Menu)
  let trayItems = []
  Menu.buildFromTemplate = (items) => {
    if (items.some((i) => i.label === '显示启动栏')) trayItems = items
    return origBuild(items)
  }
  // Count actual webContents.send calls per channel and window role before the main bundle loads.
  const sends = []
  app.on('browser-window-created', (_e, win) => {
    const orig = win.webContents.send.bind(win.webContents)
    win.webContents.send = (channel, ...args) => {
      const role = win.webContents.getURL().split('#')[1] || 'unknown'
      let bytes = 0
      try {
        bytes = Buffer.byteLength(JSON.stringify(args), 'utf8')
      } catch {}
      sends.push({ channel, role, bytes, t: Date.now() })
      return orig(channel, ...args)
    }
  })

  const h = launch({
    argv: ['--preview'],
    config: {
      items: [{ Id: 'e1', Type: 'App', Name: '记事本', Target: 'C:\\Windows\\System32\\notepad.exe', Arguments: '', WorkingDirectory: '' }],
      Settings: {
        tools: [],
        weather: false,
        device: false,
        music: false,
        quota: false,
        showSearch: true,
        showAdd: true,
        previewMs: 0,
      },
    },
  })
  const stop = h.deadline(60000)
  const widgetSends = (since = 0) => sends.filter((s) => s.channel === 'qd:widgets' && s.t >= since)
  try {
    await h.run(async () => {
      const dock = await h.dock()
      const wcId = dock.webContents.id
      await h.js(dock, 'window.__rx = 0; window.quickDock.widgets(() => { window.__rx++ }); true')

      // E06: all widgets off → steady state produces no repeated pushes.
      const base = Date.now()
      await wait(6500)
      const idleSends = widgetSends(base)
      assert.ok(idleSends.length <= 2, '组件全关时 6.5 秒内不重复推送，实际 ' + idleSends.length + ' 次')
      await until(async () => (await h.js(dock, 'window.__rx')) === idleSends.length, '渲染端接收数与发送数一致')
      assert.ok(sends.filter((s) => s.channel === 'qd:widgets' && s.role !== 'dock').length === 0, '组件数据只发给 Dock')
      console.log('PASS E06/E01 组件全关：6.5 秒推送 ' + idleSends.length + ' 次，发送数与渲染端接收数一致且仅发往 Dock')

      // Enable 设备状态 through the real settings UI and save.
      await h.js(dock, "window.quickDock.edit('settings')")
      const editor = await h.editor()
      await h.click(editor, '.tabs button:nth-child(3)') // 设置
      await h.click(editor, '[data-group=widgets]')
      await h.click(editor, 'input[name=device]')
      await h.click(editor, 'footer button.primary') // 保存并关闭
      await until(() => editor.isDestroyed(), '设置保存并关闭编辑器')
      assert.equal(h.prompts.count, 0, '保存后关闭无确认框')

      // Editing hid the Dock: no pushes while hidden, and retry is refused.
      await until(() => !dock.isVisible(), 'Dock 在编辑时隐藏')
      const hiddenBase = Date.now()
      await wait(4000)
      assert.equal(widgetSends(hiddenBase).length, 0, 'Dock 隐藏期间不推送组件数据')
      assert.equal((await h.js(dock, "window.quickDock.widgetRetry('device')")).code, 'DENIED')
      console.log('PASS E05 隐藏期间：4 秒内 qd:widgets 推送为 0，隐藏时重试返回 DENIED')

      // Tray preview re-shows the same Dock window and delivers an immediate full push.
      const show = trayItems.find((i) => i.label === '显示启动栏')
      assert.ok(show, '托盘菜单有显示启动栏')
      const beforeShow = widgetSends().length
      show.click()
      await until(() => dock.isVisible(), '托盘预览重新显示 Dock')
      await until(() => widgetSends().length > beforeShow, '重新显示后立即收到组件推送')
      const enabled = await h.js(dock, "!!document.querySelector('header [data-widget=device]')")
      assert.ok(enabled, '开启的设备组件出现在 Dock 上')

      // P13: retry through the panel refresh button and directly; the Dock page is never reloaded.
      await h.click(dock, '[data-widget=device]')
      await until(() => h.text(dock, 'section.device .meter'), '设备面板展开')
      const beforeRetry = widgetSends().length
      await h.click(dock, 'section .refresh')
      await until(() => widgetSends().length > beforeRetry, '点击刷新后推送新的设备数据')
      // A widget push can precede completion of the background GPU sample.
      await until(async () => {
        const direct = await h.js(dock, "window.quickDock.widgetRetry('device')")
        if (!direct.ok && direct.code === 'CONFLICT' && direct.message === '设备状态正在刷新')
          return false
        assert.equal(direct.ok, true, JSON.stringify(direct))
        return true
      }, '等待设备采样完成后，手动刷新必须成功', 5000)
      assert.equal((await h.js(dock, "window.quickDock.widgetRetry('weather')")).code, 'DENIED', '未开启的组件不能重试')
      assert.equal(dock.webContents.id, wcId, '重试不重建 Dock 页面')
      assert.equal(dock.isVisible(), true, '重试后 Dock 保持可见')
      console.log('PASS P13 独立重试：设备组件刷新按钮与重试 IPC 生效，未开启组件拒绝，Dock 窗口与页面保持不变')
    })
    await h.finish()
  } catch (error) {
    await h.finish(error)
  } finally {
    stop()
  }
}

main().catch((error) => {
  console.error(error)
  app.exit(1)
})
