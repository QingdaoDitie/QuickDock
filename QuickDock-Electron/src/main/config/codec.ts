import { randomUUID } from 'node:crypto'
import { validateDraft } from '../../shared/model'
import { validatePrefs } from '../../shared/prefs'
import type { Item, Prefs } from '../../shared/contracts'
export class Unsupported extends Error {}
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
  return { items, repaired, prefs: data.Settings ? validatePrefs(data.Settings) : undefined }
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
