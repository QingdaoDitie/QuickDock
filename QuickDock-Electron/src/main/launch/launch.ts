import { clipboard, dialog, shell } from 'electron'
import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { delimiter, extname, isAbsolute, join, resolve } from 'node:path'
import type { Check, Item } from '../../shared/contracts'
import { errorText, fail, ok, webUrl } from '../../shared/model'
import { trackDialog } from '../dock/dialogs'

export function expandEnv(s: string) {
  return s.replace(/%([^%]+)%/g, (_, key: string) => {
    const v = process.env[key]
    if (!v) throw Error('环境变量不存在：' + key)
    return v
  })
}
async function resolveTarget(item: Item) {
  if (!item.target) throw Error('请填写目标')
  if (item.type === 'Url') {
    if (!webUrl(item.target)) throw Error('需要 http 或 https 网址')
    return { path: item.target, cwd: undefined }
  }
  const cwd = item.type === 'Folder' ? undefined : expandEnv(item.workingDirectory) || undefined
  if (cwd && (!isAbsolute(cwd) || !(await stat(cwd).catch(() => null))?.isDirectory()))
    throw Error('工作目录不可用')
  const target = expandEnv(item.target)
  const folder = item.type === 'Folder'
  let path = target
  if (!isAbsolute(target)) {
    if (folder || /[\\/]/.test(target)) {
      if (!cwd) throw Error('相对路径需要工作目录')
      path = resolve(cwd, target)
    } else {
      const dirs = (process.env.PATH || '').split(delimiter).filter((x) => isAbsolute(x))
      if (process.env.SystemRoot) dirs.unshift(join(process.env.SystemRoot, 'System32'))
      const exts =
        extname(target) || process.platform !== 'win32'
          ? ['']
          : (process.env.PATHEXT || '.EXE;.COM').split(';')
      let found = false
      outer: for (const dir of dirs)
        for (const ext of exts) {
          const candidate = join(dir, target + ext)
          if ((await stat(candidate).catch(() => null))?.isFile()) {
            path = candidate
            found = true
            break outer
          }
        }
      if (!found) throw Error('找不到程序：' + target)
    }
  }
  const info = await stat(path).catch(() => null)
  if (folder ? !info?.isDirectory() : !info?.isFile()) throw Error('找不到目标：' + path)
  if (!folder && process.platform === 'win32' && !/\.(exe|com)$/i.test(path)) {
    if (!/\.lnk$/i.test(path) || item.arguments || cwd)
      throw Error('请选择 EXE、COM 或无附加参数和工作目录的快捷方式')
  }
  return { path, cwd }
}

