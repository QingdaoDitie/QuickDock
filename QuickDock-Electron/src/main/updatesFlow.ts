import type { DraftToken, UpdateState } from '../shared/contracts'
import { oneShot } from './windows/closePolicy'

// The slice of electron-updater the flow relies on, so the state machine can be unit tested.
export type UpdaterApi = {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  allowPrerelease: boolean
  allowDowngrade: boolean
  on(event: 'error', listener: () => void): unknown
  on(event: 'download-progress', listener: (p: { percent: number }) => void): unknown
  checkForUpdates(): Promise<{ updateInfo: { version: string }; isUpdateAvailable: boolean } | null | undefined>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void
}
export type UpdateOptions = {
  version: string
  installed: boolean
  updater: () => UpdaterApi
  openReleases: () => Promise<void>
  expiryMs?: number
}

export type { DraftToken }
export type DiscardGrant = DraftToken & { requestId: number }

export function createUpdateFlow(options: UpdateOptions) {
  let state: UpdateState = {
    version: options.version,
    installed: options.installed,
    stage: 'idle',
    message: options.installed
      ? '从 GitHub Releases 检查稳定版，下载前会征求确认。'
      : '免安装版可前往 GitHub Releases 下载安装包。',
  }
  const show = (stage: UpdateState['stage'], message: string) => (state = { ...state, stage, message })
  // The renderer's "discard edits" confirmation only covers the quit that installs the update.
  const discard = oneShot<DiscardGrant>()
  let expiry: NodeJS.Timeout | undefined
  let requestSeq = 0
  let client: UpdaterApi | undefined
  const updater = () => {
    if (!client) {
      const api = options.updater()
      api.autoDownload = false
      api.autoInstallOnAppQuit = false
      api.allowPrerelease = false
      api.allowDowngrade = false
      api.on('error', () => {
        if (state.stage === 'installing') interrupted('更新组件未能启动，请稍后重试或前往发布页。')
        else show('error', '更新失败，请检查网络或前往发布页。')
      })
      api.on('download-progress', (progress) =>
        show('downloading', '正在下载 ' + Math.round(progress.percent) + '%'),
      )
      client = api
    }
    return client
  }
  // Called whenever the application is still alive after an install was requested.
  // Uncertain timeouts never auto-retry the installer; they require a fresh check.
  function interrupted(message: string, uncertain = false) {
    clearTimeout(expiry)
    expiry = undefined
    requestSeq++
    discard.clear()
    if (state.stage === 'installing') show(uncertain ? 'error' : 'ready', message)
  }
  return {
    state: () => state,
    installing: () => state.stage === 'installing',
    takeDiscard: (): DiscardGrant | undefined => {
      clearTimeout(expiry)
      const grant = discard.take()
      return grant || undefined
    },
    interrupted,
    async update(action: unknown, draft?: DraftToken): Promise<UpdateState> {
      if (action === 'releases') {
        await options.openReleases()
        return state
      }
      if (!options.installed || action === 'status' || ['checking', 'downloading', 'installing'].includes(state.stage))
        return state
      try {
        const api = updater()
        if (action === 'check' && state.stage !== 'ready') {
          show('checking', '正在检查 GitHub Releases…')
          const result = await api.checkForUpdates()
          if (!result) return show('error', '暂时无法检查更新')
          if (!result.isUpdateAvailable) return show('current', '已是最新稳定版')
          return show('available', '发现新版 ' + result.updateInfo.version)
        }
        if (action === 'download' && state.stage === 'available') {
          show('downloading', '正在下载安装包…')
          await api.downloadUpdate()
          return show('ready', '下载完成，安装前请保存修改。')
        }
        if (action === 'install' && state.stage === 'ready') {
          show('installing', '即将退出并更新…')
          const id = ++requestSeq
          discard.arm({
            requestId: id,
            instanceId: draft?.instanceId ?? '',
            version: draft?.version ?? -1,
          })
          // If nothing quits the application, the confirmation must not linger for a later request.
          expiry = setTimeout(
            () =>
              interrupted(
                '未能确认安装已开始，安装器可能已启动。请先检查任务管理器确认安装器未在运行，再重新检查更新或前往发布页。',
                true,
              ),
            options.expiryMs ?? 15000,
          )
          setImmediate(() => {
            // A cancelled or superseded request must never launch the installer later.
            if (id !== requestSeq || state.stage !== 'installing') return
            try {
              api.quitAndInstall(true, true)
            } catch (error) {
              interrupted(
                '安装器未能启动：' +
                  (error instanceof Error ? error.message : String(error)) +
                  '。可重试安装或前往发布页。',
              )
            }
          })
        }
        return state
      } catch (error) {
        clearTimeout(expiry)
        discard.clear()
        const missing = /latest\.yml|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|404/.test(String(error))
        return show(
          'error',
          missing ? '发布页暂未提供安装版更新清单。' : '更新失败，请检查网络或前往发布页。',
        )
      }
    },
  }
}
export type UpdateFlow = ReturnType<typeof createUpdateFlow>
