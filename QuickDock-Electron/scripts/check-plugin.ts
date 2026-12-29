// Validate and preview an external manifest without opening Electron or making network requests.
import { readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import {
  MAX_MANIFEST_BYTES, MAX_RESPONSE_BYTES, ownedManifestPrefKeys, resolvePointer, validatePluginManifest,
} from '../src/shared/pluginManifest'
import { builtinPluginManifests } from '../src/shared/plugins'
import { renderPlugin } from '../src/shared/pluginView'

function json(path: string, limit: number): unknown {
  const file = statSync(path)
  if (!file.isFile() || file.size > limit) throw Error(`请选择不超过 ${limit / 1024} KB 的文件`)
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

try {
  const [file, data, extra] = process.argv.slice(2)
  if (!file || extra) throw Error('用法为 pnpm plugin:check <插件.plugin.json> [接口示例.json]')
  if (!file.endsWith('.plugin.json')) throw Error('插件文件名应以 .plugin.json 结尾')
  const manifest = validatePluginManifest(json(file, MAX_MANIFEST_BYTES))
  if (builtinPluginManifests.some(m => basename(file).toLowerCase() === `${m.id}.plugin.json`))
    throw Error('文件名已由内置插件保留')
  if (builtinPluginManifests.flatMap(ownedManifestPrefKeys).includes(manifest.id))
    throw Error('插件 ID 与内置设置冲突')
  const scope: Record<string, unknown> = Object.fromEntries(manifest.preferences.map(p => [p.key, p.default]))
  const response = data ? json(data, MAX_RESPONSE_BYTES) : undefined
  for (const [key, pointer] of Object.entries(manifest.source?.bindings ?? {})) {
    const value = resolvePointer(response, pointer)
    if (data && value === undefined) throw Error(`示例响应中未找到 ${key} 对应的字段 ${pointer}`)
  }
  const view = renderPlugin(manifest, scope, response)
  console.log(`清单有效 · ${manifest.label} (${manifest.id})`)
  if (!data && manifest.source) console.log('离线预览使用默认设置，未提供接口示例的字段显示为 —')
  console.log(view.text)
  for (const line of view.lines) console.log(line)
  for (const item of view.items ?? []) console.log('·', item.title, item.subtitle ?? '')
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
