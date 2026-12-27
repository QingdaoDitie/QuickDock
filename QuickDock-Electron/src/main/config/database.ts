import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { Snapshot } from '../../shared/contracts'
import { validateDraft } from '../../shared/model'
import { defaults, validatePrefs } from '../../shared/prefs'
import { Unsupported } from './codec'

const applicationId = 0x51444f43
export function verifyVersion(db: DatabaseSync) {
  if (
    db.prepare('PRAGMA user_version').get()!.user_version !== 1 ||
    db.prepare('PRAGMA application_id').get()!.application_id !== applicationId
  )
    throw new Unsupported('数据库版本或格式不受支持，已禁止覆盖')
}
export function openDatabase(path: string, create = false) {
  if (!create && !existsSync(path)) throw Error('数据库已移除，请重启后再编辑')
  const db = new DatabaseSync(path, { enableDoubleQuotedStringLiterals: false })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=500; BEGIN IMMEDIATE')
    const version = db.prepare('PRAGMA user_version').get()!.user_version
    if (version === 0 && create && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      db.exec(`
        PRAGMA application_id = ${applicationId};
        PRAGMA user_version = 1;
        CREATE TABLE metadata (
          id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL CHECK(revision>=0)
        ) STRICT;
        CREATE TABLE entries (
          id TEXT PRIMARY KEY, position INTEGER UNIQUE NOT NULL, type TEXT NOT NULL,
          name TEXT NOT NULL, target TEXT NOT NULL, arguments TEXT NOT NULL,
          workingDirectory TEXT NOT NULL, admin INTEGER NOT NULL CHECK(admin IN (0,1)),
          append INTEGER NOT NULL CHECK(append IN (0,1)), icon TEXT NOT NULL
        ) STRICT;
        CREATE TABLE tools (
          id TEXT PRIMARY KEY, position INTEGER UNIQUE NOT NULL, name TEXT NOT NULL,
          path TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), icon TEXT
        ) STRICT;
        CREATE TABLE settings (key TEXT PRIMARY KEY, value ANY NOT NULL) STRICT;
      `)
      return { db, fresh: true }
    }
    verifyVersion(db)
    return { db, fresh: false }
  } catch (e) {
    db.close()
    throw e
  }
}

export function readDatabase(db: DatabaseSync): Snapshot {
  const revision = db.prepare('SELECT revision FROM metadata WHERE id=1').get()?.revision
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision)) throw Error('配置版本号无效')
  const items = validateDraft(
    db
      .prepare('SELECT * FROM entries ORDER BY position')
      .all()
      .map((row) => ({ ...row, admin: row.admin === 1, append: row.append === 1 })),
    true,
  )
  const tools = db
    .prepare('SELECT * FROM tools ORDER BY position')
    .all()
    .map((row) => ({ ...row, enabled: row.enabled === 1, icon: row.icon ?? undefined }))
  const fields: Record<string, unknown> = Object.create(null)
  for (const row of db.prepare('SELECT key,value FROM settings').all()) {
    const key = String(row.key)
    if (typeof defaults[key as keyof typeof defaults] === 'boolean') {
      if (row.value !== 0 && row.value !== 1) throw Error('设置开关无效')
      fields[key] = row.value === 1
    } else fields[key] = row.value
  }
  const prefs = validatePrefs({ ...fields, tools })
  return { revision, items, prefs, checks: {} }
}

// Called within the same write transaction as the revision check.
export function writeDatabase(db: DatabaseSync, snapshot: Snapshot) {
  db.exec('DELETE FROM entries; DELETE FROM tools; DELETE FROM settings')
  const entry = db.prepare('INSERT INTO entries VALUES(?,?,?,?,?,?,?,?,?,?)')
  snapshot.items.forEach((x, i) =>
    entry.run(
      x.id,
      i,
      x.type,
      x.name,
      x.target,
      x.arguments,
      x.workingDirectory,
      Number(!!x.admin),
      Number(!!x.append),
      x.icon || '',
    ),
  )
  const { tools, ...prefs } = snapshot.prefs ?? defaults
  const tool = db.prepare('INSERT INTO tools VALUES(?,?,?,?,?,?)')
  tools.forEach((x, i) => tool.run(x.id, i, x.name, x.path, Number(x.enabled), x.icon ?? null))
  const setting = db.prepare('INSERT INTO settings VALUES(?,?)')
  for (const [k, v] of Object.entries(prefs)) setting.run(k, typeof v === 'boolean' ? Number(v) : v)
  db.prepare('INSERT OR REPLACE INTO metadata VALUES(1,?)').run(snapshot.revision)
}
