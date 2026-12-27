<script setup lang="ts">
import { ref, watch } from 'vue'
import { ArrowUp, ArrowDown, Trash2, GripVertical, ImagePlus, RotateCcw, RefreshCw } from '@lucide/vue'
import { mergeTools, toolKey } from '../../../shared/prefs'
import Updates from './Updates.vue'
import Level from './Level.vue'
import { themes } from '../theme'
import {
  Sun,
  Moon,
  Check,
  Search,
  Plus,
  Settings,
  CloudSun,
  Wrench,
  Cpu,
  Music,
  ChartPie,
} from '@lucide/vue'
import type { Prefs, Tool, City } from '../../../shared/contracts'
const p = defineModel<Prefs>({ required: true })
defineProps<{
  saved: Prefs
  group: string
  tab: string
  icons: Record<string, string>
  autoStart: boolean
  disabled: boolean
}>()
const emit = defineEmits<{
  chooseIcon: [Tool]
  resetTool: [Tool]
  scanned: [Record<string, string>]
  login: []
  import: []
  previous: []
  export: []
  message: [string]
}>()
const api = window.quickDock
const query = ref('')
const results = ref<City[]>([])
const searching = ref(false)
const drag = ref(-1)
const toggles = {
  showSearch: ['快速搜索', Search],
  showAdd: ['添加入口', Plus],
  weather: ['天气预报', CloudSun],
  device: ['设备状态', Cpu],
  music: ['系统媒体', Music],
  quota: ['AI 额度', ChartPie],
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
  const r = await api.scan(root, draft.iconUpscale).finally(() => {
    scanning.value = false
  })
  if (draft !== p.value) return
  if (!r.ok) return emit('message', r.message)
  if (!r.value) return
  p.value.root = r.value.root
  const { added, skipped } = mergeTools(p.value.tools, r.value.tools)
  p.value.tools.push(...added)
  emit('scanned', r.value.icons)
  emit(
    'message',
    (added.length
      ? '新增 ' + added.length + ' 个未勾选工具，原有选择已保留'
      : '没有新工具，原有选择已保留') + (skipped ? '。已达上限，跳过 ' + skipped + ' 个' : ''),
  )
}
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
      <div
        class="tool"
        v-for="(t, i) in p.tools"
        :key="t.id"
        draggable="true"
        @dragstart="drag = i"
        @dragend="drag = -1"
        @drop.prevent="move(drag, i)"
      >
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
        <button title="上移" type="button" @click="move(i, i - 1)"><ArrowUp /></button>
        <button title="下移" type="button" @click="move(i, i + 1)"><ArrowDown /></button>
        <button title="移除" type="button" @click="p.tools.splice(i, 1)"><Trash2 /></button>
      </div>
    </template>
    <div class="preferences" v-else>
      <template v-if="group === 'appearance'">
        <div class="heading">
          <h2>外观</h2>
          <div class="segment" role="group" aria-label="显示模式">
            <button type="button" :aria-pressed="!p.dark" @click="p.dark = false"><Sun />浅色</button>
            <button type="button" :aria-pressed="p.dark" @click="p.dark = true"><Moon />深色</button>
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
          <div class="preview" aria-label="Dock 外观预览">
            <div :style="{ gap: p.gap + 'px', '--preview-alpha': p.opacity }">
              <CloudSun v-if="p.weather" class="accent" />
              <img
                v-for="(src, key) in Object.values(icons).filter(Boolean).slice(0, 4)"
                :key="key"
                :src="src"
                :width="p.size"
                :height="p.size"
                alt=""
              />
              <Wrench class="accent" /><Search v-if="p.showSearch" /><Plus
                v-if="p.showAdd"
              /><Settings />
            </div>
          </div>
        </div>
        <div class="card">
          <Level
            :saved="saved"
            v-for="kind in ['density', 'opacity']"
            :key="kind"
            :kind="kind"
            v-model="p"
          />
          <label class="setting-line">悬停放大<input type="checkbox" v-model="p.hover" /></label>
          <label class="setting-line" title="本地增强低分辨率图标，保留原图。保存后应用到主栏和工具栏。">
            <span>图标超分 <b class="beta">Beta</b></span>
            <input name="iconUpscale" type="checkbox" v-model="p.iconUpscale" />
          </label>
        </div>
      </template>
      <template v-if="group === 'widgets'">
        <h2>Dock 栏入口</h2>
        <div class="card">
          <label class="setting-line" v-for="([name, icon], key) in toggles" :key="key">
            <component :is="icon" :size="19" />{{ name
            }}<input type="checkbox" v-model="p[key]" :name="key" />
          </label>
        </div>
        <div class="card" v-if="p.music">
          <label class="setting-line"
            >在线同步歌词<input type="checkbox" name="onlineLyrics" v-model="p.onlineLyrics"
          /></label>
          <p>
            优先读取系统音乐文件夹下 Lyrics 目录中的「歌手 -
            歌名.lrc」。打开后，缺少本地歌词时会发送歌名和歌手到 LRCLIB 匹配。
          </p>
        </div>
        <p>搜索和添加隐藏后，仍可从托盘右键菜单使用。</p>
      </template>
      <template v-if="group === 'weather'">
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
            v-for="kind in ['screen', 'area', 'delay']"
            :key="kind"
            :kind="kind"
            v-model="p"
          />
          <label class="setting-line"
            >全局快捷键<select v-model="p.shortcut">
              <option value="">不使用快捷键</option>
              <option>Alt+Space</option>
              <option>Ctrl+Alt+D</option>
              <option>Ctrl+Shift+Space</option>
            </select></label
          >
        </div>
        <div class="card">
          <Level :saved="saved" kind="animation" v-model="p" />
          <Level :saved="saved" kind="startup" v-model="p" />
        </div>
      </template>
      <template v-if="group === 'system'">
        <h2>系统与备份</h2>
        <Updates>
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
</style>
<style src="./preferences.css"></style>
