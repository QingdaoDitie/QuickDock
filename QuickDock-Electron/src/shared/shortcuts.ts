// Global shortcuts are stored in Electron's canonical form and shown with Windows-friendly names.
// Every binding needs Ctrl, Alt or Win so that it never swallows ordinary typing.
const order = ['CommandOrControl', 'Alt', 'Shift', 'Super'] as const
type Modifier = (typeof order)[number]
const modifiers: Record<string, Modifier> = {
  ctrl: 'CommandOrControl',
  control: 'CommandOrControl',
  cmd: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  commandorcontrol: 'CommandOrControl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  win: 'Super',
  super: 'Super',
  meta: 'Super',
}
const keys = new Set(
  [
    ...'abcdefghijklmnopqrstuvwxyz',
    ...'0123456789',
    ...Array.from({ length: 24 }, (_, i) => 'f' + (i + 1)),
    '` - = [ ] \\ ; , . /'.split(' '),
  ].flat(),
)
keys.add("'")
for (const key of [
  'plus',
  'space',
  'tab',
  'up',
  'down',
  'left',
  'right',
  'home',
  'end',
  'pageup',
  'pagedown',
  'insert',
  'delete',
])
  keys.add(key)

// Returns the reason a combo cannot be used, or '' when it is valid. '' itself means unbound.
export function acceleratorProblem(input: unknown): string {
  if (typeof input !== 'string') return '快捷键格式无效'
  if (input.includes('\0') || input.length > 64) return '快捷键过长'
  if (!input.trim()) return ''
  const parts = input.split('+').map((s) => s.trim().toLowerCase())
  if (parts.length < 2 || parts.length > 5) return '需要至少一个修饰键和一个按键'
  const key = parts.pop()!
  if (!keys.has(key)) return '不支持该按键'
  const mods = new Set<Modifier>()
  for (const part of parts) {
    const mod = modifiers[part]
    if (!mod) return '修饰键无效：' + part
    mods.add(mod)
  }
  if (!mods.has('CommandOrControl') && !mods.has('Alt') && !mods.has('Super'))
    return '需要包含 Ctrl、Alt 或 Win'
  return ''
}
export function normalizeAccelerator(input: unknown): string {
  if (acceleratorProblem(input) || typeof input !== 'string' || !input.trim()) return ''
  const parts = input.toLowerCase().split('+').map((s) => s.trim())
  const key = parts.pop()!
  return [
    ...order.filter((m) => parts.some((p) => modifiers[p] === m)),
    key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1),
  ].join('+')
}
const names: Record<string, string> = { CommandOrControl: 'Ctrl', Super: 'Win', Plus: '+' }
export function formatAccelerator(canonical: string): string {
  if (!canonical) return '未设置'
  return canonical.split('+').map((t) => names[t] ?? t).join('+')
}

export type ShortcutOwner = { id: string; label: string; shortcut: string }
// Earlier owners win. Reserved bindings such as the Dock hotkey are always checked first.
export function shortcutConflicts(owners: ShortcutOwner[], reserved: ShortcutOwner[] = []) {
  const taken = new Map<string, string>()
  for (const r of reserved) if (r.shortcut) taken.set(r.shortcut, r.label)
  const problems: Record<string, string> = {}
  for (const o of owners) {
    if (!o.shortcut) continue
    const other = taken.get(o.shortcut)
    if (other) problems[o.id] = '与“' + other + '”的快捷键冲突'
    else taken.set(o.shortcut, o.label)
  }
  return problems
}
