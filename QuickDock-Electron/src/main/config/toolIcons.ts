import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { toolKey } from '../../shared/prefs'

type Icon = { original: string; enhanced?: string }
const prefix = 'data:image/png;base64,'

// Persist only the original thumbnail. Enhancement never needs a second shell lookup.
export class ToolIcons {
  private entries = new Map<string, Promise<Icon>>()
  private ready?: Promise<void>
  constructor(
    private directory: string,
    private extract: (path: string) => Promise<string>,
    private enhance: (original: string) => string,
    private valid: (bytes: Buffer) => boolean,
  ) {}

  private async read(file: string) {
    try {
      const bytes = await readFile(file)
      if (bytes.length <= 128 * 1024 && this.valid(bytes)) return prefix + bytes.toString('base64')
    } catch {
      /* First run or unavailable cache. */
    }
    return ''
  }

  private async load(path: string, key: string, refresh: boolean): Promise<Icon> {
    // v2 namespace skips v1 cache entries written while shell lookups returned generic icons.
    const file = join(
      this.directory,
      createHash('sha256').update('v2\0' + key).digest('hex') + '.png',
    )
    if (!refresh) {
      const original = await this.read(file)
      if (original) return { original }
    }
    const original = await this.extract(path).catch(() => '')
    if (!original) return { original: refresh ? await this.read(file) : '' }
    const temp = file + '.' + randomUUID() + '.tmp'
    try {
      await (this.ready ??= mkdir(this.directory, { recursive: true }).then(() => {}))
      await writeFile(temp, Buffer.from(original.slice(prefix.length), 'base64'), { flag: 'wx' })
      await rename(temp, file)
    } catch {
      this.ready = undefined
      await unlink(temp).catch(() => {})
    }
    return { original }
  }

  has(path: string) {
    return this.entries.has(toolKey(path))
  }

  async get(path: string, upscale = false, refresh = false) {
    if (!/^[a-z]:[\\/].*\.(exe|lnk)$/i.test(path)) return ''
    const key = toolKey(path)
    const previous = this.entries.get(key)
    let job = previous
    if (!job || refresh) {
      // Serialize refreshes behind earlier writes for this path.
      job = previous ? previous.then(() => this.load(path, key, true)) : this.load(path, key, refresh)
      this.entries.set(key, job)
      if (this.entries.size > 600) this.entries.delete(this.entries.keys().next().value!)
    }
    const entry = await job
    if (!entry.original) {
      if (this.entries.get(key) === job) this.entries.delete(key)
      return ''
    }
    if (!upscale) return entry.original
    return (entry.enhanced ??= this.enhance(entry.original))
  }

  async refresh(paths: string[], upscale: boolean) {
    const result: Record<string, string> = {}
    const queue = paths.slice()
    const worker = async () => {
      while (queue.length) {
        const path = queue.shift()!
        result[toolKey(path)] = await this.get(path, upscale, true)
      }
    }
    await Promise.all(Array.from({ length: 3 }, worker))
    void this.trim().catch(() => {})
    return result
  }

  private async trim() {
    const files = (await readdir(this.directory)).filter((f) => /^[a-f0-9]{64}\.png$/.test(f))
    if (files.length <= 600) return
    const ages = await Promise.all(
      files.map(async (name) => {
        const file = join(this.directory, name)
        return { file, time: (await stat(file)).mtimeMs }
      }),
    )
    for (const entry of ages.sort((a, b) => b.time - a.time).slice(600)) await unlink(entry.file)
  }
}
