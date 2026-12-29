<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import {
  Plus,
  Settings,
  Search,
  Wrench,
  FolderOpen,
  Copy,
  Pencil,
  ImageUp,
  X,
  RefreshCw,
} from '@lucide/vue'
import type { Snapshot, WidgetData, WidgetKind } from '../../../shared/contracts'
import { initial, displayName, MAX_ITEMS } from '../../../shared/model'
import { pluginKinds, pluginRegistry } from '../../../shared/plugins'
import type { PluginSide } from '../../../shared/plugins'
import { defaults } from '../../../shared/prefs'
import { themeVars } from '../theme'
import { dockPluginUI } from './registry'
import ExtensionButton from './widgets/ExtensionButton.vue'
import ExtensionPanel from './widgets/ExtensionPanel.vue'
import { autoCompact, enabledOnSide, planPluginMove } from './layout'

const api = window.quickDock
const shown = ref(false),
  state = ref<Snapshot>({ revision: 0, items: [], checks: {} }),
  panel = ref(''),
  data = ref<WidgetData>({})
const p = computed(() => state.value.prefs ?? defaults)
const tools = computed(() => p.value.tools.filter((t) => t.enabled))
const leftKinds = computed(() => enabledOnSide(p.value, 'left'))
const rightKinds = computed(() => enabledOnSide(p.value, 'right'))
const isWidgetKind = (value: string): value is WidgetKind =>
  (pluginKinds as readonly string[]).includes(value)
