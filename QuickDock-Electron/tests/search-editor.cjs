// P08 same-name source and path tail, P29 Chinese/pinyin/initials/alias search,
// P30 tag filter and alias/tag fields, P34 result quick actions and return to search, P35 search hotkey.
// Run after electron-vite build: pnpm exec electron tests/search-editor.cjs
const { app, shell, clipboard, globalShortcut, ipcMain, dialog } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

const NOTEPAD = 'C:\\Windows\\System32\\notepad.exe'
const CALC = 'C:\\Windows\\System32\\calc.exe'

function readDb(h) {
  const db = new DatabaseSync(path.join(h.profile, 'quickdock.sqlite'), { readOnly: true })
  try {
    return {
      revision: db.prepare('SELECT revision FROM metadata WHERE id=1').get().revision,
      items: db.prepare('SELECT id, name, aliases, tags FROM entries ORDER BY position').all(),
      settings: Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value])),
    }
  } finally {
    db.close()
  }
}

async function main() {
  // Never touch the user's clipboard or open Explorer windows.
  const copied = []
  const revealed = []
  clipboard.writeText = (text) => copied.push(text)
  shell.showItemInFolder = (file) => revealed.push(file)

  const config = {
    items: [
      { Id: 'a1', Type: 'App', Name: '网易云音乐', Target: NOTEPAD, Arguments: '', WorkingDirectory: '', Aliases: 'NetEase Cloud;红云', Tags: '音乐;常用' },
      { Id: 'a2', Type: 'App', Name: '同名应用', Target: NOTEPAD, Arguments: '', WorkingDirectory: '', Aliases: '', Tags: '工具集' },
      { Id: 'a3', Type: 'Url', Name: '同名网页', Target: 'https://music.example.com/list', Arguments: '', WorkingDirectory: '', Aliases: '', Tags: '音乐' },
      { Id: 'a4', Type: 'App', Name: '重庆火锅', Target: CALC, Arguments: '', WorkingDirectory: '', Aliases: '', Tags: '' },
      { Id: 'a5', Type: 'App', Name: '本地记事本', Target: NOTEPAD, Arguments: '', WorkingDirectory: '', Aliases: 'MemoPad', Tags: '办公 工具' },
    ],
    Settings: {
      tools: [{ id: 'tool-same', name: '同名应用', path: CALC, enabled: true }],
      weather: false,
      device: false,
      music: false,
      quota: false,
      previewMs: 0,
      dark: false,
      followSystem: false,
      shortcut: '',
      searchShortcut: '',
    },
  }

  // Intercept launches so result clicks can verify exact entry/tool IDs without starting real programs.
  const launched = []
  const saveControl = { failure: null }
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) =>
    handle(channel, (event, ...args) => {
      if (channel === 'qd:launch' || channel === 'qd:tool') {
        launched.push({ channel, id: args[0] })
        return { ok: true, value: null }
      }
      if (channel === 'qd:save' && saveControl.failure) {
        const failure = saveControl.failure
        saveControl.failure = null
        return failure
      }
      return listener(event, ...args)
    })

  const h = launch({ argv: ['--manage'], config })
  const stop = h.deadline(100000)
  try {
    await h.run(async () => {
      const win = await h.editor()
      const alert = () => h.text(win, 'footer [role=alert]')
      const searchInput = '.search-pane input[aria-label=搜索]'
      const rowsInfo = () =>
        h.js(
          win,
          `[...document.querySelectorAll('.search-pane li.result')].map((li) => ({
            name: li.querySelector('.name').textContent,
            source: li.querySelector('.source').textContent,
            tail: li.querySelector('.tail').textContent,
            path: li.title,
            highlight: li.classList.contains('highlight'),
            folder: !!li.querySelector('[data-action=folder]'),
            copy: !!li.querySelector('[data-action=copy]'),
            edit: !!li.querySelector('[data-action=edit]'),
          }))`,
        )
      const typeQuery = async (value) => {
        await h.type(win, searchInput, value)
        await wait(60)
      }
      const names = async () => (await rowsInfo()).map((r) => r.name)
      const clickTab = async (label) => {
        await h.js(win, `([...document.querySelectorAll('.tabs button')].find((b) => b.textContent.includes(${JSON.stringify(label)}))).click()`)
        await until(async () => (await h.text(win, '.tabs button.chosen'))?.includes(label), '切到「' + label + '」标签')
      }
      const clickGroup = async (key) => {
        await h.click(win, `[data-group="${key}"]`)
        await until(async () => h.js(win, `document.querySelector('[data-group="${key}"]').classList.contains('selected')`), '打开设置分组 ' + key)
      }
      const openSearch = async () => {
        await clickTab('搜索')
        await until(() => h.js(win, `document.querySelector(${JSON.stringify(searchInput)}) && document.activeElement === document.querySelector(${JSON.stringify(searchInput)})`), '搜索框获得焦点')
      }

      await until(() => fs.existsSync(path.join(h.profile, 'quickdock.sqlite')), 'SQLite 配置库已创建')
      await openSearch()
      await until(async () => (await rowsInfo()).length === 6, '初始列出 5 个入口和 1 个已启用工具')

      // P29: Chinese, full pinyin, initials (polyphonic), and alias matching.
      await typeQuery('网易')
      assert.deepEqual(await names(), ['网易云音乐'], '中文名称匹配')
      await typeQuery('wangyiyunyinle')
      await until(async () => (await names()).includes('网易云音乐'), '拼音字典异步加载完成并匹配全拼', 15000)
      await typeQuery('wyy')
      await until(async () => (await names())[0] === '网易云音乐', '首字母缩写匹配（含多音字乐）', 8000)
      await typeQuery('chongqing')
      await until(async () => (await names()).includes('重庆火锅'), '多音字重庆的全拼 chongqing 可命中', 8000)
      await typeQuery('cq')
      await until(async () => (await names()).includes('重庆火锅'), '首字母 cq 可命中重庆', 8000)
      await typeQuery('netease')
      assert.deepEqual(await names(), ['网易云音乐'], '英文别名前缀匹配')
      await typeQuery('红云')
      assert.deepEqual(await names(), ['网易云音乐'], '中文别名匹配')
      await typeQuery('memopad')
      assert.deepEqual(await names(), ['本地记事本'], '别名大小写不敏感')
      await typeQuery('calc.exe')
      assert.ok((await names()).includes('同名应用'), '路径也可搜索')
      console.log('PASS P29 搜索匹配：中文、全拼、首字母（含多音字）、中英文别名与路径均可命中')

      // P08: same display name from entry vs tool shows source badge and path tail; URLs show full URL.
      await typeQuery('同名')
      const sameRows = await rowsInfo()
      const sameAppRows = sameRows.filter((r) => r.name === '同名应用')
      assert.equal(sameAppRows.length, 2)
      assert.deepEqual(sameAppRows.map((r) => r.source).sort(), ['入口', '工具'])
      const tails = sameAppRows.map((r) => r.tail).sort()
      assert.deepEqual(tails, ['…\\System32\\calc.exe', '…\\System32\\notepad.exe'], '本地路径尾部显示末两级目录/文件')
      const urlRow = sameRows.find((r) => r.name === '同名网页')
      assert.equal(urlRow.source, '入口')
      assert.equal(urlRow.tail, 'https://music.example.com/list', '网页显示完整 URL')
      console.log('PASS P08 同名来源与路径尾部：来源徽标区分入口/工具，路径尾部与完整网址展示正确')

      // P30: tag chips, #tag query syntax, case/space-insensitive tag keys, and alias/tag editor fields.
      await typeQuery('')
      const chips = await h.js(win, `[...document.querySelectorAll('.search-pane .chip')].map((c) => c.textContent)`)
      assert.ok(chips.includes('#音乐') && chips.includes('#工具集') && chips.includes('#办公 工具'), '标签芯片汇总所有入口标签：' + chips.join(','))
      await h.js(win, "([...document.querySelectorAll('.search-pane .chip')].find((c) => c.textContent === '#音乐')).click()")
      await until(async () => (await h.js(win, `document.querySelector(${JSON.stringify(searchInput)}).value`)) === '#音乐', '标签芯片写入查询')
      assert.equal(await h.js(win, `document.querySelector(${JSON.stringify(searchInput)}).value`), '#音乐')
      assert.deepEqual((await names()).sort(), ['同名网页', '网易云音乐'], '点击芯片只显示带该标签的入口')
      assert.equal(await h.js(win, "[...document.querySelectorAll('.search-pane .chip')].find((c) => c.textContent === '#音乐').classList.contains('on')"), true)
      await h.js(win, "([...document.querySelectorAll('.search-pane .chip')].find((c) => c.textContent === '#音乐')).click()")
      await until(async () => (await h.js(win, `document.querySelector(${JSON.stringify(searchInput)}).value`)) === '', '再次点击芯片移除标签条件')
      assert.equal((await rowsInfo()).length, 6, '移除标签后恢复全部')

      await typeQuery('#办公工具')
      assert.deepEqual(await names(), ['本地记事本'], '#标签 忽略标签内空格匹配「办公 工具」')
      await typeQuery('办公 #音乐')
      assert.deepEqual(await names(), [], '文本与标签同时满足才命中')
      await typeQuery('netease #音乐')
      assert.deepEqual(await names(), ['网易云音乐'], '别名与标签组合过滤')
      await typeQuery('')

      // Alias/tag input fields on the item editor persist to SQLite columns.
      await clickTab('入口')
      await h.click(win, 'nav button:nth-child(5)')
      await until(async () => (await h.js(win, "document.querySelector('.pair input').value")) === '本地记事本', '选中本地记事本')
      assert.equal(await h.js(win, "document.querySelector('[aria-label=搜索别名]').value"), 'MemoPad')
      assert.equal(await h.js(win, "document.querySelector('[aria-label=标签]').value"), '办公 工具')
      await h.type(win, '[aria-label=标签]', '效率; 剪辑')
      await h.click(win, 'footer [data-action=save]')
      await until(async () => (await alert())?.includes('已保存'), '保存别名与标签字段')
      const savedRow = readDb(h).items.find((r) => r.id === 'a5')
      assert.equal(savedRow.aliases, 'MemoPad')
      assert.equal(savedRow.tags, '效率; 剪辑')
      console.log('PASS P30 标签筛选与字段：芯片切换、#标签 语法、别名+标签组合与标签字段落盘正确')

      // P34: quick actions folder/copy/edit; URL has no local actions; edit then return keeps query.
      await openSearch()
      await typeQuery('本地记事本')
      await until(async () => (await rowsInfo()).length === 1, '搜索本地记事本')
      assert.deepEqual(await rowsInfo(), [
        { name: '本地记事本', source: '入口', tail: '…\\System32\\notepad.exe', path: NOTEPAD, highlight: true, folder: true, copy: true, edit: true },
      ])
      await h.click(win, '.search-pane [data-action=copy]')
      await until(async () => (await alert()) === '已复制路径', '复制路径提示')
      assert.deepEqual(copied, [NOTEPAD], '复制的是入口路径')
      await h.click(win, '.search-pane [data-action=folder]')
      await until(() => revealed.length === 1, '打开所在目录调用')
      assert.deepEqual(revealed, [NOTEPAD])

      await typeQuery('同名网页')
      const webOnly = await rowsInfo()
      assert.equal(webOnly.length, 1)
      assert.equal(webOnly[0].folder, false, '网页入口没有所在目录按钮')
      assert.equal(webOnly[0].copy, false, '网页入口没有复制路径按钮')
      assert.equal(webOnly[0].edit, true, '网页入口保留编辑按钮')

      // Arrow navigation moves the highlight; clicking edit jumps to that entry and keeps query.
      await typeQuery('网易云')
      assert.deepEqual(await names(), ['网易云音乐'])
      await typeQuery('音乐')
      assert.ok((await names()).length >= 2)
      assert.equal((await rowsInfo())[0].highlight, true)
      await h.key(win, { selector: searchInput, key: 'ArrowDown' })
      await until(async () => (await rowsInfo())[1]?.highlight === true, 'ArrowDown 移动高亮')
      await h.key(win, { selector: searchInput, key: 'ArrowUp' })
      await until(async () => (await rowsInfo())[0]?.highlight === true, 'ArrowUp 移回高亮')

      await typeQuery('MemoPad')
      await until(async () => (await names())[0] === '本地记事本', '通过别名找到要编辑的入口')
      await h.click(win, '.search-pane li.result [data-action=edit]')
      await until(async () => (await h.text(win, '.tabs button.chosen'))?.includes('入口'), '点击编辑跳到入口标签')
      assert.equal(await h.js(win, "document.querySelector('nav button.selected .pair, nav button.selected span') !== null"), true)
      assert.equal(await h.js(win, "document.querySelector('.pair input').value"), '本地记事本', '选中搜索对应的入口')
      await clickTab('搜索')
      assert.equal(await h.js(win, `document.querySelector(${JSON.stringify(searchInput)}).value`), 'MemoPad', '切回搜索后查询词保留')
      assert.deepEqual(await names(), ['本地记事本'], '切回搜索后结果仍对应原查询')
      console.log('PASS P34 快捷操作与返回：复制/目录/网页无本地按钮正确，编辑跳转后返回保留查询与高亮')

      // P35: search hotkey recorded via ShortcutInput, probed, saved and registered globally.
      await clickTab('设置')
      await clickGroup('motion')
      const hotkeySel = 'input[aria-label="搜索快捷键"]'
      await until(() => h.js(win, `!!document.querySelector('${hotkeySel}')`), '搜索快捷键输入框可见')
      await h.click(win, hotkeySel)
      await until(async () => (await h.js(win, `document.querySelector('${hotkeySel}').value`)).includes('请按下组合键'), '快捷键输入进入录制状态')
      await h.key(win, { selector: hotkeySel, key: 'F11', code: 'F11', ctrlKey: true, altKey: true })
      await until(async () => (await h.js(win, `document.querySelector('${hotkeySel}').value`)) === 'Ctrl+Alt+F11', '录制得到 Ctrl+Alt+F11')
      await until(async () => (await h.js(win, `document.querySelector('.shortcut-setting small.problem, .shortcut-input small.problem')?.textContent ?? ''`)) === '', '快捷键占用探测无冲突')
      const probe = await h.js(win, "window.quickDock.shortcutProbe('Ctrl+Alt+F11', 'search')")
      assert.equal(probe.ok, true)
      assert.equal(probe.value.available, true, 'shortcutProbe 报告可用：' + JSON.stringify(probe))
      await h.click(win, 'footer [data-action=save]')
      await until(async () => (await alert())?.includes('已保存'), '保存搜索快捷键')
      assert.equal(readDb(h).settings.searchShortcut, 'CommandOrControl+Alt+F11', '数据库中存为规范化 accelerator')
      await until(() => globalShortcut.isRegistered('CommandOrControl+Alt+F11'), '主进程已全局注册搜索快捷键')

      // Clearing and saving unregisters it again.
      await h.click(win, 'button[aria-label="清除快捷键"]')
      await until(async () => (await h.js(win, `document.querySelector('${hotkeySel}').value`)) === '未设置', '清除快捷键显示未设置')
      await h.click(win, 'footer [data-action=save]')
      await until(async () => (await alert())?.includes('已保存'), '保存清除后的快捷键')
      assert.equal(readDb(h).settings.searchShortcut, '')
      assert.equal(globalShortcut.isRegistered('CommandOrControl+Alt+F11'), false, '清除保存后注销全局快捷键')
      console.log('PASS P35 搜索热键设置：录制、冲突探测、保存注册与清除注销全流程通过')

      // Save baseline refresh: rename, add, tags, tool toggle and delete refresh search on Ctrl+S;
      // failed/conflicting saves and unsaved imports leave saved/search/savedPrefs baselines untouched.
      const saveViaCtrl = async () => {
        await h.key(win, { selector: '.pair input', key: 's', code: 'KeyS', ctrlKey: true })
      }
      const clickSave = () => h.click(win, 'footer [data-action=save]')
      const settleSaved = () => until(async () => (await alert())?.includes('已保存'), '保存成功提示')
      const queryRows = async (q) => {
        await typeQuery(q)
        return rowsInfo()
      }
      const densityButtons = '[data-level=density] button'
      const originalDensityIndex = () =>
        h.js(win, `[...document.querySelectorAll('${densityButtons}')].findIndex((b) => b.hasAttribute('data-saved'))`)

      await clickTab('设置')
      await clickGroup('appearance')
      assert.deepEqual(await h.js(win, `Array.from(document.querySelectorAll('.tabs button'), b => b.textContent.trim())`), ['搜索', '入口', '工具', '设置'])
      assert.ok(await h.js(win, `!document.querySelector('.preferences').innerText.includes('原值')`))
      assert.ok(await h.js(win, `['iconUpscale', 'alwaysShowLabels', 'largeTargets'].every(name => {
        const box = document.querySelector('input[name=' + name + ']')
        return Math.abs(box.getBoundingClientRect().right - box.parentElement.getBoundingClientRect().right) < 1
      })`), '设置开关与所在行右侧对齐')
      assert.equal(await originalDensityIndex(), 1, '初始密度原值为标准档')
      await h.click(win, `${densityButtons}:nth-child(3)`)
      await clickSave()
      await settleSaved()
      await until(async () => (await originalDensityIndex()) === 2, '保存成功后密度原值基线刷新为宽松档')
      console.log('PASS 保存后更新档位基线，按钮不显示原值标签')

      // Rename a1 then immediately switch to search after Ctrl+S.
      await clickTab('入口')
      await h.click(win, 'nav button:nth-child(1)')
      await until(async () => (await h.js(win, "document.querySelector('.pair input').value")) === '网易云音乐', '选中网易云音乐')
      await h.type(win, '.pair input', '改名后音乐')
      await saveViaCtrl()
      await clickTab('搜索')
      await until(async () => (await queryRows('改名后音乐')).length === 1, 'Ctrl+S 后直接切搜索即可搜到新名称')
      assert.deepEqual(await queryRows('网易云'), [], '旧名称不再出现在搜索结果中')
      await until(async () => (await queryRows('改名后音乐')).length === 1, '点击前恢复新名称查询结果')
      await h.click(win, '.search-pane li.result .main')
      await until(() => launched.length === 1, '点击搜索结果触发启动调用（替身拦截）')
      assert.deepEqual(launched[0], { channel: 'qd:launch', id: 'a1' }, '搜索结果对应的入口 ID 正确')
      assert.equal((await queryRows('改名后音乐'))[0].path, NOTEPAD, '搜索结果对应的入口路径正确')
      console.log('PASS 保存后搜索刷新（改名）：新名称可搜、旧名称消失、入口 ID 与路径正确')

      // Add a new tagged entry, Ctrl+S and search by the new tag immediately.
      await clickTab('入口')
      await h.click(win, '.actions button:first-child')
      await until(async () => (await h.js(win, "document.querySelector('.pair input').value")) === '新入口', '新增入口被选中')
      await h.type(win, '.pair input', '新增即搜')
      await h.type(win, '[aria-label=目标]', CALC)
      await h.type(win, '[aria-label=标签]', '即搜标签')
      await saveViaCtrl()
      await clickTab('搜索')
      await until(async () => (await queryRows('#即搜标签')).map((r) => r.name).join() === '新增即搜', '新标签保存后立即可搜')
      const addedRowId = readDb(h).items.find((r) => r.name === '新增即搜').id
      await h.click(win, '.search-pane li.result .main')
      await until(() => launched.length === 2, '点击新入口结果')
      assert.deepEqual(launched[1], { channel: 'qd:launch', id: addedRowId }, '新增入口搜索结果 ID 与磁盘一致')
      console.log('PASS 保存后搜索刷新（新增+标签）：新标签可搜、新入口 ID 正确')

      // Toggle a tool off/on and delete an entry: saved search list follows each commit.
      await clickTab('工具')
      await h.click(win, '[data-tool-id="tool-same"] input[role="switch"]')
      await clickSave()
      await settleSaved()
      await openSearch()
      const afterToolOff = await queryRows('同名应用')
      assert.deepEqual(afterToolOff.map((r) => r.source), ['入口'], '工具停用并保存后不再出现在搜索中')
      await clickTab('工具')
      await h.click(win, '[data-tool-id="tool-same"] input[role="switch"]')
      await clickSave()
      await settleSaved()
      await openSearch()
      assert.deepEqual((await queryRows('同名应用')).map((r) => r.source).sort(), ['入口', '工具'], '工具重新启用并保存后恢复可搜')

      await clickTab('入口')
      await h.click(win, 'nav button:nth-child(4)')
      await until(async () => (await h.js(win, "document.querySelector('.pair input').value")) === '重庆火锅', '选中待删除入口')
      await h.click(win, '.actions button[title=删除]')
      await clickSave()
      await settleSaved()
      await openSearch()
      assert.deepEqual(await queryRows('重庆'), [], '删除入口保存后旧结果消失')
      assert.deepEqual(await queryRows('cq'), [], '删除入口保存后拼音首字母也不命中')
      console.log('PASS 保存后搜索刷新（工具启停+删除）：工具与删除入口的搜索结果与已保存数据一致')

      // Failed or conflicting save leaves the previous search baseline intact.
      await clickTab('入口')
      await h.click(win, 'nav button:nth-child(2)')
      await until(async () => (await h.js(win, "document.querySelector('.pair input').value")) === '同名应用', '选中同名应用入口')
      await h.type(win, '.pair input', '冲突未落盘名')
      saveControl.failure = { ok: false, code: 'CONFLICT', message: '模拟修订号冲突' }
      await clickSave()
      await until(async () => (await alert()) === '模拟修订号冲突', '冲突提示显示')
      await openSearch()
      assert.deepEqual(await queryRows('冲突未落盘名'), [], '冲突后搜索不显示未保存的新名称')
      assert.deepEqual((await queryRows('同名应用')).map((r) => r.source).sort(), ['入口', '工具'], '冲突后搜索仍显示上一版已保存名称')
      assert.ok(await h.js(win, "!!document.querySelector('[data-dirty]')"), '冲突后草稿保留未保存状态')

      saveControl.failure = { ok: false, code: 'IO', message: '模拟磁盘写入失败' }
      await clickTab('入口')
      await clickSave()
      await until(async () => (await alert()) === '模拟磁盘写入失败', 'IO 失败提示显示')
      await openSearch()
      assert.deepEqual(await queryRows('冲突未落盘名'), [], 'IO 失败后搜索仍不显示未保存名称')
      console.log('PASS 保存失败/冲突后搜索基线：搜索保持上一版，编辑器保留未保存草稿')

      // Unsaved import only updates draft: neither savedPrefs nor saved search entries move.
      const importFile = path.join(h.base, 'unsaved-import.json')
      fs.writeFileSync(importFile, JSON.stringify({
        Version: 1,
        items: [{ Id: 'imp-only', Type: 'App', Name: '仅导入未保存', Target: NOTEPAD, Arguments: '', WorkingDirectory: '' }],
        Settings: { ...config.Settings, size: 26, toolsSize: 22, gap: 3, tools: [] },
      }), 'utf8')
      const origOpenDialog = dialog.showOpenDialog
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [importFile] })
      try {
        await clickTab('设置')
        await clickGroup('system')
        await h.js(win, "([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '导入配置')).click()")
        await until(() => h.js(win, "!!document.querySelector('[data-import=diff]')"), '导入差异预览弹出')
        await h.click(win, '[data-action=apply-import]')
        await until(async () => !(await h.js(win, "!!document.querySelector('[data-import]')")), '导入应用到草稿')
        assert.equal(await h.js(win, "!!document.querySelector('[data-dirty]')"), true, '导入后草稿未保存')
        await clickTab('设置')
        await clickGroup('appearance')
        assert.equal(await originalDensityIndex(), 2, '未保存导入不改变 savedPrefs 原值档位基线')
        await openSearch()
        assert.deepEqual(await queryRows('仅导入未保存'), [], '未保存导入的入口不出现在搜索基线中')
        assert.deepEqual((await queryRows('改名后音乐')).map((r) => r.name), ['改名后音乐'], '已保存入口仍在搜索基线中')
      } finally {
        dialog.showOpenDialog = origOpenDialog
      }
      console.log('PASS 未保存导入不改基线：savedPrefs 原值档位与搜索列表均保持上次已保存内容')
      console.log('search editor OK')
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
