// P38 tile context menu, P25 lock layout, P53 widget order/compact, P13 widget retry,
// P52 labels/large targets/hover strength, P45 follow-system/light/dark Dock appearance.
// Run after electron-vite build: pnpm exec electron tests/dock-tiles.cjs
const { app, clipboard, shell, Tray, nativeTheme, nativeImage, ipcMain, net } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

const NOTEPAD = 'C:\\Windows\\System32\\notepad.exe'
const CALC = 'C:\\Windows\\System32\\calc.exe'
const URL_ = 'https://example.org/'

function disk(h) {
  const file = path.join(h.profile, 'quickdock.sqlite')
  if (!fs.existsSync(file)) return []
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare('SELECT id, name, icon FROM entries ORDER BY position').all()
  } finally {
    db.close()
  }
}

async function main() {
  // This suite needs a weather tile, but no requests to a weather service.
  net.fetch = async () => { throw Error('offline window test') }
  // Never touch the real clipboard, Explorer windows or tray placement of the user.
  const written = []
  clipboard.writeText = (text) => {
    written.push(text)
  }
  const shownFolders = []
  shell.showItemInFolder = (p) => {
    shownFolders.push(p)
  }
  let trayMenu = null
  const origSetContextMenu = Tray.prototype.setContextMenu
  Tray.prototype.setContextMenu = function (menu) {
    trayMenu = menu
    return origSetContextMenu.call(this, menu)
  }
  const retries = []
  const handlers = new Map()
  const origHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => {
    handlers.set(channel, listener)
    return origHandle(channel, async (event, ...args) => {
      const result = await listener(event, ...args)
      if (channel === 'qd:widgetRetry') retries.push({ kind: args[0], result })
      return result
    })
  }

  let openResult = { canceled: true, filePaths: [] }
  const iconSrc = path.join(__dirname, '../build/QuickDock-Mint.png')
  const customIcon = nativeImage.createFromPath(iconSrc).toPNG()

  const h = launch({
    argv: ['--preview'],
    config: {
      items: [
        { Id: 'e1', Name: '记事本', Type: 'App', Target: NOTEPAD, Arguments: '', WorkingDirectory: '' },
        { Id: 'e2', Name: '计算器', Type: 'App', Target: CALC, Arguments: '', WorkingDirectory: '' },
        { Id: 'web', Name: '示例网页', Type: 'Url', Target: URL_, Arguments: '', WorkingDirectory: '' },
      ],
      Settings: {
        tools: [],
        weather: true,
        device: true,
        music: true,
        quota: false,
        widgetOrder: 'music,device,weather,quota',
        compactWidgets: true,
        alwaysShowLabels: true,
        largeTargets: true,
        hover: true,
        hoverStrength: 'strong',
        dark: true,
        followSystem: false,
        theme: 'lagoon',
        lockLayout: false,
        previewMs: 0,
      },
    },
    dialogs: {
      showOpenDialog: async () => openResult,
      showSaveDialog: async () => ({ canceled: true }),
    },
  })
  const stop = h.deadline(90000)

  const showDock = async () => {
    const item = trayMenu?.items.find((x) => x.label === '显示启动栏')
    assert.ok(item, '托盘菜单存在「显示启动栏」：' + JSON.stringify(trayMenu?.items.map((x) => x.label)))
    item.click()
    return until(async () => {
      const w = h.win('dock')
      if (!w || w.isDestroyed() || !w.isVisible() || w.webContents.isLoading()) return false
      return (await h.js(w, "document.querySelector('main')?.classList.contains('shown')")) ? w : false
    }, 'Dock 显示出来')
  }
  const closeEditorClean = async () => {
    const ed = h.win('editor')
    if (!ed) return
    assert.equal(await h.js(ed, "!!document.querySelector('[data-dirty]')"), false, '关闭前草稿干净')
    await h.js(ed, 'window.quickDock.closeEditor()')
    await until(() => !h.win('editor'), '编辑器已关闭')
  }
  const openContextMenu = async (dock, id, title) => {
    await until(async () => {
      const found = await h.js(
        dock,
        `(() => {
          const tile = document.querySelector('.tile[data-id=${JSON.stringify(id)}]')
          if (!tile) return false
          tile.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
          return document.querySelector('.menu .menu-title')?.textContent.trim() || false
        })()`,
      )
      return found === title
    }, '右键菜单标题「' + title + '」', 4000)
  }
  const settingsGroup = async (ed, group) => {
    await h.js(
      ed,
      `[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.trim() === '设置').click()`,
    )
    await h.click(ed, `nav.groups [data-group="${group}"]`)
    await until(
      () => h.js(ed, `document.querySelector('nav.groups [data-group="${group}"]').classList.contains('selected')`),
      '设置分组 ' + group,
    )
  }
  const saveViaUi = async (ed) => {
    await h.click(ed, 'footer [data-action=save]')
    await until(async () => {
      const t = await h.text(ed, 'footer [role=alert]')
      return t?.includes('已保存') && !(await h.text(ed, 'footer [data-action=save]')).includes('保存中')
    }, '保存完成')
  }
  const mainStyle = (dock, expr) =>
    h.js(dock, `(() => { const m = document.querySelector('main'); const cs = getComputedStyle(m); return ${expr} })()`)

  try {
    await h.run(async () => {
      const dock = await until(async () => {
        const w = h.win('dock')
        if (!w || w.webContents.isLoading()) return false
        return h.js(w, "!!document.querySelector('.tile[data-id=e1]')") ? w : false
      }, 'Dock 入口渲染完成')

      // P53 + P52 + P25 (unlocked)
      assert.deepEqual(
        await h.js(dock, "[...document.querySelectorAll('header [data-widget]')].map((e) => e.dataset.widget)"),
        ['music', 'device', 'weather'],
        '组件按 widgetOrder 顺序渲染，未开启的 quota 不渲染',
      )
      assert.equal(await mainStyle(dock, `m.classList.contains('compact')`), true, '紧凑模式 compact 类')
      assert.equal(await mainStyle(dock, `m.classList.contains('labels')`), true, '常显标签 labels 类')
      assert.equal(await mainStyle(dock, `m.classList.contains('large')`), true, '更大点击区域 large 类')
      assert.equal(await mainStyle(dock, `m.classList.contains('strong')`), true, '明显悬停档位 strong 类')
      const labelContent = await h.js(
        dock,
        "getComputedStyle(document.querySelector('.tile[data-id=e1]'), '::after').content",
      )
      assert.ok(labelContent.includes('记事本'), '标签伪元素展示入口名称：' + labelContent)
      assert.equal(
        await h.js(dock, "getComputedStyle(document.querySelector('.tile[data-id=e1]')).paddingLeft"),
        '8px',
        '更大点击区域 padding',
      )
      assert.equal(await h.js(dock, "document.querySelector('.tile[data-id=e1]').draggable"), true)
      console.log('PASS P53 组件顺序与紧凑模式：music,device,weather 依次渲染，quota 隐藏，compact 生效')
      console.log('PASS P52 常显标签/更大点击区域/悬停档位：labels/large/strong 类与样式生效')
      console.log('PASS P25 未锁定布局：入口 tile draggable=true')

      // P13 widget retry button in the opened component panel.
      const dockWcId = dock.webContents.id
      await h.click(dock, "[data-widget='device']")
      await until(async () => h.js(dock, "!!document.querySelector('section.device .refresh')"), '设备面板刷新按钮')
      await until(
        async () => {
          await h.click(dock, 'section.device .refresh')
          await wait(150)
          return retries.some((r) => r.kind === 'device' && r.result.ok)
        },
        '设备组件独立重试成功',
      )
      assert.equal(dock.webContents.id, dockWcId, '重试不重建 Dock 窗口')
      assert.equal(
        (await h.js(dock, "window.quickDock.widgetRetry('quota')")).code,
        'DENIED',
        '未开启的组件重试返回 DENIED',
      )
      assert.equal(
        (await h.js(dock, "window.quickDock.widgetRetry('nope')")).code,
        'INVALID',
        '未知组件返回 INVALID',
      )
      console.log('PASS P13 组件故障独立重试：.refresh 按钮调用 widgetRetry(device) 成功，未开启组件 DENIED')

      // P38 context menu structure, disabled folder on Url, copy and open-in-folder.
      await openContextMenu(dock, 'e1', '记事本')
      assert.deepEqual(
        await h.js(dock, "[...document.querySelectorAll('.menu [data-action]')].map((b) => [b.dataset.action, b.textContent.trim()])"),
        [
          ['edit', '编辑'],
          ['folder', '打开所在位置'],
          ['copy', '复制目标'],
          ['icon', '替换图标'],
          ['remove', '从 Dock 移除'],
        ],
      )
      await openContextMenu(dock, 'web', '示例网页')
      assert.equal(await h.js(dock, "document.querySelector('.menu [data-action=folder]').disabled"), true)
      await openContextMenu(dock, 'e1', '记事本')
      await h.click(dock, '.menu [data-action=copy]')
      await until(() => written.length === 1, '复制目标写入剪贴板（已拦截）')
      assert.deepEqual(written, [NOTEPAD])
      assert.equal(await h.js(dock, "!!document.querySelector('.menu')"), false, '菜单点击后关闭')
      await openContextMenu(dock, 'e1', '记事本')
      await h.click(dock, '.menu [data-action=folder]')
      await until(() => shownFolders.length === 1, '打开位置调用 shell.showItemInFolder')
      assert.deepEqual(shownFolders, [NOTEPAD])
      console.log('PASS P38 右键菜单：5 项齐全、Url 禁用打开位置、复制目标与打开位置行为正确')

      // P45 appearance on the Dock: dark -> light -> dark -> follow system (live OS switch).
      await showDock()
      assert.equal(await mainStyle(dock, `m.style.colorScheme`), 'dark')
      assert.equal((await mainStyle(dock, "cs.getPropertyValue('--primary').trim()")).toLowerCase(), '#72dfc1')
      let ed = await (async () => {
        await h.js(dock, "window.quickDock.edit('settings')")
        return h.editor()
      })()
      await settingsGroup(ed, 'appearance')
      await h.click(ed, '[data-mode="light"]')
      await saveViaUi(ed)
      await closeEditorClean()
      await showDock()
      assert.equal(await mainStyle(dock, `m.style.colorScheme`), 'light')
      assert.equal((await mainStyle(dock, "cs.getPropertyValue('--primary').trim()")).toLowerCase(), '#00695c')

      ed = await (async () => {
        await h.js(dock, "window.quickDock.edit('settings')")
        return h.editor()
      })()
      await settingsGroup(ed, 'appearance')
      await h.click(ed, '[data-mode="system"]')
      assert.equal(await h.js(ed, "document.querySelector('[data-mode=system]').getAttribute('aria-pressed')"), 'true')
      await saveViaUi(ed)
      await closeEditorClean()
      nativeTheme.themeSource = 'light'
      await showDock()
      await until(async () => (await mainStyle(dock, `m.style.colorScheme`)) === 'light', '跟随系统：浅色')
      nativeTheme.themeSource = 'dark'
      await until(async () => (await mainStyle(dock, `m.style.colorScheme`)) === 'dark', '跟随系统：实时切到深色')
      nativeTheme.themeSource = 'system'
      console.log('PASS P45 外观：显式浅色/深色生效，跟随系统在系统明暗切换时实时更新 Dock 配色')

      // P38 edit opens the editor on that entry.
      await showDock()
      await openContextMenu(dock, 'e2', '计算器')
      await h.click(dock, '.menu [data-action=edit]')
      ed = await h.editor()
      await until(async () => (await h.js(ed, "document.querySelector('[aria-label=目标]')?.value")) === CALC, '编辑器定位到 e2')
      assert.equal((await h.js(ed, 'window.quickDock.editorMode()')).value, 'manage')
      await closeEditorClean()
      console.log('PASS P38 编辑：打开编辑器并选中对应入口')

      // P38 replace icon: goes into draft, only written to disk after saving.
      const tmpIcon = path.join(h.base, 'custom-icon.png')
      fs.writeFileSync(tmpIcon, customIcon)
      openResult = { canceled: false, filePaths: [tmpIcon] }
      await showDock()
      await openContextMenu(dock, 'e2', '计算器')
      await h.click(dock, '.menu [data-action=icon]')
      ed = await h.editor()
      await until(() => h.js(ed, "!!document.querySelector('[data-dirty]')"), '选择图标后草稿标记未保存')
      assert.equal(disk(h).find((r) => r.id === 'e2').icon, '', '未保存前不写磁盘图标')
      openResult = { canceled: true, filePaths: [] }
      await saveViaUi(ed)
      assert.ok(disk(h).find((r) => r.id === 'e2').icon.length > 0, '保存后图标路径落盘')
      await closeEditorClean()
      console.log('PASS P38 替换图标：进入草稿并触发未保存标记，保存后才落盘')

      // P38 remove while an editor with an unsaved draft is open: never bypass the draft.
      await h.js(dock, "window.quickDock.edit('manage')")
      ed = await h.editor()
      await h.type(ed, '.pair input', '草稿改名')
      await until(() => h.js(ed, "!!document.querySelector('[data-dirty]')"), '重命名产生未保存草稿')
      const diskBefore = disk(h)
      assert.equal(diskBefore.length, 3)
      await openContextMenu(dock, 'e2', '计算器')
      await h.click(dock, '.menu [data-action=remove]')
      await until(
        async () => (await h.text(ed, 'footer [role=alert]'))?.includes('已从草稿移除“计算器”，保存后生效'),
        '移除进入草稿提示',
      )
      assert.equal(h.prompts.count, 0, '草稿内移除不弹确认框')
      assert.equal(await h.js(ed, "!!document.querySelector('[data-dirty]')"), true, '草稿保持未保存')
      const namesInDraft = await h.js(ed, "[...document.querySelectorAll('nav button')].map((b) => b.textContent.trim())")
      assert.ok(!namesInDraft.some((t) => t.includes('计算器')), '草稿列表已移除 e2')
      assert.ok(namesInDraft.some((t) => t.includes('草稿改名')), '之前的未保存重命名未被覆盖')
      assert.equal(disk(h).length, 3, '草稿未保存时移除绝不写盘')
      assert.deepEqual(disk(h), diskBefore, '磁盘数据完全未变')
      await saveViaUi(ed)
      assert.deepEqual(disk(h).map((r) => r.id), ['e1', 'web'], '保存后移除才写入磁盘')
      await closeEditorClean()
      console.log('PASS P38 编辑器打开时移除：只改草稿不绕过写盘，保留已有未保存修改，保存后落盘')

      // P38 remove with no editor open: commits directly.
      await showDock()
      const promptsBefore = h.prompts.count
      await openContextMenu(dock, 'web', '示例网页')
      await h.click(dock, '.menu [data-action=remove]')
      await until(() => disk(h).length === 1, '无编辑器时直接从 Dock 移除落盘')
      assert.deepEqual(disk(h).map((r) => r.id), ['e1'])
      await until(async () => (await h.js(dock, "document.querySelectorAll('.tile').length")) === 1, 'Dock 同步移除入口')
      assert.equal(h.prompts.count, promptsBefore, '未锁定布局移除不弹确认')
      console.log('PASS P38 编辑器未打开时移除：直接提交保存并同步 Dock')

      // P25 lockLayout: draggable=false, drop and remove require confirmation.
      ed = await (async () => {
        await h.js(dock, "window.quickDock.edit('settings')")
        return h.editor()
      })()
      await settingsGroup(ed, 'motion')
      await h.click(ed, 'input[name=lockLayout]')
      assert.equal(await h.js(ed, "document.querySelector('input[name=lockLayout]').checked"), true)
      await saveViaUi(ed)
      await closeEditorClean()
      await showDock()
      assert.equal(await h.js(dock, "document.querySelector('.tile[data-id=e1]').draggable"), false, '锁定后禁止拖拽')

      // Call the main-process qd:drop handler as the Dock sender (preload's drop expects File objects).
      assert.ok(!h.win('editor'), '拖入测试时编辑器未打开')
      const dockEvent = { sender: dock.webContents, senderFrame: dock.webContents.mainFrame }
      const dropIpc = (files) => handlers.get('qd:drop')(dockEvent, files)
      h.prompts.answer = 0
      const promptCount0 = h.prompts.count
      const dropDenied = await dropIpc([CALC])
      assert.equal(dropDenied.code, 'DENIED', '锁定布局拖入取消返回 DENIED')
      assert.ok(h.prompts.count > promptCount0, '锁定布局拖入弹出确认框')
      assert.ok(dropDenied.message.includes('布局已锁定'))
      assert.equal(disk(h).length, 1, '锁定拖入取消时不写盘')

      h.prompts.answer = 1
      const dropAllowed = await dropIpc([CALC])
      assert.equal(dropAllowed.ok, true)
      assert.equal(dropAllowed.value.length, 1)
      const savedDrop = await h.js(
        dock,
        `(async () => {
          const s = await window.quickDock.snapshot()
          return window.quickDock.save({ revision: s.value.revision, items: [...s.value.items, ${JSON.stringify(dropAllowed.value[0])}] })
        })()`,
      )
      assert.equal(savedDrop?.ok, true, '确认后拖入的入口随 Dock 保存提交落盘：' + JSON.stringify(savedDrop))
      await until(() => disk(h).length === 2, '确认后锁定拖入保存新入口')
      const addedRow = disk(h).find((r) => r.id !== 'e1')
      assert.equal(addedRow.name, 'calc')
      // Clean up the extra entry through the normal remove path (still confirmed).
      await h.js(dock, `window.quickDock.tileAction(${JSON.stringify(addedRow.id)}, 'remove')`)
      await until(() => disk(h).length === 1, '清理拖入的测试入口')
      h.prompts.answer = 0

      await showDock()
      await openContextMenu(dock, 'e1', '草稿改名')
      await h.click(dock, '.menu [data-action=remove]')
      await until(async () => (await h.text(dock, '.notice')) === '布局已锁定，未移除', '锁定移除取消提示')
      assert.equal(disk(h).length, 1, '确认框取消时不移除')

      h.prompts.answer = 1
      await showDock()
      await openContextMenu(dock, 'e1', '草稿改名')
      await h.click(dock, '.menu [data-action=remove]')
      await until(() => disk(h).length === 0, '确认后锁定布局移除落盘')
      h.prompts.answer = 0
      console.log('PASS P25 锁定布局：draggable=false，拖入和移除需确认，取消不修改，确认后生效')
      console.log('dock tiles OK')
    })
    globalShortcutClean()
    await h.finish()
  } catch (error) {
    globalShortcutClean()
    await h.finish(error)
  }
}

function globalShortcutClean() {
  try {
    nativeTheme.themeSource = 'system'
  } catch {}
}

main().catch((error) => {
  console.error(error)
  app.exit(1)
})
