import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { QuickDockAPI, Unsubscribe } from '../shared/contracts'

function subscribe<T>(channel: string, callback: (v: T) => void): Unsubscribe {
  const listener = (_: unknown, value: T) => callback(value)
  ipcRenderer.on('qd:' + channel, listener)
  return () => ipcRenderer.removeListener('qd:' + channel, listener)
}
const api: QuickDockAPI = {
  update: (action, draft) => ipcRenderer.invoke('qd:update', action, draft),
  // Invalid input reaches the main process unchanged, so it answers with a structured error.
  drop: (files) =>
    ipcRenderer.invoke(
      'qd:drop',
      Array.isArray(files)
        ? files.map((f) => {
            try {
              return webUtils.getPathForFile(f)
            } catch {
              return null
            }
          })
        : files,
    ),
  snapshot: () => ipcRenderer.invoke('qd:snapshot'),
  save: (input) => ipcRenderer.invoke('qd:save', input),
  savePluginLayout: (input) => ipcRenderer.invoke('qd:savePluginLayout', input),
  launch: (id) => ipcRenderer.invoke('qd:launch', id),
  edit: (mode, options) => ipcRenderer.invoke('qd:edit', mode, options),
  showInFolder: (path) => ipcRenderer.invoke('qd:showInFolder', path),
  copyText: (text) => ipcRenderer.invoke('qd:copyText', text),
  widgetRetry: (kind) => ipcRenderer.invoke('qd:widgetRetry', kind),
  shortcutProbe: (accelerator, ownerId) => ipcRenderer.invoke('qd:shortcutProbe', accelerator, ownerId),
  exportDiagnostics: (category) => ipcRenderer.invoke('qd:exportDiagnostics', category),
  previewDiagnostics: (category) => ipcRenderer.invoke('qd:previewDiagnostics', category),
  playerTest: (path) => ipcRenderer.invoke('qd:playerTest', path),
  tileAction: (id, action) => ipcRenderer.invoke('qd:tileAction', id, action),
  pick: (kind) => ipcRenderer.invoke('qd:pick', kind),
  check: (item) => ipcRenderer.invoke('qd:check', item),
  editorMode: () => ipcRenderer.invoke('qd:editorMode'),
  windowAction: (action) => ipcRenderer.invoke('qd:windowAction', action),
  onMaximized: (fn) => subscribe('maximized', fn),
  closeEditor: () => ipcRenderer.invoke('qd:closeEditor'),
  setDraftState: (state) => ipcRenderer.invoke('qd:setDraftState', state),
  onSnapshot: (fn) => subscribe('snapshotChanged', fn),
  onMotion: (fn) => subscribe('motion', fn),
  onEditorMode: (fn) => subscribe('editorModeChanged', fn),
  onEditorRequest: (fn) => subscribe('editorRequest', fn),
  onSyncDraft: (fn) => subscribe('syncDraft', fn),
  onPermitDiscard: (fn) => subscribe('permitDiscard', fn),
  onPrepareDiscard: (fn) => subscribe('prepareDiscard', fn),
  onToast: (fn) => subscribe('toast', fn),
  onDropItems: (fn) => subscribe('dropItems', fn),
  onRemoveItem: (fn) => subscribe('removeItem', fn),
  onTools: (fn) => subscribe('openTools', fn),
  panel: (height) => ipcRenderer.invoke('qd:panel', height),
  reorderTools: (input) => ipcRenderer.invoke('qd:reorderTools', input),
  tool: (id) => ipcRenderer.invoke('qd:tool', id),
  media: (action) => ipcRenderer.invoke('qd:media', action),
  widgets: (fn) => subscribe('widgets', fn),
  pluginManifests: () => ipcRenderer.invoke('qd:pluginManifests'),
  openPluginDirectory: () => ipcRenderer.invoke('qd:openPluginDirectory'),
  pluginIssues: () => ipcRenderer.invoke('qd:pluginIssues'),
  scan: (root, upscale, exclude) => ipcRenderer.invoke('qd:scan', { root, upscale, exclude }),
  login: (v) => ipcRenderer.invoke('qd:login', v),
  exportConfig: () => ipcRenderer.invoke('qd:exportConfig'),
  importPrevious: () => ipcRenderer.invoke('qd:previous'),
  importConfig: () => ipcRenderer.invoke('qd:importConfig'),
  city: (name, source) => ipcRenderer.invoke('qd:city', { name, source }),
  icon: (path, upscale, itemId) => ipcRenderer.invoke('qd:icon', { path, upscale, itemId }),
  ready: () => ipcRenderer.send('qd:ready'),
}
contextBridge.exposeInMainWorld('quickDock', api)
