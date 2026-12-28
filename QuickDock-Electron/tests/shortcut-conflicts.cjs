// P09 shortcut conflict detection and fallback to the last working binding,
// P24 per-entry shortcut conflict prompt and release on unbind / item deletion,
// P35 standalone search hotkey opening search without showing the Dock first.
// Run after electron-vite build: pnpm exec electron tests/shortcut-conflicts.cjs
const { app, globalShortcut } = require('electron')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

const NOTEPAD = 'C:\\Windows\\System32\\notepad.exe'
const CALC = 'C:\\Windows\\System32\\calc.exe'
// Canonical Electron accelerators for the rare combos used below.
const A_F12 = 'CommandOrControl+Alt+F12'
const CS_F12 = 'CommandOrControl+Shift+F12'
const CS_F11 = 'CommandOrControl+Shift+F11'
const CA_F11 = 'CommandOrControl+Alt+F11'
const EXTERNAL = 'CommandOrControl+Alt+F10'

async function main() {
  // Capture registered callbacks so the real hotkey action can be invoked without
  // synthesizing OS keystrokes (globalShortcut is tested for real via isRegistered).
  const callbacks = new Map()
  // Simulate another application holding EXTERNAL (unaffected by this process's unregisterAll).
  let externalHeld = false
  const origRegister = globalShortcut.register.bind(globalShortcut)
  const origUnregister = globalShortcut.unregister.bind(globalShortcut)
  const origUnregisterAll = globalShortcut.unregisterAll.bind(globalShortcut)
  globalShortcut.register = (acc, cb) => {
    if (externalHeld && acc === EXTERNAL) return false
    const ok = origRegister(acc, cb)
    if (ok) callbacks.set(acc, cb)
    return ok
  }
  globalShortcut.unregister = (acc) => {
    callbacks.delete(acc)
    return origUnregister(acc)
  }
  globalShortcut.unregisterAll = () => {
    callbacks.clear()
    return origUnregisterAll()
  }

  const h = launch({
    argv: ['--manage'],
    config: {
      items: [
        { Id: 'e1', Name: '记事本', Type: 'App', Target: NOTEPAD, Arguments: '', WorkingDirectory: '', Shortcut: 'Ctrl+Alt+F12' },
        { Id: 'e2', Name: '计算器', Type: 'App', Target: CALC, Arguments: '', WorkingDirectory: '' },
      ],
      Settings: {
        tools: [],
        weather: false,
        device: false,
        music: false,
        quota: false,
        shortcut: 'Ctrl+Shift+F12',
        searchShortcut: '',
        previewMs: 0,
      },
    },
  })
  const stop = h.deadline(90000)

  const saveViaUi = async (ed) => {
    await h.click(ed, 'footer [data-action=save]')
    await until(async () => {
      const t = await h.text(ed, 'footer [role=alert]')
      return t?.includes('已保存') && !(await h.text(ed, 'footer [data-action=save]')).includes('保存中')
    }, '保存完成')
  }
  const selectEntry = async (ed, name) => {
    await h.js(
      ed,
      `(() => {
        const btn = [...document.querySelectorAll('nav button')].find((b) => b.textContent.includes(${JSON.stringify(name)}))
        if (!btn) throw Error('找不到入口 ' + ${JSON.stringify(name)})
        btn.click()
        return true
      })()`,
    )
    await until(async () => (await h.js(ed, "document.querySelector('.pair input')?.value")) === name, '选中入口 ' + name)
  }
  const recordShortcut = async (ed, label, key, init) => {
    const selector = `input[aria-label="${label}"]`
    await h.click(ed, selector)
    await until(
      () => h.js(ed, `document.querySelector(${JSON.stringify(selector)})?.value.includes('请按下组合键')`),
      label + ' 进入录制状态',
    )
    await h.key(ed, { selector, key, code: key, ...init })
    await wait(200)
  }
  const shortcutProblems = (ed) =>
    h.js(ed, "[...document.querySelectorAll('.shortcut-setting .problem, .shortcut-input .problem')].map((e) => e.textContent.trim()).filter(Boolean)")
  const settingsMotion = async (ed) => {
    await h.js(
      ed,
      `[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.trim() === '设置').click()`,
    )
    await h.click(ed, 'nav.groups [data-group="motion"]')
    await until(
      () => h.js(ed, "document.querySelector('nav.groups [data-group=motion]').classList.contains('selected')"),
      '设置「唤出与动画」分组',
    )
    await until(() => h.js(ed, "!!document.querySelector('input[aria-label=唤出快捷键]')"), '唤出快捷键输入框出现')
  }
  const probe = (ed, acc, ownerId) =>
    h.js(
      ed,
      `window.quickDock.shortcutProbe(${JSON.stringify(acc)}, ${ownerId === undefined ? 'undefined' : JSON.stringify(ownerId)})`,
    )

  try {
    await h.run(async () => {
      const ed = await h.editor()
      await until(async () => (await h.js(ed, "document.querySelectorAll('nav button').length")) === 2, '编辑器加载 2 个入口')
      assert.equal(globalShortcut.isRegistered(A_F12), true, '启动后入口快捷键已注册')
      assert.equal(globalShortcut.isRegistered(CS_F12), true, '启动后唤出 Dock 快捷键已注册')
      assert.equal(globalShortcut.isRegistered(CA_F11), false)

      // P24 conflict prompt on a second entry, and cancelling the binding.
      await selectEntry(ed, '计算器')
      await recordShortcut(ed, '入口快捷键', 'F12', { ctrlKey: true, altKey: true })
      await until(
        async () => (await h.text(ed, '.conflict-text'))?.includes('记事本'),
        '草稿内快捷键冲突提示 .conflict-text',
      )
      assert.ok((await h.text(ed, '.shortcut-input .problem'))?.includes('冲突'), 'ShortcutInput 即时提示冲突')
      assert.equal(
        await h.js(ed, "document.querySelector('nav button:nth-child(2) .status.conflict')?.title.includes('记事本')"),
        true,
        '左侧列表显示冲突标记',
      )
      const conflictProbe = await probe(ed, 'Ctrl+Alt+F12', 'e2')
      assert.equal(conflictProbe.ok, true)
      assert.equal(conflictProbe.value.available, false)
      assert.match(conflictProbe.value.reason, /记事本/)
      assert.equal((await probe(ed, 'Ctrl+Shift+F12', 'e2')).value.available, false, '与唤出 Dock 键冲突')
      // Clicking the × button cancels the draft shortcut and clears the warning.
      await h.click(ed, '.shortcut-input button[aria-label="清除快捷键"]')
      await until(async () => !(await h.text(ed, '.conflict-text')), '取消绑定后冲突提示消失')
      assert.equal((await h.text(ed, '.shortcut-input .problem')) ?? '', '')
      console.log('PASS P24 单入口冲突提示与取消绑定：录制冲突键即时提示，清除后提示消失')

      // P24 release after deleting an entry, and after unbinding a saved shortcut.
      await recordShortcut(ed, '入口快捷键', 'F11', { ctrlKey: true, shiftKey: true })
      assert.equal((await probe(ed, 'Ctrl+Shift+F11', 'e2')).value.available, true)
      await saveViaUi(ed)
      assert.equal(globalShortcut.isRegistered(CS_F11), true, '保存后 e2 的快捷键已注册')
      assert.equal((await probe(ed, 'Ctrl+Shift+F11')).value.available, false, '其他入口探测该键为冲突')

      await selectEntry(ed, '计算器')
      await h.click(ed, '.actions button[title="删除"]')
      await until(async () => (await h.js(ed, "document.querySelectorAll('nav button').length")) === 1, '删除 e2')
      await saveViaUi(ed)
      assert.equal(globalShortcut.isRegistered(CS_F11), false, '删除入口并保存后全局快捷键已释放')
      assert.equal((await probe(ed, 'Ctrl+Shift+F11')).value.available, true, '释放后可探测为可用')

      await selectEntry(ed, '记事本')
      await recordShortcut(ed, '入口快捷键', 'F11', { ctrlKey: true, shiftKey: true })
      await saveViaUi(ed)
      assert.equal(globalShortcut.isRegistered(CS_F11), true, '另一入口可绑定刚释放的组合键')
      assert.equal(globalShortcut.isRegistered(A_F12), false, '旧入口快捷键随替换注销')

      // Unbinding e1's shortcut releases it too.
      await h.click(ed, '.shortcut-input button[aria-label="清除快捷键"]')
      await saveViaUi(ed)
      assert.equal(globalShortcut.isRegistered(CS_F11), false, '取消绑定保存后快捷键注销')
      await recordShortcut(ed, '入口快捷键', 'F12', { ctrlKey: true, altKey: true })
      await saveViaUi(ed)
      assert.equal(globalShortcut.isRegistered(A_F12), true)
      console.log('PASS P24 释放：删除入口或取消绑定后系统热键注销，其他入口可重新绑定')

      // P09 conflict immediate detection and fallback to previous working binding.
      externalHeld = true
      await settingsMotion(ed)
      await recordShortcut(ed, '唤出快捷键', 'F10', { ctrlKey: true, altKey: true })
      await until(async () => (await shortcutProblems(ed)).some((t) => t.includes('已被其他程序占用')), '外部占用即时提示')
      const occupiedProbe = await probe(ed, 'Ctrl+Alt+F10', 'preview')
      assert.deepEqual(occupiedProbe.value, { available: false, reason: '已被其他程序占用' })

      await saveViaUi(ed)
      assert.equal(globalShortcut.isRegistered(EXTERNAL), false, '失败的热键未被本进程占用')
      assert.equal(globalShortcut.isRegistered(CS_F12), true, '唤出键失败后回退保留上次有效绑定')
      assert.equal(typeof callbacks.get(CS_F12), 'function', '回退后的唤出键回调有效')

      // Also conflicts with our own saved entry shortcut are flagged immediately.
      await recordShortcut(ed, '唤出快捷键', 'F12', { ctrlKey: true, altKey: true })
      await until(async () => (await shortcutProblems(ed)).some((t) => t.includes('冲突') && t.includes('记事本')), '与入口快捷键冲突提示')

      // Restore preview hotkey to its last working combination.
      await recordShortcut(ed, '唤出快捷键', 'F12', { ctrlKey: true, shiftKey: true })
      await saveViaUi(ed)
      assert.equal(globalShortcut.isRegistered(CS_F12), true)
      externalHeld = false
      assert.equal((await probe(ed, 'Ctrl+Alt+F10', 'preview')).value.available, true, '外部释放后探测可用')
      console.log('PASS P09 快捷键冲突：外部占用与内部冲突即时提示；保存失败回滚到上次有效唤出绑定')

      // P35 independent search hotkey.
      await recordShortcut(ed, '搜索快捷键', 'F11', { ctrlKey: true, altKey: true })
      await saveViaUi(ed)
      assert.equal(globalShortcut.isRegistered(CA_F11), true, '搜索热键注册成功')
      assert.equal(globalShortcut.isRegistered(CS_F12), true, '唤出热键不被抢占')
      assert.equal(globalShortcut.isRegistered(A_F12), true, '入口热键不被抢占')

      // Self-probe with ownerId=search must not report its own binding as a conflict.
      assert.deepEqual((await probe(ed, 'Ctrl+Alt+F11', 'search')).value, { available: true, reason: '' })
      const otherItemProbe = await probe(ed, 'Ctrl+Alt+F11', 'e1')
      assert.equal(otherItemProbe.value.available, false)
      assert.match(otherItemProbe.value.reason, /快速搜索/)

      // Close the clean editor and hide any Dock so search opens from nothing shown.
      await h.js(ed, 'window.quickDock.closeEditor()')
      await until(() => !h.win('editor'), '编辑器已关闭')
      const dockBefore = h.win('dock')
      assert.ok(!dockBefore || !dockBefore.isVisible(), '触发搜索热键前 Dock 未显示')

      const searchHotkey = callbacks.get(CA_F11)
      assert.equal(typeof searchHotkey, 'function', '已捕获搜索热键的注册回调')
      searchHotkey()
      const searchEd = await h.editor()
      await until(async () => {
        const chosen = await h.js(
          searchEd,
          "[...document.querySelectorAll('.tabs button')].find((b) => b.textContent.trim() === '搜索')?.classList.contains('chosen')",
        )
        return chosen && h.js(searchEd, "document.querySelector('.search-pane input[aria-label=搜索]')?.offsetParent !== null")
      }, '搜索页打开且搜索框可见')
      const dockAfter = h.win('dock')
      const dockShown = dockAfter
        ? await h.js(dockAfter, "!!document.querySelector('main')?.classList.contains('shown') && document.querySelector('main').getBoundingClientRect().height > 0")
        : false
      assert.equal(Boolean(dockAfter?.isVisible() && dockShown), false, '打开搜索未先唤出 Dock')
      console.log('PASS P35 独立搜索热键：热键已注册且互不抢占；触发回调直接打开搜索页，Dock 保持隐藏（通过注册回调触发，未模拟物理按键）')

      // Clearing the search hotkey and saving unregisters it.
      await settingsMotion(searchEd)
      await h.js(
        searchEd,
        `[...document.querySelectorAll('.shortcut-setting')].find((el) => el.textContent.includes('搜索快捷键')).querySelector('button[aria-label="清除快捷键"]').click()`,
      )
      await saveViaUi(searchEd)
      assert.equal(globalShortcut.isRegistered(CA_F11), false, '清除搜索热键并保存后注销')
      console.log('shortcut conflicts OK')
    })
    globalShortcut.unregisterAll()
    stop()
    await h.finish()
  } catch (error) {
    globalShortcut.unregisterAll()
    stop()
    await h.finish(error)
  }
}

main().catch((error) => {
  console.error(error)
  app.exit(1)
})
