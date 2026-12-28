<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import {
  Plus,
  Settings,
  Search,
  Wrench,
  Sun,
  CloudSun,
  CloudRain,
  Snowflake,
  CloudLightning,
  Cloud,
  Music,
  AudioLines,
  ChartPie,
  Wind,
  CloudFog,
  FolderOpen,
  Copy,
  Pencil,
  ImageUp,
  X,
  RefreshCw,
} from '@lucide/vue'
import NowPlaying from './NowPlaying.vue'
import Quota from './Quota.vue'
import type { Snapshot, WidgetData, WidgetKind } from '../../../shared/contracts'
import { initial, displayName, MAX_ITEMS } from '../../../shared/model'
import { themeVars } from '../theme'
import { defaults, widgetOrder } from '../../../shared/prefs'
const api = window.quickDock
const shown = ref(false),
  state = ref<Snapshot>({ revision: 0, items: [], checks: {} }),
  panel = ref(''),
  data = ref<WidgetData>({})
const p = computed(() => state.value.prefs ?? defaults)
const tools = computed(() => p.value.tools.filter((t) => t.enabled))
const weather = computed(() =>
  data.value.weather?.source === p.value.weatherSource ? data.value.weather : undefined,
)
const media = computed(() => data.value.media)
const short = computed(
  () => data.value.limits?.find((l) => l.provider === 'Codex') ?? data.value.limits?.[0],
)
const meters = computed(
  () =>
    [
      ['CPU', data.value.cpu],
      ['内存', data.value.mem],
      ['GPU', data.value.gpu],
    ] as const,
)
// P45: the OS preference only applies while the saved theme follows the system.
const scheme = matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(scheme.matches)
const onScheme = (event: MediaQueryListEvent) => (systemDark.value = event.matches)
scheme.addEventListener('change', onScheme)
onUnmounted(() => scheme.removeEventListener('change', onScheme))
const dark = computed(() => (p.value.followSystem ? systemDark.value : p.value.dark))
// P53: widgets render left to right in the saved order; disabled ones are simply absent.
const order = computed(() => widgetOrder(p.value.widgetOrder).split(',') as WidgetKind[])
const kindLabel: Record<WidgetKind, string> = { weather: '天气', device: '设备状态', music: '系统媒体', quota: 'AI 额度' }
const box = ref<HTMLElement>(),
  notice = ref(''),
  busy = ref(new Set<string>())
// Names under the tiles need a taller bar; every height request is measured from this base.
const base = computed(() => (p.value.alwaysShowLabels ? 80 : 64))
// P38: a lightweight context menu per tile. Removal goes through the editor draft when open.
const menu = ref<{ id: string; x: number; y: number } | null>(null)
const menuItem = computed(() => state.value.items.find((x) => x.id === menu.value?.id))
const tileActions = [
  ['edit', '编辑', Pencil],
  ['folder', '打开所在位置', FolderOpen],
  ['copy', '复制目标', Copy],
  ['icon', '替换图标', ImageUp],
  ['remove', '从 Dock 移除', X],
] as const
const menuBox = ref<HTMLElement>()
function openMenu(event: MouseEvent, id: string) {
  event.preventDefault()
  const box = event.currentTarget as HTMLElement
  const maxX = Math.max(8, (window.innerWidth || 800) - 192)
  const header = box.closest('header')
  const bottom = header ? header.offsetTop + header.offsetHeight : box.offsetTop + box.offsetHeight
  menu.value = { id, x: Math.min(box.offsetLeft, maxX), y: bottom + 6 }
}
async function tileAction(action: (typeof tileActions)[number][0]) {
  const id = menu.value?.id
  menu.value = null
  if (!id) return
  const r = await api.tileAction(id, action)
  if (!r.ok) notify(r.message)
}
const hasLocalPath = (target: string) => /^[a-z]:[\\/]|^\\\\/i.test(target)
let token = -1,
  pushed = false,
  drag = '',
  toolDrag = '',
  timer = 0
