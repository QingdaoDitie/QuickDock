import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { builtinPluginManifests } from '../../shared/plugins'
import { MAX_MANIFEST_BYTES, ownedManifestPrefKeys, validatePluginManifest, type PluginManifest } from '../../shared/pluginManifest'

export function pluginDirectory(profile: string) {
  return join(profile, 'plugins')
}

// Seed each built-in once per profile. A deleted file stays deleted across updates.
// Only a matching registration can activate a compiled backend. Its code and defaults
// always come from the app, never from editable files in the user's profile.
export async function discoverPlugins(profile: string) {
  const directory = pluginDirectory(profile)
  const seeded = join(profile, 'plugin-state')
  const manifests: PluginManifest[] = []
  const issues: string[] = []
  const reserved = new Set(builtinPluginManifests.flatMap(ownedManifestPrefKeys))
  const installed = new Set<string>()
  let extensionCount = 0
  try {
    await mkdir(directory, { recursive: true })
    await mkdir(seeded, { recursive: true })
    for (const builtin of builtinPluginManifests) {
      const marker = join(seeded, builtin.id + '.seeded')
      if (await stat(marker).catch(() => undefined)) continue
      const file = join(directory, builtin.id + '.plugin.json')
      try {
        await writeFile(file, JSON.stringify(builtin, null, 2) + '\n', { flag: 'wx' })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      }
      await writeFile(marker, '1', { flag: 'wx' })
    }
    const files = (await readdir(directory, { withFileTypes: true }))
      .filter(f => f.isFile() && f.name.endsWith('.plugin.json'))
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const file of files) {
      try {
        const path = join(directory, file.name)
        if ((await stat(path)).size > MAX_MANIFEST_BYTES) throw Error('清单超过 64 KB')
        const json = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
        const builtin = builtinPluginManifests.find(m => file.name === m.id + '.plugin.json')
        const manifest = validatePluginManifest(json, { allowBuiltin: !!builtin })
        if (builtin && builtin.id !== manifest.id) throw Error('文件名已由内置插件保留')
        if (!builtin && reserved.has(manifest.id)) throw Error('插件 ID 与内置设置冲突')
        if (installed.has(manifest.id)) throw Error('插件 ID 重复')
        if (!builtin && extensionCount >= 48) throw Error('外部插件数量超过 48 个')
        if (!builtin) extensionCount++
        installed.add(manifest.id)
        manifests.push(builtin ?? { ...manifest, defaultEnabled: false })
      } catch (error) {
        issues.push(file.name + ' · ' + (error instanceof Error ? error.message : '读取失败'))
      }
    }
  } catch {
    return { manifests: [], issues: ['无法访问插件目录，本次未加载插件。请检查文件夹权限后重启。'] }
  }
  return { manifests, issues }
}
