import { app, Menu, nativeImage, Tray, shell, dialog } from 'electron'
import type { EditorMode } from '../shared/contracts'

export function createTray(
  open: (mode: EditorMode) => void,
  directory: string,
  icon: Electron.NativeImage,
  tools: () => void,
  preview: () => void,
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
  tray.setToolTip('QuickDock 快捷启动栏')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示启动栏', click: preview },
      { label: '展开工具栏', click: tools },
      { label: '添加入口', click: () => open('add') },
      { label: '快速搜索', click: () => open('search') },
      { label: '管理入口', click: () => open('manage') },
      { label: '设置', click: () => open('settings') },
      {
        label: '打开配置目录',
        click: async () => {
          const error = await shell.openPath(directory)
          if (error) dialog.showErrorBox('无法打开配置目录', error)
        },
      },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() },
    ]),
  )
  tray.on('click', preview)
  tray.on('double-click', () => open('manage'))
  return tray
}
