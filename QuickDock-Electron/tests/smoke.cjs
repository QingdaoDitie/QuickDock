const { app, BrowserWindow, dialog } = require('electron')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict')
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'QuickDock-smoke-'))
const dest = path.join(base, 'profile')
const source = path.join(app.getPath('appData'), 'QuickDock', 'electron-v1')
fs.mkdirSync(dest)
const readProfile = require('./profile.cjs')
const primary = fs.existsSync(path.join(source, 'quickdock.sqlite')) ? 'quickdock.sqlite' : 'config.json'
for (const f of [primary, 'imported-dock'])
  fs.cpSync(path.join(source, f), path.join(dest, f), { recursive: true })
const onlyWeather = process.argv.includes('--xiaomi')
if (onlyWeather) {
  const file = path.join(dest, 'config.json')
  if (primary === 'quickdock.sqlite') fs.unlinkSync(path.join(dest, primary))
  const cfg = { Version: 1, items: [] }
  cfg.Settings = {
    tools: [],
    weather: true,
    weatherSource: 'xiaomi',
    city: '北京',
    lat: 39.9,
    lon: 116.4,
    locationKey: 'weathercn:101010100',
  }
  fs.writeFileSync(file, JSON.stringify(cfg))
}
app.setPath('userData', base)
app.setPath('sessionData', base)
app.setPath('appData', base)
process.argv.push('--preview')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const results = {}
process.on('uncaughtException', (error) => {
  console.error(error)
  app.exit(1)
})
app.on('browser-window-created', (_, w) => {
  w.webContents.on('console-message', (_, d) => {
    if (d.level === 'error') console.log('renderer error', d.message.slice(0, 180))
  })
})
const save = async (win, name) =>
  fs.writeFileSync(path.join(base, name + '.png'), (await win.webContents.capturePage()).toPNG())
