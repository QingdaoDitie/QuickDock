<script setup lang="ts">
import { ref, watch, computed, nextTick } from 'vue'
import { mergeTools, toolKey } from '../../../shared/prefs'
import { splitRules } from '../../../shared/draftTools'
import { activePluginManifests, pluginKinds, pluginRegistry, type PluginPreferenceField } from '../../../shared/plugins'
import type { DraftToken, Prefs, Tool, City } from '../../../shared/contracts'
import PluginLayout from './PluginLayout.vue'
import { pluginIcon } from '../pluginIcons'
import Updates from './Updates.vue'
import DockPreview from './DockPreview.vue'
import Level from './Level.vue'
import ShortcutInput from './ShortcutInput.vue'
import { themes } from '../theme'
import {
  Sun,
  Moon,
  Monitor,
  Check,
  Search,
  Plus,
  Wrench,
  ArrowUp,
  ArrowDown,
  Trash2,
  GripVertical,
  ImagePlus,
  RotateCcw,
  RefreshCw,
  FolderOpen,
  X,
} from '@lucide/vue'
const p = defineModel<Prefs>({ required: true })
const props = defineProps<{
  saved: Prefs
  draftToken: () => DraftToken
  group: string
  tab: string
  icons: Record<string, string>
  autoStart: boolean
  disabled: boolean
  visibleTools: Tool[]
  selectedVisible: number
  toolSelection: Set<string>
  toolFocus: string
}>()
const toolFilter = defineModel<string>('toolFilter', { default: '' })
const toolSelection = defineModel<Set<string>>('toolSelection', { required: true })
const emit = defineEmits<{
  chooseIcon: [Tool]
  resetTool: [Tool]
  scanned: [Record<string, string>]
  login: []
  import: []
  previous: []
  export: []
  exportDiagnostics: []
  guide: []
  bulk: [action: 'enable' | 'disable' | 'top' | 'bottom']
  message: [string]
}>()
const api = window.quickDock
const pluginIssues = ref<string[]>([])
const origins = Object.fromEntries(activePluginManifests().filter(m => m.source).map(m => [m.id, new URL(m.source!.url).origin]))
if (props.group === 'widgets') void api.pluginIssues().then(r => {
  if (r.ok) pluginIssues.value = r.value
})
const query = ref('')
const results = ref<City[]>([])
const searching = ref(false)
const drag = ref(-1)
const barToggles = {
  showTools: ['工具箱', Wrench],
  showSearch: ['快速搜索', Search],
  showAdd: ['添加入口', Plus],
} as const
let searchId = 0
watch(
  () => [p.value.weatherSource, query.value],
  () => {
    searchId++
    results.value = []
    searching.value = false
  },
)
async function city() {
  const id = ++searchId
  searching.value = true
  const r = await api.city(query.value, p.value.weatherSource)
  if (id !== searchId) return
  searching.value = false
  results.value = r.ok ? r.value : []
  emit('message', !r.ok ? r.message : r.value.length ? '' : '未找到城市，请尝试地级市或拼音')
}
function selectCity(c: City) {
  Object.assign(p.value, { city: c.name, lat: c.lat, lon: c.lon, locationKey: c.locationKey ?? '' })
  results.value = []
  query.value = ''
}
const scanning = ref(false)
async function scan(root?: string) {
  if (scanning.value) return
  scanning.value = true
  const draft = p.value
  const r = await api.scan(root, draft.iconUpscale, draft.scanExclude).finally(() => {
    scanning.value = false
  })
  if (draft !== p.value) return
  if (!r.ok) return emit('message', r.message)
  if (!r.value) return
  p.value.root = r.value.root
  const { added, skipped } = mergeTools(p.value.tools, r.value.tools)
  p.value.tools.push(...added)
  emit('scanned', r.value.icons)
  // P41: say what was skipped and by which rule, so a short result is never a mystery.
  const dropped = (r.value.skipped ?? []).reduce((n, s) => n + s.count, 0)
  const byRule = (r.value.skipped ?? [])
    .filter((s) => s.rule !== '内置过滤')
    .map((s) => s.rule + ' ' + s.count)
    .join('，')
  emit(
    'message',
    (added.length
      ? '新增 ' + added.length + ' 个未勾选工具，原有选择已保留'
      : '没有新工具，原有选择已保留') +
      (skipped ? '。已达上限，跳过 ' + skipped + ' 个' : '') +
      (dropped ? '。排除 ' + dropped + ' 项' + (byRule ? '（' + byRule + '）' : '') : ''),
  )
}
// Indices refer to the full list even while a filter is active.
const at = (t: Tool) => p.value.tools.indexOf(t)
function move(from: number, to: number) {
  if (from < 0 || from === to || to < 0 || to >= p.value.tools.length) return
  p.value.tools.splice(to, 0, p.value.tools.splice(from, 1)[0])
}
async function add() {
  const r = await api.pick('app')
  if (!r.ok || !r.value) return
  const path = r.value
  if (!/\.(exe|lnk)$/i.test(path)) return emit('message', '仅支持 EXE 或快捷方式')
  if (p.value.tools.some((t) => toolKey(t.path) === toolKey(path)))
    return emit('message', '工具已在列表中')
  p.value.tools.push({
    id: crypto.randomUUID(),
    path,
    name: path
      .split(/[\\/]/)
      .pop()!
      .replace(/\.[^.]+$/, ''),
    enabled: true,
  })
}
// P07: the selection only ever contains rows that pass the current filter.
function toggle(id: string, on: boolean) {
  const next = new Set(toolSelection.value)
  if (on) next.add(id)
  else next.delete(id)
  toolSelection.value = next
}
function selectVisible(on: boolean) {
  const next = new Set(toolSelection.value)
  for (const t of props.visibleTools) {
    if (on) next.add(t.id)
    else next.delete(t.id)
  }
  toolSelection.value = next
}
watch(
  () => props.toolFocus,
  async (id) => {
    if (!id) return
    await nextTick()
    document.querySelector<HTMLElement>('[data-tool-id="' + id + '"]')?.scrollIntoView({ block: 'center' })
  },
)
const ruleHint = computed(() => {
  const rules = splitRules(p.value.scanExclude)
  return rules.length ? '扫描时跳过匹配的文件或目录：' + rules.join('、') : '留空则使用内置过滤；例如 *setup*;helper\\'
})
// P12: an optional player path; the built-in lookup stays when it is empty.
const playerBusy = ref(false)
async function pickPlayer() {
  const r = await api.pick('app')
  if (!r.ok) return emit('message', r.message)
  if (r.value) p.value.playerPath = r.value
}
async function testPlayer() {
  playerBusy.value = true
  try {
    const r = await api.playerTest(p.value.playerPath)
    emit('message', r.ok ? (p.value.playerPath ? '播放器路径可用' : '') : r.message)
  } finally {
    playerBusy.value = false
  }
}
function disableAllPlugins() {
  for (const kind of pluginKinds) p.value[kind] = false
}
async function openPlugins() {
  const result = await api.openPluginDirectory()
  emit('message', result.ok ? '将 .plugin.json 文件放入此目录，退出并重新启动 QuickDock 后生效。' : result.message)
}
// Manifest fields are validated by the host and can include third-party preference names.
const pluginValues = computed(() => p.value as Record<string, unknown>)
function onPluginNumber(field: Extract<PluginPreferenceField, { kind: 'number' }>, event: Event) {
  const input = event.target as HTMLInputElement
  if (event.type === 'input' && !input.validity.valid) return
  if (Number.isFinite(input.valueAsNumber)) {
    const value = input.step === 'any' ? input.valueAsNumber : Math.round(input.valueAsNumber)
    pluginValues.value[field.key] = Math.max(field.min, Math.min(field.max, value))
  }
  if (event.type === 'change') input.value = String(pluginValues.value[field.key])
}
const shortcutProbes = ref<Record<string, string>>({})
function probeProblem(id: string, text: string) {
  shortcutProbes.value = { ...shortcutProbes.value, [id]: text }
}
const hoverOptions = computed(() =>
  !p.value.hover ? 0 : p.value.hoverStrength === 'strong' ? 2 : 1,
)
function setHover(index: number) {
  p.value.hover = index > 0
  p.value.hoverStrength = index === 2 ? 'strong' : 'light'
}
const mode = computed(() => (p.value.followSystem ? 2 : p.value.dark ? 1 : 0))
function setMode(index: number) {
  p.value.followSystem = index === 2
  if (index < 2) p.value.dark = index === 1
}
const hotWidths = [30, 50, 75, 100]
function onHotWidth(event: Event) {
  const input = event.target as HTMLInputElement
  // Let the user type a partial number, but keep valid input ready for Ctrl+S before blur.
  if (event.type === 'input') {
    if (input.validity.valid && Number.isFinite(input.valueAsNumber)) p.value.hotWidth = input.valueAsNumber
    return
  }
  if (Number.isFinite(input.valueAsNumber))
    p.value.hotWidth = Math.max(5, Math.min(100, Math.round(input.valueAsNumber)))
  input.value = String(p.value.hotWidth)
}
</script>
<template>
  <fieldset :disabled="disabled">
    <template v-if="tab === 'tools'">
      <div class="row">
        <h3>下拉工具栏 · {{ p.tools.filter((t) => t.enabled).length }}</h3>
        <button
          v-if="p.root"
          type="button"
          class="rescan"
          title="重新扫描目录并刷新工具图标，保留自定义图标"
          :disabled="scanning"
          @click="scan(p.root)"
        >
          <RefreshCw />重新扫描
        </button>
        <button type="button" class="scan" :disabled="scanning" @click="scan()">
          {{ p.root ? '更换目录' : '扫描目录' }}
        </button>
        <button type="button" @click="add">添加工具</button>
      </div>
      <p>{{ p.root || '拖入 EXE 或快捷方式' }}　勾选显示，拖动排序，点击图标更换。</p>
      <label class="exclude" title="规则用分号分隔，支持 * 和 ?；以反斜杠结尾的规则只匹配目录">
        <span>排除规则</span>
        <input
          type="text"
          v-model="p.scanExclude"
          aria-label="扫描排除规则"
          placeholder="例如 *setup*;*unins*;helper\"
        />
      </label>
      <p class="hint">{{ ruleHint }}</p>
      <div class="bulk" role="group" aria-label="批量操作">
        <input
          type="checkbox"
          class="select-all"
          aria-label="全选筛选结果"
          :checked="visibleTools.length > 0 && selectedVisible === visibleTools.length"
          :indeterminate="selectedVisible > 0 && selectedVisible < visibleTools.length" @change="selectVisible(($event.target as HTMLInputElement).checked)"
        />
        <input
          type="search"
          class="filter"
          v-model="toolFilter"
          aria-label="筛选工具"
          placeholder="筛选名称或路径"
        />
        <span class="count" data-selected-count>已选 {{ selectedVisible }} 项{{ toolFilter.trim() ? '（仅作用于筛选结果）' : '' }}</span>
        <button type="button" data-bulk="enable" :disabled="!selectedVisible" @click="emit('bulk', 'enable')">启用选中</button>
        <button type="button" data-bulk="disable" :disabled="!selectedVisible" @click="emit('bulk', 'disable')">禁用选中</button>
        <button type="button" data-bulk="top" :disabled="!selectedVisible" title="移到顶部" @click="emit('bulk', 'top')"><ArrowUp /></button>
        <button type="button" data-bulk="bottom" :disabled="!selectedVisible" title="移到底部" @click="emit('bulk', 'bottom')"><ArrowDown /></button>
      </div>
      <p v-if="!visibleTools.length && p.tools.length" class="hint">没有匹配筛选条件的工具。</p>
      <div
        class="tool"
        v-for="t in visibleTools"
        :key="t.id"
        :data-tool-id="t.id"
        draggable="true"
        @dragstart="drag = at(t)"
        @dragend="drag = -1"
        @drop.prevent="move(drag, at(t))"
      >
        <input
          type="checkbox"
          class="select"
          :aria-label="'选择 ' + t.name"
          :checked="toolSelection.has(t.id)"
          @change="toggle(t.id, ($event.target as HTMLInputElement).checked)"
        />
        <GripVertical :size="15" /><input
          role="switch"
          type="checkbox"
          v-model="t.enabled"
          :aria-label="t.name"
        />
        <button type="button" class="tool-icon" title="更换工具图标" @click="emit('chooseIcon', t)">
          <img v-if="icons[t.id]" :src="icons[t.id]" width="22" height="22" alt="" draggable="false" />
          <ImagePlus v-else />
        </button>
        <button type="button" v-if="t.icon" title="恢复工具默认图标" @click="emit('resetTool', t)">
          <RotateCcw />
        </button>
        <input type="text" v-model="t.name" :title="t.path" />
        <button title="上移" type="button" @click="move(at(t), at(t) - 1)"><ArrowUp /></button>
        <button title="下移" type="button" @click="move(at(t), at(t) + 1)"><ArrowDown /></button>
        <button title="移除" type="button" @click="p.tools.splice(at(t), 1)"><Trash2 /></button>
      </div>
    </template>
    <div class="preferences" v-else>
      <template v-if="group === 'appearance'">
        <div class="heading">
          <h2>外观</h2>
          <div class="segment" role="group" aria-label="显示模式">
            <button type="button" data-mode="light" :aria-pressed="mode === 0" @click="setMode(0)"><Sun />浅色</button>
            <button type="button" data-mode="dark" :aria-pressed="mode === 1" @click="setMode(1)"><Moon />深色</button>
            <button type="button" data-mode="system" :aria-pressed="mode === 2" @click="setMode(2)"><Monitor />跟随系统</button>
          </div>
        </div>
        <div class="card">
          <h3>主题配色</h3>
          <div class="palettes">
            <button
              v-for="(theme, key) in themes"
              :key="key"
              type="button"
              :data-theme="key"
              :aria-pressed="p.theme === key"
              @click="p.theme = key"
              :style="theme[p.dark ? 'dark' : 'light']"
            >
              <i><Check v-if="p.theme === key" /></i>{{ theme.name }}
            </button>
          </div>
          <DockPreview :prefs="p" :icons="icons" />
        </div>
        <div class="card">
          <Level
            :saved="saved"
            v-for="kind in ['density', 'opacity']"
            :key="kind"
            :kind="kind"
            v-model="p"
          />
          <div class="setting-line level">
            <span>悬停放大<small>减少动画时仍遵循此档位</small></span>
            <div class="segment" role="group" aria-label="悬停放大" data-level="hover">
              <button type="button" :aria-pressed="hoverOptions === 0" @click="setHover(0)">关闭</button>
              <button type="button" :aria-pressed="hoverOptions === 1" @click="setHover(1)">轻微</button>
              <button type="button" :aria-pressed="hoverOptions === 2" @click="setHover(2)">明显</button>
            </div>
          </div>
          <label class="setting-line" title="本地增强低分辨率图标，保留原图。保存后应用到主栏和工具栏。">
            <span>图标超分 <b class="beta">Beta</b></span>
            <input name="iconUpscale" type="checkbox" v-model="p.iconUpscale" />
          </label>
        </div>
        <div class="card">
          <h3>文字与点击区域</h3>
          <label class="setting-line" title="主栏每个入口下方常显名称">
            <span>常显入口名称</span>
            <input name="alwaysShowLabels" type="checkbox" v-model="p.alwaysShowLabels" />
          </label>
          <label class="setting-line" title="扩大主栏图标的点击范围，不改变图标尺寸">
            <span>更大点击区域</span>
            <input name="largeTargets" type="checkbox" v-model="p.largeTargets" />
          </label>
        </div>
      </template>
      <template v-if="group === 'widgets'">
        <div class="heading">
          <h2>插件管理</h2>
          <button type="button" class="open-plugins" data-action="open-plugins" @click="openPlugins"
            title="添加或移除 .plugin.json 文件后，请退出并重新启动 QuickDock">
            <FolderOpen />插件目录
          </button>
          <button
            type="button"
            class="disable-all"
            data-action="disable-all-plugins"
            :disabled="pluginKinds.every((kind) => !p[kind])"
            @click="disableAllPlugins"
          >
            全部关闭
          </button>
        </div>
        <DockPreview :prefs="p" :icons="icons" />
        <details v-if="pluginIssues.length" class="card plugin-hint problem">
          <summary>插件加载遇到问题（{{ pluginIssues.length }}）</summary>
          <p v-for="issue in pluginIssues" :key="issue">{{ issue }}</p>
        </details>
        <PluginLayout v-if="pluginKinds.length" v-model="p" :disabled="disabled" />
        <p v-else>当前没有已加载的插件。</p>
        <div class="card">
          <h3>主栏按钮</h3>
          <label class="setting-line" v-for="([name, icon], key) in barToggles" :key="key">
            <component :is="icon" :size="19" />{{ name
            }}<input type="checkbox" v-model="p[key]" :name="key" />
          </label>
          <label class="setting-line" title="插件在栏上只显示紧凑内容；空间不足时也会自动紧凑">
            <span>始终紧凑显示插件</span>
            <input name="compactWidgets" type="checkbox" v-model="p.compactWidgets" />
          </label>
          <p>工具箱、快速搜索和添加入口隐藏后，仍可从托盘右键菜单使用。</p>
        </div>
        <div class="plugin-settings">
          <div
            v-for="kind in pluginKinds"
            :key="kind"
            class="card plugin-card"
            :class="{ off: !p[kind] }"
            :data-plugin="kind"
          >
            <div class="plugin-head">
              <component :is="pluginIcon(kind)" :size="20" class="accent" />
              <span class="plugin-name">
                {{ pluginRegistry[kind].label }}
              </span>
              <input
                type="checkbox"
                role="switch"
                v-model="p[kind]"
                :name="kind"
                :aria-label="pluginRegistry[kind].label + ' 启用'"
              />
            </div>
            <div class="plugin-prefs">
              <p v-if="pluginRegistry[kind].engine === 'declarative'" class="plugin-hint">
                外部插件 · {{ kind }} · {{ origins[kind] ? '启用后访问 ' + origins[kind] : '离线显示' }}
              </p>
              <label
                v-for="field in pluginRegistry[kind].preferences"
                :key="field.key"
                class="setting-line"
              >
                <span>{{ field.label }}<small v-if="field.hint">{{ field.hint }}</small></span>
                <input
                  v-if="field.kind === 'switch'"
                  type="checkbox"
                  :name="field.key"
                  v-model="pluginValues[field.key]"
                />
                <select
                  v-else-if="field.kind === 'select'"
                  :name="field.key"
                  v-model="pluginValues[field.key]"
                >
                  <option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option>
                </select>
                <span v-else class="number-field">
                  <input
                    type="number"
                    :name="field.key"
                    :min="field.min"
                    :max="field.max"
                    :step="pluginRegistry[kind].engine === 'declarative' ? 'any' : 1"
                    :value="Number(pluginValues[field.key])"
                    @input="onPluginNumber(field, $event)"
                    @change="onPluginNumber(field, $event)"
                  />
                  <small v-if="field.unit">{{ field.unit }}</small>
                </span>
              </label>
              <p v-if="pluginRegistry[kind].hint && (kind === 'weather' || pluginRegistry[kind].engine === 'declarative')" class="plugin-hint">{{ pluginRegistry[kind].hint }}</p>
              <template v-if="kind === 'music' && p.music">
                <p class="plugin-hint">优先读取系统音乐文件夹下 Lyrics 目录中的「歌手 - 歌名.lrc」；在线歌词缺少本地匹配时才向 LRCLIB 查询。</p>
                <label class="setting-line" for="player-path">默认播放器</label>
                <div class="row player">
                  <input id="player-path" type="text" v-model="p.playerPath" aria-label="默认播放器路径" placeholder="留空时自动查找 QQ 音乐" />
                  <button type="button" title="选择播放器程序" @click="pickPlayer"><FolderOpen />选择</button>
                  <button type="button" data-action="test-player" :disabled="playerBusy || !p.playerPath" @click="testPlayer"><Check />测试</button>
                  <button type="button" v-if="p.playerPath" title="清除默认播放器" aria-label="清除默认播放器" @click="p.playerPath = ''"><X /></button>
                </div>
                <p class="plugin-hint">“打开播放器”优先使用此路径；路径不可用时会提示，不会自动换成其他程序。</p>
              </template>
            </div>
          </div>
        </div>
        <p>保存后应用修改。关闭插件会保留它的位置。</p>
      </template>
      <template v-if="group === 'weather' && pluginKinds.includes('weather')">
        <h2>天气</h2>
        <div class="card">
          <label class="setting-line"
            >在 Dock 栏显示天气<input type="checkbox" v-model="p.weather"
          /></label>
          <Level :saved="saved" kind="source" v-model="p" />
          <Level :saved="saved" kind="refresh" v-model="p" />
          <label class="setting-line"
            >降雨变化提醒<input type="checkbox" v-model="p.rainChanges" :disabled="!p.weather"
          /></label>
          <label v-if="p.weatherSource === 'xiaomi'" class="setting-line"
            >气象灾害预警<input type="checkbox" v-model="p.weatherAlerts" :disabled="!p.weather"
          /></label>
          <p v-if="p.weather">
            {{
              p.weatherSource === 'xiaomi'
                ? '气象预警和短临降水来自小米天气。'
                : 'Open-Meteo 支持降雨提醒。切换至小米天气可接收气象预警。'
            }}{{
              p.rainChanges || (p.weatherSource === 'xiaomi' && p.weatherAlerts)
                ? '开启提醒后，Dock 隐藏时也会定时查询。'
                : ''
            }}
          </p>
        </div>
        <div class="card">
          <h3>当前城市 · {{ p.city }}</h3>
          <div class="row city">
            <input
              type="text"
              v-model="query"
              @keydown.enter.prevent="city"
              placeholder="输入城市名"
              aria-label="搜索城市"
            />
            <button type="button" :disabled="searching || !query.trim()" @click="city">
              <Search />{{ searching ? '查询中' : '搜索' }}
            </button>
          </div>
          <button
            type="button"
            class="place"
            v-for="r in results"
            :key="r.name + r.lat + r.lon"
            @click="selectCity(r)"
          >
            {{ r.name }}
          </button>
          <p>
            {{
              p.weatherSource === 'xiaomi'
                ? '小米天气提供实时天气和七天预报。'
                : 'Open-Meteo 还提供未来 12 小时降水概率。'
            }}搜索和预报使用所选服务，坐标保留两位小数。
          </p>
        </div>
      </template>
      <template v-if="group === 'motion'">
        <h2>唤出与动画</h2>
        <div class="card">
          <Level
            :saved="saved"
            v-for="kind in ['screen', 'area']"
            :key="kind"
            :kind="kind"
            v-model="p"
          />
          <div class="setting-line hot-width-setting">
            <span>横向触发宽度<small>从顶部中央向两侧延伸</small>
              <span class="edge-preview" aria-hidden="true"><i :style="{ width: p.hotWidth + '%' }" /></span>
            </span>
            <div class="hot-width-options">
              <div class="segment" role="group" aria-label="横向触发宽度" data-hot-width>
                <button type="button" v-for="w in hotWidths" :key="w" :aria-pressed="p.hotWidth === w" @click="p.hotWidth = w">
                  {{ w === 100 ? '全宽' : w + '%' }}
                </button>
              </div>
              <label title="自定义宽度，范围 5%–100%">
                <input type="number" name="hotWidth" aria-label="横向触发宽度百分比" min="5" max="100" step="1"
                  :value="p.hotWidth" @input="onHotWidth" @change="onHotWidth" />
                %
              </label>
            </div>
          </div>
          <Level :saved="saved" kind="delay" v-model="p" />
          <div class="setting-line shortcut-setting">
            <span>唤出快捷键<small v-if="shortcutProbes.preview" class="problem">{{ shortcutProbes.preview }}</small></span>
            <ShortcutInput v-model="p.shortcut" owner-id="preview" label="唤出快捷键" @problem="probeProblem('preview', $event)" />
          </div>
          <div class="setting-line shortcut-setting">
            <span>搜索快捷键<small>不唤出 Dock，直接打开搜索</small><small v-if="shortcutProbes.search" class="problem">{{ shortcutProbes.search }}</small></span>
            <ShortcutInput v-model="p.searchShortcut" owner-id="search" label="搜索快捷键" @problem="probeProblem('search', $event)" />
          </div>
          <label class="setting-line" title="锁定后主栏不能拖动排序；拖入和移除前会先确认">
            <span>锁定主栏布局</span>
            <input name="lockLayout" type="checkbox" v-model="p.lockLayout" />
          </label>
        </div>
        <div class="card">
          <Level :saved="saved" kind="animation" v-model="p" />
          <Level :saved="saved" kind="startup" v-model="p" />
        </div>
      </template>
      <template v-if="group === 'system'">
        <h2>系统与备份</h2>
        <Updates :draft-token="draftToken">
          <div class="card">
            <label class="setting-line"
              >开机自启<input type="checkbox" :checked="autoStart" @click.prevent="emit('login')"
            /></label>
            <p>安装版登录 Windows 时在托盘启动。开启会替换旧版同名启动项。</p>
          </div>
        </Updates>
        <div class="card">
          <h3>配置备份</h3>
          <p>
            入口、工具和偏好保存在本机 SQLite 数据库中。保存前自动备份上一版，导入和导出使用 JSON 文件。
          </p>
          <div class="row">
            <button type="button" @click="emit('previous')">导入旧版数据</button>
            <button type="button" @click="emit('import')">导入配置</button
            ><button type="button" @click="emit('export')">导出已保存配置</button>
          </div>
          <p>导出内容包括启动参数和本地路径，请妥善保管。</p>
        </div>
        <!-- P14: spell out which files a complete migration needs beyond the JSON export. -->
        <div class="card">
          <h3>完整迁移需要哪些文件</h3>
          <ul class="files">
            <li><b>JSON 导出</b>：入口、工具、偏好（含别名、标签、快捷键）。不含图标文件、工具程序和账户数据。</li>
            <li><b>完整备份</b>：退出程序后复制整个配置目录，包括 quickdock.sqlite、quickdock.backup.json、icons、tool-icons-v1、imported-dock，以及升级前的 quickdock.sqlite.v1.bak。</li>
            <li><b>不随配置迁移</b>：工具程序本身、播放器、各 AI 工具的登录信息与额度文件。</li>
          </ul>
          <p>换机或重装前请先完整备份；回退到旧版本时可用 quickdock.sqlite.v1.bak 恢复升级前的数据库。</p>
        </div>
        <div class="card">
          <div class="row">
            <button type="button" data-action="export-diagnostics" title="导出前可预览；不包含路径、参数、账户和歌曲" @click="emit('exportDiagnostics')">导出脱敏诊断</button>
            <button type="button" data-action="guide" @click="emit('guide')">使用引导</button>
          </div>
          <p>诊断只记录版本、窗口角色、错误类别和耗时，保存在本机，不会自动上传。</p>
        </div>
      </template>
    </div>
  </fieldset>
