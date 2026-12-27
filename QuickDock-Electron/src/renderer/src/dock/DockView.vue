<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import {
  Plus,
  Settings2,
  Search,
  LayoutGrid,
  Sun,
  CloudSun,
  CloudRain,
  Snowflake,
  CloudLightning,
  Cloud,
  Music2,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronUp,
  ChartPie,
  Wind,
  CloudFog,
} from '@lucide/vue'
import type { Snapshot, WidgetData } from '../../../shared/contracts'
import { initial, displayName, MAX_ITEMS } from '../../../shared/model'
import { themeVars } from '../theme'
import { defaults } from '../../../shared/prefs'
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
const box = ref<HTMLElement>(),
  notice = ref(''),
  busy = ref(new Set<string>())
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
    if (!m.visible) panel.value = ''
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
let shrink = 0
const observer = new ResizeObserver(() => {
  if (panel.value || notice.value)
    void api.panel(Math.min(480, Math.max(64, Math.ceil(box.value?.offsetHeight ?? 64))))
})
onMounted(() => {
  if (box.value) observer.observe(box.value)
})
onUnmounted(() => observer.disconnect())
watch([panel, notice, tools], async () => {
  await nextTick()
  clearTimeout(shrink)
  const h = Math.min(480, Math.max(64, Math.ceil(box.value?.scrollHeight ?? 64)))
  if (h > 64 && (panel.value || notice.value)) void api.panel(h)
  else shrink = window.setTimeout(() => api.panel(64), p.value.collapseMs)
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
    :class="{ shown, zoom: p.hover }"
    :style="{
      '--alpha': p.opacity,
      ...themeVars(p),
      '--size': p.size + 'px',
      '--space': p.gap + 'px',
      '--tool': p.toolsSize + 'px',
      '--expand': p.expandMs + 'ms',
      '--collapse': p.collapseMs + 'ms',
      transitionDuration: (shown ? p.showMs : p.hideMs) + 'ms',
    }"
    @dragover.prevent="dragOver"
    @dragleave="!$event.relatedTarget && (receiving = false)"
    @drop.prevent="drop"
  >
    <header class="surface" :class="{ receiving }">
      <button
        v-if="p.weather"
        title="天气预报"
        class="widget"
        :class="{ active: panel === 'weather' }"
        @click="toggle('weather')"
      >
        <component :is="weather ? condition(weather.code)[1] : Cloud" class="sun" />
        <span
          >{{ weather ? weather.temp + '° ' + (weather.rainState || condition(weather.code)[0]) : '天气'
          }}<small :class="{ warning: weather?.alerts?.length }">{{
            weather?.alerts?.length
              ? (weather.stale ? '缓存预警' : '气象预警') + ' · ' + weather.alerts.length
              : p.city.split(' · ')[0]
          }}</small></span
        >
      </button>
      <button
        v-if="p.device"
        class="widget"
        title="设备状态"
        @click="toggle('device')"
        :class="{ active: panel === 'device' }"
      >
        <span
          >CPU {{ data.cpu ?? '–' }}%<small>内存 {{ data.mem ?? '–' }}%</small></span
        >
      </button>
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
          draggable="true"
          @dragstart="drag = item.id"
          @dragend="drag = ''"
          @drop.stop.prevent="drop($event, item.id)"
          :title="
            [displayName(item), item.target, state.checks[item.id]?.message].filter(Boolean).join('\n')
          "
          :aria-label="displayName(item)"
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
        v-if="p.music"
        :title="media?.title || 'QQ 音乐'"
        @click="toggle('music')"
        :class="{ active: panel === 'music' || media?.playing }"
      >
        <Music2 />
      </button>
      <button
        v-if="p.quota"
        title="AI 剩余额度"
        class="widget"
        @click="toggle('quota')"
        :class="{ active: panel === 'quota' }"
      >
        <ChartPie class="mint" /><span
          >{{ short ? short.left + '%' : '额度' }}<small>{{ short?.period || 'AI' }}</small></span
        >
      </button>
      <button
        title="工具"
        aria-label="工具"
        @click="toggle('tools')"
        :class="{ active: panel === 'tools' }"
      >
        <ChevronUp v-if="panel === 'tools'" /><LayoutGrid v-else />
      </button>
      <button v-if="p.showSearch" title="快速搜索" @click="api.edit('search')"><Search /></button>
      <button v-if="p.showAdd" title="添加入口" @click="api.edit('add')"><Plus /></button>
      <button title="管理入口与设置" @click="api.edit('settings')"><Settings2 /></button>
    </header>
    <Transition name="pop">
      <section v-if="panel" :key="panel" class="surface" :class="panel">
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
          ><span v-else>{{ data.weatherError || '正在获取预报…' }}</span></template
        >
        <template v-else-if="panel === 'quota'">
          <div class="summary"><b>AI 剩余额度</b><small>本机账户 · 约每两分钟更新</small></div>
          <div v-for="provider in ['Codex', 'Claude']" :key="provider" class="provider">
            <b>{{ provider }}</b>
            <div
              v-for="l in data.limits?.filter((l) => l.provider === provider)"
              :key="l.period"
              class="meter"
            >
              {{ l.period }} · {{ l.left }}% <progress max="100" :value="l.left" /><small
                >{{
                  new Date(l.reset * 1000).toLocaleString('zh-CN', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                }}
                重置</small
              >
            </div>
            <small v-if="!data.limits?.some((l) => l.provider === provider)">{{
              data.limits
                ? provider === 'Claude'
                  ? '未找到有效的 Claude 状态栏缓存'
                  : '未获取到本机 Codex 额度'
                : '读取中…'
            }}</small>
          </div></template
        >
        <template v-else-if="panel === 'device'"
          ><div v-for="[key, value] in meters" :key="key" class="meter">
            {{ key }}　{{ value == null ? '采集中' : value + '%'
            }}<progress :value="value ?? 0" max="100" /></div
        ></template>
        <template v-else-if="panel === 'music'"
          ><Music2 class="mint" />
          <div class="song">
            <b>{{ media?.title || 'QQ 音乐' }}</b><small>{{
              media?.artist ||
              (media?.error ? '媒体接口不可用' : media?.connected ? '已连接' : '请先在 QQ 音乐播放歌曲')
            }}</small>
          </div>
          <template v-if="media?.connected"
            ><button title="上一首" @click="api.media('prev')"><SkipBack /></button
            ><button class="active" title="播放或暂停" @click="api.media('toggle')">
              <Pause v-if="media.playing" /><Play v-else /></button
            ><button title="下一首" @click="api.media('next')"><SkipForward /></button
          ></template>
          <button v-else @click="api.media('open')">打开 QQ 音乐</button></template
        >
      </section>
    </Transition>
    <div v-if="notice" class="notice surface">{{ notice }}</div>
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
.music,
.device,
.summary,
.provider {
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
.device,
.provider,
.music {
  justify-content: space-between;
  gap: 16px;
}
.music,
.device {
  width: min(470px, 98%);
}
.song {
  flex: 1;
  min-width: 0;
}
.song b,
.song small {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  max-width: 100%;
}
.provider {
  margin-top: 14px;
}
.provider b {
  width: 65px;
}
.provider small,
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
