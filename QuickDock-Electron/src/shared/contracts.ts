export type EntryType = 'App' | 'Folder' | 'Url' | 'Command'
export type Item = {
  id: string
  type: EntryType
  name: string
  target: string
  arguments: string
  workingDirectory: string
  admin?: boolean
  append?: boolean
  icon?: string
}
export type Check = { state: 'ok' | 'missing' | 'unknown'; message: string }
export type Tool = { id: string; name: string; path: string; enabled: boolean; icon?: string }
export type WeatherSource = 'openmeteo' | 'xiaomi'
export type City = { name: string; lat: number; lon: number; locationKey?: string }
export type Prefs = {
  theme: 'lagoon' | 'blue' | 'iris' | 'apricot'
  weatherSource: WeatherSource
  locationKey: string
  tools: Tool[]
  root: string
  dark: boolean
  color: string
  opacity: number
  size: number
  gap: number
  hotWidth: number
  delay: number
  edge: number
  hover: boolean
  iconUpscale: boolean
  screen: 'primary' | 'cursor'
  shortcut: string
  weather: boolean
  weatherAlerts: boolean
  rainChanges: boolean
  device: boolean
  music: boolean
  onlineLyrics: boolean
  quota: boolean
  showSearch: boolean
  showAdd: boolean
  city: string
  lat: number
  lon: number
  interval: number
  toolsSize: number
  showMs: number
  hideMs: number
  expandMs: number
  collapseMs: number
  previewMs: number
}
export type WidgetData = {
  cpu?: number
  mem?: number
  gpu?: number | null
  weather?: {
    source: WeatherSource
    alerts?: { id: string; title: string; detail: string; time: string; expires?: string }[]
    precipitation?: string
    rainSoon?: boolean
    rainState?: string
    temp: number
    code: number
    humidity: number
    wind: number
    time: string
    days: { date: string; min: number; max: number; code: number; rain: number | null }[]
    hours: number[]
    stale?: boolean
  }
  limits?: { provider: string; period: string; left: number; reset: number }[]
  media?: {
    connected: boolean
    title?: string
    artist?: string
    playing?: boolean
    error?: boolean
    source?: string
    sources?: number
    automatic?: boolean
    artwork?: string
    duration?: number
    position?: number
    sampledAt?: number
    rate?: number
    canSeek?: boolean
    qqSeek?: boolean
    trackId?: string
    canPrev?: boolean
    canNext?: boolean
    canToggle?: boolean
    lyrics?: { time: number; text: string }[]
  }
  weatherError?: string
}
export type Snapshot = {
  prefs?: Prefs
  autoStart?: boolean
  defaultIcon?: string
  icons?: Record<string, string>
  style?: { background: string; opacity: number; size: number; gap: number }
  toolCount?: number
  revision: number
  items: Item[]
  checks: Record<string, Check>
  warning?: string
}
export type FailureCode = 'INVALID' | 'CONFLICT' | 'IO' | 'DENIED' | 'LAUNCH' | 'NOT_FOUND'
export type Result<T> = { ok: true; value: T } | { ok: false; code: FailureCode; message: string }
export type EditorMode = 'previous' | 'add' | 'manage' | 'search' | 'settings'
export type Picker = 'app' | 'folder' | 'workingDirectory' | 'icon'
export type DockMotion = { visible: boolean; token: number }
export type Unsubscribe = () => void

export type UpdateState = {
  version: string
  installed: boolean
  stage: 'idle' | 'checking' | 'available' | 'downloading' | 'ready' | 'installing' | 'current' | 'error'
  message: string
}
export interface QuickDockAPI {
  update(action: 'status' | 'check' | 'download' | 'install' | 'releases'): Promise<Result<UpdateState>>
  snapshot(): Promise<Result<Snapshot>>
  save(input: { revision: number; items: Item[]; prefs?: Prefs }): Promise<Result<Snapshot>>
  launch(id: string): Promise<Result<null>>
  edit(mode: EditorMode): Promise<Result<null>>
  pick(kind: Picker): Promise<Result<string | null>>
  check(item: Item): Promise<Result<Check>>
  editorMode(): Promise<Result<EditorMode>>
  windowAction(action: 'minimize' | 'toggleMaximize'): Promise<Result<null>>
  onMaximized(fn: (maximized: boolean) => void): Unsubscribe
  closeEditor(): Promise<Result<null>>
  setDraftDirty(dirty: boolean): Promise<Result<null>>
  onSnapshot(fn: (s: Snapshot) => void): Unsubscribe
  onMotion(fn: (m: DockMotion) => void): Unsubscribe
  onToast(fn: (text: string) => void): Unsubscribe
  onEditorMode(fn: (mode: EditorMode) => void): Unsubscribe
  onDropItems(fn: (items: Item[]) => void): Unsubscribe
  onTools(fn: () => void): Unsubscribe
  panel(height: number): Promise<Result<null>>
  reorderTools(input: { from: string; to: string; revision: number }): Promise<Result<null>>
  tool(id: string): Promise<Result<null>>
  media(action: string | { seekMs: number; trackId: string }): Promise<Result<null>>
  widgets(fn: (data: WidgetData) => void): Unsubscribe
  scan(
    root?: string,
    upscale?: boolean,
  ): Promise<Result<{ root: string; tools: Tool[]; icons: Record<string, string> } | null>>
  login(enabled: boolean): Promise<Result<boolean>>
  drop(files: File[]): Promise<Result<Item[]>>
  exportConfig(): Promise<Result<boolean>>
  importPrevious(): Promise<Result<Snapshot>>
  importConfig(): Promise<Result<Snapshot | null>>
  city(name: string, source: WeatherSource): Promise<Result<City[]>>
  icon(path: string, upscale?: boolean, itemId?: string): Promise<Result<string>>
  ready(): void
}
