import { coreDefaults } from './coreDefaults'

export const BUILTIN_PLUGIN_IDS = ['weather', 'device', 'music', 'quota'] as const
export const BUILTIN_BACKENDS = BUILTIN_PLUGIN_IDS
export const PLUGIN_PREF_PREFIX = 'plugin.'
export const MAX_MANIFEST_BYTES = 64 * 1024
export const MAX_RESPONSE_BYTES = 256 * 1024

export const pluginPrefKey = (id: string, localKey: string) =>
  `${PLUGIN_PREF_PREFIX}${id}.${localKey}`

export type ManifestPreferenceField = {
  label: string
  hint?: string
  key: string
} & (
  | { kind: 'switch'; default: boolean }
  | { kind: 'number'; default: number; min: number; max: number; unit?: string }
  | { kind: 'select'; default: string; options: { value: string; label: string }[] }
)

export type DeclarativeSource = {
  type: 'httpJson'
  url: string
  intervalSec: number
  bindings: Record<string, string>
  items?: { pointer: string; title: string; subtitle?: string; maxItems: number }
}

export type DeclarativeView = {
  button: string
  lines: string[]
}

export type PluginManifest = {
  manifestVersion: 1
  id: string
  label: string
  width: number
  compactWidth: number
  hint?: string
  icon?: string
  order: number
  engine: 'builtin' | 'declarative'
  backend?: string
  defaultEnabled: boolean
  preferences: ManifestPreferenceField[]
  // Additional flat preference defaults owned by a trusted built-in plugin.
  defaults: Record<string, string | number | boolean>
  source?: DeclarativeSource
  view?: DeclarativeView
}

const coreOnlyKeys = new Set<string>([...Object.keys(coreDefaults), 'id'])
const unsafeProps = new Set(['__proto__', 'prototype', 'constructor'])
const localKeyPattern = /^[a-z][A-Za-z0-9]{0,23}$/
const pluginIdPattern = /^[a-z][a-z0-9-]{0,31}$/
const iconNames = new Set(['cloud', 'cpu', 'music', 'chart', 'globe', 'activity', 'clock', 'info', 'puzzle'])

function plainObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`${label}必须是对象`)
  return value as Record<string, unknown>
}

function onlyKeys(obj: Record<string, unknown>, allowed: string[], label: string) {
  for (const key of Object.keys(obj))
    if (!allowed.includes(key)) throw Error(`${label}包含不支持的字段 ${key}`)
}

function text(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string') throw Error(`${label}必须是文字`)
  const trimmed = value.trim()
  if ((!allowEmpty && !trimmed) || value.length > max || value.includes('\0'))
    throw Error(`${label}无效或超长`)
  // eslint-disable-next-line no-control-regex
  if (/[\x01-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw Error(`${label}包含控制字符`)
  return value
}

function integer(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw Error(`${label}必须是 ${min}–${max} 的整数`)
  return value
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error(`${label}必须是有限数字`)
  return value
}

export function decodePointerSegment(segment: string): string {
  if (/~(?!0|1)/.test(segment)) throw Error('JSON Pointer 包含无效的 ~ 转义')
  const decoded = segment.replace(/~1/g, '/').replace(/~0/g, '~')
  if (unsafeProps.has(decoded)) throw Error('JSON Pointer 不允许访问原型属性')
  return decoded
}

export function validPointer(value: unknown, label = 'JSON Pointer'): string {
  if (typeof value !== 'string' || value.length > 200 || (value !== '' && !value.startsWith('/')))
    throw Error(`${label}无效`)
  if (value) for (const part of value.slice(1).split('/')) decodePointerSegment(part)
  return value
}

export function resolvePointer(root: unknown, pointer: string): unknown {
  if (!pointer) return root
  let current = root
  for (const raw of pointer.slice(1).split('/')) {
    const key = decodePointerSegment(raw)
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(key)) return undefined
      const index = Number(key)
      if (index >= current.length) return undefined
      current = current[index]
    } else if (current && typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, key)) {
      current = (current as Record<string, unknown>)[key]
    } else return undefined
  }
  return current
}

