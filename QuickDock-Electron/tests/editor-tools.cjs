// P05 import diff preview, P06 relocate, P07 bulk tools, P39 duplicates,
// P40 path prefix replace, P41 scan exclusions, P12 player test, P45 system theme, P60 first-run guide.
// Run after electron-vite build: pnpm exec electron tests/editor-tools.cjs
const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

const NOTEPAD = 'C:\\Windows\\System32\\notepad.exe'
const CALC = 'C:\\Windows\\System32\\calc.exe'
const CMD = 'C:\\Windows\\System32\\cmd.exe'

const tools = [
  { id: 't1', name: 'FilterOne', path: 'C:\\Apps\\one.exe', enabled: true },
  { id: 't2', name: 'FilterTwo', path: 'C:\\Apps\\two.exe', enabled: false },
  { id: 't3', name: 'OtherTool', path: 'C:\\Apps\\three.exe', enabled: true },
]
const baseSettings = {
  tools,
  weather: false,
  device: false,
  music: false,
  quota: false,
  previewMs: 0,
  dark: false,
  followSystem: false,
  theme: 'lagoon',
  shortcut: '',
  searchShortcut: '',
}
const config = {
  items: [
    { Id: 'i1', Type: 'App', Name: '原记事本', Target: NOTEPAD, Arguments: '', WorkingDirectory: '' },
    { Id: 'i2', Type: 'Url', Name: '旧网页', Target: 'https://old.example.com/', Arguments: '', WorkingDirectory: '' },
    { Id: 'i3', Type: 'App', Name: '未变计算器', Target: CALC, Arguments: '', WorkingDirectory: '' },
  ],
  Settings: baseSettings,
}

function readDb(h) {
  const db = new DatabaseSync(path.join(h.profile, 'quickdock.sqlite'), { readOnly: true })
  try {
    return {
      revision: db.prepare('SELECT revision FROM metadata WHERE id=1').get().revision,
      items: db
        .prepare('SELECT id, type, name, target, arguments, workingDirectory, icon, aliases, tags FROM entries ORDER BY position')
        .all(),
      tools: db.prepare('SELECT id, name, path, enabled FROM tools ORDER BY position').all(),
      settings: Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value])),
    }
  } finally {
    db.close()
  }
}

