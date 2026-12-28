import test from 'node:test'
import assert from 'node:assert/strict'
import { createUpdateFlow, type UpdaterApi } from '../src/main/updatesFlow'

// C04/C05: installer substitutes stand in for electron-updater. Nothing touches the network.
function fake(overrides: Partial<UpdaterApi> = {}) {
  const calls: string[] = []
  const listeners = new Map<string, (...args: unknown[]) => void>()
  const api = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    allowPrerelease: true,
    allowDowngrade: true,
    on(event: string, listener: (...args: unknown[]) => void) {
      listeners.set(event, listener)
    },
    async checkForUpdates() {
      calls.push('check')
      return { updateInfo: { version: '9.9.9' }, isUpdateAvailable: true }
    },
    async downloadUpdate() {
      calls.push('download')
    },
    quitAndInstall() {
      calls.push('install')
    },
    ...overrides,
  } as unknown as UpdaterApi
  return { api, calls, emit: (event: string, ...args: unknown[]) => listeners.get(event)?.(...args) }
}
// quitAndInstall is scheduled on the next turn, as in production.
const turn = () => new Promise<void>((r) => setImmediate(() => setImmediate(r)))
const ready = async (flow: ReturnType<typeof createUpdateFlow>) => {
  await flow.update('check')
  await flow.update('download')
  assert.equal(flow.state().stage, 'ready')
}

test('安装确认只授权一次退出；安装重复请求不会再次启动安装器', async () => {
  const f = fake()
  const flow = createUpdateFlow({ version: '1.0.0', installed: true, updater: () => f.api, openReleases: async () => {} })
  await ready(flow)
  await flow.update('install')
  await turn()
  assert.equal(flow.installing(), true)
  assert.ok(flow.takeDiscard())
  assert.equal(flow.takeDiscard(), undefined, '授权随本次退出结束')
  await flow.update('install')
  await flow.update('check')
  assert.deepEqual(f.calls, ['check', 'download', 'install'], 'installing 阶段不再发起检查或第二次安装')
})

test('退出被阻止或更新器报错时阶段复位为 ready，授权清除，可以再次安装', async () => {
  const f = fake()
  const flow = createUpdateFlow({ version: '1.0.0', installed: true, updater: () => f.api, openReleases: async () => {} })
  await ready(flow)
  await flow.update('install')
  // The quit was blocked (for example by a save): the stage must not stay latched.
  flow.interrupted('已保留当前会话。')
  assert.equal(flow.state().stage, 'ready')
  assert.match(flow.state().message, /已保留当前会话/)
  assert.equal(flow.takeDiscard(), undefined, '被阻止的退出不得把授权留给下一次')
  // A second attempt re-confirms and re-arms.
  await flow.update('install')
  await turn()
  assert.ok(flow.takeDiscard())
  f.emit('error')
  assert.equal(flow.state().stage, 'ready', '安装阶段出错回到 ready')
  assert.match(flow.state().message, /更新组件未能启动/)
  assert.equal(flow.takeDiscard(), undefined)
  await flow.update('install')
  await turn()
  assert.equal(flow.installing(), true)
  assert.equal(f.calls.filter((c) => c === 'install').length, 2, '取消后的回调未执行，重试各拉起一次')
})

test('安装后应用仍在运行时授权会过期，不留给以后的退出请求，也不因超时重复启动安装器', async () => {
  const f = fake()
  const flow = createUpdateFlow({ version: '1.0.0', installed: true, updater: () => f.api, openReleases: async () => {}, expiryMs: 15 })
  await ready(flow)
  await flow.update('install')
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(flow.state().stage, 'error')
  assert.match(flow.state().message, /安装器可能已启动/)
  assert.equal(flow.takeDiscard(), undefined)
  await flow.update('install')
  await turn()
  assert.equal(f.calls.filter((c) => c === 'install').length, 1, '超时后安装器可能已启动，不能仅凭超时再次拉起')
})

