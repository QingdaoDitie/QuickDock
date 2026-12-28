import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ConfigStore } from '../src/main/config/store'
import { openDatabase, readDatabase, writeDatabase, schemaVersion } from '../src/main/config/database'
import { decode, encode } from '../src/main/config/codec'
import { defaults } from '../src/shared/prefs'

const item = {
  id: 'one',
  type: 'Url' as const,
  name: '原名',
  target: 'https://example.org',
  arguments: '',
  workingDirectory: '',
}
const root = join(import.meta.dirname, '..')
// node:sqlite closes through sqlite3_close_v2: statements are finalized lazily, so Windows
// keeps the file handle until GC. Cleanup is best effort and never fails a test.
async function remove(dir: string) {
  for (let i = 0; ; i++) {
    try {
      return await rm(dir, { recursive: true, force: true })
    } catch (e) {
      if (i >= 5 || (e as NodeJS.ErrnoException).code !== 'EBUSY') return
      await new Promise((r) => setTimeout(r, 100))
    }
  }
}
async function isolated(fn: (dir: string, file: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'qd-recovery-'))
  try {
    await fn(dir, join(dir, 'quickdock.sqlite'))
  } finally {
    await remove(dir)
  }
}
// A database exactly as QuickDock 2.0.0 wrote it: schema version 1 without the search columns.
async function v1Database(file: string, prefs = defaults) {
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA application_id = ${0x51444f43};
    PRAGMA user_version = 1;
    CREATE TABLE metadata (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL CHECK(revision>=0)) STRICT;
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
  db.prepare('INSERT INTO entries VALUES(?,?,?,?,?,?,?,?,?,?)').run(item.id, 0, item.type, item.name, item.target, '', '', 0, 0, '')
  for (const [k, v] of Object.entries(prefs))
    if (['boolean', 'number', 'string'].includes(typeof v))
      db.prepare('INSERT INTO settings VALUES(?,?)').run(k, typeof v === 'boolean' ? Number(v) : v)
  db.prepare('INSERT INTO tools VALUES(?,?,?,?,?,?)').run('t', 0, '工具', 'D:\\tools\\a.exe', 1, null)
  db.prepare('INSERT INTO metadata VALUES(1,?)').run(7)
  db.close()
}
// Returns the child's stdout; a child that died before reaching the save is a test failure.
const crash = (dir: string, stage: string, name: string) => {
  try {
    return execFileSync(
      process.execPath,
      ['--import', 'tsx', join(root, 'tests/helpers/crash-save.ts'), dir, stage, name],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] },
    )
  } catch (e) {
    // A killed child has a non-zero exit status; that is the expected outcome.
    const error = e as { stdout?: string; stderr?: string; status?: number | null }
    assert.equal(error.status, 1, '子进程应被强杀（退出码 1），实际：' + error.status + ' ' + error.stderr)
    return error.stdout ?? ''
  }
}

test('数据库从 v1 升级到 v2：保留副本，旧列原样，新列默认为空', () =>
  isolated(async (dir, file) => {
    await v1Database(file, { ...defaults, dark: false, size: 40 })
    // Reading without migrating (the old-version import path) keeps working.
    const old = openDatabase(file)
    assert.equal(old.version, 1)
    const before = readDatabase(old.db)
    old.db.close()
    assert.equal(before.revision, 7)
    assert.equal(before.items[0].name, item.name)
    assert.equal(before.items[0].aliases, '')
    assert.equal(before.prefs?.size, 40)
    const store = new ConfigStore(dir)
    const loaded = await store.load()
    assert.equal(loaded.warning, undefined)
    assert.equal(loaded.revision, 7)
    const upgraded = openDatabase(file)
    assert.equal(upgraded.version, schemaVersion)
    upgraded.db.close()
    const copy = join(dir, 'quickdock.sqlite.v1.bak')
    assert.ok((await readFile(copy)).length > 0)
    const pristine = openDatabase(copy)
    assert.equal(pristine.version, 1)
    pristine.db.close()
    // Saving writes the new columns; the pristine copy is never overwritten.
    const changed = await store.save({
      revision: 7,
      items: [{ ...item, name: '升级后', aliases: '别名', tags: '标签', shortcut: 'Alt+F1' }],
    })
    assert.ok(changed.ok, changed.message)
    const copyState = openDatabase(copy)
    assert.equal(copyState.version, 1)
    copyState.db.close()
    const reopened = await new ConfigStore(dir).load()
    assert.deepEqual([reopened.items[0].name, reopened.items[0].aliases, reopened.items[0].tags, reopened.items[0].shortcut], ['升级后', '别名', '标签', 'Alt+F1'])
    assert.equal(reopened.prefs?.dark, false)
    assert.equal(reopened.prefs?.tools.length, 1)
  }))

