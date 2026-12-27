import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { QuickDockAPI, Unsubscribe } from '../shared/contracts'

function subscribe<T>(channel: string, callback: (v: T) => void): Unsubscribe {
  const listener = (_: unknown, value: T) => callback(value)
  ipcRenderer.on('qd:' + channel, listener)
  return () => ipcRenderer.removeListener('qd:' + channel, listener)
}
const api: QuickDockAPI = {
  update: action => ipcRenderer.invoke('qd:update',action),
  snapshot: () => ipcRenderer.invoke('qd:snapshot'),
  save: (input) => ipcRenderer.invoke('qd:save', input),
  launch: (id) => ipcRenderer.invoke('qd:launch', id),
  edit: (mode) => ipcRenderer.invoke('qd:edit', mode),
  pick: (kind) => ipcRenderer.invoke('qd:pick', kind),
  check: (item) => ipcRenderer.invoke('qd:check', item),
  editorMode: () => ipcRenderer.invoke('qd:editorMode'),
  windowAction: (action) => ipcRenderer.invoke('qd:windowAction', action),
  onMaximized: (fn) => subscribe('maximized', fn),
  closeEditor: () => ipcRenderer.invoke('qd:closeEditor'),
  setDraftDirty: (dirty) => ipcRenderer.invoke('qd:setDraftDirty', dirty),
  onSnapshot: (fn) => subscribe('snapshotChanged', fn),
  onMotion: (fn) => subscribe('motion', fn),
  onEditorMode: (fn) => subscribe('editorModeChanged', fn),
  onToast: (fn) => subscribe('toast', fn),
  onDropItems: (fn) => subscribe('dropItems', fn),
  onTools: (fn) => subscribe('openTools', fn),
  panel: (height) => ipcRenderer.invoke('qd:panel', height),
  reorderTools: (input) => ipcRenderer.invoke('qd:reorderTools', input),
  tool: (id) => ipcRenderer.invoke('qd:tool', id),
  media: (action) => ipcRenderer.invoke('qd:media', action),
  widgets: (fn) => subscribe('widgets', fn),
  scan: (root, upscale) => ipcRenderer.invoke('qd:scan', { root, upscale }),
  login: (v) => ipcRenderer.invoke('qd:login', v),
  drop: (files) =>
    ipcRenderer.invoke(
      'qd:drop',
      files.map((f) => webUtils.getPathForFile(f)),
    ),
  exportConfig: () => ipcRenderer.invoke('qd:exportConfig'),
  importPrevious: () => ipcRenderer.invoke('qd:previous'),
  importConfig: () => ipcRenderer.invoke('qd:importConfig'),
  city: (name, source) => ipcRenderer.invoke('qd:city', { name, source }),
  icon: (path, upscale, itemId) => ipcRenderer.invoke('qd:icon', { path, upscale, itemId }),
  ready: () => ipcRenderer.send('qd:ready'),
}
contextBridge.exposeInMainWorld('quickDock', api)
