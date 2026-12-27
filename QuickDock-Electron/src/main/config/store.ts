import { openDatabase, readDatabase, writeDatabase } from './database'
import { defaults, validatePrefs } from '../../shared/prefs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { open, mkdir, stat, readFile, rename, rm } from 'node:fs/promises'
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
  private readonly backup: string
  private queue = Promise.resolve()
  constructor(readonly directory: string) {
    this.path = join(directory, 'quickdock.sqlite')
    this.backup = join(directory, 'quickdock.backup.json')
  }
  current() {
    return structuredClone(this.data)
  }
  private async migrate(): Promise<Snapshot> {
    const path = join(this.directory, 'config.json')
    const recovery = await read(this.backup)
    if (recovery !== undefined) {
      const { items, prefs } = decode(recovery)
      return { revision: 0, items, prefs, checks: {}, warning: '数据库缺失，已从最近的备份恢复' }
    }
    const text = await read(path)
    let config: ReturnType<typeof decode> | undefined
    let recovered = false
    if (text !== undefined) {
      try {
        config = decode(text)
      } catch (e) {
        if (e instanceof Unsupported) throw e
      }
    }
    if (!config) {
      const backup = await read(path + '.bak')
      if (text === undefined && backup === undefined) return { revision: 0, items: [], checks: {} }
      if (backup === undefined) throw Error('主配置损坏且无备份')
      config = decode(backup)
      recovered = true
    }
    return {
      revision: 0,
      items: config.items,
      prefs: config.prefs,
      checks: {},
      warning: recovered ? '已从备份恢复并迁移到 SQLite' : '已迁移到 SQLite，原配置已保留',
    }
  }

  async load(prepare?: (s: Snapshot) => Snapshot) {
    try {
      await mkdir(this.directory, { recursive: true })
      const exists = await stat(this.path).then(
        (info) => info.size > 0,
        (e: NodeJS.ErrnoException) => {
          if (e.code === 'ENOENT') return false
          throw e
        },
      )
      const initial = exists ? undefined : await this.migrate()
      const { db, fresh } = openDatabase(this.path, !exists)
      try {
        if (fresh && initial) {
          if (!initial.prefs) prepare?.(initial)
          initial.prefs = validatePrefs(initial.prefs ?? defaults)
          writeDatabase(db, initial)
        }
        const saved = readDatabase(db)
        db.exec('COMMIT')
        this.data = saved
        if (fresh && initial?.warning) this.data.warning = initial.warning
        this.locked = false
      } finally {
        db.close()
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
      const { db } = openDatabase(this.path)
      try {
        const previous = readDatabase(db)
        const text = encode(previous.items, previous.prefs)
        if (previous.revision !== input.revision || text !== encode(this.data.items, this.data.prefs))
          return fail('CONFLICT', '磁盘配置已变化，请重启后再编辑')
        await replace(this.backup, text)
        const updated = { items, prefs, revision: previous.revision + 1, checks: {} }
        writeDatabase(db, updated)
        db.exec('COMMIT')
        this.data = updated
        return ok(this.current())
      } finally {
        // Closing without COMMIT rolls back failed or conflicting updates.
        db.close()
      }
    } catch (e) {
      return fail('IO', '保存失败：' + errorText(e))
    }
  }
}
