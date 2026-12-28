import { app, shell } from 'electron'
import type { UpdateState } from '../shared/contracts'
import { installed } from './profile'
import { createUpdateFlow, type UpdaterApi } from './updatesFlow'

const releases = 'https://github.com/QingdaoDitie/QuickDock/releases'
// The production flow: GitHub releases through electron-updater, installer builds only.
const flow = createUpdateFlow({
  version: app.getVersion(),
  installed,
  updater: () => {
    const { autoUpdater }: typeof import('electron-updater') = require('electron-updater')
    return autoUpdater as unknown as UpdaterApi
  },
  openReleases: () => shell.openExternal(releases),
})
export const installingUpdate = flow.installing
export const takeDiscardAuthorization = flow.takeDiscard
export const installInterrupted = flow.interrupted
export const update = flow.update
