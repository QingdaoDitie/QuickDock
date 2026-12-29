const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
const path = require('node:path')

// Independent read-only check of persisted rows, also supports pre-migration test fixtures.
module.exports = function readProfile(dir) {
  const file = path.join(dir, 'quickdock.sqlite')
  if (!fs.existsSync(file)) return JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'))
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    db.exec('BEGIN')
    const Settings = Object.fromEntries(
      db
        .prepare('SELECT key,value FROM settings')
        .all()
        .map((row) => [
          row.key,
          ['showTools', 'showSearch', 'showAdd', 'iconUpscale', 'dark', 'deviceGpu'].includes(row.key)
            ? Boolean(row.value)
            : row.value,
        ]),
    )
    Settings.tools = db
      .prepare('SELECT * FROM tools ORDER BY position')
      .all()
      .map((t) => ({
        id: t.id,
        name: t.name,
        path: t.path,
        enabled: !!t.enabled,
        ...(t.icon ? { icon: t.icon } : {}),
      }))
    const items = db
      .prepare('SELECT id AS Id, target AS Target, type AS Type FROM entries ORDER BY position')
      .all()
    return { items, Settings }
  } finally {
    db.close()
  }
}