async function main() {
  const dialogPlan = { importFile: '', appFile: NOTEPAD, scanRoot: '', saveFile: '', saveOptions: null }
  const h = launch({
    argv: ['--manage'],
    config,
    dialogs: {
      showSaveDialog: async (_win, options = {}) => {
        dialogPlan.saveOptions = options
        return dialogPlan.saveFile
          ? { canceled: false, filePath: dialogPlan.saveFile }
          : { canceled: true }
      },
      showOpenDialog: async (_win, options = {}) => {
        if ((options.properties ?? []).includes('openDirectory'))
          return dialogPlan.scanRoot
            ? { canceled: false, filePaths: [dialogPlan.scanRoot] }
            : { canceled: true, filePaths: [] }
        if ((options.filters ?? []).some((f) => (f.extensions ?? []).includes('json')))
          return dialogPlan.importFile
            ? { canceled: false, filePaths: [dialogPlan.importFile] }
            : { canceled: true, filePaths: [] }
        return { canceled: false, filePaths: [dialogPlan.appFile] }
      },
    },
  })
  const stop = h.deadline(100000)
  try {
    await h.run(async () => {
      const win = await h.editor()
      const alert = () => h.text(win, 'footer [role=alert]')
      const dirty = () => h.js(win, "!!document.querySelector('[data-dirty]')")
      const navNames = () =>
        h.js(win, "[...document.querySelectorAll('nav:not(.groups) button span')].map((s) => s.firstChild.textContent.trim())")
      const navCount = () => h.js(win, "document.querySelectorAll('nav:not(.groups) button').length")
      const selectNav = async (n) => {
        await h.js(win, `document.querySelectorAll('nav:not(.groups) button')[${n}].click()`)
        await until(async () => (await h.js(win, `document.querySelectorAll('nav:not(.groups) button')[${n}]?.classList.contains('selected')`)) === true, '选中第 ' + n + ' 个入口')
      }
      const fieldValue = (selector) => h.js(win, `document.querySelector(${JSON.stringify(selector)})?.value`)
      const clickTab = async (label) => {
        await h.js(win, `([...document.querySelectorAll('.tabs button')].find((b) => b.textContent.includes(${JSON.stringify(label)}))).click()`)
        await until(async () => (await h.text(win, '.tabs button.chosen'))?.includes(label), '切到「' + label + '」标签')
      }
      const openGroup = async (key) => {
        await clickTab('设置')
        await h.click(win, `[data-group="${key}"]`)
        await until(async () => h.js(win, `document.querySelector('[data-group="${key}"]').classList.contains('selected')`), '打开设置分组 ' + key)
      }
      const settledSave = async () => {
        await h.click(win, 'footer [data-action=save]')
        await until(async () => (await alert())?.includes('已保存') && !(await dirty()), '保存完成')
      }
      const inputValue = (selector) => fieldValue(selector)
      const selectToolsStates = () =>
        h.js(win, `Object.fromEntries([...document.querySelectorAll('.tool')].map((row) => [row.dataset.toolId, row.querySelector('input[role=switch]').checked]))`)
      const toolOrder = () => h.js(win, `[...document.querySelectorAll('.tool')].map((row) => row.dataset.toolId)`)

      await until(() => fs.existsSync(path.join(h.profile, 'quickdock.sqlite')), 'SQLite 配置库已创建')
      assert.deepEqual(await navNames(), ['原记事本', '旧网页', '未变计算器'])
      assert.equal(await h.js(win, "!!document.querySelector('[data-action=close-guide]')"), false, '有入口时不弹首次引导')

      // P05: import previews a diff; cancel keeps the draft; apply changes only the draft until saved.
      const importData = {
        Version: 1,
        Settings: { ...baseSettings, theme: 'blue' },
        items: [
          {
            Id: 'i1', Type: 'App', Name: '新记事本', Target: NOTEPAD, Arguments: '/imported',
            WorkingDirectory: 'C:\\custom-work', IconPath: 'C:\\custom-icons\\keep.ico',
            Aliases: 'Memo;bianji', Tags: '办公',
          },
          { Id: 'i4', Type: 'App', Name: '新增终端', Target: CMD, Arguments: '', WorkingDirectory: '' },
          { Id: 'i3', Type: 'App', Name: '未变计算器', Target: CALC, Arguments: '', WorkingDirectory: '' },
        ],
      }
      dialogPlan.importFile = path.join(h.base, 'import.json')
      fs.writeFileSync(dialogPlan.importFile, JSON.stringify(importData), 'utf8')
      const beforeImport = readDb(h)

      await openGroup('system')
      await h.js(win, "([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '导入配置')).click()")
      await until(() => h.js(win, "!!document.querySelector('[data-import=diff]')"), '导入差异预览弹出')
      const diffText = await h.js(win, "document.querySelector('[data-import=diff]').textContent")
      assert.match(diffText, /新增 1 项/)
      assert.match(diffText, /修改 1 项/)
      assert.match(diffText, /移除 1 项/)
      assert.match(diffText, /设置变化：主题/)
      assert.doesNotMatch(diffText, /等 -|另有 -/, '少量差异不得出现负数的剩余计数')
      await h.click(win, '.modal .row button:first-child')
      await until(async () => !(await h.js(win, "!!document.querySelector('[data-import]')")), '取消导入预览')
      assert.equal(await dirty(), false)
      assert.match(await alert(), /已取消导入，草稿未改变/)
      await clickTab('入口')
      assert.deepEqual(await navNames(), ['原记事本', '旧网页', '未变计算器'], '取消导入后草稿不变')
      console.log('PASS P05 导入取消：差异预览含新增/修改/移除/设置变化，取消后草稿不变')

      await openGroup('system')
      await h.js(win, "([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '导入配置')).click()")
      await until(() => h.js(win, "!!document.querySelector('[data-import=diff]')"), '再次打开导入差异预览')
      await h.click(win, '[data-action=apply-import]')
      await until(async () => !(await h.js(win, "!!document.querySelector('[data-import]')")), '应用导入后关闭预览')
      assert.deepEqual(await navNames(), ['新记事本', '新增终端', '未变计算器'])
      assert.equal(await dirty(), true, '导入只修改草稿，出现未保存标记')
      assert.deepEqual(readDb(h), beforeImport, '导入未保存前磁盘不变')
      await settledSave()
      const afterImport = readDb(h)
      assert.deepEqual(afterImport.items.map((r) => r.name), ['新记事本', '新增终端', '未变计算器'])
      const savedI1 = afterImport.items[0]
      assert.equal(savedI1.arguments, '/imported')
      assert.equal(savedI1.icon, 'C:\\custom-icons\\keep.ico')
      assert.equal(savedI1.aliases, 'Memo; bianji')
      assert.equal(savedI1.tags, '办公')
      assert.equal(afterImport.revision, beforeImport.revision + 1)
      console.log('PASS P05 导入应用：仅写入草稿并标未保存，确认保存后才落盘')

      // P06: a missing target offers relocate; name, arguments, icon and workdir stay put.
      // Keep a different saved baseline target so relocating to NOTEPAD remains a dirty draft edit.
      await clickTab('入口')
      await h.type(win, '[aria-label=目标]', CMD)
      await settledSave()
      await h.type(win, '[aria-label=目标]', 'C:\\nope\\missing.exe')
      await until(() => h.js(win, "!!document.querySelector('.repair')"), '失效目标显示重新定位按钮')
      const diskBeforeRelocate = readDb(h)
      dialogPlan.appFile = NOTEPAD
      await h.click(win, '.repair')
      await until(async () => (await inputValue('[aria-label=目标]')) === NOTEPAD, '重新定位后目标更新')
      assert.equal(await inputValue('.pair input'), '新记事本', '名称不变')
      assert.equal(await inputValue('input[placeholder^="可选，包含空格"]'), '/imported', '参数不变')
      assert.equal(await inputValue('[aria-label=工作目录]'), 'C:\\custom-work', '非原目录的工作目录不变')
      assert.match(await alert(), /已更新目标，名称、参数和图标保持不变/)
      assert.ok(await dirty(), '重新定位属于未保存修改')
      assert.deepEqual(readDb(h), diskBeforeRelocate, '未点保存前磁盘不变')
      await settledSave()
      const afterRelocate = readDb(h)
      assert.equal(afterRelocate.items[0].target, NOTEPAD)
      assert.equal(afterRelocate.items[0].arguments, '/imported')
      assert.equal(afterRelocate.items[0].icon, 'C:\\custom-icons\\keep.ico')
      assert.equal(afterRelocate.items[0].workingDirectory, 'C:\\custom-work')
      console.log('PASS P06 失效入口重新定位：目标更新，名称/参数/工作目录/图标保持，未保存不落盘')

      // P07: bulk actions touch only selected rows inside the current filter, clear selection, undoable.
      await clickTab('工具')
      await until(() => h.js(win, "!!document.querySelector('.bulk input.filter')"), '批量工具栏就绪')
      await h.click(win, '[data-tool-id="t3"] input.select')
      assert.match(await h.text(win, '[data-selected-count]'), /已选 1 项/)
      await h.type(win, '.bulk input.filter', 'Filter')
      await until(async () => (await toolOrder()).length === 2, '筛选只显示 FilterOne/FilterTwo')
      assert.match(await h.text(win, '[data-selected-count]'), /已选 0 项（仅作用于筛选结果）/, '计数只统计筛选内选中项')
      await h.click(win, '.select-all')
      assert.match(await h.text(win, '[data-selected-count]'), /已选 2 项（仅作用于筛选结果）/)
      await h.click(win, '[data-bulk=disable]')
      await until(async () => (await selectToolsStates()).t1 === false, '批量禁用生效')
      assert.match(await h.text(win, '[data-selected-count]'), /已选 0 项/)
      assert.match(await alert(), /已禁用 2 个工具，保存后生效/)
      assert.ok(await h.js(win, "!!document.querySelector('[data-action=undo]')"))
      await h.type(win, '.bulk input.filter', '')
      await until(async () => (await toolOrder()).length === 3, '清空筛选查看全部工具')
      const states = await selectToolsStates()
      assert.equal(states.t1, false)
      assert.equal(states.t2, false)
      assert.equal(states.t3, true, '筛选外且曾勾选的 t3 不受批量禁用影响')
      await h.click(win, '[data-action=undo]')
      await until(async () => (await selectToolsStates()).t1 === true, '撤销批量禁用')
      assert.equal((await selectToolsStates()).t2, false)
      assert.equal((await selectToolsStates()).t3, true)
      console.log('PASS P07 批量禁用与撤销：只作用于筛选范围内选中项，操作后清空选中且可撤销')

      await h.type(win, '.bulk input.filter', 'Filter')
      await until(async () => (await toolOrder()).length === 2, '重新筛选 Filter 工具')
      await h.click(win, '.select-all')
      await h.click(win, '[data-bulk=bottom]')
      await h.type(win, '.bulk input.filter', '')
      await until(async () => JSON.stringify(await toolOrder()) === JSON.stringify(['t3', 't1', 't2']), '移到底部后完整顺序更新')
      assert.deepEqual(await toolOrder(), ['t3', 't1', 't2'], '移到底部保持原相对顺序')
      await h.click(win, '[data-action=undo]')
      await until(async () => JSON.stringify(await toolOrder()) === JSON.stringify(['t1', 't2', 't3']), '撤销移到底部恢复顺序')
      await h.click(win, '.select-all')
      assert.match(await h.text(win, '[data-selected-count]'), /已选 3 项/)
      await h.click(win, '.select-all')
      assert.equal(await h.text(win, '[data-selected-count]'), '已选 0 项')
      console.log('PASS P07 移到底部与全选/取消全选：顺序与计数正确')

      // P39: exact duplicate targets are flagged, only later copies removed, undo restores.
      await clickTab('入口')
      const beforeDupCount = await navCount()
      await h.click(win, '.actions button:first-child')
      await until(async () => (await navCount()) === beforeDupCount + 1, '新增用于重复测试的入口')
      await h.type(win, '.pair input', '重复计算器')
      await h.type(win, '[aria-label=目标]', CALC)
      await until(() => h.js(win, "!!document.querySelector('.tools-row .tool-action:last-child') && [...document.querySelectorAll('.tools-row .tool-action')].some((b) => b.textContent.includes('移除重复'))"), '出现移除重复按钮')
      assert.equal(await h.js(win, "document.querySelectorAll('nav:not(.groups) .duplicate').length"), 1, '只标记后出现的副本')
      await h.js(win, "([...document.querySelectorAll('.tools-row .tool-action')].find((b) => b.textContent.includes('移除重复'))).click()")
      await until(async () => (await navCount()) === beforeDupCount, '移除重复副本')
      assert.equal(await h.js(win, "document.querySelectorAll('nav:not(.groups) .duplicate').length"), 0)
      assert.match(await alert(), /已移除 1 个重复入口（每组保留第一个）/)
      await h.click(win, '[data-action=undo]')
      await until(async () => (await navCount()) === beforeDupCount + 1, '撤销移除重复')
      assert.match(await alert(), /已撤销：移除 1 个重复入口/)
      await h.js(win, "([...document.querySelectorAll('.tools-row .tool-action')].find((b) => b.textContent.includes('移除重复'))).click()")
      await until(async () => (await navCount()) === beforeDupCount, '再次移除重复保持草稿整洁')
      console.log('PASS P39 重复检测：精确匹配标记副本，移除保留首项，撤销恢复')

      // P40: directory-boundary prefix replacement with preview and undo.
      await selectNav(0)
      await h.type(win, '[aria-label=目标]', 'D:\\Apps\\sub\\one.exe')
      await selectNav(1)
      await h.type(win, '[aria-label=目标]', 'D:\\Apps2\\two.exe')
      await h.click(win, '.tools-row .tool-action:first-child')
      await until(() => h.js(win, "!!document.querySelector('[aria-label=旧目录]')"), '路径前缀弹窗打开')
      await h.type(win, '[aria-label=旧目录]', 'D:\\Apps')
      await h.type(win, '[aria-label=新目录]', 'E:\\Tools')
      await h.click(win, '[data-action=preview-prefix]')
      await until(() => h.js(win, "document.querySelectorAll('[data-prefix=changes] li').length === 1"), '前缀预览只有 1 处')
      const prefixPreview = await h.text(win, '[data-prefix=changes]')
      assert.match(prefixPreview, /D:\\Apps\\sub\\one\.exe → E:\\Tools\\sub\\one\.exe/)
      assert.equal(await h.js(win, "document.querySelector('[data-action=apply-prefix]').disabled"), false)
      await h.click(win, '[data-action=apply-prefix]')
      await until(async () => !(await h.js(win, "!!document.querySelector('[aria-label=旧目录]')")), '应用前缀后关闭弹窗')
      assert.match(await alert(), /已更新 1 处路径/)
      await selectNav(0)
      assert.equal(await inputValue('[aria-label=目标]'), 'E:\\Tools\\sub\\one.exe')
      await selectNav(1)
      assert.equal(await inputValue('[aria-label=目标]'), 'D:\\Apps2\\two.exe', 'D:\\Apps2 不被 D:\\Apps 匹配')
      await h.click(win, '[data-action=undo]')
      await until(async () => (await inputValue('[aria-label=目标]')) === 'D:\\Apps2\\two.exe', '撤销前缀替换后选中项一致')
      await selectNav(0)
      assert.equal(await inputValue('[aria-label=目标]'), 'D:\\Apps\\sub\\one.exe', '撤销恢复替换前路径')
      await h.type(win, '[aria-label=目标]', NOTEPAD)
      await selectNav(1)
      await h.type(win, '[aria-label=目标]', CMD)
      console.log('PASS P40 路径前缀替换：按目录边界匹配、预览计数、应用与撤销正确')

      // P41: exclusion rules filter scanned files/dirs and report counts without touching existing tools.
      const scanRoot = path.join(h.base, 'scan-fixture')
      fs.mkdirSync(path.join(scanRoot, 'helper'), { recursive: true })
      fs.mkdirSync(path.join(scanRoot, 'plaindir'), { recursive: true })
      fs.writeFileSync(path.join(scanRoot, 'alpha.exe'), '')
      fs.writeFileSync(path.join(scanRoot, 'setup-demo.exe'), '')
      fs.writeFileSync(path.join(scanRoot, 'helper', 'inner.exe'), '')
      fs.writeFileSync(path.join(scanRoot, 'plaindir', 'keep.exe'), '')
      fs.writeFileSync(path.join(scanRoot, 'readme.txt'), '')
      dialogPlan.scanRoot = scanRoot
      await clickTab('工具')
      await h.type(win, '[aria-label=扫描排除规则]', '*setup*;helper\\')
      await h.click(win, '.row button.scan')
      await until(async () => (await alert())?.includes('排除 2 项'), '扫描完成并提示排除数量', 20000)
      const scanMsg = await alert()
      assert.match(scanMsg, /新增 2 个未勾选工具，原有选择已保留/)
      assert.ok(scanMsg.includes('*setup* 1') && scanMsg.includes('helper\\ 1'), '按具体规则列出排除数：' + scanMsg)
      const scannedIds = await toolOrder()
      assert.deepEqual(scannedIds.slice(0, 3), ['t1', 't2', 't3'], '已有工具全部保留且排在前面')
      assert.equal(scannedIds.length, 5)
      const toolNames = await h.js(win, "[...document.querySelectorAll('.tool input[type=text]')].map((i) => i.value)")
      assert.ok(toolNames.includes('alpha') && toolNames.includes('keep'), '非排除 exe 被扫入：' + toolNames.join(','))
      assert.ok(!toolNames.includes('setup-demo') && !toolNames.includes('inner'), '被排除文件及排除目录内文件未扫入')
      const scannedStates = await selectToolsStates()
      assert.equal(scannedStates.t1, true)
      assert.equal(scannedStates.t2, false)
      assert.equal(scannedStates.t3, true, '扫描不改动已有工具的勾选状态')
      assert.equal(await h.js(win, "[...document.querySelectorAll('.tool')].slice(3).every((r) => !r.querySelector('input[role=switch]').checked)"), true, '新扫入工具默认不勾选')
      console.log('PASS P41 扫描排除：通配与目录规则生效、消息含排除数、已有工具保留')

      // P12: custom player path validation through the test button.
      await openGroup('widgets')
      await until(() => h.js(win, "!!document.querySelector('input[name=music]')"), '组件设置已渲染')
      if (!(await h.js(win, "document.querySelector('input[name=music]').checked"))) await h.click(win, 'input[name=music]')
      await until(() => h.js(win, "!!document.querySelector('[data-action=test-player]')"), '默认播放器设置可见')
      await h.type(win, '[aria-label=默认播放器路径]', 'C:\\nope\\missing-player.exe')
      await h.click(win, '[data-action=test-player]')
      await until(async () => (await alert())?.includes('找不到该文件'), '不存在的播放器提示找不到文件')
      await h.type(win, '[aria-label=默认播放器路径]', 'C:\\Windows\\System32\\win.ini')
      await h.click(win, '[data-action=test-player]')
      await until(async () => (await alert())?.includes('exe'), '非 exe 路径提示格式错误')
      await h.type(win, '[aria-label=默认播放器路径]', NOTEPAD)
      await h.click(win, '[data-action=test-player]')
      await until(async () => (await alert()) === '播放器路径可用', '合法播放器提示可用')
      await h.type(win, '[aria-label=默认播放器路径]', '')
      console.log('PASS P12 默认播放器测试：缺失文件与非 exe 报错，合法 exe 提示可用')

      // P45: follow-system mode tracks the OS scheme; explicit light/dark pins it.
      await openGroup('appearance')
      await until(() => h.js(win, "!!document.querySelector('[data-mode=system]')"), '外观模式按钮可见')
      const systemScheme = await h.js(win, "matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'")
      await h.click(win, '[data-mode=system]')
      await until(async () => (await h.js(win, "document.querySelector('form.editor').style.colorScheme")) === systemScheme, '跟随系统时表单配色跟随系统')
      assert.equal(await h.js(win, "document.querySelector('[data-mode=system]').getAttribute('aria-pressed')"), 'true')
      await h.click(win, '[data-mode=light]')
      assert.equal(await h.js(win, "document.querySelector('form.editor').style.colorScheme"), 'light')
      assert.equal(await h.js(win, "document.querySelector('[data-mode=light]').getAttribute('aria-pressed')"), 'true')
      assert.equal(await h.js(win, "document.querySelector('[data-mode=system]').getAttribute('aria-pressed')"), 'false')
      await h.click(win, '[data-mode=dark]')
      assert.equal(await h.js(win, "document.querySelector('form.editor').style.colorScheme"), 'dark')
      await h.click(win, '[data-mode=light]')
      console.log('PASS P45 深浅色模式：跟随系统时 colorScheme 与系统一致，选择浅色后固定')

      // P60: with an empty saved profile and no qd:guide flag, a fresh editor opens the guide.
      await clickTab('入口')
      for (let i = 0; (await navCount()) > 0; i++) {
        if (i > 40) throw Error('删除入口循环异常')
        const n = await navCount()
        await h.click(win, '.actions button[title=删除]')
        await until(async () => (await navCount()) === n - 1, '删除一个草稿入口')
      }
      await settledSave()
      assert.equal(readDb(h).items.length, 0, '保存后磁盘入口为空')
      const emptyRevision = readDb(h).revision
      await h.js(win, "localStorage.removeItem('qd:guide')")
      await h.js(win, 'window.quickDock.closeEditor()')
      await until(() => win.isDestroyed(), '旧编辑器窗口关闭')
      const dock = await until(async () => {
        const w = h.win('dock')
        return w && !w.webContents.isLoading() && w
      }, 'Dock 窗口可用于重新打开编辑器')
      await h.js(dock, "window.quickDock.edit('manage')")
      const win2 = await h.editor()
      await until(() => h.js(win2, "!!document.querySelector('[data-action=close-guide]')"), '空配置首次打开自动弹出引导')
      const guideText = await h.text(win2, '.dialog.guide')
      assert.match(guideText, /QuickDock 使用引导/)
      assert.match(guideText, /不添加示例入口/)
      assert.equal(await h.js(win2, "document.querySelectorAll('nav:not(.groups) button').length"), 0)
      assert.equal(readDb(h).items.length, 0)
      await h.click(win2, '[data-action=close-guide]')
      await until(async () => !(await h.js(win2, "!!document.querySelector('[data-action=close-guide]')")), '关闭引导弹窗')
      assert.equal(await h.js(win2, "localStorage.getItem('qd:guide')"), '1')
      assert.equal(readDb(h).revision, emptyRevision, '关闭引导不写配置库')
      assert.equal(readDb(h).items.length, 0, '引导不产生示例入口')
      assert.equal(await h.js(win2, "!!document.querySelector('[data-dirty]')"), false)
      console.log('PASS P60 首次引导：空配置且无标记时自动弹出，关闭写 localStorage、不添加入口、不写盘')

      // P15/M04: diagnostics preview before saving to a user-chosen path, filterable by category.
      const clickTab2 = async (label) => {
        await h.js(win2, `([...document.querySelectorAll('.tabs button')].find((b) => b.textContent.includes(${JSON.stringify(label)}))).click()`)
        await until(async () => (await h.text(win2, '.tabs button.chosen'))?.includes(label), '切到「' + label + '」标签')
      }
      await clickTab2('设置')
      await h.click(win2, '[data-group="system"]')
      await until(() => h.js(win2, "!!document.querySelector('[data-action=export-diagnostics]')"), '系统页诊断按钮可见')
      assert.equal((await h.js(win2, "window.quickDock.previewDiagnostics('bogus')")).code, 'INVALID')
      await h.click(win2, '[data-action=export-diagnostics]')
      await until(() => h.js(win2, "!!document.querySelector('[data-diag-text]')"), '点击导出先打开本地预览')
      assert.equal(await h.js(win2, "document.querySelectorAll('[data-diag-cat]').length"), 10)
      await h.click(win2, '[data-diag-cat=ipc]')
      await until(async () => (await h.text(win2, '.dialog.diag h2')).includes('诊断预览'), '类别切换后预览刷新')
      await h.click(win2, '[data-action=cancel-export-diagnostics]')
      assert.equal(await h.js(win2, "!!document.querySelector('[data-diag-text]')"), false)
      assert.equal(dialogPlan.saveOptions, null, '取消预览不弹保存对话框')
      await h.click(win2, '[data-action=export-diagnostics]')
      await until(() => h.js(win2, "!!document.querySelector('[data-action=confirm-export-diagnostics]')"), '重新打开诊断预览')
      await h.click(win2, '[data-diag-cat=save]')
      dialogPlan.saveFile = path.join(path.dirname(h.profile), 'diag-export.json')
      await h.click(win2, '[data-action=confirm-export-diagnostics]')
      await until(() => fs.existsSync(dialogPlan.saveFile), '确认后写出诊断文件')
      const exported = JSON.parse(fs.readFileSync(dialogPlan.saveFile, 'utf8'))
      assert.equal(exported.category, 'save')
      for (const e of exported.entries) assert.equal(e.category, 'save')
      assert.equal(await h.js(win2, "!!document.querySelector('[data-diag-text]')"), false)
      console.log('PASS P15 诊断导出：先按类别本地预览，取消不写文件，确认后仅导出所选类别')
      console.log('editor tools OK')
    })
    stop()
    await h.finish()
  } catch (error) {
    stop()
    await h.finish(error)
  }
}

main().catch((error) => {
  console.error(error)
  app.exit(1)
})
