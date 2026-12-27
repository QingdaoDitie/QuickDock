import { app, BrowserWindow, dialog, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { EditorMode } from '../../shared/contracts'
import { layout, bounds } from '../dock/controller'

export type Role = 'dock' | 'editor' | 'toast'
const html = join(__dirname, '../renderer/index.html')
const dev = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
function page(role: Role) {
  const url = new URL(dev || pathToFileURL(html).href)
  if (dev && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw Error('开发地址必须为本机')
  url.hash = role
  return url.href
}

export function createWindows(editing: (active: boolean) => void) {
  const windows = new Map<Role, BrowserWindow>()
  const ready = new Set<Role>()
  let icon: Electron.NativeImage | undefined
  let mode: EditorMode = 'manage'
  let token = 0,
    visible = false,
    message = '',
    saving = false,
    dirty = false,
    quitting = false
  function canCloseEditor(discardConfirmed = false) {
    if (saving) return false
    const editor = windows.get('editor')
    if (!editor || !dirty || discardConfirmed) return true
    if (editor.isMinimized()) editor.restore()
    return dialog.showMessageBoxSync(editor, {
      type: 'warning',
      message: '放弃未保存的修改？',
      detail: '关闭后将丢失本次对入口、工具和设置的修改。',
      buttons: ['继续编辑', '放弃修改'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    }) === 1
  }
  let fade: NodeJS.Timeout | undefined, hideToast: NodeJS.Timeout | undefined
  function send(role: Role, event: string, value: unknown) {
    const w = windows.get(role)
    if (ready.has(role) && w && !w.isDestroyed()) w.webContents.send('qd:' + event, value)
  }
  function make(role: Role) {
    const editor = role === 'editor'
    const w = new BrowserWindow({
      title: editor ? 'QuickDock 入口管理' : 'QuickDock',
      ...(editor
        ? { width: 920, height: 670, minWidth: 720, minHeight: 460, backgroundColor: '#f5f7fa' }
        : bounds()),
      show: false,
      frame: false,
      icon,
      resizable: editor,
      transparent: !editor,
      focusable: editor,
      alwaysOnTop: !editor,
      skipTaskbar: !editor,
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    windows.set(role, w)
    if (!editor) w.setIgnoreMouseEvents(true)
    else {
      w.on('maximize', () => send('editor', 'maximized', true))
      w.on('unmaximize', () => send('editor', 'maximized', false))
    }
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    w.webContents.on('did-start-loading', () => ready.delete(role))
    w.webContents.on('render-process-gone', () => {
      if (!w.isDestroyed()) w.destroy()
    })
    w.on('close', (e) => {
      if (editor && !quitting && !canCloseEditor()) e.preventDefault()
    })
    w.on('closed', () => {
      windows.delete(role)
      if (editor) dirty = false
      ready.delete(role)
      if (editor && !quitting) editing(false)
    })
    void w.loadURL(page(role)).catch((e) => {
      if (!w.isDestroyed() && !quitting) {
        w.destroy()
        dialog.showErrorBox('QuickDock 加载失败', String(e))
      }
    })
    return w
  }
  function motion(next: boolean) {
    visible = next
    clearTimeout(fade)
    const current = ++token
    const w = windows.get('dock') || (next ? make('dock') : undefined)
    if (!w || !ready.has('dock')) return
    if (next) {
      w.setIgnoreMouseEvents(false)
      w.showInactive()
    }
    send('dock', 'motion', { visible, token })
    if (!next)
      fade = setTimeout(() => {
        if (token === current && !w.isDestroyed()) {
          w.setIgnoreMouseEvents(true)
          w.hide()
        }
      }, layout.prefs.hideMs + 20)
  }
  function toast(text: string) {
    message = text
    const w = windows.get('toast') ?? make('toast')
    if (!ready.has('toast')) return
    const r = bounds()
    w.setBounds({ ...r, y: r.y + layout.height + 10, height: 134 })
    send('toast', 'toast', text)
    w.showInactive()
    clearTimeout(hideToast)
    hideToast = setTimeout(() => {
      message = ''
      if (!w.isDestroyed()) w.hide()
    }, 3000)
  }
  function openEditor(next: EditorMode) {
    const w = windows.get('editor')
    if (w) {
      if (w.isMinimized()) w.restore()
      if (ready.has('editor')) {
        w.focus()
        send('editor', 'editorModeChanged', next)
      } else if (next !== 'manage') mode = next
      return
    }
    mode = next
    editing(true)
    try {
      make('editor').center()
    } catch (e) {
      editing(false)
      throw e
    }
  }
  return {
    setIcon(image: Electron.NativeImage) {
      icon = image
      for (const win of windows.values()) win.setIcon(image)
    },
    resize(height: number) {
      if (layout.height === height) return
      layout.height = height
      windows.get('dock')?.setBounds(bounds())
    },
    isShown: () => visible,
    openEditor,
    motion,
    toast,
    send,
    start: () => make('dock'),
    relocate: () => windows.get('dock')?.setBounds(bounds()),
    editor: () => windows.get('editor'),
    canCloseEditor,
    setDraftDirty(value: boolean) {
      dirty = value
    },
    mode: () => mode,
    saving: (value: boolean) => {
      saving = value
    },
    role(sender: WebContents) {
      for (const [role, w] of windows)
        if (w.webContents === sender && sender.getURL() === page(role)) return role
    },
    ready(role: Role) {
      ready.add(role)
      const w = windows.get(role)!
      if (role === 'editor') {
        mode = 'manage'
        w.show()
        w.focus()
      }
      if (role === 'dock') motion(visible)
      if (role === 'toast' && message) toast(message)
    },
    dispose() {
      quitting = true
      clearTimeout(fade)
      clearTimeout(hideToast)
      for (const w of windows.values()) w.destroy()
    },
  }
}
export type Windows = ReturnType<typeof createWindows>