type Target = Awaited<ReturnType<typeof resolveTarget>>
const pending = new Map<string, Promise<Target>>()
const cache = new Map<string, { expires: number; check: Check }>()
const keyOf = (i: Item) => JSON.stringify([i.type, i.target, i.arguments, i.workingDirectory])
class Slow extends Error {}
async function bounded(item: Item, priority = false) {
  const key = keyOf(item)
  let work = pending.get(key)
  if (!work) {
    if (pending.size >= (priority ? 4 : 3)) throw new Slow('目标检查繁忙，请稍后重试')
    work = resolveTarget(item).finally(() => pending.delete(key))
    pending.set(key, work)
  }
  return withTimeout(work)
}
async function withTimeout<T>(work: Promise<T>) {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Slow('目标检查超时')), 1500)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
export async function check(item: Item): Promise<Check> {
  const key = keyOf(item),
    recent = cache.get(key)
  if (recent && recent.expires > Date.now()) return recent.check
  let result: Check
  try {
    const { path } = await bounded(item)
    if (process.platform === 'win32' && item.type === 'App' && /\.lnk$/i.test(path)) {
      // Only flag confirmed missing local files. Shell namespace links may have no file target.
      let target = ''
      try {
        target = expandEnv(shell.readShortcutLink(path).target)
      } catch {
        // Windows can still open special links that Electron cannot decode.
      }
      if (/^[a-z]:[\\/]/i.test(target)) {
        await withTimeout(stat(target)).catch((e: NodeJS.ErrnoException) => {
          if (e instanceof Slow) throw e
          if (e.code === 'ENOENT' || e.code === 'ENOTDIR') throw Error('找不到目标：' + target)
        })
      }
    }
    result = { state: 'ok', message: '目标有效' }
  } catch (e) {
    result = { state: e instanceof Slow ? 'unknown' : 'missing', message: errorText(e) }
  }
  if (cache.size >= 100) cache.clear()
  if (result.state !== 'unknown') cache.set(key, { check: result, expires: Date.now() + 30000 })
  return result
}
export async function launch(item: Item) {
  try {
    cache.delete(keyOf(item))
    const { path, cwd } = await bounded(item, true)
    let args = item.arguments,
      url = path
    if (item.append && (item.type === 'App' || item.type === 'Url')) {
      if (
        item.type === 'App' &&
        (/\b(cmd|pwsh|powershell|wscript|cscript|mshta|bash|sh|python|node)(\.exe)?$/i.test(path) ||
          item.admin)
      )
        throw Error('请不要把剪贴板直接传给解释器或管理员程序')
      const text = await clipboard.readText()
      if (text) {
        if (text.length > 4096 || /[\r\n\0]/.test(text))
          throw Error('仅支持最多 4096 字的单行剪贴板文本')
        const target = item.type === 'Url' ? new URL(url).host : path
        const answer = await trackDialog(
          dialog.showMessageBox({
            type: 'question',
            buttons: ['取消', '允许一次'],
            defaultId: 0,
            cancelId: 0,
            message: '将剪贴板文本传给 ' + target + '？',
            detail: text.slice(0, 120),
          }),
        )
        if (answer.response !== 1) return fail('DENIED', '已取消')
        if (item.type === 'Url') {
          const u = new URL(url)
          u.searchParams.append('q', text)
          url = u.href
        } else args += ' "' + text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"'
      }
    }
    if (item.type === 'Url') await shell.openExternal(url)
    else if (item.type === 'Folder' || /\.lnk$/i.test(path)) {
      const message = await shell.openPath(path)
      if (message) throw Error(message)
    } else if (process.platform === 'win32' && item.type === 'App' && (item.admin || !item.append)) {
      // Let Windows honor the executable manifest, including requireAdministrator.
      // Only explicitly elevated entries use runas. Clipboard input stays on the direct spawn path.
      const koffi: typeof import('koffi') = require('koffi')
      const execute = koffi
        .load('shell32.dll')
        .func(
          'intptr_t __stdcall ShellExecuteW(void *, const char16_t *, const char16_t *, const char16_t *, const char16_t *, int)',
        )
      const result = await new Promise<number>((resolve, reject) =>
        execute.async(
          null,
          item.admin ? 'runas' : 'open',
          path,
          args || null,
          cwd || null,
          1,
          (err: Error | null, n: number) => (err ? reject(err) : resolve(n)),
        ),
      )
      if (result === 5) throw Error('未获得启动权限。请检查 Windows 授权提示或访问权限')
      if (result === 2 || result === 3) throw Error('程序或工作目录不存在')
      if (result === 11) throw Error('程序格式无效或与当前系统不兼容')
      if (result <= 32) throw Error('Windows 无法打开该程序（错误码 ' + result + '）')
    } else {
      // Windows accepts the original command line verbatim after a quoted executable.
      if (process.platform !== 'win32' && item.arguments) throw Error('当前平台暂不支持 Windows 参数')
      await new Promise<void>((done, reject) => {
        const win = process.platform === 'win32'
        const child = spawn(path, args ? [args] : [], {
          cwd,
          argv0: win ? '"' + path + '"' : path,
          windowsVerbatimArguments: win,
          shell: false,
          detached: true,
          stdio: 'ignore',
        })
        child.once('error', reject)
        child.once('spawn', () => {
          child.unref()
          done()
        })
      })
    }
    return ok(null)
  } catch (e) {
    return fail('LAUNCH', (item.name ? item.name + ' ' : '') + '启动失败：' + errorText(e))
  }
}
