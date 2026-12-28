import { openDatabase, readDatabase, writeDatabase } from './database'
import { defaults, validatePrefs } from '../../shared/prefs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { constants } from 'node:fs'
import { copyFile, open, mkdir, stat, readFile, rename, rm } from 'node:fs/promises'
import { decode, encode, Unsupported } from './codec'
import { errorText, fail, ok, validateDraft } from '../../shared/model'
import type { Snapshot, Result } from '../../shared/contracts'

export type WriteStage = 'backup' | 'write' | 'commit'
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
  locked = false
  private readonly backup: string
  private queue = Promise.resolve()
  // Test seam for fault injection at the boundaries of a commit. Production code never passes it.
  constructor(
    readonly directory: string,
    private readonly probe?: (stage: WriteStage) => void | Promise<void>,
  ) {
    this.path = join(directory, 'quickdock.sqlite')
    this.backup = join(directory, 'quickdock.backup.json')
  }
  current() {
    return structuredClone(this.data)
  }
  private async migrate(): Promise<Snapshot> {
    const path = join(this.directory, 'config.json')
    // The database is gone: the newest backup wins, then the pre-migration JSON.
    // Only ENOENT means missing; a read failure must not look like a first run.
    const backupText = await read(this.backup)
    let recovery: ReturnType<typeof decode> | undefined,
      backupBroken = false
    if (backupText !== undefined) {
      try {
        recovery = decode(backupText)
      } catch (e) {
        if (e instanceof Unsupported) throw e
        backupBroken = true
      }
    }
    if (recovery)
      return {
        revision: 0,
        items: recovery.items,
        prefs: recovery.prefs,
        checks: {},
        warning: '数据库缺失，已从最近的备份恢复',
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
      if (text === undefined && backup === undefined && backupText === undefined)
        return { revision: 0, items: [], checks: {} }
      if (backup !== undefined) {
        try {
          config = decode(backup)
          recovered = true
        } catch (e) {
          if (e instanceof Unsupported) throw e
        }
      }
      if (!config)
        throw Error(
          (backupBroken ? '自动备份已损坏，且没有可用的旧配置。' : '') +
            '数据库、备份和旧配置均无法读取。原文件已保留，请从“导入配置”选择有效的 JSON 文件，或恢复整个配置目录的副本',
        )
    }
    return {
      revision: 0,
      items: config.items,
      prefs: config.prefs,
      checks: {},
      warning:
        (recovered ? '已从备份恢复并迁移到 SQLite' : '已迁移到 SQLite，原配置已保留') +
        (backupBroken ? '。自动备份文件无法读取，已保留原件' : ''),
    }
  }
  // Keep a pristine copy before the first schema upgrade so an older build can be restored.
  private async preserveV1() {
    const copy = this.path + '.v1.bak'
    if (!(await stat(copy).catch(() => null))) await copyFile(this.path, copy)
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
      const first = openDatabase(this.path, !exists)
      let db = first.db,
        closed = false
      try {
        if (!first.fresh && first.version === 1) {
          db.close()
          closed = true
          await this.preserveV1()
          db = openDatabase(this.path, false, true).db
          closed = false
        }
        const fresh = first.fresh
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
        // Closing without COMMIT rolls back failed or conflicting updates.
        if (!closed) db.close()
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
    // Name the failing stage so the user can tell a locked database from a full disk.
    let stage = '读取磁盘配置'
    try {
      const { db } = openDatabase(this.path)
      try {
        const previous = readDatabase(db)
        const text = encode(previous.items, previous.prefs)
        if (previous.revision !== input.revision || text !== encode(this.data.items, this.data.prefs))
          return fail('CONFLICT', '磁盘配置已变化，请重启后再编辑')
        stage = '备份上一版'
        // Migration may have finished in a previous session. Check what we are about to replace.
        const existing = await read(this.backup)
        let damaged = false
        if (existing !== undefined) {
          try {
            decode(existing)
          } catch (error) {
            if (error instanceof Unsupported) throw error
            damaged = true
          }
        }
        if (damaged) {
          // Keep the damaged backup bytes under a fresh name before replacing it.
          for (let n = 0; ; n++) {
            const copy = join(
              this.directory,
              n ? `quickdock.backup.corrupt-${n}.json` : 'quickdock.backup.corrupt.json',
            )
            try {
              await copyFile(this.backup, copy, constants.COPYFILE_EXCL)
              break
            } catch (e) {
              if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
            }
          }
        }
        await replace(this.backup, text)
        await this.probe?.('backup')
        stage = '写入数据库'
        const updated = { items, prefs, revision: previous.revision + 1, checks: {} }
        writeDatabase(db, updated)
        await this.probe?.('write')
        stage = '提交事务'
        db.exec('COMMIT')
        await this.probe?.('commit')
        this.data = updated
        return ok(this.current())
      } finally {
        // Closing without COMMIT rolls back failed or conflicting updates.
        db.close()
      }
    } catch (e) {
      return fail('IO', stage + '失败：' + errorText(e))
    }
  }
}
