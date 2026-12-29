<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { pluginIcon } from '../pluginIcons'
import { ArrowLeft, ArrowRight, GripVertical } from '@lucide/vue'
import type { Prefs, WidgetKind } from '../../../shared/contracts'
import { movePlugin, pluginRegistry, pluginsOnSide, type PluginSide } from '../../../shared/plugins'

const prefs = defineModel<Prefs>({ required: true })
const props = defineProps<{ disabled: boolean }>()
const sides = ['left', 'right'] as const
const opposite = { left: 'right', right: 'left' } as const
const labels = { left: '应用左侧', right: '应用右侧' }
const board = ref<HTMLElement>()
const columns = computed(() => ({
  left: pluginsOnSide(prefs.value, 'left'),
  right: pluginsOnSide(prefs.value, 'right'),
}))
const dragging = ref<WidgetKind>()
const target = ref<{ side: PluginSide; before?: WidgetKind }>()

function start(event: DragEvent, id: WidgetKind) {
  if (props.disabled || !event.dataTransfer) return event.preventDefault()
  dragging.value = id
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-quickdock-plugin', id)
}
function reset() {
  dragging.value = undefined
  target.value = undefined
}
function destination(event: DragEvent, side: PluginSide) {
  const zone = event.currentTarget as HTMLElement
  const rows = columns.value[side].filter(id => id !== dragging.value)
  const last = target.value
  const before = rows.find((id, index) => {
    const rect = zone.querySelector(`[data-plugin-kind="${id}"]`)?.getBoundingClientRect()
    if (!rect) return false
    // Keep the insertion line stable when the pointer jitters around a row's midpoint.
    const fraction = (event.clientY - rect.top) / rect.height
    if (last?.side === side && fraction >= 0.4 && fraction <= 0.6) {
      if (last.before === id) return true
      if (last.before === rows[index + 1]) return false
    }
    return fraction < 0.5
  })
  return { side, before }
}
function hover(event: DragEvent, side: PluginSide) {
  if (!dragging.value || props.disabled) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  target.value = destination(event, side)
}
function leave(event: DragEvent, side: PluginSide) {
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return
  if (target.value?.side === side) target.value = undefined
}
function drop(event: DragEvent, side: PluginSide) {
  if (!dragging.value || props.disabled) return
  event.preventDefault()
  event.stopPropagation()
  move(dragging.value, side, destination(event, side).before)
  reset()
}
function move(id: WidgetKind, side: PluginSide, before?: WidgetKind) {
  const list = columns.value[side]
  const index = list.indexOf(id)
  if (props.disabled || (index >= 0 && list[index + 1] === before)) return
  movePlugin(prefs.value, id, side, before)
  nextTick(() => board.value?.querySelector<HTMLButtonElement>(`[data-plugin-kind="${id}"]`)?.focus())
}
function reorder(id: WidgetKind, side: PluginSide, delta: number) {
  const list = columns.value[side]
  const index = list.indexOf(id) + delta
  if (index >= 0 && index < list.length) move(id, side, list[delta < 0 ? index : index + 1])
}
</script>

<template>
  <div class="card layout" ref="board">
    <h3>插件位置</h3>
    <p>拖动或用方向键调整位置。灰色插件已关闭。</p>
    <div class="zones">
      <div
        v-for="side in sides" :key="side" :data-plugin-zone="side"
        class="zone" role="group" :aria-label="labels[side]"
        :class="{ over: target?.side === side, append: target?.side === side && !target.before }"
        @dragover="hover($event, side)" @drop="drop($event, side)"
        @dragleave="leave($event, side)"
      >
        <strong>{{ labels[side] }}</strong>
        <button
          v-for="(id, index) in columns[side]" :key="id" type="button"
          :draggable="!disabled" :data-plugin-kind="id" :data-set-side="opposite[side]"
          :class="{ inactive: !prefs[id], moving: dragging === id, before: target?.before === id }"
          :title="pluginRegistry[id].label + ' · 点击移至' + labels[opposite[side]]"
          :aria-label="`${pluginRegistry[id].label}，${labels[side]}第 ${index + 1} 位，点击移至${labels[opposite[side]]}`"
          aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight"
          @dragstart="start($event, id)" @dragend="reset" @click="move(id, opposite[side])"
          @keydown.up.prevent="reorder(id, side, -1)" @keydown.down.prevent="reorder(id, side, 1)"
          @keydown.left.prevent="side !== 'left' && move(id, 'left')"
          @keydown.right.prevent="side !== 'right' && move(id, 'right')"
        >
          <GripVertical /><component :is="pluginIcon(id)" class="glyph" />
          <span>{{ pluginRegistry[id].label }}</span>
          <ArrowRight v-if="side === 'left'" /><ArrowLeft v-else />
        </button>
        <span v-if="!columns[side].length" class="empty">拖到这里</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.preferences .layout h3 { margin-bottom: 0; }
.zones {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 8px;
}
.zone {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px;
  background: var(--surfaceContainerLow);
  border-radius: 14px;
  color: var(--onSurfaceVariant);
  font-size: 12px;
}
.zone strong { padding: 0 4px; }
.zone.over { outline: 1px solid var(--primary); }
.zone button {
  position: relative;
  cursor: grab;
  background: var(--surface);
  color: var(--onSurface);
  font-size: 13px;
  padding: 8px;
  text-align: left;
}
.zone button:hover { background: var(--primaryContainer); color: var(--onPrimaryContainer); }
.zone button span { flex: 1; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.zone svg { flex: none; color: var(--onSurfaceVariant); width: 15px; }
.zone .glyph { color: var(--primary); width: 17px; }
.zone .inactive, .zone .inactive .glyph { color: var(--onSurfaceVariant); background: transparent; }
.zone .moving { opacity: 0.45; }
.before::before, .append button:last-child::after {
  content: '';
  position: absolute;
  inset: -4px 3px auto;
  height: 2px;
  border-radius: 2px;
  background: var(--primary);
}
.append button:last-child::after { top: auto; bottom: -4px; }
.empty { flex: 1; display: grid; place-items: center; border: 1px dashed var(--outlineVariant); border-radius: 9px; }
</style>
