// M02: contract test for every invoke channel. Garbage input must produce a structured
// failure (or a harmless value), never an exception, and must not change the saved state.
// Cross-role calls are denied. Run after electron-vite build: pnpm exec electron tests/ipc-contract.cjs
const { app, clipboard } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

const item = (id, name, target, extra = {}) => ({ Id: id, Name: name, Type: 'App', Target: target, Arguments: '', WorkingDirectory: '', ...extra })
const config = {
  items: [
    item('e1', '记事本', 'C:\\Windows\\System32\\notepad.exe'),
    { Id: 'e2', Name: '网页', Type: 'Url', Target: 'https://example.org/', Arguments: '', WorkingDirectory: '' },
  ],
  Settings: { tools: [{ id: 't1', name: 'T1', path: 'C:\\Windows\\System32\\calc.exe', enabled: true }], weather: false, device: false, music: false, quota: false },
}

// method, garbage arguments, channels that must not be reached with a dialog
const garbage = [
  ['update', [null]],
  ['snapshot', ['x', 1]],
  ['save', [null]],
  ['save', [{ revision: '0', items: 'no' }]],
  ['save', [{ revision: 1.5, items: [] }]],
  ['save', [{ revision: 0, items: [{ id: 'x' }] }]],
  ['save', [{ revision: 0, items: [], prefs: { shortcut: 'Q' } }]],
  ['launch', [null]],
  ['launch', [{}]],
  ['launch', [['e1']]],
  ['edit', ['manage']],
  ['edit', ['nope']],
  ['showInFolder', [null]],
  ['showInFolder', [42]],
  ['showInFolder', ['relative\\path.exe']],
  ['showInFolder', ['C:\\definitely\\missing\\file.exe']],
  ['copyText', [null]],
  ['copyText', ['']],
  ['copyText', [['a']]],
  ['copyText', ['x'.repeat(5000)]],
  ['widgetRetry', ['bogus']],
  ['widgetRetry', [null]],
  ['shortcutProbe', ['Q']],
  ['shortcutProbe', [null]],
  ['shortcutProbe', ['Ctrl+Alt+Shift+F9', 42]],
  ['playerTest', [null]],
  ['playerTest', ['C:\\x.txt']],
  ['tileAction', [null]],
  ['tileAction', [{ id: 'e1', action: 'launch' }]],
  ['tileAction', [{ id: 'zzz', action: 'copy' }]],
  ['check', [null]],
  ['check', [{ id: 'x', type: 'Nope', name: '', target: '', arguments: '', workingDirectory: '' }]],
  ['editorMode', ['x']],
  ['windowAction', ['close']],
  ['windowAction', [null]],
  ['setDraftState', [null]],
  ['setDraftState', ['yes']],
  ['setDraftState', [{ dirty: 'true', saving: false }]],
  ['panel', [10]],
  ['reorderTools', [null]],
  ['savePluginLayout', [null]],
  ['tool', [null]],
  ['tool', [['t1']]],
  ['media', ['next']],
  ['scan', [null]],
  ['scan', [{ root: 'C:\\', upscale: 'yes' }]],
  ['scan', [{ root: 42 }]],
  ['login', ['yes']],
  ['drop', [null]],
  ['drop', [['C:\\Windows\\System32\\notepad.exe', 42]]],
  ['drop', [Array.from({ length: 33 }, (_, i) => 'C:\\f' + i + '.exe')]],
  ['city', [null]],
  ['city', [{ name: '', source: 'nope' }]],
  ['icon', [null]],
  ['icon', [{ path: 42 }]],
]
const codes = ['INVALID', 'CONFLICT', 'IO', 'DENIED', 'LAUNCH', 'NOT_FOUND']

