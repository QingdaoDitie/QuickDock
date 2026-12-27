import { validatePrefs } from '../../shared/prefs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { open, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { decode, encode, Unsupported } from './codec'
import { errorText, fail, ok, validateDraft } from '../../shared/model'
import type { Snapshot, Result } from '../../shared/contracts'

async function read(path: string) {
  try {
    return await readFile(path, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
async function replace(path: string, text: string) {
  const temp = path + '.' + randomUUID() + '.tmp'
  const file = await open(temp, 'wx')
  try {
    try {
      await file.writeFile(text)
      await file.sync()
    } finally {
      await file.close()
    }
    if ((await read(temp)) !== text) throw Error('临时文件校验失败')
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}
export class ConfigStore {
  private readonly path: string
  private data: Snapshot = { revision: 0, items: [], checks: {} }
  private locked = false
  private last?: string
  private queue = Promise.resolve()
  constructor(
    readonly directory: string,
    private legacy?: string,
  ) {
    this.path = join(directory, 'config.json')
  }
  current() {
    return structuredClone(this.data)
  }
  async load() {
    try {
      await mkdir(this.directory, { recursive: true })
      const local = await read(this.path)
      const backup = local === undefined ? await read(this.path + '.bak') : undefined
      const importing = local === undefined && backup === undefined && !!this.legacy
      const source = importing ? this.legacy! : this.path
      const primary = importing ? await read(source) : local
      let recovered = false
      let parsed: ReturnType<typeof decode> | undefined
      if (primary !== undefined) {
        try {
          parsed = decode(primary)
        } catch (e) {
          if (e instanceof Unsupported) throw e
        }
      }
      if (!parsed) {
        const bak = backup ?? (await read(source + '.bak'))
        if (bak === undefined && primary === undefined) return this.current()
        if (bak === undefined) throw Error('主配置损坏且无备份')
        parsed = decode(bak)
        recovered = true
      }
      this.data.items = parsed.items
      this.data.prefs = parsed.prefs
      this.last = local
      if (importing || recovered || parsed.repaired) {
        if (local !== undefined) await replace(this.path + '.preserved-' + randomUUID(), local)
        const text = encode(parsed.items, parsed.prefs)
        await replace(this.path, text)
        this.last = text
        this.data.warning = [
          importing ? '已从原版导入配置' : '',
          recovered ? '已从备份恢复' : '',
          parsed.repaired ? '已补全入口 ID' : '',
        ]
          .filter(Boolean)
          .join('，')
      }
    } catch (e) {
      this.locked = true
      this.data.warning = '已保护原配置，暂不可保存。' + errorText(e)
    }
    return this.current()
  }
  save(input: { revision: number; items: unknown; prefs?: unknown }) {
    const next = this.queue.then(() => this.commit(input))
    this.queue = next.then(
      () => {},
      () => {},
    )
    return next
  }
  private async commit(input: {
    revision: number
    items: unknown
    prefs?: unknown
  }): Promise<Result<Snapshot>> {
    if (this.locked) return fail('IO', this.data.warning!)
    if (input.revision !== this.data.revision) return fail('CONFLICT', '数据已更新，请重新加载')
    let items, prefs
    try {
      items = validateDraft(input.items)
      prefs = input.prefs ? validatePrefs(input.prefs) : this.data.prefs
    } catch (e) {
      return fail('INVALID', errorText(e))
    }
    try {
      const previous = await read(this.path)
      if (previous !== this.last) return fail('CONFLICT', '磁盘配置已变化，请重启后再编辑')
      if (previous !== undefined) {
        decode(previous)
        await replace(this.path + '.bak', previous)
      }
      const text = encode(items, prefs)
      await replace(this.path, text)
      this.last = text
      this.data = { items, prefs, revision: this.data.revision + 1, checks: {} }
      return ok(this.current())
    } catch (e) {
      return fail('IO', '保存失败：' + errorText(e))
    }
  }
}
