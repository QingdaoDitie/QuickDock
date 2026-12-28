import { appendFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

export type Category =
  | 'startup'
  | 'window'
  | 'renderer'
  | 'save'
  | 'update'
  | 'launch'
  | 'widget'
  | 'shortcut'
  | 'ipc'
export type Role = 'main' | 'dock' | 'editor' | 'toast'
export type Detail = Record<string, string | number | boolean | undefined>
export type Entry = {
  time: string
  version: string
  category: Category
  role: Role
  event: string
  detail?: Detail
  ms?: number
  result?: string
}
export type Options = {
  version: string
  file?: string
  maxBytes?: number
  keep?: number
  memory?: number
  now?: () => number
}

// Event identifiers are the only free text that is ever recorded. Their wording lives here,
// so user content cannot reach a log through a message; dynamic data goes through `detail`.
const wording: Record<string, string> = {
  'startup.failed': '启动失败',
  'config.recovered': '配置已从备份或旧格式恢复',
  'startup.ready': '启动完成',
  'window.created': '窗口已创建',
  'window.load-failed': '窗口加载失败',
  'renderer.gone': '渲染进程已退出',
  'save.rejected': '保存被拒绝',
  'save.failed': '保存失败',
  'save.done': '保存完成',
  'quit.blocked': '退出被阻止',
  'quit.cancelled': '已取消退出',
  'update.error': '更新出错',
  'update.installed': '已请求安装更新',
  'launch.rejected': '启动被拒绝',
  'launch.failed': '启动失败',
  'shortcut.failed': '快捷键不可用',
  'ipc.denied': '调用来源无效',
  'ipc.invalid': '输入无效',
  'widget.error': '组件出错',
  'widget.retry': '组件重试',
}
// Detail keys that never reach a log regardless of their value.
const denied = new Set([
  'target',
  'path',
  'arguments',
  'args',
  'command',
  'cmd',
  'clipboard',
  'text',
  'account',
  'user',
  'username',
  'token',
  'key',
  'city',
  'location',
  'title',
  'artist',
  'track',
  'icon',
  'lyric',
  'password',
  'secret',
])

// Removes anything that could identify a user's files, accounts or network.
export function redact(text: string) {
  return text
    .replace(/https?:\/\/\S+/gi, '<网址>')
    .replace(/[a-z]:[\\/][^\s"'<>|]*/gi, '<路径>')
    .replace(/\\\\[^\s"'<>|]+/g, '<路径>')
    .replace(/[\\/]Users[\\/][^\s"'<>|]*/gi, '<路径>')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<邮箱>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<IP>')
}
const clean = (text: string) => redact(text).slice(0, 200)
const identifier = (value: unknown, fallback: string) =>
  typeof value === 'string' && /^[a-z][\w.-]{0,48}$/.test(value) ? value : fallback
export const describeEvent = (event: string) => wording[event] ?? event

// Minimal diagnostics: a bounded in-memory ring buffer plus an optional rotating file.
// Recording never throws and a failing log file only disables file logging for the session.
export function createDiagnostics(options: Options) {
  const memory = options.memory ?? 200,
    maxBytes = options.maxBytes ?? 1048576,
    keep = options.keep ?? 3,
    now = options.now ?? Date.now
  const file = options.file
  const entries: Entry[] = []
  let queue = Promise.resolve()
  let fileError: string | undefined
  async function rotate() {
    const target = file!
    await rm(`${target}.${keep - 1}`, { force: true })
    for (let i = keep - 2; i >= 1; i--)
      await rename(`${target}.${i}`, `${target}.${i + 1}`).catch(() => {})
    await rename(target, `${target}.1`)
  }
  async function append(entry: Entry) {
    const line = JSON.stringify(entry) + '\n'
    try {
      await mkdir(dirname(file!), { recursive: true })
      const size = await stat(file!).then(
        (s) => s.size,
        () => 0,
      )
      if (size > 0 && size + Buffer.byteLength(line) > maxBytes) await rotate()
      await appendFile(file!, line)
    } catch (e) {
      fileError = (e as NodeJS.ErrnoException).code ?? 'IO'
    }
  }
  return {
    get fileError() {
      return fileError
    },
    record(
      category: Category,
      event: string,
      extra: { role?: Role; detail?: Detail; ms?: number; result?: string } = {},
    ): Entry {
      const detail: Detail = {}
      for (const [k, v] of Object.entries(extra.detail ?? {}))
        detail[k] = denied.has(k.toLowerCase()) ? '<已省略>' : typeof v === 'string' ? clean(v) : v
      const entry: Entry = {
        time: new Date(now()).toISOString(),
        version: options.version,
        category,
        role: extra.role ?? 'main',
        event: identifier(event, 'invalid.event'),
        ...(Object.keys(detail).length ? { detail } : {}),
        ...(typeof extra.ms === 'number' && Number.isFinite(extra.ms) ? { ms: Math.round(extra.ms) } : {}),
        ...(extra.result ? { result: identifier(extra.result, 'invalid') } : {}),
      }
      entries.push(entry)
      if (entries.length > memory) entries.splice(0, entries.length - memory)
      if (file && !fileError) queue = queue.then(() => append(entry)).catch(() => {})
      return entry
    },
    entries(category?: Category) {
      return entries.filter((e) => !category || e.category === category)
    },
    // Human-readable lines built from the local wording table, never from recorded text.
    preview(category?: Category) {
      return this.entries(category)
        .map((e) =>
          [
            e.time,
            e.category,
            e.role,
            describeEvent(e.event),
            e.ms !== undefined ? e.ms + ' ms' : '',
            e.result,
            ...Object.entries(e.detail ?? {}).map(([k, v]) => k + '=' + v),
          ]
            .filter(Boolean)
            .join(' '),
        )
        .join('\n')
    },
    export(category?: Category) {
      return redact(
        JSON.stringify(
          {
            version: options.version,
            generatedAt: new Date(now()).toISOString(),
            category: category ?? 'all',
            entries: entries.filter((e) => !category || e.category === category),
          },
          null,
          2,
        ),
      )
    },
    async clear() {
      await this.dispose()
      entries.length = 0
      if (file)
        for (let i = 0; i < keep; i++)
          await rm(i ? `${file}.${i}` : file, { force: true }).catch(() => {})
    },
    async dispose() {
      await queue
    },
  }
}
export type Diagnostics = ReturnType<typeof createDiagnostics>