test('C04 quitAndInstall 同步抛错在回调内被捕获：无未捕获异常、清除授权、复位 ready、解除保存限制', async () => {
  const uncaught: unknown[] = []
  const onUncaught = (e: unknown) => uncaught.push(e)
  process.on('uncaughtException', onUncaught)
  let installs = 0
  let failNext = true
  try {
    const f = fake({
      quitAndInstall() {
        installs++
        if (failNext) throw Error('installer executable missing')
      },
    })
    const flow = createUpdateFlow({ version: '1.0.0', installed: true, updater: () => f.api, openReleases: async () => {} })
    await ready(flow)
    await flow.update('install')
    await flow.update('install') // duplicate click while installing
    await turn()
    assert.deepEqual(uncaught, [], '同步异常不得逃出 setImmediate 回调')
    assert.equal(installs, 1, '重复点击只调用一次安装器')
    assert.equal(flow.state().stage, 'ready')
    assert.equal(flow.installing(), false)
    assert.match(flow.state().message, /安装器未能启动/)
    assert.match(flow.state().message, /installer executable missing/)
    assert.equal(flow.takeDiscard(), undefined)
    // After a clear startup failure a retry is allowed and works.
    failNext = false
    await flow.update('install')
    await turn()
    assert.equal(installs, 2)
    assert.equal(flow.installing(), true)
  } finally {
    process.off('uncaughtException', onUncaught)
  }
})

test('C04 回调执行前取消不启动安装器；异步 error 事件清除授权并恢复保存', async () => {
  const f = fake()
  const flow = createUpdateFlow({ version: '1.0.0', installed: true, updater: () => f.api, openReleases: async () => {} })
  await ready(flow)
  await flow.update('install')
  flow.interrupted('退出已取消')
  await turn()
  assert.equal(f.calls.filter((c) => c === 'install').length, 0, '取消后过期的回调不得启动安装器')
  assert.equal(flow.state().stage, 'ready')
  assert.equal(flow.takeDiscard(), undefined)

  await flow.update('install')
  await turn()
  assert.equal(flow.installing(), true)
  f.emit('error')
  assert.equal(flow.state().stage, 'ready')
  assert.equal(flow.installing(), false)
  assert.equal(flow.takeDiscard(), undefined)
  assert.match(flow.state().message, /更新组件未能启动/)
})

test('检查与下载失败给出可执行的提示；检查阶段的错误事件进入 error 而不是复位', async () => {
  const failing = fake({
    async checkForUpdates() {
      throw Error('Cannot find latest.yml in the latest release')
    },
  })
  const flow = createUpdateFlow({ version: '1.0.0', installed: true, updater: () => failing.api, openReleases: async () => {} })
  const state = await flow.update('check')
  assert.equal(state.stage, 'error')
  assert.match(state.message, /发布页暂未提供安装版更新清单/)
  assert.equal(flow.installing(), false)
  failing.emit('error')
  assert.equal(flow.state().stage, 'error')
  assert.match(flow.state().message, /检查网络/)
  const broken = fake({ async downloadUpdate() { throw Error('socket hang up') } })
  const flow2 = createUpdateFlow({ version: '1.0.0', installed: true, updater: () => broken.api, openReleases: async () => {} })
  await flow2.update('check')
  assert.equal((await flow2.update('download')).stage, 'error')
  // Retry works afterwards.
  assert.equal((await flow2.update('check')).stage, 'available')
})

test('免安装版与非安装版动作：返回状态而不触发更新器；无更新时提示已是最新', async () => {
  let checks = 0
  const f = fake({ async checkForUpdates() { checks++; return { updateInfo: { version: '1.0.0' }, isUpdateAvailable: false } } })
  const flow = createUpdateFlow({ version: '1.0.0', installed: true, updater: () => f.api, openReleases: async () => {} })
  assert.equal((await flow.update('check')).stage, 'current')
  await flow.update('download')
  await flow.update('install')
  await turn()
  assert.deepEqual(f.calls, [], '没有可用更新时下载和安装都不执行')
  assert.equal(checks, 1)
  let opened = 0
  const portable = createUpdateFlow({ version: '1.0.0', installed: false, updater: () => f.api, openReleases: async () => { opened++ } })
  await portable.update('check')
  await portable.update('install')
  await portable.update('releases')
  assert.equal(opened, 1)
  assert.equal(checks, 1, '免安装版不触发更新器')
})
