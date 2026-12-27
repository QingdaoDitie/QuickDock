// The foreground thread sets GUI_INMOVESIZE during window snapping and resizing.
export function dragButtonFactory() {
  if (process.platform !== 'win32') return () => false
  try {
    const koffi: typeof import('koffi') = require('koffi')
    const user = koffi.load('user32.dll')
    const key = user.func('short __stdcall GetAsyncKeyState(int key)')
    const gui = user.func('int __stdcall GetGUIThreadInfo(uint32_t thread, _Inout_ void *info)')
    const info = Buffer.alloc(process.arch === 'ia32' ? 48 : 72)
    info.writeUInt32LE(info.length)
    return () => {
      if (!(key(1) & 0x8000)) return false
      if (gui(0, info) && info.readUInt32LE(4) & 2) return 'moving' as const
      return true
    }
  } catch (e) {
    console.warn(e)
    return () => false
  }
}
export function readInputFactory() {
  if (process.platform !== 'win32') return undefined
  try {
    const koffi: typeof import('koffi') = require('koffi')

    const query = koffi
      .load('shell32.dll')
      .func('int __stdcall SHQueryUserNotificationState(_Out_ int *state)')
    return () => {
      const state = [0]
      if (query(state) !== 0) throw Error('无法读取通知状态')
      return state[0] >= 1 && state[0] <= 4
    }
  } catch (e) {
    console.error(e)
    return undefined
  }
}
