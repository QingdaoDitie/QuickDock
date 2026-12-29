// Modal native dialogs (open/save/message boxes) do not block Electron's main loop
// when shown asynchronously, so the hot-zone timer must guard against them explicitly.
let openCount = 0

export function nativeDialogOpen() {
  return openCount > 0
}

export function trackDialog<T>(task: Promise<T>): Promise<T> {
  openCount++
  return Promise.resolve(task).finally(() => {
    openCount--
  })
}
