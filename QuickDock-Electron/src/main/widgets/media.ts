import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { basename, join } from 'node:path'
import { stat } from 'node:fs/promises'
import type { Prefs, WidgetData } from '../../shared/contracts'
import { launch } from '../launch/launch'

type Response = NonNullable<WidgetData['media']> & { gpu?: number | null; accepted?: boolean }
export class MediaBridge {
  private child?: ChildProcessWithoutNullStreams
  private idle?: NodeJS.Timeout
  private queue = Promise.resolve()
  private pending?: (r: Response) => void
  private start() {
    const exe = join(
      app.isPackaged ? process.resourcesPath : join(__dirname, '..'),
      'native',
      'DockMedia.exe',
    )
    const child = spawn(exe, [], { windowsHide: true })
    this.child = child
    const lost = () => {
      if (this.child === child) this.close()
    }
    child.on('error', lost)
    child.stdin.on('error', lost)
    child.once('exit', lost)
    child.stderr.resume()
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (this.child !== child) return
      try {
        this.pending?.(JSON.parse(line))
      } catch {
        lost()
      }
    })
    return child
  }
  close() {
    clearTimeout(this.idle)
    this.child?.kill()
    this.child = undefined
    this.pending?.({ connected: false, error: true })
  }
  run(action: string) {
    const task = this.queue.then(
      () =>
        new Promise<Response>((resolve) => {
          clearTimeout(this.idle)
          const child = this.child ?? this.start()
          const timeout = setTimeout(() => this.close(), 4500)
          this.pending = (result) => {
            clearTimeout(timeout)
            this.pending = undefined
            this.idle = setTimeout(() => this.close(), 18000)
            resolve(result)
          }
          child.stdin.write(action + '\n')
        }),
    )
    this.queue = task.then(
      () => {},
      () => {},
    )
    return task
  }
}

// '' means the path is usable. Only the user's explicit choice is checked, never searched.
export async function playerProblem(path: string) {
  if (!path) return ''
  if (!/^[a-z]:[\\/][^\0]+\.exe$/i.test(path)) return '播放器路径需要是 exe 文件的完整路径'
  return (await stat(path).catch(() => null))?.isFile() ? '' : '找不到该文件'
}
export async function openMusic(prefs: Prefs) {
  const custom = prefs.playerPath
  const candidates = [
    ...(custom ? [custom] : []),
    ...['C', 'D', 'E'].map((drive) => drive + ':\\QQMusic\\QQMusic.exe'),
    ...['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].map((k) =>
      join(process.env[k] || '', 'Tencent', 'QQMusic', 'QQMusic.exe'),
    ),
  ]
  for (const target of candidates)
    if ((await stat(target).catch(() => null))?.isFile()) {
      return launch({
        id: 'player',
        name: target === custom ? basename(target, '.exe') : 'QQ 音乐',
        type: 'App',
        target,
        workingDirectory: '',
        arguments: '',
      })
    }
  throw Error(
    custom
      ? '自定义播放器路径不可用，请在设置中检查或清除'
      : '未找到 QQ 音乐，请在设置中指定默认播放器或手动启动',
  )
}