function template(value: unknown, label: string, max: number, allowedNames?: Set<string>): string {
  const result = text(value, label, max)
  const rest = result.replace(/\{\{\s*([a-zA-Z][A-Za-z0-9]{0,30})\s*\}\}/g, (_, name: string) => {
    if (allowedNames && !allowedNames.has(name)) throw Error(`${label}引用了未声明的变量 ${name}`)
    return ''
  })
  if (rest.includes('{{') || rest.includes('}}')) throw Error(`${label}模板语法无效，仅支持 {{变量名}}`)
  return result
}

export function renderTemplate(templateText: string, scope: Record<string, unknown>, maxLength = 160): string {
  const rendered = templateText.replace(/\{\{\s*([a-zA-Z][A-Za-z0-9]{0,30})\s*\}\}/g, (_, name: string) => {
    const value = Object.prototype.hasOwnProperty.call(scope, name) ? scope[name] : undefined
    if (typeof value === 'number' && Number.isFinite(value)) return String(Math.round(value * 100) / 100)
    if (typeof value === 'boolean') return value ? '是' : '否'
    if (typeof value === 'string') return value.replace(/\0/g, '').slice(0, 80)
    return '—'
  })
  return rendered.slice(0, maxLength)
}

export function renderUrlTemplate(templateText: string, scope: Record<string, unknown>): string {
  return templateText.replace(/\{\{\s*([a-zA-Z][A-Za-z0-9]{0,30})\s*\}\}/g, (_, name: string) => {
    const value = Object.prototype.hasOwnProperty.call(scope, name) ? scope[name] : undefined
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
      throw Error(`URL 缺少参数 ${name}`)
    return encodeURIComponent(String(value))
  })
}

