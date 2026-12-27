import { app, shell } from 'electron'
import type { UpdateState } from '../shared/contracts'
import { installed } from './profile'

const releases = 'https://github.com/QingdaoDitie/QuickDock/releases'
let state: UpdateState = {
  version: app.getVersion(),
  installed,
  stage: 'idle',
  message: installed
    ? '从 GitHub Releases 检查稳定版，下载前会征求确认。'
    : '免安装版可前往 GitHub Releases 下载安装包。',
}
function show(stage: UpdateState['stage'], message: string) {
  state = { ...state, stage, message }
  return state
}
let client: typeof import('electron-updater').autoUpdater | undefined
function updater() {
  if (!client) {
    const { autoUpdater }: typeof import('electron-updater') = require('electron-updater')
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false
    autoUpdater.allowPrerelease = false
    autoUpdater.allowDowngrade = false
    autoUpdater.on('error', () => show('error', '更新失败，请检查网络或前往发布页。'))
    autoUpdater.on('download-progress', (progress) =>
      show('downloading', '正在下载 ' + Math.round(progress.percent) + '%'),
    )
    client = autoUpdater
  }
  return client
}
export function installingUpdate() {
  return state.stage === 'installing'
}
export async function update(action: unknown): Promise<UpdateState> {
  if (action === 'releases') {
    await shell.openExternal(releases)
    return state
  }
  if (
    !installed ||
    action === 'status' ||
    ['checking', 'downloading', 'installing'].includes(state.stage)
  )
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
      setImmediate(() => api.quitAndInstall(true, true))
    }
    return state
  } catch (error) {
    const missing = /latest\.yml|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|404/.test(String(error))
    return show(
      'error',
      missing ? '发布页暂未提供安装版更新清单。' : '更新失败，请检查网络或前往发布页。',
    )
  }
}