test('D01 写入各阶段被强杀后，重启只能看到完整旧版或完整新版', async () => {
  for (const stage of ['backup', 'write', 'commit']) {
    await isolated(async (dir, file) => {
      await writeFile(join(dir, 'config.json'), encode([item], defaults))
      const store = new ConfigStore(dir)
      assert.equal((await store.load()).revision, 0)
      assert.ok((await store.save({ revision: 0, items: [item] })).ok)
      const out = crash(dir, stage, '中断后的名称')
      assert.equal(out.trim(), 'loaded 1', stage + '：子进程必须到达保存阶段后被终止')
      const again = new ConfigStore(dir)
      const reopened = await again.load()
      assert.equal(reopened.warning, undefined)
      const complete = reopened.revision === 1 || reopened.revision === 2
      assert.ok(complete, stage + '：修订号 ' + reopened.revision)
      assert.equal(
        reopened.items[0].name,
        reopened.revision === 2 ? '中断后的名称' : item.name,
        stage + '：修订号与内容必须相符',
      )
      // The JSON backup always matches a consistent predecessor of the database.
      const backup = decode(await readFile(join(dir, 'quickdock.backup.json'), 'utf8'))
      assert.equal(backup.items[0].name, item.name)
      // Saving still works after the crash.
      assert.ok((await again.save({ revision: reopened.revision, items: [{ ...item, name: '再次保存' }] })).ok)
    })
  }
})

test('D02 故障点给出具体阶段，失败不改内存与磁盘，可重试', () =>
  isolated(async (dir, file) => {
    await writeFile(join(dir, 'config.json'), encode([item], defaults))
    const enospc = Object.assign(new Error('no space left on device, write'), { code: 'ENOSPC' })
    const store = new ConfigStore(dir, (stage) => {
      if (stage === 'write') throw enospc
    })
    await store.load()
    const failed = await store.save({ revision: 0, items: [{ ...item, name: '新' }] })
    assert.equal(failed.ok, false)
    if (!failed.ok) {
      assert.equal(failed.code, 'IO')
      assert.match(failed.message, /^写入数据库失败：.*ENOSPC|no space/)
    }
    assert.equal(store.current().revision, 0)
    assert.equal(store.current().items[0].name, item.name)
    const onDisk = openDatabase(file)
    assert.equal(readDatabase(onDisk.db).items[0].name, item.name)
    onDisk.db.close()
    // Backup stage: the backup path is blocked by a directory.
    const backup = join(dir, 'quickdock.backup.json')
    await rm(backup)
    await mkdir(backup)
    const blockedStore = new ConfigStore(dir)
    await blockedStore.load()
    const blocked = await blockedStore.save({ revision: 0, items: [{ ...item, name: '新' }] })
    assert.equal(blocked.ok, false)
    if (!blocked.ok) assert.match(blocked.message, /^备份上一版失败：/)
    await rm(backup, { recursive: true })
    // Database stage: another connection takes the write lock after this store loaded.
    const busyStore = new ConfigStore(dir)
    await busyStore.load()
    const holder = new DatabaseSync(file)
    holder.exec('BEGIN IMMEDIATE')
    const busy = await busyStore.save({ revision: 0, items: [{ ...item, name: '新' }] })
    assert.equal(busy.ok, false)
    if (!busy.ok) assert.match(busy.message, /^读取磁盘配置失败：.*locked/)
    // A store that loads while the database is locked reports it and refuses every save.
    const lateStore = new ConfigStore(dir)
    const late = await lateStore.load()
    assert.match(late.warning || '', /已保护原配置.*locked/)
    assert.equal((await lateStore.save({ revision: 0, items: [] })).message, late.warning)
    holder.exec('ROLLBACK')
    holder.close()
    const retryStore = new ConfigStore(dir)
    await retryStore.load()
    const retry = await retryStore.save({ revision: 0, items: [{ ...item, name: '新' }] })
    assert.ok(retry.ok, retry.ok ? '' : retry.message)
    assert.equal(retry.value.revision, 1)
  }))

