// P01 / P02 / P03 / P04 / B05: unsaved marker, Ctrl+S, failed-save focus, undo and edits during a save.
// One process and one profile: every scenario hands a clean draft to the next one, and P03 closes the editor last.
// Run after electron-vite build: pnpm exec electron tests/editor-save.cjs
const { app, ipcMain } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

const URL_ = 'https://example.org/'

// profile.cjs leaves out names and the revision; read them straight from the database.
function disk(h) {
  const file = path.join(h.profile, 'quickdock.sqlite')
  if (!fs.existsSync(file)) return { revision: -1, items: [] }
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return {
      revision: db.prepare('SELECT revision FROM metadata WHERE id=1').get().revision,
      items: db.prepare('SELECT id, type, name, target FROM entries ORDER BY position').all(),
    }
  } finally {
    db.close()
  }
}

async function main() {
  // The DOM exposes neither entry ids nor save counts: keep the IPC traffic instead.
  const calls = []
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) =>
    handle(channel, (event, ...args) => {
      calls.push({ channel, args })
      return listener(event, ...args)
    })
  const h = launch({
    config: {
      items: [{ Id: 'e1', Type: 'Url', Name: '示例', Target: URL_, Arguments: '', WorkingDirectory: '' }],
      Settings: { tools: [], weather: false, device: false, music: false, quota: false, previewMs: 0 },
    },
    // Every save stays in flight for a while, which P02 and B05 need.
    delayIpc: { 'qd:save': 1200 },
  })
  const stop = h.deadline(60000)
  try {
    await h.run(async () => {
      const win = await h.editor()
      const dirty = () => h.js(win, "!!document.querySelector('[data-dirty]')")
      const alert = () => h.text(win, 'footer [role=alert]')
      const name = () => h.js(win, "document.querySelector('.pair input').value")
      const navNames = () =>
        h.js(
          win,
          "[...document.querySelectorAll('nav button > span')].map((s) => s.firstChild.textContent.trim())",
        )
      const saves = () => calls.filter((c) => c.channel === 'qd:save').length
      const checks = () => calls.filter((c) => c.channel === 'qd:check')
      // Resolve once the footer shows the text and the save button left its busy state.
      const settled = (needle) =>
        until(async () => {
          const text = await alert()
          return (
            text?.includes(needle) &&
            !(await h.text(win, 'footer [data-action=save]')).includes('保存中') &&
            text
          )
        }, '提示「' + needle + '」', 8000)
      // Real shortcuts travel from a focused field to the handler on the <form>.
      const ctrl = (key, init = {}) =>
        h.key(win, { key, code: 'Key' + key.toUpperCase(), ctrlKey: true, ...init })
      const focusName = () => h.js(win, "document.querySelector('.pair input').focus()")
      const focusTarget = () => h.js(win, "document.querySelector('[aria-label=目标]').focus()")
      const drag = (from, to) =>
        h.js(
          win,
          `(() => {
            const rows = document.querySelectorAll('nav button')
            rows[${from}].dispatchEvent(new DragEvent('dragstart', { bubbles: true }))
            rows[${to}].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }))
            rows[${from}].dispatchEvent(new DragEvent('dragend', { bubbles: true }))
            return true
          })()`,
        )

      assert.deepEqual(await navNames(), ['示例'])
      assert.equal(await dirty(), false)

      // P01: the marker follows the content, not the keystrokes.
      await h.type(win, '.pair input', '改名')
      await until(() => dirty(), '修改后出现未保存标记')
      await h.type(win, '.pair input', '示例')
      await until(async () => (await dirty()) === false, '还原后未保存标记消失')
      console.log('PASS P01 未保存标记：修改后出现，还原后消失')

      // P01 + P02: a failed save keeps the marker and points at the offending field.
      await h.type(win, '[aria-label=目标]', '')
      await until(() => dirty(), '清空目标后出现未保存标记')
      await h.js(win, 'document.activeElement.blur()')
      assert.equal(
        await h.js(win, "document.querySelector('[aria-label=目标]').matches(':focus')"),
        false,
        '前置：目标字段未聚焦',
      )
      const before = disk(h)
      await h.click(win, 'footer [data-action=save]')
      const failure = await until(async () => /有效目标/.test((await alert()) ?? ''), '无效目标的提示')
      assert.ok(win.isVisible() && !win.isDestroyed(), '保存失败后窗口保持打开')
      assert.ok(await dirty(), '保存失败后未保存标记保留')
      assert.equal(
        await h.js(
          win,
          "document.activeElement === document.querySelector('[aria-label=目标]')",
        ),
        true,
        '焦点定位到出错的字段',
      )
      assert.deepEqual(disk(h), before, '保存失败不写磁盘')
      assert.equal(saves(), 0, '校验失败不发起保存')
      console.log('PASS P01 保存失败：标记保留并提示「' + failure + '」')
      console.log('PASS P02 错误定位到字段：焦点移到目标输入框')
      await h.type(win, '[aria-label=目标]', URL_)
      await until(async () => (await dirty()) === false, '还原目标后未保存标记消失')

      // P02: Ctrl+S saves and keeps the window open.
      await h.type(win, '.pair input', '第一版')
      await focusTarget()
      const rev0 = disk(h).revision
      const n0 = saves()
      await ctrl('s')
      const text = await settled('已保存')
      assert.ok(win.isVisible() && !win.isDestroyed(), '保存后窗口保持打开')
      assert.equal(await dirty(), false)
      assert.equal(disk(h).items[0].name, '第一版')
      assert.equal(disk(h).revision, rev0 + 1, '修订号加一')
      assert.equal(saves(), n0 + 1)
      console.log('PASS P02 Ctrl+S：保存并继续编辑，提示「' + text + '」')

      // P02: a Ctrl+S that confirms an IME composition must not save.
      await h.type(win, '.pair input', '输入法确认')
      await focusTarget()
      const n1 = saves()
      const rev1 = disk(h).revision
      await ctrl('s', { isComposing: true })
      await wait(300)
      assert.ok(await dirty(), '输入法组合期间的 Ctrl+S 不保存')
      assert.equal(saves(), n1, '不发起保存')
      assert.equal(disk(h).revision, rev1)
      assert.equal(disk(h).items[0].name, '第一版')
      assert.equal(await h.js(win, "document.querySelector('footer [data-action=save]').disabled"), false)
      await ctrl('s')
      await settled('已保存')
      assert.equal(disk(h).items[0].name, '输入法确认', '普通 Ctrl+S 照常保存')
      console.log('PASS P02 输入法组合中的 Ctrl+S 被忽略')

      // P02: a second Ctrl+S while the save is in flight does not write again.
      await h.type(win, '.pair input', '只写一次')
      await focusTarget()
      const n2 = saves()
      const rev2 = disk(h).revision
      await ctrl('s')
      await until(
        async () => (await h.text(win, 'footer [data-action=save]'))?.includes('保存中'),
        '保存开始',
      )
      assert.equal(await h.js(win, "document.querySelector('footer [data-action=save]').disabled"), true)
      await ctrl('s')
      // Dispatched on the tab strip so the shortcut still reaches the form handler while the fields are disabled.
      await ctrl('s', { selector: '.tabs button:nth-child(1)' })
      await settled('已保存')
      await wait(1400) // a delayed second request would reach the main process only now
      assert.equal(saves(), n2 + 1, '保存进行中不重复提交')
      assert.equal(disk(h).revision, rev2 + 1, '修订号只加一')
      assert.equal(disk(h).items[0].name, '只写一次')
      console.log('PASS P02 保存进行中再次 Ctrl+S：只写入一次')

      // P04: deleting and reordering are undoable; undo brings back the same entry.
      // Establish a clean saved baseline named 示例, then keep an unsaved addition so
      // undoing the deletion still leaves an unsaved draft (B07 compares content).
      await h.type(win, '.pair input', '示例')
      await ctrl('s')
      await settled('已保存')
      await h.click(win, '.actions button:first-child')
      await until(() => name().then((v) => v === '新入口'), '新增入口被选中')
      const added = await until(
        () => checks().find((c) => c.args[0]?.target === '' && c.args[0].type === 'App'),
        '新入口的目标检查',
      )
      const id = added.args[0].id
      await h.type(win, '.pair input', '撤销测试')
      await h.click(win, 'nav button:nth-child(1)')
      await until(() => name().then((v) => v === '示例'), '选中已保存的入口')
      await h.click(win, '.actions button[title=删除]')
      await until(async () => (await navNames()).length === 1, '删除后只剩一个入口')
      await until(() => h.js(win, "!!document.querySelector('[data-action=undo]')"), '撤销按钮出现')
      assert.equal(
        await h.js(win, "document.querySelector('[data-action=undo]').title"),
        '撤销：删除“示例”',
      )
      assert.ok(await dirty(), '删除是未保存的修改')
      await h.click(win, '[data-action=undo]')
      await until(async () => (await navNames()).length === 2, '撤销删除')
      assert.deepEqual(await navNames(), ['示例', '撤销测试'])
      await h.click(win, 'nav button:nth-child(2)')
      assert.equal(await name(), '撤销测试', '撤销后名称一致')
      assert.equal(await h.js(win, "document.querySelector('[aria-label=目标]').value"), '')
      assert.ok(await dirty(), '撤销删除后草稿仍未保存')
      const seen = checks().length
      await until(
        () => checks().slice(seen).some((c) => c.args[0]?.id === id),
        '恢复的入口沿用原来的 ID',
      )
      console.log('PASS P04 撤销删除：入口按原 ID 和名称恢复，标记保留')

      await drag(0, 1)
      assert.deepEqual(await navNames(), ['撤销测试', '示例'], '拖动后顺序改变')
      assert.ok(await dirty())
      await h.click(win, '[data-action=undo]')
      assert.deepEqual(await navNames(), ['示例', '撤销测试'], '撤销拖动后顺序还原')
      console.log('PASS P04 撤销调整顺序：拖动换位后恢复原顺序')

      await drag(0, 1)
      assert.deepEqual(await navNames(), ['撤销测试', '示例'])
      await focusName()
      await ctrl('z')
      assert.deepEqual(await navNames(), ['示例', '撤销测试'], 'Ctrl+Z 还原顺序')
      assert.match(await alert(), /已撤销：调整入口顺序/)
      console.log('PASS P04 Ctrl+Z：与撤销按钮等效')

      // Back to the single saved entry: undoing every step clears the marker again.
      await focusName()
      await ctrl('z')
      await focusName()
      await ctrl('z')
      await until(async () => (await navNames()).length === 1, '撤销新增')
      assert.match(await alert(), /已撤销：新增入口/)
      assert.equal(await h.js(win, "!!document.querySelector('[data-action=undo]')"), false, '历史用尽')
      assert.equal(await dirty(), false, '全部撤销后不再显示未保存')
      assert.equal(disk(h).items.length, 1, '撤销过程不写磁盘')

      // B05: an edit made while the save is in flight is kept and stays unsaved.
      await h.type(win, '.pair input', 'A')
      await ctrl('s')
      await h.type(win, '.pair input', 'B')
      await until(async () => /尚未保存/.test((await alert()) ?? ''), '保存完成并提示新修改')
      assert.ok(win.isVisible() && !win.isDestroyed(), '保存后窗口保持打开')
      assert.ok(await dirty(), '新修改仍未保存')
      assert.equal(await name(), 'B', '较新的文字没有被保存结果覆盖')
      assert.equal(disk(h).items[0].name, 'A', '落盘的是提交时的内容')
      // Search must show the committed snapshot A, not the newer unsaved edit B or stale baseline.
      await h.js(win, "([...document.querySelectorAll('.tabs button')].find((b) => b.textContent.includes('搜索'))).click()")
      await until(() => h.js(win, "!!document.querySelector('.search-pane input[aria-label=搜索]')"), '搜索页可见')
      await h.type(win, '.search-pane input[aria-label=搜索]', '')
      await until(async () => {
        const names = await h.js(win, "[...document.querySelectorAll('.search-pane li.result .name')].map((n) => n.textContent)")
        return names.includes('A') && !names.includes('B')
      }, '保存成功后搜索基线立即刷新为 A 且不包含未保存的 B')
      await h.js(win, "([...document.querySelectorAll('.tabs button')].find((b) => b.textContent.includes('入口'))).click()")
      assert.equal(await name(), 'B', '切回入口后编辑器仍保留未保存的 B')
      assert.ok(await dirty(), '切回搜索再返回后仍提示未保存')
      console.log('PASS B05 保存后搜索基线：提交 A 后继续编辑 B，搜索显示 A，编辑器保留未保存的 B')
      // saving flips to false in finally right after the message is set: wait for the button first.
      await until(async () => !(await h.js(win, "document.querySelector('footer [data-action=save]').disabled")), '保存按钮恢复可用')
      const beforeSecond = saves()
      await focusName()
      await ctrl('s')
      await until(() => saves() === beforeSecond + 1, '第二次保存请求已发出')
      await settled('已保存')
      assert.equal(disk(h).items[0].name, 'B')
      assert.equal(await dirty(), false)
      console.log('PASS B05 保存期间继续编辑：保留新文字，再次保存后落盘')

      // B05, save-and-close flavour: the window must stay open for the newer edit.
      await h.type(win, '.pair input', 'C')
      await h.click(win, 'footer [data-action=save-close]')
      await h.type(win, '.pair input', 'D')
      await until(async () => (await alert())?.includes('保存期间有新的修改'), '保存并关闭被新修改拦下')
      assert.ok(win.isVisible() && !win.isDestroyed(), '有新修改时不关闭窗口')
      assert.ok(await dirty())
      assert.equal(disk(h).items[0].name, 'C')
      console.log('PASS B05 保存并关闭期间的新修改：窗口保持打开并提示再次保存')

      // P03: saving twice in a row keeps the editor usable; save-and-close then ends without a prompt.
      for (const value of ['第三次', '第四次']) {
        await h.type(win, '.pair input', value)
        await ctrl('s')
        await settled('已保存')
        assert.equal(await dirty(), false)
        assert.equal(disk(h).items[0].name, value)
      }
      assert.ok(win.isVisible() && !win.isDestroyed())
      await h.type(win, '.pair input', '最终')
      await h.click(win, 'footer button.primary')
      await until(() => win.isDestroyed(), '保存并关闭', 8000)
      assert.equal(h.prompts.count, 0, '干净的草稿关闭不确认')
      assert.equal(disk(h).items[0].name, '最终')
      assert.equal(disk(h).items.length, 1)
      console.log('PASS P03 连续保存两次后保存并关闭：无确认框，内容落盘')
      console.log('editor save OK')
    })
  } finally {
    stop()
    try {
      fs.rmSync(h.base, { recursive: true, force: true })
    } catch {}
  }
}

main().then(
  () => app.exit(0),
  (error) => {
    console.error(error)
    app.exit(1)
  },
)