export function assertSafeHttpUrl(value: string): URL {
  if (value.length > 2048) throw Error('数据源地址超长')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw Error('数据源 URL 无效')
  }
  if (url.username || url.password) throw Error('数据源 URL 不允许内嵌账号或密码')
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
  if (url.protocol === 'http:') {
    if (!loopback) throw Error('HTTP 数据源仅允许 localhost / 127.0.0.1 本机回环地址，远程服务请用 HTTPS')
  } else if (url.protocol === 'https:') {
    const privateIp =
      loopback || /^\[(?:f[cd]|fe[89ab]|::)/.test(host) ||
      (/^\d+\.\d+\.\d+\.\d+$/.test(host) && /^(?:0|127|169\.254|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(host))
    if (privateIp) throw Error('数据源地址属于受限内网网段')
  } else throw Error('数据源 URL 仅支持 https: 或本机回环 http:')
  return url
}

function preferenceField(raw: unknown, engine: 'builtin' | 'declarative', index: number): ManifestPreferenceField {
  const label = `preferences[${index}]`
  const obj = plainObject(raw, label)
  const kind = obj.kind
  const key = text(obj.key, `${label}.key`, 32)
  if (!localKeyPattern.test(key)) throw Error(`${label}.key 只能是小写字母开头的字母数字标识`)
  if (engine === 'builtin' && coreOnlyKeys.has(key)) throw Error(`${label}.key 不能占用核心设置 ${key}`)
  const common = {
    label: text(obj.label, `${label}.label`, 40),
    ...(obj.hint !== undefined ? { hint: text(obj.hint, `${label}.hint`, 120) } : {}),
    key,
  }
  if (kind === 'switch') {
    onlyKeys(obj, ['kind', 'key', 'label', 'hint', 'default'], label)
    if (typeof obj.default !== 'boolean') throw Error(`${label}.default 必须是布尔值`)
    return { ...common, kind, default: obj.default }
  }
  if (kind === 'number') {
    onlyKeys(obj, ['kind', 'key', 'label', 'hint', 'default', 'min', 'max', 'unit'], label)
    const min = finite(obj.min, `${label}.min`), max = finite(obj.max, `${label}.max`), def = finite(obj.default, `${label}.default`)
    if (min > max || def < min || def > max || max - min > 1e9) throw Error(`${label}数值范围无效`)
    return {
      ...common,
      kind,
      default: def,
      min,
      max,
      ...(obj.unit !== undefined ? { unit: text(obj.unit, `${label}.unit`, 12) } : {}),
    }
  }
  if (kind === 'select') {
    onlyKeys(obj, ['kind', 'key', 'label', 'hint', 'default', 'options'], label)
    if (!Array.isArray(obj.options) || !obj.options.length || obj.options.length > 12)
      throw Error(`${label}.options 需要 1–12 项`)
    const options = obj.options.map((option, i) => {
      const row = plainObject(option, `${label}.options[${i}]`)
      onlyKeys(row, ['value', 'label'], `${label}.options[${i}]`)
      return { value: text(row.value, '选项值', 40), label: text(row.label, '选项文字', 40) }
    })
    const def = text(obj.default, `${label}.default`, 40)
    if (!options.some((o) => o.value === def)) throw Error(`${label}.default 不在选项列表中`)
    return { ...common, kind, default: def, options }
  }
  throw Error(`${label}.kind 仅支持 switch / number / select`)
}

export function validatePluginManifest(
  input: unknown,
  options: { allowBuiltin?: boolean } = {},
): PluginManifest {
  const obj = plainObject(input, '插件清单')
  onlyKeys(
    obj,
    [
      'manifestVersion', 'id', 'label', 'width', 'compactWidth', 'hint', 'icon', 'order',
      'engine', 'backend', 'defaultEnabled', 'preferences', 'defaults', 'source', 'view',
    ],
    '插件清单',
  )
  if (obj.manifestVersion !== 1) throw Error('manifestVersion 必须为 1')
  const id = text(obj.id, 'id', 32)
  if (!pluginIdPattern.test(id) || unsafeProps.has(id)) throw Error('插件 id 必须是小写字母开头的短横线标识（≤32 字符）')
  if ((BUILTIN_PLUGIN_IDS as readonly string[]).includes(id) && obj.engine !== 'builtin')
    throw Error(`id ${id} 是内置插件保留标识`)
  if (coreOnlyKeys.has(id)) throw Error(`id ${id} 与核心设置同名`)
  const engine = obj.engine === 'builtin' || obj.engine === 'declarative' ? obj.engine : undefined
  if (!engine) throw Error('engine 仅支持 builtin 或 declarative')
  if (engine === 'builtin' && !options.allowBuiltin) throw Error('外部目录插件只能使用 declarative 引擎，不能声明内置后端')
  const backend = obj.backend !== undefined ? text(obj.backend, 'backend', 32) : undefined
  if (engine === 'builtin' && (!backend || !(BUILTIN_BACKENDS as readonly string[]).includes(backend)))
    throw Error('builtin 引擎的 backend 必须是受支持的内置后端标识')
  if (engine === 'builtin' && id !== backend)
    throw Error('builtin 插件的 id 必须与 backend 一致，避免多个实例争用同一后端')
  if (engine === 'declarative' && backend !== undefined) throw Error('declarative 引擎不需要 backend 字段')

  const preferencesRaw = obj.preferences === undefined ? [] : obj.preferences
  if (!Array.isArray(preferencesRaw) || preferencesRaw.length > 12) throw Error('preferences 最多 12 项')
  const preferences = preferencesRaw.map((field, i) => preferenceField(field, engine, i))
  const prefKeys = new Set<string>()
  for (const field of preferences) {
    if (prefKeys.has(field.key)) throw Error(`preferences.key 重复：${field.key}`)
    prefKeys.add(field.key)
  }

  const defaultsObj = obj.defaults === undefined ? {} : plainObject(obj.defaults, 'defaults')
  if (engine !== 'builtin' && Object.keys(defaultsObj).length) throw Error('declarative 插件的默认值请写在 preferences 中')
  if (Object.keys(defaultsObj).length > 20) throw Error('defaults 最多 20 项')
  const defaults: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(defaultsObj)) {
    if (!/^[a-z][A-Za-z0-9]{0,31}$/.test(key) || coreOnlyKeys.has(key) || key === id || prefKeys.has(key))
      throw Error(`defaults 包含保留键或重复键 ${key}`)
    if (typeof value === 'string') defaults[key] = text(value, `defaults.${key}`, 200, true)
    else if (typeof value === 'boolean') defaults[key] = value
    else defaults[key] = finite(value, `defaults.${key}`)
  }

  let source: DeclarativeSource | undefined
  if (obj.source !== undefined) {
    if (engine !== 'declarative') throw Error('只有 declarative 插件可以声明 source')
    const s = plainObject(obj.source, 'source')
    onlyKeys(s, ['type', 'url', 'intervalSec', 'bindings', 'items'], 'source')
    if (s.type !== 'httpJson') throw Error('source.type 目前仅支持 httpJson')
    const rawUrl = text(s.url, 'source.url', 2048)
    const prefNames = new Set(preferences.map((p) => p.key))
    template(rawUrl, 'source.url', 2048, prefNames)
    const authority = /^https?:\/\/([^/?#]+)/i.exec(rawUrl)?.[1]
    if (!authority || authority.includes('{{') || /[\\\s]/.test(authority)) throw Error('source.url 需要固定的域名与端口')
    assertSafeHttpUrl(rawUrl.includes('{{') ? rawUrl.replace(/\{\{\s*[a-zA-Z][A-Za-z0-9]{0,30}\s*\}\}/g, 'x') : rawUrl)

    const bindingsObj = s.bindings === undefined ? {} : plainObject(s.bindings, 'source.bindings')
    const bindingEntries = Object.entries(bindingsObj)
    if (bindingEntries.length > 16) throw Error('source.bindings 最多 16 项')
    const bindings: Record<string, string> = {}
    for (const [key, pointer] of bindingEntries) {
      if (!localKeyPattern.test(key) || unsafeProps.has(key) || prefNames.has(key)) throw Error(`source.bindings 键名无效或重复：${key}`)
      bindings[key] = validPointer(pointer, `source.bindings.${key}`)
    }
    let items: DeclarativeSource['items']
    if (s.items !== undefined) {
      const itemObj = plainObject(s.items, 'source.items')
      onlyKeys(itemObj, ['pointer', 'title', 'subtitle', 'maxItems'], 'source.items')
      items = {
        pointer: validPointer(itemObj.pointer, 'source.items.pointer'),
        title: template(itemObj.title, 'source.items.title', 80),
        ...(itemObj.subtitle !== undefined ? { subtitle: template(itemObj.subtitle, 'source.items.subtitle', 120) } : {}),
        maxItems: itemObj.maxItems === undefined ? 5 : integer(itemObj.maxItems, 'source.items.maxItems', 1, 10),
      }
    }
    source = {
      type: 'httpJson',
      url: rawUrl,
      intervalSec: s.intervalSec === undefined ? 30 : integer(s.intervalSec, 'source.intervalSec', 10, 3600),
      bindings,
      ...(items ? { items } : {}),
    }
  }

  let view: DeclarativeView | undefined
  if (engine === 'declarative') {
    const v = obj.view === undefined ? undefined : plainObject(obj.view, 'view')
    if (!v) throw Error('declarative 插件需要 view 声明')
    onlyKeys(v, ['button', 'lines'], 'view')
    const scopeNames = new Set([
      ...preferences.map((p) => p.key),
      ...Object.keys(source?.bindings ?? {}),
    ])
    const linesRaw = v.lines === undefined ? [] : v.lines
    if (!Array.isArray(linesRaw) || linesRaw.length > 10) throw Error('view.lines 最多 10 行')
    view = {
      button: template(v.button, 'view.button', 80, scopeNames),
      lines: linesRaw.map((line, i) => template(line, `view.lines[${i}]`, 120, scopeNames)),
    }
  }

  const order = obj.order === undefined ? 100 : integer(obj.order, 'order', 0, 10000)
  const defaultEnabled = obj.defaultEnabled === undefined ? false : obj.defaultEnabled
  if (typeof defaultEnabled !== 'boolean') throw Error('defaultEnabled 必须是布尔值')
  const icon = obj.icon === undefined ? undefined : text(obj.icon, 'icon', 20)
  if (icon && !iconNames.has(icon)) throw Error(`icon 必须是 ${[...iconNames].join(' / ')} 之一`)

  return {
    manifestVersion: 1,
    id,
    label: text(obj.label, 'label', 24),
    width: integer(obj.width, 'width', 36, 240),
    compactWidth: integer(obj.compactWidth, 'compactWidth', 32, 200),
    ...(obj.hint !== undefined ? { hint: text(obj.hint, 'hint', 200) } : {}),
    ...(icon ? { icon } : {}),
    order,
    engine,
    ...(backend ? { backend } : {}),
    defaultEnabled,
    preferences,
    defaults,
    ...(source ? { source } : {}),
    ...(view ? { view } : {}),
  }
}

export function ownedManifestPrefKeys(manifest: PluginManifest): string[] {
  const keys = [
    manifest.id,
    ...manifest.preferences.map((p) =>
      manifest.engine === 'builtin' ? p.key : pluginPrefKey(manifest.id, p.key),
    ),
    ...Object.keys(manifest.defaults),
  ]
  return [...new Set(keys)]
}
