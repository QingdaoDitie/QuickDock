import type { DeclarativePluginData } from './contracts'
import { renderTemplate, resolvePointer, type PluginManifest } from './pluginManifest'

export function renderPlugin(manifest: PluginManifest, preferences: Record<string, unknown>, response?: unknown): DeclarativePluginData {
  if (!manifest.view) throw Error('缺少插件视图')
  const scope = { ...preferences }
  for (const [key, pointer] of Object.entries(manifest.source?.bindings ?? {}))
    scope[key] = resolvePointer(response, pointer)
  const data: DeclarativePluginData = {
    text: renderTemplate(manifest.view.button, scope, 80),
    lines: manifest.view.lines.map(line => renderTemplate(line, scope)),
  }
  const spec = manifest.source?.items
  if (spec && response !== undefined) {
    const list = resolvePointer(response, spec.pointer)
    if (!Array.isArray(list)) throw Error('接口未返回预期的列表')
    data.items = list.slice(0, spec.maxItems).map(item => {
      const row = item && typeof item === 'object' ? { ...scope, ...item } : { ...scope, value: item }
      return {
        title: renderTemplate(spec.title, row, 80),
        ...(spec.subtitle ? { subtitle: renderTemplate(spec.subtitle, row, 120) } : {}),
      }
    })
  }
  return data
}
