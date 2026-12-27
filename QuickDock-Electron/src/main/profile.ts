import { app } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const installed =
  app.isPackaged && existsSync(join(dirname(process.execPath), 'QuickDock.installed'))

export function configureProfile() {
  // Integration tests provide an isolated, explicit userData path.
  if (!app.isPackaged && app.getPath('userData') === app.getPath('appData')) return
  const channel = !app.isPackaged ? 'development' : installed ? 'installed' : 'portable'
  const root = join(app.getPath('appData'), 'QuickDock', channel)
  mkdirSync(root, { recursive: true })
  app.setPath('userData', root)
  app.setPath('sessionData', root)
  app.setAppUserModelId('local.quickdock.desktop')
}

export function loginEnabled() {
  return (
    installed && app.getLoginItemSettings({ path: process.execPath, args: ['--autostart'] }).openAtLogin
  )
}