const off = [
  api.onMotion((m) => {
    if (m.token <= token) return
    token = m.token
    shown.value = m.visible
    receiving.value = false
    if (!m.visible) {
      panel.value = ''
      menu.value = null
    }
  }),
  api.onSnapshot((s) => {
    if (s.revision >= state.value.revision) {
      pushed = true
      state.value = s
    }
  }),
  api.onTools(() => (panel.value = 'tools')),
  api.widgets((d) => (data.value = d)),
]
api.ready()
api.snapshot().then((r) => {
  if (r.ok && !pushed) state.value = r.value
})
function toggle(key: string) {
  panel.value = panel.value === key ? '' : key
}
function notify(text: string) {
  notice.value = text
  clearTimeout(timer)
  timer = window.setTimeout(() => (notice.value = ''), 3200)
}
// P13: one component refreshes in place, without rebuilding the Dock.
async function retry(kind: WidgetKind) {
  const r = await api.widgetRetry(kind)
  if (!r.ok && r.code !== 'DENIED') notify(kindLabel[kind] + '：' + r.message)
}
let shrink = 0
const contentHeight = () => {
  const h = Math.ceil(box.value?.scrollHeight ?? base.value)
  const menuBottom = menu.value && menuBox.value ? menu.value.y + menuBox.value.offsetHeight + 8 : 0
  return Math.min(480, Math.max(base.value, h, Math.ceil(menuBottom)))
}
const observer = new ResizeObserver(() => {
  if (panel.value || notice.value || menu.value) void api.panel(contentHeight())
})
onMounted(() => {
  if (box.value) observer.observe(box.value)
})
onUnmounted(() => observer.disconnect())
watch([panel, notice, tools, menu], async () => {
  await nextTick()
  clearTimeout(shrink)
  if (menu.value && menuBox.value) observer.observe(menuBox.value)
  const h = contentHeight()
  if (h > base.value && (panel.value || notice.value || menu.value)) void api.panel(h)
  else shrink = window.setTimeout(() => api.panel(base.value), p.value.collapseMs)
})
onUnmounted(() => {
  off.forEach((f) => f())
  clearTimeout(shrink)
  clearTimeout(timer)
})
async function run(id: string, tool = false) {
  if (busy.value.has(id)) return
  busy.value.add(id)
  try {
    const r = await (tool ? api.tool(id) : api.launch(id))
    if (!r.ok && r.code !== 'LAUNCH') notify(r.message)
  } finally {
    busy.value.delete(id)
  }
}
async function toolDrop(to: string) {
  if (!toolDrag || toolDrag === to) return
  const result = await api.reorderTools({ from: toolDrag, to, revision: state.value.revision })
  if (!result.ok) notify(result.message)
}
function condition(code: number) {
  if (code < 0) return ['未知', Cloud] as const
  if (code === 0) return ['晴', Sun] as const
  if (code <= 2) return ['多云', CloudSun] as const
  if (code === 3) return ['阴', Cloud] as const
  if (code === 45 || code === 48) return ['雾', CloudFog] as const
  if (code >= 95) return ['雷雨', CloudLightning] as const
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['雪', Snowflake] as const
  return ['雨', CloudRain] as const
}
const receiving = ref(false)
function dragOver(e: DragEvent) {
  if (!e.dataTransfer?.types.includes('Files')) return
  e.dataTransfer.dropEffect = 'copy'
  receiving.value = true
}
async function drop(e: DragEvent, id = '') {
  receiving.value = false
  const rows = state.value.items.slice()
  if (e.dataTransfer?.files.length) {
    const result = await api.drop(Array.from(e.dataTransfer.files))
    if (!result.ok) return notify(result.message)
    if (!result.value.length) return
    rows.push(...result.value)
  } else if (drag && id && id !== drag) {
    const from = rows.findIndex((i) => i.id === drag),
      to = rows.findIndex((i) => i.id === id)
    if (from < 0 || to < 0) return
    rows.splice(to, 0, rows.splice(from, 1)[0])
  } else return
  if (rows.length > MAX_ITEMS) return notify('入口上限 ' + MAX_ITEMS)
  const r = await api.save({ revision: state.value.revision, items: rows.map((i) => ({ ...i })) })
  if (!r.ok) notify(r.message)
}
</script>
<template>
  <main
    ref="box"
    :class="{ shown, zoom: p.hover, strong: p.hoverStrength === 'strong', labels: p.alwaysShowLabels, large: p.largeTargets, compact: p.compactWidgets }"
    :style="{
      '--alpha': p.opacity,
      ...themeVars({ ...p, dark }),
      colorScheme: dark ? 'dark' : 'light',
      '--size': p.size + 'px',
      '--space': p.gap + 'px',
      '--tool': p.toolsSize + 'px',
      '--expand': p.expandMs + 'ms',
      '--collapse': p.collapseMs + 'ms',
      transitionDuration: (shown ? p.showMs : p.hideMs) + 'ms',
    }"
    tabindex="-1"
    @dragover.prevent="dragOver"
    @dragleave="!$event.relatedTarget && (receiving = false)"
    @drop.prevent="drop"
    @pointerdown="menu = null"
  >
    <header class="surface" :class="{ receiving }">
      <template v-for="kind in order" :key="kind">
        <button
          v-if="kind === 'weather' && p.weather"
          :title="p.compactWidgets && weather ? weather.temp + '° ' + (weather.rainState || condition(weather.code)[0]) + (weather.alerts?.length ? ' · 气象预警 ' + weather.alerts.length : '') : '天气预报'"
          class="widget"
          :data-widget="kind"
          :class="{ active: panel === 'weather' }"
          @click="toggle('weather')"
        >
          <component :is="weather ? condition(weather.code)[1] : Cloud" class="sun" />
          <span class="value"
            >{{ weather ? weather.temp + '° ' + (weather.rainState || condition(weather.code)[0]) : '天气'
            }}<small :class="{ warning: weather?.alerts?.length }">{{
              weather?.alerts?.length
                ? (weather.stale ? '缓存预警' : '气象预警') + ' · ' + weather.alerts.length
                : p.city.split(' · ')[0]
            }}</small></span
          >
        </button>
        <button
          v-if="kind === 'device' && p.device"
          class="widget"
          title="设备状态"
          :data-widget="kind"
          @click="toggle('device')"
          :class="{ active: panel === 'device' }"
        >
          <span class="value"
            >CPU {{ data.cpu ?? '–' }}%<small>内存 {{ data.mem ?? '–' }}%</small></span
          >
        </button>
        <button
          v-if="kind === 'music' && p.music"
          class="utility player-toggle"
          aria-label="音乐"
          :title="media?.title || '系统媒体'"
          :data-widget="kind"
          @click="toggle('music')"
          :class="{ active: panel === 'music' || media?.playing }"
        >
          <AudioLines v-if="media?.playing" :stroke-width="3" /><Music v-else fill="currentColor" />
        </button>
        <button
          v-if="kind === 'quota' && p.quota"
          title="AI 剩余额度"
          class="widget"
          :data-widget="kind"
          @click="toggle('quota')"
          :class="{ active: panel === 'quota' }"
        >
          <ChartPie class="mint" /><span class="value"
            >{{ short ? short.left + '%' : '额度' }}<small>{{ short?.period || 'AI' }}</small></span
          >
        </button>
      </template>
      <div
        class="strip"
        @wheel.prevent="($event.currentTarget as HTMLElement).scrollLeft += $event.deltaY"
      >
        <small v-if="!state.items.length">{{
          p.showAdd ? '拖入程序或点击 ＋' : '拖入程序即可添加'
        }}</small>
        <button
          v-for="item in state.items"
          :key="item.id"
          class="tile"
          :draggable="!p.lockLayout"
          :data-id="item.id"
          :data-name="displayName(item)"
          @dragstart="drag = item.id"
          @dragend="drag = ''"
          @drop.stop.prevent="drop($event, item.id)"
          @contextmenu="openMenu($event, item.id)"
          :title="
            [displayName(item), item.target, state.checks[item.id]?.message].filter(Boolean).join('\n')
          "
          :aria-label="displayName(item)"
          :aria-haspopup="'menu'"
          :disabled="busy.has(item.id)"
          @click="run(item.id)"
        >
          <img
            v-if="state.icons?.[item.id]"
            :src="state.icons[item.id]"
            draggable="false"
            alt=""
          /><template v-else>{{ initial(item) }}</template>
          <i v-if="state.checks[item.id]" class="status" :class="state.checks[item.id].state" />
        </button>
      </div>
      <button
        title="工具"
        class="utility"
        aria-label="工具"
        @click="toggle('tools')"
        :class="{ active: panel === 'tools' }"
      >
        <Wrench fill="currentColor" />
      </button>
      <button v-if="p.showSearch" title="快速搜索" @click="api.edit('search')"><Search /></button>
      <button v-if="p.showAdd" title="添加入口" @click="api.edit('add')"><Plus /></button>
      <button title="管理入口与设置" aria-label="设置" class="utility" @click="api.edit('settings')">
        <Settings />
      </button>
    </header>
    <Transition name="pop">
      <section v-if="panel" :key="panel" class="surface" :class="panel">
        <button
          v-if="panel !== 'tools'"
          type="button"
          class="refresh"
          title="刷新此组件"
          aria-label="刷新此组件"
          @click="retry(panel as WidgetKind)"
        >
          <RefreshCw />
        </button>
        <template v-if="panel === 'tools'">
          <button
            v-for="t in tools"
            :key="t.id"
            draggable="true"
            @dragstart="toolDrag = t.id"
            @dragend="toolDrag = ''"
            @drop.stop.prevent="$event.dataTransfer?.files.length ? drop($event) : toolDrop(t.id)"
            class="tile"
            :title="t.name"
            :aria-label="t.name"
            :disabled="busy.has(t.id)"
            @click="run(t.id, true)"
          >
            <img draggable="false" v-if="state.icons?.[t.id]" :src="state.icons[t.id]" alt="" /><template
              v-else
              >{{ t.name.slice(0, 1) }}</template
            >
          </button>
          <button v-if="!tools.length" @click="api.edit('manage')">到管理窗口的工具页添加程序</button>
        </template>
        <template v-else-if="panel === 'weather'">
          <template v-if="weather">
            <div class="summary">
              <b
                >{{ p.city }} · {{ weather.temp }}°
                {{ weather.rainState || condition(weather.code)[0] }}</b
              ><span>湿度 {{ weather.humidity }}%　<Wind :size="14" /> {{ weather.wind }} km/h</span>
            </div>
            <details class="alert" v-for="a in weather.alerts" :key="a.id">
              <summary>
                {{ a.title }} · {{ a.time.slice(5, 16).replace('T', ' ') }} 发布{{
                  weather.stale ? '（缓存）' : ''
                }}
              </summary>
              <p>{{ a.detail }}</p>
            </details>
            <div class="days">
              <div v-for="(day, i) in weather.days" :key="day.date">
                <small>{{ i ? day.date : '今天' }}</small><component
                  :is="condition(day.code)[1]"
                  :size="22"
                  class="sun"
                /><span>{{ day.min }}° / {{ day.max }}°</span
                ><small>{{ day.rain == null ? '—' : day.rain + '% 降水' }}</small>
              </div>
            </div>
            <div class="summary">
              <small v-if="weather.hours.length">未来 12 小时降水概率</small
              ><small v-else>{{ weather.precipitation || '未来七天预报' }}</small>
              <div v-if="weather.hours.length" class="rain">
                <i
                  v-for="(v, i) in weather.hours"
                  :key="i"
                  :title="
                    ((Number(weather.time.slice(11, 13)) + i + (weather.time.endsWith(':00') ? 0 : 1)) %
                      24) +
                    ' 时 · 降水概率 ' +
                    v +
                    '%'
                  "
                  :style="{ height: Math.max(v, 8) + '%' }"
                ></i>
              </div>
              <small
                >{{ weather.source === 'xiaomi' ? '小米天气' : 'Open-Meteo' }} ·
                {{ weather.time.slice(11) }}{{ weather.stale ? ' 缓存' : '' }}</small
              >
            </div> </template
          ><span v-else class="unavailable">{{ data.weatherError || '正在获取预报…' }}</span></template
        >
        <Quota v-else-if="panel === 'quota'" :limits="data.limits" />
        <template v-else-if="panel === 'device'"
          ><div v-for="[key, value] in meters" :key="key" class="meter">
            {{ key }}　{{ value == null ? '采集中' : value + '%'
            }}<progress :value="value ?? 0" max="100" /></div
        ></template>
        <NowPlaying v-else-if="panel === 'music'" :media="media" />
      </section>
    </Transition>
    <div v-if="notice" class="notice surface">{{ notice }}</div>
    <div
      v-if="menu && menuItem"
      ref="menuBox"
      class="menu surface"
      role="menu"
      :style="{ left: menu.x + 'px', top: menu.y + 'px' }"
      @pointerdown.stop
      @contextmenu.prevent
    >
      <div class="menu-title">{{ displayName(menuItem) }}</div>
      <button
        v-for="[action, label, icon] in tileActions"
        :key="action"
        type="button"
        role="menuitem"
        :data-action="action"
        :disabled="action === 'folder' && menuItem.type === 'Url' || (action === 'folder' && !hasLocalPath(menuItem.target))"
        @click="tileAction(action)"
      >
        <component :is="icon" />{{ label }}
      </button>
      <small>移除只影响配置，不删除源文件</small>
    </div>
  </main>
