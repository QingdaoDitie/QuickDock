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

  // Start without config.json or a database to check the real first-run defaults.
  const h = launch({ argv: ['--preview'] })
  const stop = h.deadline(120000)
  const widgetSends = (since = 0) => sends.filter((s) => s.channel === 'qd:widgets' && s.t >= since)
  try {
    await h.run(async () => {
      const dock = await h.dock()
      const wcId = dock.webContents.id
      const prefs = await h.js(dock, 'window.quickDock.snapshot().then(r => r.value.prefs)')
      for (const id of ['weather', 'music', 'device', 'quota']) assert.equal(prefs[id], false, id)
      assert.equal(await h.js(dock, "document.querySelectorAll('[data-widget]').length"), 0)
      assert.equal(prefs.showTools, true)
      await h.js(dock, 'window.__rx = 0; window.quickDock.widgets(() => { window.__rx++ }); true')

      // E06: all widgets off → steady state produces no repeated pushes.
      const base = Date.now()
      await wait(6500)
      const idleSends = widgetSends(base)
      assert.equal(idleSends.length, 0, '插件全关时 6.5 秒内不重复推送')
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

      // Plugin management UI: move device right, change its own preference and hide the toolbox.
      await h.js(dock, "window.quickDock.edit('settings')")
      const pluginEditor = await h.editor()
      await h.click(pluginEditor, '.tabs button:nth-child(3)')
      await h.click(pluginEditor, '[data-group=widgets]')
      await until(() => h.js(pluginEditor, "!!document.querySelector('[data-plugin=device] input[name=device]')"), '插件管理卡片渲染')
      await h.click(pluginEditor, '[data-set-side=right][data-plugin-kind=device]')
      await until(() => h.js(pluginEditor, "!!document.querySelector('[data-plugin-zone=right] [data-plugin=device]')"), '设备插件卡片移到右侧')
      assert.ok(await h.js(pluginEditor, `!!document.querySelector('.preview span + svg[aria-label="设备状态"]')`), '预览跟随草稿移动')
      assert.equal(await h.js(pluginEditor, "document.querySelector('input[name=device]').checked"), true)
      assert.equal(await h.js(pluginEditor, "document.querySelector('input[name=deviceGpu]').checked"), true)
      assert.equal(await h.js(pluginEditor, "document.querySelector('input[name=showTools]').checked"), true)
      await h.click(pluginEditor, '[data-plugin=device] input[name=deviceGpu]')
      await h.click(pluginEditor, 'input[name=showTools]')
      await h.type(pluginEditor, 'input[name=quotaInterval]', '8')
      await h.js(pluginEditor, `(() => {
        const provider = document.querySelector('select[name=quotaProvider]')
        provider.value = 'Claude'
        provider.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await h.click(pluginEditor, 'footer button.primary')
      await until(() => pluginEditor.isDestroyed(), '插件布局与偏好保存并关闭编辑器')

      const readPrefs = () => h.js(dock, 'window.quickDock.snapshot().then(r => r.value.prefs)')
      const savedLayout = await readPrefs()
      assert.equal(savedLayout.device, true)
      assert.equal(savedLayout.deviceGpu, false)
      assert.equal(savedLayout.showTools, false)
      assert.equal(savedLayout.widgetRight, 'device')
      const diskLayout = h.readProfile().Settings
      assert.equal(diskLayout.widgetRight, 'device')
      assert.equal(diskLayout.deviceGpu, false)
      assert.equal(diskLayout.showTools, false)
      assert.equal(diskLayout.quotaInterval, 8)
      assert.equal(diskLayout.quotaProvider, 'Claude')
      await until(() => h.js(dock, `!!document.querySelector('.plugin-zone[data-side=right] [data-widget=device]')
        && !document.querySelector('.plugin-zone[data-side=left] [data-widget=device]')
        && !document.querySelector('header button[title="工具"]')`), 'Dock 设备按钮位于右侧且工具箱按钮隐藏')
      console.log('PASS 插件管理保存：设备移到右侧、deviceGpu 关闭、工具箱隐藏均落库并应用到 Dock')

      // Reopen the settings page, disable all plugins and keep the right-side assignment.
      await h.js(dock, "window.quickDock.edit('settings')")
      const allOffEditor = await h.editor()
      await h.click(allOffEditor, '.tabs button:nth-child(3)')
      await h.click(allOffEditor, '[data-group=widgets]')
      await until(() => h.js(allOffEditor, "!!document.querySelector('[data-plugin-zone=right] [data-plugin=device]')"), '重开后设备插件仍在右侧')
      assert.equal(await h.js(allOffEditor, "document.querySelector('[data-plugin=device] input[name=device]').checked"), true)
      await h.click(allOffEditor, '[data-action=disable-all-plugins]')
      assert.equal(await h.js(allOffEditor, `document.querySelectorAll('.preview svg[aria-label]').length`), 0)
      await until(() => h.js(allOffEditor, "['weather','device','music','quota'].every((k) => !document.querySelector('[data-plugin=' + k + '] input[name=' + k + ']').checked)"), '全部关闭后四个插件开关均关闭')
      await h.click(allOffEditor, 'footer button.primary')
      await until(() => allOffEditor.isDestroyed(), '全部关闭保存并关闭编辑器')

      const allOff = await readPrefs()
      for (const id of ['weather', 'device', 'music', 'quota']) assert.equal(allOff[id], false, id)
      assert.equal(allOff.widgetRight, 'device')
      assert.equal(allOff.deviceGpu, false)
      assert.equal(allOff.showTools, false)
      await until(() => h.js(dock, "document.querySelectorAll('header [data-widget]').length === 0 && !document.querySelector('header button[title=\"工具\"]')"), 'Dock 无插件且工具箱保持隐藏')
      assert.equal(h.readProfile().Settings.widgetRight, 'device')
      const tools = trayItems.find((i) => i.label === '展开工具栏')
      assert.ok(tools)
      tools.click()
      await until(() => h.js(dock, "!!document.querySelector('section.tools')"), '隐藏工具箱按钮后可从托盘打开工具面板')
      console.log('PASS 插件管理全部关闭：重开位置保留，保存后四插件全关且右侧归属保留')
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
