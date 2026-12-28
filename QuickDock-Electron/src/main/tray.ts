import { app, Menu, nativeImage, Tray, shell, dialog } from 'electron'
import type { EditorMode } from '../shared/contracts'
import { duration, type HotzonePause } from './dock/pause'

// Returns the tray plus a way to rebuild its menu after the hot zone pause state changed.
export function createTray(
  open: (mode: EditorMode) => void,
  directory: string,
  icon: Electron.NativeImage,
  tools: () => void,
  preview: () => void,
  pause?: HotzonePause,
) {
  const pixels = Buffer.alloc(32 * 32 * 4)
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      const dx = Math.max(0, Math.abs(x - 15.5) - 7),
        dy = Math.max(0, Math.abs(y - 15.5) - 7)
      if (dx * dx + dy * dy < 64)
        pixels.writeUInt32LE(
          y >= 14 && y < 18 && x >= 7 && x < 25 ? 0xffffffff : 0xff0ab77a,
          (y * 32 + x) * 4,
        )
    }
  const tray = new Tray(
    !icon.isEmpty() ? icon : nativeImage.createFromBitmap(pixels, { width: 32, height: 32 }),
  )
  function menu() {
    const items: Electron.MenuItemConstructorOptions[] = [
      { label: '显示启动栏', click: preview },
      { label: '展开工具栏', click: tools },
      { label: '添加入口', click: () => open('add') },
      { label: '快速搜索', click: () => open('search') },
      { label: '管理入口', click: () => open('manage') },
      { label: '设置', click: () => open('settings') },
    ]
    if (pause)
      items.push(
        pause.active()
          ? { label: '恢复热区唤出', click: () => pause.resume() }
          : {
              label: '暂停热区唤出',
              submenu: [10, 30, 60, 120].map((minutes) => ({
                label: duration(minutes * 60000),
                click: () => pause.pause(minutes * 60000),
              })),
            },
      )
    items.push(
      {
        label: '打开配置目录',
        click: async () => {
          const error = await shell.openPath(directory)
          if (error) dialog.showErrorBox('无法打开配置目录', error)
        },
      },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() },
    )
    tray.setContextMenu(Menu.buildFromTemplate(items))
    tray.setToolTip(pause?.active() ? 'QuickDock 快捷启动栏 · 热区唤出已暂停' : 'QuickDock 快捷启动栏')
  }
  menu()
  tray.on('click', preview)
  tray.on('double-click', () => open('manage'))
  return { tray, refresh: menu }
}