</template>
<style scoped>
.beta {
  display: inline-block;
  margin-left: 5px;
  vertical-align: 1px;
  border-radius: 9px;
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
  font-size: 11px;
  padding: 1px 7px;
  font-weight: 600;
}
fieldset {
  padding: 0;
  margin: 0;
  border: 0;
  min-width: 0;
}
h3 {
  font-size: 15px;
  margin: 20px 0 10px;
  flex: 1;
}
.row h3 {
  margin: 0;
  white-space: nowrap;
}
.row button {
  white-space: nowrap;
}
.tool .tool-icon {
  width: 30px;
  height: 30px;
  flex: none;
  padding: 4px;
}
.tool .tool-icon:hover:not(:disabled) {
  background: var(--primaryContainer);
}
h3:first-child {
  margin-top: 0;
}
.row,
.tool,
label {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}
.tool {
  flex-wrap: nowrap;
  padding: 5px 0;
  border-bottom: 1px solid var(--outlineVariant);
}
.tool .select {
  flex: none;
}
.tool button {
  padding: 6px;
  background: none;
}
button {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
input,
select {
  min-width: 0;
  border: 1px solid var(--outlineVariant);
  padding: 6px;
  border-radius: 6px;
  accent-color: var(--primary);
}
input[type='text'] {
  flex: 1;
}
p {
  font-size: 12px;
  color: var(--onSurfaceVariant);
  overflow-wrap: anywhere;
}
input,
select {
  background: var(--surfaceContainerLow);
  color: var(--onSurface);
}
.place {
  margin: 8px 6px 0 0;
}
.exclude {
  margin-top: 10px;
}
.exclude span {
  font-size: 13px;
  font-weight: 500;
}
.exclude input {
  flex: 1;
}
.hint {
  margin: 4px 0 8px;
}
.bulk {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 8px 10px;
  margin-bottom: 6px;
  border-radius: 14px;
  background: var(--surfaceContainer);
}
.bulk button {
  padding: 5px 10px;
  border-radius: 12px;
}
.bulk .filter {
  width: 180px;
}
.bulk .count {
  font-size: 12px;
  color: var(--onSurfaceVariant);
}
.open-plugins { margin-left: auto; }
.open-plugins, .disable-all {
  padding: 8px 14px;
  border-radius: 18px;
}
.plugin-settings {
  display: grid;
  gap: 10px;
}
.preferences .plugin-card {
  padding-top: 12px;
  padding-bottom: 12px;
}
.plugin-card.off .plugin-name {
  color: var(--onSurfaceVariant);
}
.plugin-head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.plugin-name {
  flex: 1;
  overflow-wrap: anywhere;
  font-weight: 600;
}
.plugin-prefs {
  margin-top: 6px;
}
.plugin-hint {
  font-size: 12px;
  overflow-wrap: anywhere;
}
.plugin-prefs .setting-line > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.plugin-prefs select { max-width: 55%; }
.number-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.number-field input {
  width: 86px;
}
.player input {
  flex: 1;
}
.shortcut-setting {
  flex-wrap: wrap;
}
.shortcut-setting > span {
  display: grid;
  gap: 2px;
}
.shortcut-setting small {
  margin: 0;
}
.problem {
  color: var(--error);
}
.preferences .hot-width-setting {
  flex-wrap: wrap;
  padding: 10px 0;
  row-gap: 7px;
}
.edge-preview, .edge-preview i {
  display: block;
  height: 4px;
  border-radius: 2px;
}
.edge-preview {
  margin-top: 6px;
  background: var(--outlineVariant);
}
.edge-preview i {
  margin: auto;
  background: var(--primary);
}
.hot-width-options {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}
.hot-width-options .segment button { padding-inline: 10px; }
.hot-width-options input {
  width: 66px;
}
.files {
  margin: 4px 0 8px;
  padding-left: 18px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--onSurfaceVariant);
}
</style>
<style src="./preferences.css"></style>
