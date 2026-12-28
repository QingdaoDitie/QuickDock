import { app, BrowserWindow, dialog, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import type { EditorMode, EditorRequest } from '../../shared/contracts'
import type { DiscardGrant } from '../updatesFlow'
import { layout, bounds } from '../dock/controller'
import { decideQuit, grantMatches } from './closePolicy'

export type Role = 'dock' | 'editor' | 'toast'
// `discard` allows this one close to override the renderer's unload guard.
export type CloseOutcome = { allowed: boolean; discard: boolean }
const html = join(__dirname, '../renderer/index.html')
const dev = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
function page(role: Role) {
  const url = new URL(dev || pathToFileURL(html).href)
  if (dev && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    throw Error('开发地址必须为本机')
  url.hash = role
  return url.href
}

export function createWindows(
  editing: (active: boolean) => void,
  options: { toastIdleMs?: number } = {},
) {
  const windows = new Map<Role, BrowserWindow>()
  const ready = new Set<Role>()
  let icon: Electron.NativeImage | undefined
  let mode: EditorMode = 'manage'
  let token = 0,
    visible = false,
    message = '',
    saving = false,
    quitting = false
  // Renderer-reported draft state. The renderer learns about edits first, so a vetoed
  // unload counts as "possibly dirty" until it has answered a state sync.
  let dirty = false,
    rendererSaving = false,
    rendererBlocked = false,
    draftInstance = '',
    draftVersion = -1
  let awaitingSync = false,
    approved = false,
    permitClose = false,
    permitClosing = false,
    closing = false,
    pendingAttempt:
      | {
          attemptId: string
          grant: DiscardGrant
          cancelled: () => void
          timer: NodeJS.Timeout
        }
      | undefined,
    quitDecision: CloseOutcome | undefined,
    quitCancelled: (() => void) | undefined,
    editorRequest: EditorRequest | undefined
  function clearPendingAttempt() {
    if (!pendingAttempt) return
    clearTimeout(pendingAttempt.timer)
    pendingAttempt = undefined
  }
  function canCloseEditor(authorized = false): CloseOutcome {
    const editor = windows.get('editor')
    const decision = decideQuit({
      saving: saving || rendererSaving,
      dirty: dirty || rendererBlocked,
      authorized,
    })
    if (decision === 'block-saving') {
      toast('正在保存，请稍后再关闭')
      return { allowed: false, discard: false }
    }
    if (decision === 'allow' || !editor) return { allowed: true, discard: dirty || rendererBlocked }
    if (editor.isMinimized()) editor.restore()
    const discard =
      dialog.showMessageBoxSync(editor, {
        type: 'warning',
        message: '放弃未保存的修改？',
        detail: '关闭后将丢失本次对入口、工具和设置的修改。',
        buttons: ['继续编辑', '放弃修改'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }) === 1
    return { allowed: discard, discard }
  }
  // Close the editor as the first step of quitting. False means the quit was cancelled.
  // A discard grant must be confirmed by the live renderer before editor.close() runs.
  function quitEditor(grant: DiscardGrant | undefined, cancelled: () => void) {
    const editor = windows.get('editor')
    if (!editor) return true
    clearPendingAttempt()
    if (!grant) {
      const outcome = canCloseEditor(false)
      if (!outcome.allowed) return false
      quitDecision = outcome
      quitCancelled = cancelled
      editor.close()
      return true
    }
    const attemptId = randomUUID()
    const timer = setTimeout(() => {
      if (pendingAttempt?.attemptId !== attemptId) return
      const onCancel = pendingAttempt.cancelled
      clearPendingAttempt()
      toast('未能确认编辑器当前草稿，已取消本次退出')
      onCancel()
    }, 2000)
    pendingAttempt = { attemptId, grant, cancelled, timer }
    send('editor', 'prepareDiscard', { attemptId, ...grant })
    return true
  }
  let fade: NodeJS.Timeout | undefined,
    hideToast: NodeJS.Timeout | undefined,
    recycleToast: NodeJS.Timeout | undefined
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
      // The hidden Electron menu still registers Reload and Force Reload.
      if (process.platform !== 'darwin') w.removeMenu()
      w.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return
        if (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r'))
          event.preventDefault()
      })
      // Only an approved close may override the renderer's unload guard.
      w.webContents.on('will-prevent-unload', (event) => {
        if (!permitClosing && quitting) {
          event.preventDefault()
          return
        }
        // A vetoed reload or navigation simply stays cancelled; nothing asked to close.
        if (!permitClosing && !closing) return
        closing = false
        if (permitClosing) {
          // The renderer vetoed an authorized close (draft changed in between or permit
          // missing). Never override its guard with a stale grant; re-evaluate from scratch.
          permitClosing = false
          approved = false
          permitClose = false
          rendererBlocked = true
          quitDecision = undefined
          const onCancel = quitCancelled
          quitCancelled = undefined
          onCancel?.()
          send('editor', 'syncDraft', null)
          return
        }
        permitClose = false
        if (approved) {
          approved = false
          event.preventDefault()
          return
        }
        // The renderer knows about an edit before its flag arrives. Ask for the real
        // state and retry the close once; draftState() performs the retry.
        rendererBlocked = true
        if (awaitingSync) return
        awaitingSync = true
        setImmediate(() => send('editor', 'syncDraft', null))
      })
      w.on('maximize', () => send('editor', 'maximized', true))
      w.on('unmaximize', () => send('editor', 'maximized', false))
    }
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    // A cancelled reload keeps the current page and its IPC listeners alive.
    w.webContents.on('did-navigate', () => ready.delete(role))
    w.webContents.on('render-process-gone', () => {
      if (!w.isDestroyed()) w.destroy()
    })
    w.on('close', (e) => {
      if (!editor || quitting) return
      const outcome = quitDecision ?? canCloseEditor()
      const fromPermit = quitDecision !== undefined && permitClose
      quitDecision = undefined
      approved = outcome.allowed && outcome.discard
      permitClosing = fromPermit && outcome.allowed
      awaitingSync = false
      closing = outcome.allowed
      if (!outcome.allowed) {
        e.preventDefault()
        permitClosing = permitClose = false
        const onCancel = quitCancelled
        quitCancelled = undefined
        onCancel?.()
      }
    })
    w.on('closed', () => {
      windows.delete(role)
      ready.delete(role)
      if (editor) {
        clearPendingAttempt()
        dirty = rendererSaving = rendererBlocked = awaitingSync = approved = closing = permitClose = permitClosing = false
        draftInstance = ''
        draftVersion = -1
        quitCancelled = undefined
        if (!quitting) editing(false)
      }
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
    clearTimeout(recycleToast)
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
      // F07: an idle toast has no renderer process. The next toast rebuilds it.
      recycleToast = setTimeout(() => {
        if (!message && !w.isDestroyed()) w.destroy()
      }, options.toastIdleMs ?? 30000)
    }, 3000)
  }
  function flushRequest() {
    if (!editorRequest || !ready.has('editor')) return
    const request = editorRequest
    editorRequest = undefined
    send('editor', 'editorRequest', request)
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
    edit(mode: EditorMode, request: EditorRequest = {}) {
      openEditor(mode)
      editorRequest = request
      flushRequest()
    },
    motion,
    toast,
    send,
    start: () => make('dock'),
    relocate: () => windows.get('dock')?.setBounds(bounds()),
    editor: () => windows.get('editor'),
    canCloseEditor,
    quitEditor,
    draftState(state: { dirty: boolean; saving: boolean; instanceId?: string; version?: number; attemptId?: string }) {
      const attempt = pendingAttempt
      if (state.attemptId && state.attemptId !== attempt?.attemptId) return
      dirty = state.dirty
      rendererSaving = state.saving
      rendererBlocked = false
      draftInstance = state.instanceId ?? ''
      draftVersion = state.version ?? -1
      if (attempt && state.attemptId === attempt.attemptId) {
        const authorized = grantMatches(attempt.grant, {
          instanceId: draftInstance,
          version: draftVersion,
          saving: rendererSaving || saving,
        })
        const outcome = canCloseEditor(authorized)
        clearPendingAttempt()
        const editor = windows.get('editor')
        if (!editor || editor.isDestroyed() || !outcome.allowed) {
          permitClose = false
          permitClosing = false
          quitDecision = undefined
          attempt.cancelled()
        } else {
          permitClose = authorized
          permitClosing = authorized
          approved = !authorized && outcome.discard
          quitDecision = outcome
          quitCancelled = attempt.cancelled
          // Only a live, verified attempt may authorize the renderer to unload.
          if (authorized) send('editor', 'permitDiscard', { ...attempt.grant, expiresAt: Date.now() + 2000 })
          editor.close()
        }
        return
      }
      if (awaitingSync && !saving && !rendererSaving) {
        awaitingSync = false
        windows.get('editor')?.close()
      }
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
        flushRequest()
      }
      if (role === 'dock') motion(visible)
      if (role === 'toast' && message) toast(message)
    },
    dispose() {
      quitting = true
      clearTimeout(fade)
      clearTimeout(hideToast)
      clearTimeout(recycleToast)
      for (const w of windows.values()) w.destroy()
    },
  }
}
export type Windows = ReturnType<typeof createWindows>
