// P17: temporarily stop the hot zone from summoning the Dock. Manual tray access keeps working.
export function hotzonePause(notify: (text: string) => void, changed: () => void) {
  let until = 0
  let timer: NodeJS.Timeout | undefined
  const clear = () => {
    clearTimeout(timer)
    timer = undefined
  }
  return {
    active: () => until > Date.now(),
    remaining: () => Math.max(0, until - Date.now()),
    pause(ms: number) {
      until = Date.now() + ms
      clear()
      timer = setTimeout(() => {
        until = 0
        notify('热区唤出已恢复')
        changed()
      }, ms)
      notify('热区唤出已暂停 ' + duration(ms) + '，单击托盘仍可显示启动栏')
      changed()
    },
    resume() {
      if (!until) return
      until = 0
      clear()
      notify('热区唤出已恢复')
      changed()
    },
    dispose: clear,
  }
}
export type HotzonePause = ReturnType<typeof hotzonePause>
export function duration(ms: number) {
  return ms % 3600000 === 0 ? ms / 3600000 + ' 小时' : Math.round(ms / 60000) + ' 分钟'
}
