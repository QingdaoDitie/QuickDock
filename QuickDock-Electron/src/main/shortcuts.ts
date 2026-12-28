import { globalShortcut } from 'electron'
import { errorText } from '../shared/model'

export type Binding = { id: string; label: string; accelerator: string; action: () => void }
export type ShortcutFailure = { id: string; label: string; accelerator: string; reason: string }
const noop = () => {}

// Owns every global shortcut of the application so that conflicts between our own
// bindings are detected before Windows is asked, and failures keep the previous binding.
export function shortcutManager() {
  const live = new Map<string, Binding>()
  function owned(accelerator: string, exceptId?: string) {
    for (const b of live.values()) if (b.accelerator === accelerator && b.id !== exceptId) return b
  }
  function install(binding: Binding): ShortcutFailure | undefined {
    const { id, label, accelerator } = binding
    try {
      if (globalShortcut.register(accelerator, binding.action)) {
        live.set(accelerator, binding)
        return
      }
      return { id, label, accelerator, reason: '已被其他程序占用' }
    } catch (e) {
      return { id, label, accelerator, reason: '快捷键无效：' + errorText(e) }
    }
  }
  return {
    // Availability for a candidate combo: our own live bindings (except the owner's) block it,
    // otherwise a momentary registration tells whether another application holds it.
    probe(accelerator: string, ownerId?: string) {
      // A combo already held by the probing owner itself is available to it; re-registering it with Windows would fail.
      for (const b of live.values()) if (b.id === ownerId && b.accelerator === accelerator) return { available: true, reason: '' }
      const mine = owned(accelerator, ownerId)
      if (mine) return { available: false, reason: '与“' + mine.label + '”的快捷键冲突' }
      let free = false
      try {
        free = globalShortcut.register(accelerator, noop)
        if (free) globalShortcut.unregister(accelerator)
      } catch (e) {
        return { available: false, reason: '快捷键无效：' + errorText(e) }
      }
      return free
        ? { available: true, reason: '' }
        : { available: false, reason: '已被其他程序占用' }
    },
    // Replaces all bindings. Earlier entries win when two request the same combo.
    apply(list: Binding[]): ShortcutFailure[] {
      globalShortcut.unregisterAll()
      live.clear()
      const failures: ShortcutFailure[] = []
      const claimed = new Map<string, string>()
      for (const { action, id, label, accelerator } of list) {
        if (!accelerator) continue
        const other = claimed.get(accelerator)
        if (other) {
          failures.push({ id, label, accelerator, reason: '与“' + other + '”的快捷键冲突' })
          continue
        }
        claimed.set(accelerator, label)
        const failure = install({ id, label, accelerator, action })
        if (failure) failures.push(failure)
      }
      return failures
    },
    // Restores the binding that worked before a failed change.
    fallback(binding: Binding) {
      if (!binding.accelerator || owned(binding.accelerator, binding.id)) return false
      return !install(binding)
    },
    registered: () => [...live.values()].map(({ id, label, accelerator }) => ({ id, label, accelerator })),
    dispose() {
      globalShortcut.unregisterAll()
      live.clear()
    },
  }
}
export type Shortcuts = ReturnType<typeof shortcutManager>