test('D03 数据库缺失时备份优先；备份损坏则回退旧 JSON 并保留原件；全部损坏时拒绝保存', () =>
  isolated(async (dir, file) => {
    const config = join(dir, 'config.json')
    await writeFile(config, encode([item], defaults))
    const first = new ConfigStore(dir)
    await first.load()
    assert.ok((await first.save({ revision: 0, items: [{ ...item, name: '备份里的名字' }] })).ok)
    await rm(file)
    const restored = await new ConfigStore(dir).load()
    // The backup holds the version before the last save, so that is what comes back.
    assert.match(restored.warning || '', /备份恢复/)
    assert.equal(restored.items[0].name, item.name)
    assert.equal(restored.revision, 0)
    // Corrupt backup: fall back to the pre-migration JSON, keep both files untouched.
    await rm(file)
    const backup = join(dir, 'quickdock.backup.json')
    const broken = '{not json'
    await writeFile(backup, broken)
    const fallback = await new ConfigStore(dir).load()
    assert.equal(fallback.items[0].name, item.name)
    assert.match(fallback.warning || '', /原配置已保留.*自动备份文件无法读取/)
    assert.equal(await readFile(backup, 'utf8'), broken)
    // Everything unreadable: refuse to save, keep the originals, explain how to recover.
    await rm(file)
    await writeFile(config, 'also broken')
    const stuckStore = new ConfigStore(dir)
    const stuck = await stuckStore.load()
    assert.equal(stuck.items.length, 0)
    assert.match(stuck.warning || '', /已保护原配置.*请从“导入配置”/)
    assert.equal((await stuckStore.save({ revision: 0, items: [] })).ok, false)
    assert.equal(await readFile(config, 'utf8'), 'also broken')
    assert.equal(await readFile(backup, 'utf8'), broken)
  }))

test('D03 唯一备份损坏：进入保护状态、拒绝普通保存，重启后保护仍在且原件不变', () =>
  isolated(async (dir, file) => {
    const backup = join(dir, 'quickdock.backup.json')
    const broken = '{broken'
    await writeFile(backup, broken)
    const store = new ConfigStore(dir)
    const loaded = await store.load()
    assert.equal(store.locked, true)
    assert.match(loaded.warning || '', /已保护原配置.*请从“导入配置”/)
    assert.equal((await store.save({ revision: loaded.revision, items: [] })).ok, false)
    assert.equal(await readFile(backup, 'utf8'), broken)

    // Restart must not treat the missing database as a first run.
    const again = new ConfigStore(dir)
    const reopened = await again.load()
    assert.equal(again.locked, true)
    assert.match(reopened.warning || '', /已保护原配置.*请从“导入配置”/)
    assert.equal((await again.save({ revision: reopened.revision, items: [] })).ok, false)
    assert.equal(await readFile(backup, 'utf8'), broken)
    await assert.rejects(stat(file))
  }))

test('D03 备份读取失败明确报错，全新空目录仍可正常初始化和保存', async () => {
  await isolated(async (dir) => {
    // A directory at the backup path fails readFile with EISDIR (not ENOENT).
    await mkdir(join(dir, 'quickdock.backup.json'))
    const store = new ConfigStore(dir)
    const loaded = await store.load()
    assert.equal(store.locked, true)
    assert.match(loaded.warning || '', /已保护原配置/)
    assert.match(loaded.warning || '', /EISDIR|EPERM|EACCES|读取|目录/)
    assert.equal((await store.save({ revision: 0, items: [] })).ok, false)
  })
  await isolated(async (dir) => {
    const store = new ConfigStore(dir)
    const loaded = await store.load()
    assert.equal(store.locked, false)
    assert.equal(loaded.warning, undefined)
    assert.equal(loaded.items.length, 0)
    const saved = await store.save({ revision: loaded.revision, items: [{ ...item }] })
    assert.ok(saved.ok)
    assert.equal(saved.value.items.length, 1)
  })
})

test('D03 唯一备份为未来版本时拒绝覆盖并保留原字节', () =>
  isolated(async (dir) => {
    const backup = join(dir, 'quickdock.backup.json')
    const future = JSON.stringify({ Version: 99, items: [], Settings: { tools: [] } })
    await writeFile(backup, future)
    const store = new ConfigStore(dir)
    const loaded = await store.load()
    assert.equal(store.locked, true)
    assert.match(loaded.warning || '', /已保护原配置/)
    assert.equal((await store.save({ revision: 0, items: [] })).ok, false)
    assert.equal(await readFile(backup, 'utf8'), future)
  }))

