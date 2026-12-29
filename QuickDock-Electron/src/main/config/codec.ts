import { randomUUID } from 'node:crypto'
import { validateDraft } from '../../shared/model'
import { validatePrefs } from '../../shared/prefs'
import { pluginPreferenceFields } from '../../shared/plugins'
import { PLUGIN_PREF_PREFIX } from '../../shared/pluginManifest'
import type { Item, Prefs } from '../../shared/contracts'
export class Unsupported extends Error {}
// Older partial profiles inherited device=true. Keep explicitly stored values, including
// malformed ones, for validation. A new profile without settings uses the current defaults.
export function validateStoredPrefs(settings: unknown) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw Error('设置格式错误')
  const stored: Record<string, unknown> = 'widgetRight' in settings ? { ...settings } : { device: true, ...settings }
  // Changing a third-party manifest must not lock the user's entire configuration.
  // Apply defaults only to obsolete plugin fields when loading, keeping live saves strict.
  for (const [key, field] of pluginPreferenceFields()) {
    if (!key.startsWith(PLUGIN_PREF_PREFIX) || !Object.hasOwn(stored, key)) continue
    const value = stored[key]
    if (typeof value !== typeof field.default ||
        (field.kind === 'select' && !field.options.some(o => o.value === value)) ||
        (field.kind === 'number' && typeof value === 'number' && (value < field.min || value > field.max || !Number.isFinite(value))))
      delete stored[key]
  }
  return validatePrefs(stored)
}
export function decode(text: string) {
  const data = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (typeof data?.Version === 'number' && data.Version > 1)
    throw new Unsupported('配置来自更新版本，已禁止覆盖')
  if (data?.Version !== 1 || !Array.isArray(data.items)) throw Error('配置结构无效')
  let repaired = false
  const items = validateDraft(
    data.items.map((x: Record<string, unknown>) => {
      if (!x.Id) repaired = true
      return {
        id: x.Id || randomUUID().replaceAll('-', ''),
        type: x.Type,
        admin: x.RunAsAdmin,
        append: x.AppendClipboard,
        icon: x.IconPath,
        name: x.Name ?? '',
        target: x.Target,
        arguments: x.Arguments ?? '',
        workingDirectory: x.WorkingDirectory ?? '',
        aliases: x.Aliases,
        tags: x.Tags,
        shortcut: x.Shortcut,
      }
    }),
    true,
  )
  const prefs = data.Settings === undefined ? undefined : validateStoredPrefs(data.Settings)
  return { items, repaired, prefs }
}
export function encode(items: Item[], prefs?: Prefs) {
  return JSON.stringify(
    {
      Version: 1,
      Settings: prefs,
      items: items.map((x) => ({
        Id: x.id,
        Type: x.type,
        RunAsAdmin: x.admin,
        AppendClipboard: x.append,
        IconPath: x.icon,
        Name: x.name,
        Target: x.target,
        Arguments: x.arguments,
        WorkingDirectory: x.workingDirectory,
        Aliases: x.aliases,
        Tags: x.tags,
        Shortcut: x.shortcut,
      })),
    },
    null,
    2,
  )
}