</template>
<style scoped>
main {
  --hover: color-mix(in srgb, var(--onSurface) 9%, transparent);
  color: var(--onSurface);
  transform: translateY(-110%);
  transition: transform cubic-bezier(0.16, 1, 0.3, 1);
  font-variant-numeric: tabular-nums;
}

.shown {
  transform: none;
}
.surface {
  background: rgb(from var(--surfaceContainer) r g b / var(--alpha));
  border: 1px solid color-mix(in srgb, var(--outlineVariant) 55%, transparent);
  border-radius: 16px;
  box-shadow: 0 4px 12px #0002;
}
header,
.strip,
.tools,
.device,
.summary {
  display: flex;
  align-items: center;
}
header {
  width: fit-content;
  max-width: 100%;
  margin-inline: auto;
  height: 64px;
  padding: 0 10px;
  gap: 2px;
  overflow: auto;
  scrollbar-width: none;
}
button {
  height: 40px;
  flex: none;
  padding: 0 9px;
  border-radius: 10px;
}
button:hover:not(:disabled),
button.active {
  background: var(--hover);
}
.active,
.mint {
  color: var(--primary);
}
.sun {
  color: var(--tertiary);
}
.widget {
  font-size: 12px;
  line-height: 1.45;
  font-weight: 600;
  text-align: left;
}
.widget svg {
  width: 21px;
  height: 21px;
}
small {
  display: block;
  color: var(--onSurfaceVariant);
  font-size: 11px;
  font-weight: 400;
  max-width: 120px;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.receiving {
  outline: 2px solid var(--primary);
  outline-offset: -3px;
}
.receiving .strip {
  background: var(--primaryContainer);
  border-radius: 12px;
}
.strip {
  border-inline: 1px solid var(--outlineVariant);
  gap: var(--space);
  flex: 0 1 auto;
  min-width: 54px;
  justify-content: safe center;
  overflow: auto;
  scrollbar-width: none;
  margin: 0 5px;
  padding: 0 7px;
  height: 58px;
}
.tile {
  width: calc(var(--size) + 10px);
  height: calc(var(--size) + 10px);
  padding: 4px;
  position: relative;
  transition: transform 0.18s;
  background: var(--hover);
  font-weight: 600;
}
.tile img {
  width: var(--size);
  height: var(--size);
  object-fit: contain;
  border-radius: 6px;
}
.zoom .tile:hover {
  transform: translateY(-2px) scale(1.09);
}
.strong.zoom .tile:hover {
  transform: translateY(-3px) scale(1.2);
}
/* P52: optional names under each tile and a larger hit area without changing icon size. */
.labels .tile::after {
  content: attr(data-name);
  position: absolute;
  left: 50%;
  top: calc(100% + 1px);
  transform: translateX(-50%);
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
  font-weight: 400;
  color: var(--onSurfaceVariant);
  pointer-events: none;
}
.labels header {
  height: 80px;
}
.labels .strip {
  height: 74px;
}
.large .tile {
  padding: 8px;
}
.compact .widget small,
.compact .widget[data-widget='weather'] .value {
  display: none;
}
.compact .widget[data-widget='weather'] {
  padding: 0 7px;
}
.menu {
  position: absolute;
  z-index: 5;
  min-width: 176px;
  padding: 6px;
  display: grid;
  gap: 2px;
  background: color-mix(in srgb, var(--surfaceContainerLow) 98%, transparent);
  font-size: 13px;
}
.menu-title {
  padding: 5px 10px 7px;
  font-size: 12px;
  font-weight: 600;
  color: var(--onSurfaceVariant);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.menu button {
  justify-content: flex-start;
  gap: 9px;
  height: 34px;
  padding: 0 10px;
  font-size: 13px;
  font-weight: 400;
}
.menu button svg {
  width: 15px;
  height: 15px;
}
.menu small {
  padding: 4px 10px 2px;
  max-width: none;
}
section .refresh {
  position: absolute;
  right: 10px;
  top: 8px;
  width: 28px;
  height: 28px;
  padding: 0;
  opacity: 0.7;
}
section .refresh svg {
  width: 14px;
  height: 14px;
}
section {
  position: relative;
}
.unavailable {
  padding-right: 30px;
}
.status {
  position: absolute;
  right: 0;
  top: 0;
}
section,
.notice {
  margin: 6px auto 0;
  max-height: 336px;
  overflow: auto;
  padding: 14px 18px;
  width: min(620px, 97%);
  font-size: 13px;
  scrollbar-width: thin;
}
.tools {
  --size: var(--tool);
  width: fit-content;
  max-width: 98%;
  padding: 9px 12px;
  gap: var(--space);
  flex-wrap: wrap;
  justify-content: center;
}
.summary,
.device {
  justify-content: space-between;
  gap: 16px;
}
.device,
.quota {
  width: min(430px, 98%);
}
.music {
  width: min(492px, 98%);
  padding: 13px 16px 10px;
}
section.surface {
  background: color-mix(in srgb, var(--surfaceContainerLow) 98%, transparent);
}
.utility {
  width: 40px;
  height: 40px;
  padding: 0;
}
.utility svg {
  width: 20px;
  height: 20px;
  stroke-width: 2.55;
}
.utility.active {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
.player-toggle svg {
  width: 22px;
  height: 22px;
}
.summary small {
  max-width: none;
}
.warning,
.alert summary {
  color: var(--error);
  font-weight: 600;
}
.alert {
  font-size: 12px;
  background: var(--hover);
  padding: 8px 12px;
  margin-top: 10px;
  border-radius: 10px;
}
.alert summary {
  cursor: pointer;
}
.alert p {
  line-height: 1.65;
  overflow-wrap: anywhere;
  margin: 6px 0 0;
}
.days {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  margin: 15px 0;
}
.days div {
  display: grid;
  justify-items: center;
  gap: 5px;
  font-size: 12px;
}
.rain {
  display: flex;
  align-items: flex-end;
  height: 22px;
  gap: 3px;
  flex: 1;
}
.rain i {
  background: var(--tertiary);
  flex: 1;
  border-radius: 4px;
}
.meter {
  flex: 1;
}
progress {
  display: block;
  width: 100%;
  accent-color: var(--primary);
  height: 10px;
  margin: 6px 0;
}
.pop-enter-active {
  transition:
    transform var(--expand),
    opacity var(--expand);
}
.pop-leave-active {
  position: absolute;
  left: 0;
  right: 0;
  transition:
    transform var(--collapse),
    opacity var(--collapse);
}
.pop-enter-from,
.pop-leave-to {
  opacity: 0;
  transform: translateY(-8px) scaleY(0.82);
  transform-origin: top;
}
</style>