test('D03 回退有效旧 JSON 后首次保存前保留损坏备份副本；未来版本备份拒绝覆盖', () =>
  isolated(async (dir) => {
    await writeFile(join(dir, 'config.json'), encode([item], defaults))
    const backup = join(dir, 'quickdock.backup.json')
    const broken = '{broken-unique-backup'
    await writeFile(backup, broken)
    const store = new ConfigStore(dir)
    const loaded = await store.load()
    assert.equal(store.locked, false)
    assert.equal(loaded.items[0].name, item.name)
    assert.match(loaded.warning || '', /自动备份文件无法读取/)
    // Loading alone has not touched the broken file yet.
    assert.equal(await readFile(backup, 'utf8'), broken)
    const saved = await store.save({ revision: loaded.revision, items: [{ ...item, name: '恢复后保存' }] })
    assert.ok(saved.ok, saved.ok ? '' : saved.message)
    const copies = (await readdir(dir)).filter((f) => f !== 'quickdock.backup.json' && f.startsWith('quickdock.backup.') && f.endsWith('.json'))
    assert.equal(copies.length, 1, '另存一个不重名的损坏备份副本')
    assert.equal(await readFile(join(dir, copies[0]), 'utf8'), broken)
    assert.equal(decode(await readFile(backup, 'utf8')).items[0].name, item.name)
  }))

test('D03 旧配置恢复后重启再保存，保留损坏备份原始字节和同名历史副本', () =>
  isolated(async (dir) => {
    const backup = join(dir, 'quickdock.backup.json')
    const prior = join(dir, 'quickdock.backup.corrupt.json')
    const broken = Buffer.from([0xff, 0x00, 0x7b])
    await writeFile(backup, broken)
    await writeFile(prior, 'earlier')
    await writeFile(join(dir, 'config.json'), encode([item], defaults))
    const first = await new ConfigStore(dir).load()
    assert.match(first.warning || '', /自动备份文件无法读取/)
    const restarted = new ConfigStore(dir)
    const { revision } = await restarted.load()
    assert.ok((await restarted.save({ revision, items: [] })).ok)
    assert.deepEqual(await readFile(join(dir, 'quickdock.backup.corrupt-1.json')), broken)
    assert.equal(await readFile(prior, 'utf8'), 'earlier')
    assert.equal(decode(await readFile(backup, 'utf8')).items[0].name, item.name)
  }))

test('D04 两个旧修订号先后提交，只有有效版本成功，磁盘保持先到的新内容', () =>
  isolated(async (dir, file) => {
    await writeFile(join(dir, 'config.json'), encode([item], defaults))
    const a = new ConfigStore(dir),
      b = new ConfigStore(dir)
    await a.load()
    await b.load()
    assert.ok((await a.save({ revision: 0, items: [{ ...item, name: 'A' }] })).ok)
    const late = await b.save({ revision: 0, items: [{ ...item, name: 'B' }] })
    assert.equal(late.ok, false)
    if (!late.ok) assert.equal(late.code, 'CONFLICT')
    const disk = openDatabase(file)
    assert.equal(readDatabase(disk.db).items[0].name, 'A')
    disk.db.close()
    await b.load()
    assert.equal((await b.save({ revision: 1, items: [{ ...item, name: 'B' }] })).ok, true)
    // A database created at version 2 has no pre-upgrade copy to keep.
    assert.deepEqual((await readdir(dir)).filter((f) => f.startsWith('quickdock.')).sort(), [
      'quickdock.backup.json',
      'quickdock.sqlite',
    ])
    // Sanity: writeDatabase/readDatabase round-trip the search columns.
    const db = openDatabase(file)
    const snapshot = readDatabase(db.db)
    writeDatabase(db.db, { ...snapshot, items: [{ ...snapshot.items[0], aliases: 'x', tags: 'y', shortcut: 'Ctrl+Alt+Q' }] })
    assert.deepEqual([readDatabase(db.db).items[0].aliases, readDatabase(db.db).items[0].tags], ['x', 'y'])
    db.db.exec('ROLLBACK')
    db.db.close()
  }))