function extensionProps(id: WidgetKind) {
  return pluginRegistry[id].engine === 'declarative' ? { pluginId: id } : {}
}
const windowWidth = ref(window.innerWidth)
const compact = computed(() => autoCompact(p.value, state.value.items.length, windowWidth.value))
// P45: the OS preference only applies while the saved theme follows the system.
const scheme = matchMedia('(prefers-color-scheme: dark)')
const systemDark = ref(scheme.matches)
const onScheme = (event: MediaQueryListEvent) => (systemDark.value = event.matches)
const onResize = () => (windowWidth.value = window.innerWidth)
scheme.addEventListener('change', onScheme)
window.addEventListener('resize', onResize)
const dark = computed(() => (p.value.followSystem ? systemDark.value : p.value.dark))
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
const receiving = ref(false)
const pluginDrag = ref<WidgetKind | ''>('')
const dropSide = ref<PluginSide | ''>('')
const off = [
  api.onMotion((m) => {
    if (m.token <= token) return
    token = m.token
    shown.value = m.visible
    receiving.value = false
    if (!m.visible) {
      panel.value = ''
      menu.value = null
      resetPluginDrag()
    }
  }),
  api.onSnapshot((s) => {
    if (s.revision >= state.value.revision) {
      pushed = true
      state.value = s
    }
  }),
  // Tray "显示工具" opens the panel even when the header toolbox button is hidden.
  api.onTools(() => {
    panel.value = 'tools'
  }),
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
  if (!r.ok && r.code !== 'DENIED') notify(pluginRegistry[kind].label + '：' + r.message)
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
watch(
  () => isWidgetKind(panel.value) && !p.value[panel.value],
  disabled => { if (disabled) panel.value = '' },
)
watch(
  () => p.value.showTools,
  (show) => {
    if (show === false && panel.value === 'tools') panel.value = ''
  },
)
onUnmounted(() => {
  off.forEach((f) => f())
  clearTimeout(shrink)
  clearTimeout(timer)
  scheme.removeEventListener('change', onScheme)
  window.removeEventListener('resize', onResize)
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

function resetPluginDrag() {
  pluginDrag.value = ''
  dropSide.value = ''
}
function pluginDragStart(e: DragEvent, kind: WidgetKind) {
  if (p.value.lockLayout) {
    e.preventDefault()
    return
  }
  pluginDrag.value = kind
  dropSide.value = ''
  drag = ''
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('application/x-quickdock-plugin', kind)
    e.dataTransfer.setData('text/plain', kind)
  }
}
// Only intercept plugin drags; OS file drags and tile drags keep their existing handlers.
function zoneDragOver(e: DragEvent, side: PluginSide) {
  if (!pluginDrag.value || p.value.lockLayout) return
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  dropSide.value = side
}
// Compute the target item before which the dragged plugin should land from actual midpoints.
function insertionBefore(zone: HTMLElement, clientX: number): WidgetKind | undefined {
  const buttons = Array.from(zone.querySelectorAll<HTMLElement>('[data-widget]')).filter(
    (el) => el.dataset.widget !== pluginDrag.value,
  )
  for (const el of buttons) {
    const rect = el.getBoundingClientRect()
    if (clientX < rect.left + rect.width / 2) {
      const kind = el.dataset.widget
      if (kind && isWidgetKind(kind)) return kind
    }
  }
  return undefined
}
let savingLayout = false
async function onPluginDrop(e: DragEvent, side: PluginSide) {
  const id = pluginDrag.value
  if (!id) return
  e.preventDefault()
  e.stopPropagation()
  const zone = e.currentTarget as HTMLElement
  const before = insertionBefore(zone, e.clientX)
  resetPluginDrag()
  if (p.value.lockLayout) return
  const input = planPluginMove(p.value, id, side, before)
  if (!input) return
  if (savingLayout) return notify('正在保存插件位置，请稍候')
  savingLayout = true
  try {
    const r = await api.savePluginLayout({ revision: state.value.revision, ...input })
    if (r.ok) {
      if (r.value.revision >= state.value.revision) {
        pushed = true
        state.value = r.value
      }
    } else {
      if (r.code === 'CONFLICT') {
        const latest = await api.snapshot()
        if (latest.ok && latest.value.revision >= state.value.revision) {
          pushed = true
          state.value = latest.value
        }
      }
      notify(r.message)
    }
  } catch (err) {
    notify(err instanceof Error ? err.message : String(err))
  } finally {
    savingLayout = false
  }
}
function dragOver(e: DragEvent) {
  if (!e.dataTransfer?.types.includes('Files')) return
  e.dataTransfer.dropEffect = 'copy'
  receiving.value = true
}
async function drop(e: DragEvent, id = '') {
  receiving.value = false
  if (pluginDrag.value) return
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
    :class="{ shown, zoom: p.hover, strong: p.hoverStrength === 'strong', labels: p.alwaysShowLabels, large: p.largeTargets, compact }"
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
    <header class="surface" :class="{ receiving, 'dragging-plugin': !!pluginDrag }">
      <div
        class="plugin-zone left"
        data-side="left"
        :class="{ 'is-empty': !leftKinds.length, over: !!pluginDrag && dropSide === 'left' }"
        @dragover="zoneDragOver($event, 'left')"
        @dragleave="dropSide === 'left' && !$event.relatedTarget && (dropSide = '')"
        @drop="onPluginDrop($event, 'left')"
      >
        <component
          :is="dockPluginUI[kind]?.button ?? ExtensionButton"
          v-for="kind in leftKinds"
          v-bind="extensionProps(kind)"
          :key="kind"
          :data-widget="kind"
          :draggable="!p.lockLayout"
          :prefs="p"
          :data="data"
          :active="panel === kind"
          :compact="compact"
          @toggle="toggle(kind)"
          @dragstart.stop="pluginDragStart($event, kind)"
          @dragend="resetPluginDrag"
        />
      </div>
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
      <div
        class="plugin-zone right"
        data-side="right"
        :class="{ 'is-empty': !rightKinds.length, over: !!pluginDrag && dropSide === 'right' }"
        @dragover="zoneDragOver($event, 'right')"
        @dragleave="dropSide === 'right' && !$event.relatedTarget && (dropSide = '')"
        @drop="onPluginDrop($event, 'right')"
      >
        <component
          :is="dockPluginUI[kind]?.button ?? ExtensionButton"
          v-for="kind in rightKinds"
          v-bind="extensionProps(kind)"
          :key="kind"
          :data-widget="kind"
          :draggable="!p.lockLayout"
          :prefs="p"
          :data="data"
          :active="panel === kind"
          :compact="compact"
          @toggle="toggle(kind)"
          @dragstart.stop="pluginDragStart($event, kind)"
          @dragend="resetPluginDrag"
        />
      </div>
      <button
        v-if="p.showTools !== false"
        title="工具"
        class="utility"
        aria-label="工具"
        @click="toggle('tools')"
        :class="{ active: panel === 'tools' }"
      >
        <Wrench />
      </button>
      <button v-if="p.showSearch" title="快速搜索" @click="api.edit('search')"><Search /></button>
      <button v-if="p.showAdd" title="添加入口" @click="api.edit('add')"><Plus /></button>
      <button title="管理入口与设置" aria-label="设置" class="utility" @click="api.edit('settings')">
        <Settings />
      </button>
    </header>
    <Transition name="pop">
      <section v-if="panel" :key="panel" class="surface"
        :class="isWidgetKind(panel) && pluginRegistry[panel].engine === 'declarative' ? 'extension' : panel"
        :data-panel="panel">
        <button
          v-if="isWidgetKind(panel)"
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
        <component
          :is="dockPluginUI[panel]?.panel ?? ExtensionPanel"
          v-else-if="isWidgetKind(panel)"
          v-bind="extensionProps(panel)"
          :prefs="p"
          :data="data"
        />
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
        :disabled="(action === 'folder' && menuItem.type === 'Url') || (action === 'folder' && !hasLocalPath(menuItem.target))"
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
.strip {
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
header > button {
  height: 40px;
  flex: none;
  padding: 0 9px;
  border-radius: 10px;
}
header > button:hover:not(:disabled),
header > button.active {
  background: var(--hover);
}
.plugin-zone {
  display: flex;
  align-items: center;
  flex: none;
  gap: 2px;
  min-height: 44px;
  border-radius: 10px;
  transition:
    background 0.15s,
    outline-color 0.15s;
}
.plugin-zone.is-empty {
  min-width: 4px;
}
.dragging-plugin .plugin-zone.is-empty {
  min-width: 28px;
  outline: 1px dashed var(--outlineVariant);
  outline-offset: -1px;
}
.plugin-zone.over {
  background: color-mix(in srgb, var(--primary) 14%, transparent);
  outline: 1px dashed var(--primary);
  outline-offset: -1px;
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
  flex: none;
  padding: 4px;
  position: relative;
  transition: transform 0.18s;
  background: var(--hover);
  font-weight: 600;
  border-radius: 10px;
}
.tile:hover:not(:disabled) {
  background: var(--hover);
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
  border-radius: 8px;
}
.menu button svg {
  width: 15px;
  height: 15px;
}
.menu small {
  display: block;
  padding: 4px 10px 2px;
  max-width: none;
  color: var(--onSurfaceVariant);
  font-size: 11px;
}
section .refresh {
  /* The first flex/grid row flows beside the button. Later rows use the full panel. */
  float: right;
  margin-left: 10px;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 8px;
  color: var(--onSurfaceVariant);
}
section .refresh:hover {
  background: var(--hover);
}
section .refresh svg {
  width: 16px;
  height: 16px;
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
section.tools {
  display: flex;
  align-items: center;
  --size: var(--tool);
  width: fit-content;
  max-width: 98%;
  padding: 9px 12px;
  gap: var(--space);
  flex-wrap: wrap;
  justify-content: center;
}
section.tools > button {
  flex: none;
  border-radius: 10px;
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
