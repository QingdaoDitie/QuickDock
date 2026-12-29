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
  private generation = 0
  constructor(private spawnProcess: typeof spawn = spawn) {}
  private start() {
    const exe = join(
      app?.isPackaged ? process.resourcesPath : join(__dirname, '..'),
      'native',
      'DockMedia.exe',
    )
    const child = this.spawnProcess(exe, [], { windowsHide: true }) as ChildProcessWithoutNullStreams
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
        const pending = this.pending
        if (pending) pending(JSON.parse(line))
      } catch {
        lost()
      }
    })
    return child
  }
  close() {
    this.generation++
    clearTimeout(this.idle)
    this.idle = undefined
    const child = this.child
    this.child = undefined
    this.pending?.({ connected: false, error: true })
    this.pending = undefined
    child?.kill()
  }
  run(action: string) {
    const generation = this.generation
    const task = this.queue.then(
      () =>
        new Promise<Response>((resolve) => {
          if (generation !== this.generation) {
            resolve({ connected: false, error: true })
            return
          }
          clearTimeout(this.idle)
          const child = this.child ?? this.start()
          const finish = (result: Response) => {
            if (this.pending !== finish) return
            clearTimeout(timeout)
            this.pending = undefined
            if (generation === this.generation && this.child === child)
              this.idle = setTimeout(() => this.close(), 18000)
            resolve(result)
          }
          const timeout = setTimeout(() => {
            if (this.pending === finish) this.close()
          }, 4500)
          this.pending = finish
          try {
            child.stdin.write(action + '\n')
          } catch {
            finish({ connected: false, error: true })
          }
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
