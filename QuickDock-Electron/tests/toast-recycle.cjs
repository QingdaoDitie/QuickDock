// F07: toast hides after 3 s and its window is recycled once idle. Back-to-back toasts are
// never closed by a stale timer, and the next toast after recycling rebuilds the window.
// Run after electron-vite build: pnpm exec electron tests/toast-recycle.cjs
const { app, BrowserWindow } = require('electron')
const { launch, until, assert, wait } = require('./helpers/harness.cjs')

async function main() {
  const h = launch({
    argv: ['--preview'],
    env: { QD_TOAST_IDLE_MS: 1500 },
    config: {
      items: [{ Id: 'e1', Type: 'App', Name: '记事本', Target: 'C:\\Windows\\System32\\notepad.exe', Arguments: '', WorkingDirectory: '' }],
      Settings: { tools: [], weather: false, device: false, music: false, quota: false, previewMs: 0 },
    },
  })
  const stop = h.deadline(40000)
  // Total working set across all processes of this app (MB), informational only.
  const workingSetMB = () =>
    Math.round(app.getAppMetrics().reduce((sum, m) => sum + (m.memory?.workingSetSize ?? 0), 0) / 1024)
  try {
    await h.run(async () => {
      await h.dock()
      // Seeding config.json triggers the one-time migration toast at startup; let it
      // hide and recycle before checking that no toast window stays resident.
      await until(() => !h.win('toast'), '启动迁移提示已隐藏并回收', 10000)
      assert.equal(h.win('toast'), undefined, '无提示时不常驻提示窗口')

      const fire = () => h.js('dock', "window.quickDock.media('bogus')")
      const shownText = () => h.text('toast', '[role=status]')
      const text = '音乐面板未开启'
      const t0 = Date.now()
      await fire()
      const first = await until(async () => (h.win('toast')?.isVisible() && (await shownText())) === text && h.win('toast'), '第一条提示显示')
      assert.ok(first.isVisible())
      console.log('PASS F07 首条提示：独立窗口按需创建并显示，首次延迟 ' + (Date.now() - t0) + ' ms')

      // Let it auto-hide at 3 s, but re-show before the 1.5 s recycle timer fires.
      await until(async () => !first.isDestroyed() && !first.isVisible(), '提示自动隐藏', 6000)
      await wait(300)
      assert.ok(!first.isDestroyed(), '隐藏后处于闲置等待期，窗口尚未立即销毁')
      await fire()
      await until(() => first.isVisible(), '第二条提示复用同一窗口重新显示')
      // The original recycle timer would have fired by now (~4.8 s after the first toast).
      await wait(1900)
      assert.ok(!first.isDestroyed(), '连续提示不被旧定时器销毁')
      assert.ok(first.isVisible(), '新提示仍在展示期内，未被旧定时器误关')
      console.log('PASS F07 连续提示：复用同一窗口，旧定时器未误关新提示')

      // After this toast hides and stays idle for 1.5 s, the renderer process is reclaimed.
      const shownAt = Date.now()
      const gone = await until(() => first.isDestroyed(), '闲置提示窗口被回收', 9000)
      assert.ok(gone)
      assert.equal(h.win('toast'), undefined)
      assert.equal(BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith('#toast')).length, 0)
      console.log('PASS F07 闲置回收：提示隐藏并闲置后窗口销毁（距上次显示 ' + (Date.now() - shownAt) + ' ms）')

      // A fresh toast after recycling still appears and cleans up again.
      const t1 = Date.now()
      await fire()
      await until(async () => {
        const w = h.win('toast')
        return w && w.isVisible() && (await shownText()) === text
      }, '回收后的新提示显示')
      const rebuildMs = Date.now() - t1
      assert.ok(rebuildMs < 3000, '回收后重建提示延迟可接受：' + rebuildMs + ' ms')
      const beforeRecycleWs = workingSetMB()
      await until(() => !h.win('toast'), '第二次回收完成', 9000)
      await wait(500)
      console.log('PASS F07 再次提示：重建耗时 ' + rebuildMs + ' ms，二次回收后进程工作集合计 ' + beforeRecycleWs + ' MB（观察值）')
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