const run = async () => {
  await app.whenReady()
  await sleep(2200)
  const dock = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#dock'))
  assert.ok(dock?.isVisible())
  // The isolated preview is driven programmatically; don't intercept real desktop clicks.
  dock.setIgnoreMouseEvents(true)
  const exec = (s) => dock.webContents.executeJavaScript(s)
  if (onlyWeather) {
    await exec("document.querySelector('[data-widget=weather]').click()")
    for (let i = 0; i < 45; i++) {
      await sleep(500)
      if (await exec("!!document.querySelector('.days')")) break
    }
    await save(dock, 'xiaomi')
    assert.ok(await exec("document.querySelector('section').textContent.includes('小米天气')"))
    assert.equal(await exec("document.querySelectorAll('.days>div').length"), 7)
    results.xiaomi = true
    return
  }
  results.items = await exec("document.querySelectorAll('.strip .tile').length")
  assert.ok(results.items > 0)
  results.stripInset = await exec(
    "document.querySelector('.strip .tile').getBoundingClientRect().left - document.querySelector('.strip').getBoundingClientRect().left",
  )
  assert.ok(results.stripInset <= 10)
  for (const name of ['tools', 'device', 'music', 'quota', 'weather']) {
    const selector = name === 'tools' ? 'header button[title=工具]' : `header [data-widget=${name}]`
    await exec(`document.querySelector(${JSON.stringify(selector)}).click()`)
    await sleep(name === 'weather' ? 3500 : 850)
    results[name] = await exec(
      "({height:innerHeight,content:document.querySelector('section')?.offsetHeight,count:document.querySelectorAll('section button').length,hasData:!!document.querySelector('section .days, section progress, section .song, section .tile')})",
    )
    if (name === 'music') {
      assert.ok(await exec("!!document.querySelector('.music .player .song')"))
      assert.ok(
        await exec(`Array.from(document.querySelectorAll('header .utility')).every(button => {
        const svg = button.querySelector('svg')
        if (!svg || button.innerText.trim() || !button.title) return false
        const icon = svg.getBoundingClientRect(), box = button.getBoundingClientRect()
        return Math.abs(icon.top + icon.height / 2 - box.top - box.height / 2) < 1
      })`),
      )
      assert.deepEqual(
        await exec(
          "Array.from(document.querySelectorAll('header .utility'),b=>b.getAttribute('aria-label'))",
        ),
        ['音乐', '工具', '设置'],
      )
    }
    if (name === 'quota') assert.ok(await exec("!!document.querySelector('.quota .account')"))
    await save(dock, name)
    if (name === 'music') {
      const media = {
        connected: true,
        source: '测试播放器',
        sources: 2,
        playing: false,
        title: '试播',
        artist: '示例',
        duration: 180,
        lyrics: [
          { time: 0, text: '第一句' },
          { time: 3, text: '第二句与较长的歌词应该在状态栏中完整滚动显示' },
        ],
      }
      // Keep periodic live media samples from overwriting the mock during assertions.
      const wc = dock.webContents
      const send = wc.send
      const fixture = (channel, value) => send.call(wc, channel, value)
      wc.send = function (channel, ...args) {
        if (channel !== 'qd:widgets') return send.call(this, channel, ...args)
      }
      try {
        for (const position of [0, 4]) {
          fixture('qd:widgets', { media: { ...media, position } })
          await sleep(60)
          assert.equal(
            await exec("document.querySelector('.line b')?.textContent"),
            media.lyrics[+!!position].text,
          )
        }
        assert.ok(
          await exec(
            "!!document.querySelector('.line b.scrolling') && !!document.querySelector('.source button')",
          ),
        )
        assert.equal(await exec("document.querySelector('.timeline input').disabled"), true)
        fixture('qd:widgets', {
          media: { ...media, position: 0, canSeek: true, trackId: 'test' },
        })
        await sleep(50)
        assert.equal(
          await exec(
            `(()=>{const el=document.querySelector('.timeline input');el.value=90;el.dispatchEvent(new Event('input'));return el.disabled})()`,
          ),
          false,
        )
        await sleep(50)
        assert.ok(await exec("document.querySelector('.timeline').innerText.includes('1:30')"))
        await exec("document.querySelector('.timeline input').dispatchEvent(new Event('pointercancel'))")
        results.syncedLyrics = true
      } finally {
        wc.send = send
      }
      // Let the next real sample restore all widget data before checking quota.
      await sleep(2650)
    }
    if (name === 'tools') {
      assert.ok(results.tools.count > 1)
      const first = await exec("document.querySelector('.tools .tile').title")
      await exec(
        "(()=>{const nodes=document.querySelectorAll('.tools .tile');nodes[0].dispatchEvent(new DragEvent('dragstart'));nodes[1].dispatchEvent(new DragEvent('drop',{cancelable:true}));nodes[0].dispatchEvent(new DragEvent('dragend'))})()",
      )
      await sleep(450)
      assert.equal(await exec("document.querySelectorAll('.tools .tile')[1].title"), first)
      results.toolDrag = true
    }
    if (name === 'device') assert.ok(results.device.hasData)
    assert.ok(results[name].height >= results[name].content + 68, name + ' panel clipped')
  }
  await exec("document.querySelector('header [data-widget=weather]').click()")
  await sleep(700)
  assert.ok(
    await exec("innerHeight<90 && !document.querySelector('section')"),
    'panel failed to collapse',
  )
  await exec("document.querySelector('button[title=管理入口与设置]').click()")
  await sleep(1000)
  const editor = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#editor'))
  assert.ok(editor?.isVisible())
  const edit = (s) => editor.webContents.executeJavaScript(s)
  assert.ok(await edit("!!document.querySelector('.palettes')"))
  assert.deepEqual(await edit("Array.from(document.querySelectorAll('.tabs button'), b => b.textContent.trim())"), ['搜索', '入口', '工具', '设置'])
  await edit("document.querySelector('[data-tab=tools]').click()")
  await sleep(300)
  results.toolsEditor = await edit("document.querySelectorAll('.tool').length")
  await save(editor, 'editor')
  await edit("document.querySelector('[data-tab=search]').click()")
  await sleep(300)
  // Each result row is one li; action buttons and tag chips are not counted.
  results.search = await edit("document.querySelectorAll('section li.result').length")
  assert.equal(results.search, results.items + results.tools.count)
  await edit("document.querySelector('[data-tab=items]').click()")
  await sleep(150)
  assert.equal(await edit("document.querySelector('.advanced').open"), false)
  await edit("document.querySelector('.advanced summary').click()")
  await sleep(120)
  assert.equal(
    await edit("getComputedStyle(document.querySelector('.advanced input')).appearance"),
    'none',
  )
  await edit("document.querySelector('.advanced input').click()")
  await sleep(80)
  assert.equal(await edit("document.querySelectorAll('.advanced input')[1].disabled"), true)
  await edit("document.querySelector('.advanced input').click()")
  await sleep(100)
  await save(editor, 'advanced')
  await edit("document.querySelectorAll('nav button')[1].click()")
  await sleep(80)
  assert.equal(await edit("document.querySelector('.advanced').open"), false)
  assert.equal(await edit("document.querySelector('.actions button:nth-child(3)').disabled"), false)
  await edit("document.querySelector('.actions button:nth-child(3)').click()")
  await sleep(150)
  await edit("document.querySelector('[data-tab=settings]').click()")
  await sleep(300)
  assert.equal(await edit("document.querySelectorAll('input[type=number],input[type=color]').length"), 0)
  await save(editor, 'settings')
  const clickSetting = async (selector) => {
    await edit('document.querySelector(' + JSON.stringify(selector) + ').click()')
    await sleep(170)
  }
  const dimensions = () =>
    edit("Array.from(document.querySelectorAll('.preview img'),i=>i.naturalWidth)")
  const wasOn = await edit("document.querySelector('input[name=iconUpscale]').checked")
  if (wasOn) await clickSetting('input[name=iconUpscale]')
  const original = await dimensions()
  await clickSetting('input[name=iconUpscale]')
  await sleep(350)
  const enhanced = await dimensions()
  results.upscale = { original, enhanced }
  assert.ok(enhanced.length > 0 && enhanced.every((n) => n > 0 && n <= 128))
  assert.ok(original.every((n, i) => enhanced[i] >= n))
  await clickSetting('[data-theme=iris]')
  await clickSetting('.heading .segment button:first-child')
  assert.ok(await edit("!!document.querySelector('[data-level=density] [aria-pressed=true][data-saved]')"))
  assert.ok(await edit("!document.querySelector('.preferences').innerText.includes('原值')"))
  await clickSetting('[data-level=density] button:first-child')
  assert.ok(await edit("document.querySelector('.level p').innerText.includes('26 px')"))
  await clickSetting('[data-level=density] button:last-child')
  await save(editor, 'light')
  await clickSetting('[data-group=motion]')
  await clickSetting('[data-level=animation] button:first-child')
  await save(editor, 'motion')
  await clickSetting('[data-group=weather]')
  await clickSetting('[data-level=source] button:last-child')
  await save(editor, 'weather-source')
  const cities = await edit("window.quickDock.city('北京','xiaomi')")
  results.miCity = cities.ok && cities.value[0]?.locationKey?.startsWith('weathercn:')
  await clickSetting('[data-group=widgets]')
  await save(editor, 'widgets')
  await edit("document.querySelector('footer button.primary').click()")
  await sleep(900)
  assert.ok(editor.isDestroyed(), 'editor did not close on save')
  const before = readProfile(source)
  const after = readProfile(dest)
  assert.equal(after.items[0].Id, before.items[1].Id)
  assert.equal(after.Settings.weatherSource, 'xiaomi')
  assert.equal(after.Settings.theme, 'iris')
  assert.equal(after.Settings.iconUpscale, true)
  assert.equal(after.Settings.dark, false)
  assert.deepEqual([after.Settings.size, after.Settings.toolsSize, after.Settings.gap], [40, 32, 9])
  assert.deepEqual(
    [after.Settings.showMs, after.Settings.hideMs, after.Settings.expandMs, after.Settings.collapseMs],
    [0, 0, 0, 0],
  )
  results.presets = true
  results.saved = after.Settings?.tools?.length
  assert.ok(results.saved === results.toolsEditor && results.saved > 0)
  const root = path.join(base, 'test-tools')
  fs.mkdirSync(root)
  for (const name of 'ABCD') fs.writeFileSync(path.join(root, name + '.exe'), '')
  const png = path.join(base, 'test-icon.png')
  fs.copyFileSync(path.join(base, 'tools.png'), png)
  let prompts = 0
  dialog.showOpenDialog = async (_, options) => {
    const directory = options.properties.includes('openDirectory')
    if (directory) prompts++
    return { canceled: false, filePaths: [directory ? root : png] }
  }
  const openTools = async () => {
    await exec("window.quickDock.edit('manage')")
    await sleep(750)
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('#editor'))
    assert.ok(win?.isVisible())
    const run = (s) => win.webContents.executeJavaScript(s)
    const click = async (selector) => {
      await run('document.querySelector(' + JSON.stringify(selector) + ').click()')
      await sleep(250)
    }
    await click('[data-tab=tools]')
    return { win, run, click }
  }
  const first = await openTools()
  assert.ok(await first.run("document.querySelector('aside header img').naturalWidth > 0"))
  await first.click('.titlebar button[title="最小化"]')
  assert.ok(first.win.isMinimized())
  first.win.restore()
  await sleep(300)
  await first.click('.titlebar button[title="最大化"]')
  assert.ok(first.win.isMaximized())
  await first.click('.titlebar button[title="还原"]')
  assert.ok(!first.win.isMaximized())
  await first.click('.scan')
  const checkRows =
    "Array.from(document.querySelectorAll('.tool')).slice(" +
    results.saved +
    ").map(r=>[r.querySelector('input[type=text]').value,r.querySelector('[role=switch]').checked])"
  assert.deepEqual(
    await first.run(checkRows),
    Array.from('ABCD', (x) => [x, false]),
  )
  await first.run(`(()=>{
    const [a,b] = Array.from(document.querySelectorAll('.tool')).slice(-4)
    for (const row of [a,b]) row.querySelector('[role=switch]').click()
    const name = a.querySelector('input[type=text]')
    name.value='我的 A'
    name.dispatchEvent(new Event('input'))
    a.querySelector('.tool-icon').click()
  })()`)
  await sleep(250)
  await first.click('[data-tab=settings]')
  await first.click('[data-group=system]')
  assert.equal(await first.run("document.body.innerText.includes('窗口与托盘图标')"), false)
  await first.click('footer button.primary')
  await sleep(500)
  assert.ok(first.win.isDestroyed())
  fs.unlinkSync(png)
  fs.writeFileSync(path.join(root, 'E.exe'), '')
  const second = await openTools()
  const savedPrefs = () => readProfile(dest).Settings
  const prev = savedPrefs()
  assert.equal('brandIcon' in prev, false)
  assert.ok(fs.existsSync(prev.tools.at(-4).icon))
  await second.click('.rescan')
  await second.click('.rescan')
  results.rescan = await second.run(checkRows)
  assert.deepEqual(results.rescan, [
    ['我的 A', true],
    ['B', true],
    ['C', false],
    ['D', false],
    ['E', false],
  ])
  assert.equal(prompts, 1)
  assert.ok(
    await second.run(
      "document.querySelector('aside header img').naturalWidth>0 && Array.from(document.querySelectorAll('.tool')).at(-5).querySelector('img').naturalWidth>0",
    ),
  )
  await second.click('footer button.primary')
  await sleep(450)
  assert.deepEqual(savedPrefs().tools.slice(0, -1), prev.tools)
  assert.equal('brandIcon' in savedPrefs(), false)
  assert.equal(savedPrefs().tools.at(-1).enabled, false)
  const assertButtons = async () => {
    const { showSearch, showAdd } = savedPrefs()
    const visible = await exec(`['快速搜索','添加入口','管理入口与设置'].map(title =>
      !!document.querySelector('header button[title="' + title + '"]'))`)
    assert.deepEqual(visible, [showSearch, showAdd, true])
    return visible.slice(0, 2)
  }
  results.dockButtons = []
  for (const [search, add] of [
    [true, false],
    [false, true],
    [false, false],
    [true, true],
  ]) {
    const settings = await openTools()
    await settings.click('[data-tab=settings]')
    await settings.click('[data-group=widgets]')
    for (const [name, value] of [
      ['showSearch', search],
      ['showAdd', add],
    ]) {
      const selector = 'input[name="' + name + '"]'
      const checked = await settings.run(
        'document.querySelector(' + JSON.stringify(selector) + ').checked',
      )
      assert.equal(checked, savedPrefs()[name])
      if (checked !== value) await settings.click(selector)
    }
    await settings.click('footer button.primary')
    await sleep(350)
    assert.ok(settings.win.isDestroyed())
    const buttons = await assertButtons()
    assert.deepEqual(buttons, [search, add])
    results.dockButtons.push(buttons)
  }
  const third = await openTools()
  await third.click('.titlebar button[title="关闭"]')
  assert.ok(third.win.isDestroyed())
  results.customIcons = true
}
console.log('Preview folder', base)
require('../out/main/index.js')
const deadline = setTimeout(() => app.exit(2), 65000)
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => {
    console.log(JSON.stringify(results))
    clearTimeout(deadline)
    if (process.exitCode) app.exit(1)
    else app.quit()
  })
