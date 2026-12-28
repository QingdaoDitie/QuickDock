// Pure decision table for closing the editor or quitting the application.
// Window close, tray quit and update install all reduce to these three inputs.
export type QuitState = { saving: boolean; dirty: boolean; authorized: boolean }
export type QuitDecision = 'allow' | 'ask' | 'block-saving'

// Ordered as in the checklist: a write in progress always wins, then an explicit
// one-time authorization, then the dirty flag. Unknown renderer state is handled by the caller.
export function decideQuit(state: QuitState): QuitDecision {
  if (state.saving) return 'block-saving'
  if (state.dirty && !state.authorized) return 'ask'
  return 'allow'
}

// A confirmation to discard edits is only valid for the request that follows it.
export function oneShot<T = boolean>() {
  let armed: T | false = false
  return {
    arm(value?: T) {
      armed = (value === undefined ? true : value) as T
    },
    peek: () => armed !== false,
    take(): T | false {
      const value = armed
      armed = false
      return value
    },
    clear() {
      armed = false
    },
  }
}

// A discard grant covers only the editor instance and draft version confirmed at install click time.
export function grantMatches(
  grant: { instanceId: string; version: number } | undefined,
  state: { instanceId: string; version: number; saving: boolean },
): boolean {
  return (
    !!grant &&
    !!grant.instanceId &&
    !state.saving &&
    grant.instanceId === state.instanceId &&
    grant.version === state.version
  )
}

// Tracks every write that must hold the editor open. Success, failure and early returns release it.
export function writeGate() {
  let count = 0
  async function run<T>(work: () => Promise<T>): Promise<T> {
    count++
    try {
      return await work()
    } finally {
      count--
    }
  }
  return { run, busy: () => count > 0 }
}
