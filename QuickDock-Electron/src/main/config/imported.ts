import { loginEnabled } from '../profile'
import { ToolIcons } from './toolIcons'
import { shellIconFactory, type Pixels } from '../platform/shellIcon'
import { setImmediate } from 'node:timers/promises'
import { app, nativeImage, shell } from 'electron'
import { join, basename, dirname, isAbsolute } from 'node:path'
import { readFile, readdir, stat } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { Tool, Item, Snapshot } from '../../shared/contracts'
import { defaults, validatePrefs } from '../../shared/prefs'
import { icoPng, enhanceEdges } from './iconPixels'
import { displayName, webUrl } from '../../shared/model'

export async function readImported(directory: string) {
  const root = join(directory, 'imported-dock')
  const prefs = structuredClone(defaults)
  const originals = new Map<string, { target: string; icon: string; admin: boolean }>()
  try {
    const { Settings: s, Items } = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'))
    const weather = await readFile(join(root, 'widget-settings', 'weather.json'), 'utf8')
      .then(JSON.parse)
      .catch(() => s)
    Object.assign(
      prefs,
      validatePrefs({
        ...prefs,
        color: s.BackgroundColor ?? defaults.color,
        root: s.ToolsRootPath ?? '',
        hotWidth: Math.round(s.HotZoneWidth * 100),
        delay: s.HotZoneTriggerDelay,
        edge: s.HotZoneEdgeSize,
        opacity: s.DockOpacity,
        size: s.IconSize,
        gap: s.IconSpacing,
        toolsSize: s.ToolIconSize,
        showMs: s.DockShowAnimationDuration,
        hideMs: s.DockHideAnimationDuration,
        expandMs: s.ToolsExpandAnimationDuration,
        collapseMs: s.ToolsCollapseAnimationDuration,
        previewMs: s.StartupPreviewDuration,
        city: weather.WeatherCity,
        locationKey:
          typeof weather.WeatherLocationKey === 'string' &&
          /^[\w:.-]{1,120}$/.test(weather.WeatherLocationKey)
            ? weather.WeatherLocationKey
            : '',
        lat: weather.WeatherLatitude,
        lon: weather.WeatherLongitude,
        interval: weather.WeatherRefreshIntervalMinutes,
        tools: s.ToolsItems.sort((a: { Order: number }, b: { Order: number }) => a.Order - b.Order).map(
          (t: Record<string, unknown>) => ({
            id: t.Id,
            name: t.DisplayName,
            path: t.ExePath,
            enabled: !!(s.ToolsEnabled && t.Enabled && t.IsConfirmed),
          }),
        ),
      }),
    )
    for (const row of Items) {
      if (!/^[\da-f-]+$/i.test(row.Id)) continue
      const file = row.IconPath?.match(/^IconCache[\\/]([\w-]+\.png)$/i)?.[1] ?? row.Id + '.png'
      originals.set(row.Id, {
        target: row.Path,
        icon: join(root, 'IconCache', file),
        admin: row.RunAsAdmin === true,
      })
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(e)
  }
  const defaultIcon = nativeImage.createFromPath(
    app.isPackaged
      ? join(process.resourcesPath, 'icon.ico')
      : join(__dirname, '../../build/QuickDock-Mint.ico'),
  )
  const preview = renderIcon(defaultIcon, false)
  return {
    defaultIcon,
    toolIcons: new ToolIcons(
      join(directory, 'tool-icons-v1'),
      async (path) => renderIcon(await readIcon(path), false),
      (original) => renderIcon(nativeImage.createFromDataURL(original), true),
      (bytes) => !nativeImage.createFromBuffer(bytes).isEmpty(),
    ),
    decorate(s: Snapshot) {
      s.icons = {}
      s.defaultIcon = preview
      if (!s.prefs) {
        s.prefs = structuredClone(prefs)
        for (const x of s.items) {
          const original = originals.get(x.id)
          if (original?.target === x.target) x.admin = original.admin
        }
      }
      s.autoStart = loginEnabled()
      return s
    },
    originalIcon(item: Item) {
      const original = originals.get(item.id)
      return original?.target === item.target ? original.icon : undefined
    },
    async icon(item: Item, upscale = false) {
      const original = originals.get(item.id)
      const preferred = item.icon || (original?.target === item.target ? original.icon : undefined)
      const image = preferred && (await loadIcon(preferred, upscale))
      return image || loadIcon(item.target, upscale)
    },
  }
}
function renderIcon(image: Electron.NativeImage, upscale: boolean) {
  if (image.isEmpty()) return ''
  const { width, height } = image.getSize()
  const longest = Math.max(width, height)
  const enlarge = upscale && longest < 96
  const scale = Math.min(128 / longest, enlarge ? (longest < 32 ? 4 : 2) : 1)
  if (scale === 1) return image.toDataURL()
  const w = Math.max(1, Math.round(width * scale)),
    h = Math.max(1, Math.round(height * scale))
  const resized = image.resize({ width: w, height: h, quality: 'best' })
  if (!enlarge) return resized.toDataURL()
  const pixels = resized.toBitmap({ scaleFactor: 1 })
  if (pixels.length !== w * h * 4) return resized.toDataURL()
  return nativeImage.createFromBitmap(enhanceEdges(pixels, w, h), { width: w, height: h }).toDataURL()
}
const shellIcon = shellIconFactory()
const fromPixels = (px: Pixels) => nativeImage.createFromBitmap(px.data, { width: px.width, height: px.height })
function iconPath(value: string) {
  return value.trim().replace(/^"|"$/g, '').replace(/%([^%]+)%/g, (token, key) => process.env[key] ?? token)
}
async function readIcon(path: string) {
  // Yield between STA calls so cold-start batches don't starve input and window IPC.
  if (shellIcon && /\.(exe|lnk|com)$/i.test(path)) await setImmediate()
  if (shellIcon && /\.exe$/i.test(path)) {
    // Read embedded resource 0 directly at 256px first: Explorer's getFileIcon and system
    // image list return the generic window icon before their icon cache warms up.
    const px = shellIcon(path, 0) ?? shellIcon(path)
    if (px) return fromPixels(px)
  }
  if (shellIcon && /\.lnk$/i.test(path)) {
    let link: Electron.ShortcutDetails | undefined
    try {
      link = shell.readShortcutLink(path)
    } catch {
      // Shell namespace shortcuts may not expose a filesystem target.
    }
    const custom = iconPath(link?.icon || '')
    const target = iconPath(link?.target || '')
    const file = custom || target
    let px
    if (/^[a-z]:[\\/].*\.(exe|dll|ico|icl|cpl|mun)$/i.test(file)) {
      px = shellIcon(file, custom ? (link?.iconIndex ?? 0) : 0)
    }
    // If a custom icon file is gone, Explorer falls back to the shortcut target's own icon.
    if (!px && custom && /^[a-z]:[\\/].*\.exe$/i.test(target)) px = shellIcon(target, 0)
    // Use the shell's base icon for virtual targets and unavailable icon resources.
    px ??= shellIcon(path)
    if (px) return fromPixels(px)
  }
  if (!/\.(png|jpg|jpeg|ico)$/i.test(path)) {
    if (shellIcon && /\.com$/i.test(path)) {
      const px = shellIcon(path)
      if (px) return fromPixels(px)
    }
    const large = await app.getFileIcon(path, { size: 'large' }).catch(() => null)
    return large && !large.isEmpty() ? large : app.getFileIcon(path, { size: 'normal' })
  }
  if ((await stat(path)).size >= 5000000) return nativeImage.createEmpty()
  const bytes = await readFile(path)
  if (!/\.ico$/i.test(path)) return nativeImage.createFromBuffer(bytes)
  const png = icoPng(bytes)
  const image = png && nativeImage.createFromBuffer(png)
  return image && !image.isEmpty() ? image : nativeImage.createFromPath(path)
}
const cache = new Map<string, Promise<string>>()
export function loadIcon(path: string, upscale = false) {
  path = iconPath(path)
  if (!isAbsolute(path) || !/^[a-z]:[\\/]/i.test(path)) return Promise.resolve('')
  const key = (upscale ? 'enhanced:' : 'original:') + path
  const cached = cache.get(key)
  if (cached) return cached
  if (cache.size >= 384) cache.delete(cache.keys().next().value!)
  const work = readIcon(path)
    .then((image) => renderIcon(image, upscale))
    .catch(() => '')
  cache.set(key, work)
  // Failures are transient (file mid-copy, shell not ready); do not cache them for the session.
  void work.then((value) => {
    if (!value && cache.get(key) === work) cache.delete(key)
  })
  return work
}
export function toolItem(t: Tool): Item {
  return {
    id: t.id,
    name: t.name,
    type: 'App',
    arguments: '',
    // Portable tools often resolve their resources relative to their own folder.
    workingDirectory: /\.exe$/i.test(t.path) ? dirname(t.path) : '',
    target: t.path,
    icon: t.icon,
  }
}
// User exclusion rules only affect discovery; existing tools are never touched.
export async function scan(root: string, skip?: (name: string, directory: boolean) => string | undefined) {
  const tools: Tool[] = []
  const counts = new Map<string, number>()
  const exclude = (rule: string) => counts.set(rule, (counts.get(rule) ?? 0) + 1)
  async function visit(dir: string, depth: number) {
    const list = await readdir(dir, { withFileTypes: true })
    for (const file of list) {
      if (tools.length >= 300) return
      if (file.isSymbolicLink()) continue
      const rule = skip?.(file.name, file.isDirectory()) ?? (/unins|setup|install|update|crash|helper/i.test(file.name) ? '内置过滤' : undefined)
      if (rule) {
        exclude(rule)
        continue
      }
      const path = join(dir, file.name)
      if (file.isDirectory() && !depth) await visit(path, 1).catch(() => {})
      else if (file.isFile() && /\.(exe|lnk)$/i.test(file.name))
        tools.push({
          id: randomUUID(),
          name: basename(path).replace(/\.[^.]+$/, ''),
          path,
          enabled: false,
        })
    }
  }
  await visit(root, 0)
  return { root, tools, skipped: [...counts].map(([rule, count]) => ({ rule, count })) }
}
export async function dropped(path: string): Promise<Item> {
  if (!/^[a-z]:[\\/]/i.test(path)) throw Error('只支持本地文件')
  const info = await stat(path)
  const dir = info.isDirectory()
  if (!dir && /\.url$/i.test(path)) {
    if (info.size < 2 || info.size > 65536) throw Error('网页快捷方式大小无效')
    const bytes = await readFile(path)
    const body = bytes.toString(bytes.readUInt16LE(0) === 0xfeff ? 'utf16le' : 'utf8')
    const url = body.match(/^URL=(.+)$/im)?.[1].trim()
    if (!url || !webUrl(url)) throw Error('网页快捷方式仅支持 HTTP 或 HTTPS')
    return {
      id: randomUUID(),
      type: 'Url',
      name: basename(path).slice(0, -4),
      target: url,
      arguments: '',
      workingDirectory: '',
    }
  }
  if (!dir && !/\.(exe|lnk|com)$/i.test(path)) throw Error('请拖入程序、快捷方式或文件夹')
  const item: Item = {
    id: randomUUID(),
    name: '',
    type: dir ? 'Folder' : 'App',
    target: path,
    arguments: '',
    workingDirectory: '',
  }
  item.name = displayName(item)
  return item
}
