import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { extname, join } from 'node:path'
import { readDatabase, verifyVersion } from './database'
import { decode } from './codec'
import { readImported, loadIcon } from './imported'
import type { Snapshot } from '../../shared/contracts'

// Only called by the explicit import action. Never open the old database for writes.
export async function previousDraft(appData: string, directory: string) {
  const root = join(appData, 'QuickDock', 'electron-v1')
  const file = join(root, 'quickdock.sqlite')
  let draft: Snapshot
  if (existsSync(file)) {
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      db.exec('PRAGMA trusted_schema=OFF; BEGIN')
      verifyVersion(db)
      draft = readDatabase(db)
    } finally {
      db.close()
    }
  } else {
    const json = ['config.json', 'config.json.bak', 'quickdock.backup.json']
      .map((f) => join(root, f))
      .find((f) => existsSync(f))
    if (!json) throw Error('未找到旧版 QuickDock 配置，请使用“导入配置”选择 JSON 文件。')
    const parsed = decode(await readFile(json, 'utf8'))
    draft = { revision: 0, checks: {}, items: parsed.items, prefs: parsed.prefs }
  }
  const legacy = await readImported(root)
  legacy.decorate(draft)
  async function copy(source?: string) {
    if (!source || !/\.(ico|png|jpe?g)$/i.test(source)) return
    if (!(await loadIcon(source))) return
    const bytes = await readFile(source)
    const folder = join(directory, 'icons')
    await mkdir(folder, { recursive: true })
    const target = join(
      folder,
      createHash('sha256').update(bytes).digest('hex') + extname(source).toLowerCase(),
    )
    await writeFile(target, bytes, { flag: 'wx' }).catch((e) => {
      if (e.code !== 'EEXIST') throw e
    })
    return target
  }
  for (const item of draft.items) {
    const source = item.icon || legacy.originalIcon(item)
    const local = await copy(source)
    if (local) item.icon = local
    const image = await legacy.icon(item, draft.prefs!.iconUpscale)
    if (image) draft.icons![item.id] = image
  }
  for (const tool of draft.prefs!.tools) {
    if (tool.icon) tool.icon = (await copy(tool.icon)) || tool.icon
  }
  return draft
}