async function run() {
  // The clipboard is the user's; record writes instead of replacing its contents.
  const written = []
  clipboard.writeText = (text) => {
    written.push(text)
  }
  const h = launch({
    argv: ['--manage'],
    config,
    dialogs: {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
      showSaveDialog: async () => ({ canceled: true, filePaths: undefined }),
    },
  })
  try {
    await h.run(async () => {
      // The profile is read once startup migration has produced the database.
      const editor = await h.editor()
      await until(() => fs.existsSync(path.join(h.profile, 'quickdock.sqlite')), '配置迁移完成')
      const before = h.readProfile()
      // Everything the editor may not call.
      const dockOnly = ['panel', 'media', 'edit', 'reorderTools', 'savePluginLayout', 'tileAction', 'widgetRetry']
      for (const method of dockOnly) {
        const r = await h.js(editor, `window.quickDock[${JSON.stringify(method)}]('x')`)
        assert.equal(r.ok, false, method)
        assert.equal(r.code, 'DENIED', method + ' 应拒绝编辑器调用')
      }
      const results = await h.js(
        editor,
        `(async () => {
          const out = []
          for (const [method, args] of ${JSON.stringify(garbage)}) {
            try {
              const r = await window.quickDock[method](...args)
              out.push({ method, args, r })
            } catch (e) { out.push({ method, args, threw: String(e) }) }
          }
          return out
        })()`,
      )
      assert.equal(results.length, garbage.length)
      for (const row of results) {
        assert.equal(row.threw, undefined, row.method + ' 不得抛出异常：' + row.threw)
        assert.equal(typeof row.r?.ok, 'boolean', row.method + ' 必须返回 Result：' + JSON.stringify(row.r))
        if (!row.r.ok) {
          assert.ok(codes.includes(row.r.code), row.method + ' 错误码可识别：' + row.r.code)
          assert.equal(typeof row.r.message, 'string')
          assert.ok(row.r.message.length > 0 && row.r.message.length < 300, row.method + ' 错误信息可读')
        }
      }
      // Specific expectations for the security-relevant ones.
      const pick = (method, args) => results.find((r) => r.method === method && JSON.stringify(r.args) === JSON.stringify(args)).r
      assert.equal(pick('edit', ['manage']).code, 'DENIED')
      assert.equal(pick('tileAction', [{ id: 'e1', action: 'launch' }]).code, 'DENIED')
      assert.equal(pick('launch', [{}]).code, 'NOT_FOUND')
      assert.equal(pick('save', [{ revision: '0', items: 'no' }]).code, 'INVALID')
      assert.equal(pick('save', [{ revision: 0, items: [], prefs: { shortcut: 'Q' } }]).code, 'INVALID')
      assert.equal(pick('drop', [Array.from({ length: 33 }, (_, i) => 'C:\\f' + i + '.exe')]).code, 'INVALID')
      assert.equal(pick('setDraftState', [{ dirty: 'true', saving: false }]).code, 'INVALID')
      assert.equal(pick('shortcutProbe', ['Q']).code, 'INVALID')
      assert.equal(pick('showInFolder', ['C:\\definitely\\missing\\file.exe']).code, 'NOT_FOUND')
      // The editor stays usable and nothing was persisted.
      assert.ok(editor.isVisible() && !editor.isDestroyed())
      assert.deepEqual(h.readProfile(), before)
      assert.equal((await h.js(editor, 'window.quickDock.snapshot()')).value.revision, 0)
      console.log('PASS M02 编辑器：' + garbage.length + ' 组非法输入均为结构化错误，状态未改变')

      // Dock → editor-only channels.
      const dock = await until(async () => {
        const w = h.win('dock')
        return w && !w.webContents.isLoading() && w
      }, 'Dock 页面加载完成')
      for (const method of ['update', 'pick', 'exportConfig', 'importConfig', 'shortcutProbe', 'exportDiagnostics', 'previewDiagnostics', 'playerTest', 'check', 'editorMode', 'windowAction', 'setDraftState', 'scan', 'login', 'city', 'importPrevious'])
        assert.equal((await h.js(dock, `window.quickDock[${JSON.stringify(method)}]('x')`)).code, 'DENIED', method)
      assert.equal(written.length, 0, '被拒绝的调用不得写剪贴板')
      // Dock → save may only add or reorder; it must not accept prefs or drop entries.
      const denied = await h.js(dock, "window.quickDock.save({ revision: 0, items: [], prefs: { tools: [] } })")
      assert.equal(denied.code, 'DENIED')
      const dropped = await h.js(dock, "window.quickDock.save({ revision: 0, items: [{ id: 'e2' }] })")
      assert.equal(dropped.code, 'DENIED', 'Dock 不能移除入口')
      const unknown = await h.js(dock, "window.quickDock.save({ revision: 0, items: [{ id: 'e1' }, { id: 'e2' }, { id: 'ghost' }] })")
      assert.equal(unknown.code, 'INVALID', '未知入口不得写入')
      assert.deepEqual(h.readProfile(), before, '被拒绝的保存不改变磁盘')
      // A forged field is ignored: the Dock submits an order, the stored row is kept.
      const forged = await h.js(dock, "window.quickDock.save({ revision: 0, items: [{ id: 'e2', target: 'C:\\\\Windows\\\\System32\\\\cmd.exe' }, { id: 'e1' }] })")
      assert.equal(forged.ok, true)
      assert.deepEqual(
        h.readProfile().items.map((i) => ({ ...i })),
        [{ Id: 'e2', Target: 'https://example.org/', Type: 'Url' }, { Id: 'e1', Target: 'C:\\Windows\\System32\\notepad.exe', Type: 'App' }],
        '排序生效，字段保持原值',
      )
      const after = h.readProfile()
      assert.equal((await h.js(dock, "window.quickDock.tileAction('e2', 'folder')")).code, 'INVALID', '网页入口没有本地位置')
      // Copy reaches the clipboard only for an existing entry with a valid action.
      assert.equal((await h.js(dock, "window.quickDock.tileAction('e2', 'copy')")).ok, true)
      assert.deepEqual(written, ['https://example.org/'])
      assert.deepEqual(h.readProfile(), after)
      // Extra arguments are validated too.
      const badOptions = await h.js(dock, "window.quickDock.edit('manage', { select: 42 })")
      assert.equal(badOptions.code, 'INVALID')
      console.log('PASS M02 Dock：仅允许添加与排序，跨角色调用全部拒绝')
      console.log('ipc contract OK')
    })
  } finally {
    await h.finish()
  }
}
run().catch((error) => {
  console.error(error)
  app.exit(1)
})
