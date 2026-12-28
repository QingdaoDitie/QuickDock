<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { FolderOpen, Copy, Pencil } from '@lucide/vue'
import {
  searchEntries,
  parseQuery,
  pathTail,
  hasLocalPath,
  allTags,
  tagKey,
  type SearchEntry,
  type Pinyin,
} from '../../../shared/search'
import { loadPinyin } from './pinyin'
const props = defineProps<{ entries: SearchEntry[]; icons: Record<string, string>; active: boolean }>()
const emit = defineEmits<{ message: [string]; edit: [SearchEntry]; escape: [] }>()
const api = window.quickDock
const needle = ref(''),
  index = ref(0),
  input = ref<HTMLInputElement>(),
  list = ref<HTMLElement>()
// Query and highlight live here, so switching tabs and coming back keeps them.
const pinyin = ref<Pinyin>()
const cache = new Map<string, { full: string[]; initials: string[] }>()
let loader: Promise<void> | undefined
const query = computed(() => parseQuery(needle.value))
const rows = computed(() => searchEntries(props.entries, needle.value, pinyin.value, cache))
const tags = computed(() => allTags(props.entries))
const letter = (row: SearchEntry) => [...row.name.trim()][0]?.toUpperCase() || '?'
watch(rows, () => (index.value = 0))
// Focus the box and load the dictionary only while the tab is active.
watch(
  () => props.active,
  async (on) => {
    if (!on) return
    loader ??= loadPinyin().then(
      (p) => {
        pinyin.value = p
      },
      (e) => {
        loader = undefined // retry next time; search keeps working without pinyin
        console.warn('拼音加载失败', e)
      },
    )
    await nextTick()
    input.value?.focus()
  },
  { immediate: true },
)
function move(delta: number) {
  if (!rows.value.length) return
  index.value = (index.value + delta + rows.value.length) % rows.value.length
  nextTick(() => list.value?.querySelector('.highlight')?.scrollIntoView({ block: 'nearest' }))
}
async function run(row?: SearchEntry) {
  if (!row) return
  const r = await (row.tool ? api.tool(row.id) : api.launch(row.id))
  emit('message', r.ok ? '已启动 ' + row.name : r.message)
}
async function folder(row: SearchEntry) {
  const r = await api.showInFolder(row.path)
  if (!r.ok) emit('message', r.message)
}
async function copy(row: SearchEntry) {
  const r = await api.copyText(row.path)
  emit('message', r.ok ? '已复制路径' : r.message)
}
// Chips add or remove "#tag" tokens while leaving the typed text as it is.
function toggleTag(tag: string) {
  const key = tagKey(tag)
  const tags = query.value.tags.includes(key)
    ? query.value.tags.filter((t) => t !== key)
    : [...query.value.tags, key]
  const text = needle.value.replace(/#[^\s#]*/g, ' ').trim()
  needle.value = [text, ...tags.map((t) => '#' + t)].filter(Boolean).join(' ')
}
function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return // an IME owns Enter and Escape while composing
  const key = event.key
  if (key !== 'Enter' && key !== 'Escape' && key !== 'ArrowUp' && key !== 'ArrowDown') return
  // Cancelling also keeps Enter from submitting the surrounding editor form.
  event.preventDefault()
  if (key === 'ArrowUp' || key === 'ArrowDown') move(key === 'ArrowUp' ? -1 : 1)
  else if (event.repeat) return
  else if (key === 'Escape') {
    if (needle.value) needle.value = ''
    else emit('escape')
  } else if (key === 'Enter') void run(rows.value[index.value]?.row)
}
</script>
<template>
  <input
    ref="input"
    v-model="needle"
    type="search"
    placeholder="名称、路径、拼音、#标签"
    aria-label="搜索"
    @keydown="onKeydown"
  />
  <div v-if="tags.length" class="chips">
    <button
      v-for="tag in tags"
      :key="tag"
      type="button"
      class="chip"
      :class="{ on: query.tags.includes(tagKey(tag)) }"
      v-text="'#' + tag"
      @click="toggleTag(tag)"
    />
  </div>
  <p v-if="!rows.length">没有匹配的入口</p>
  <ul v-else ref="list" class="results">
    <!-- mousedown is cancelled so a click never steals focus from the search box -->
    <li
      v-for="({ row }, i) in rows"
      :key="row.id"
      class="result"
      :class="{ highlight: i === index }"
      :title="row.path"
      @mousedown.prevent
      @click="run(row)"
    >
      <button type="button" class="main">
        <img v-if="icons[row.id]" :src="icons[row.id]" alt="" width="24" height="24" />
        <b v-else>{{ letter(row) }}</b>
        <span class="name">{{ row.name }}</span>
        <small class="source">{{ row.tool ? '工具' : '入口' }}</small>
        <small class="tail">{{ pathTail(row.path) }}</small>
      </button>
      <span class="acts">
        <button
          v-if="hasLocalPath(row)"
          type="button"
          class="act"
          data-action="folder"
          title="所在目录"
          @click.stop="folder(row)"
        >
          <FolderOpen />
        </button>
        <button
          v-if="hasLocalPath(row)"
          type="button"
          class="act"
          data-action="copy"
          title="复制路径"
          @click.stop="copy(row)"
        >
          <Copy />
        </button>
        <button
          type="button"
          class="act"
          data-action="edit"
          title="编辑"
          @click.stop="emit('edit', row)"
        >
          <Pencil />
        </button>
      </span>
    </li>
  </ul>
</template>
<style scoped>
input {
  padding: 12px;
  background: var(--surfaceContainer);
  width: 100%;
  border: 1px solid var(--outlineVariant);
  border-radius: 10px;
  outline-color: var(--primary);
  margin-bottom: 10px;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}
.chip {
  padding: 3px 10px;
  border: 1px solid var(--outlineVariant);
  border-radius: 999px;
  font-size: 12px;
  color: var(--onSurfaceVariant);
}
.chip.on,
.chip.on:hover {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
  border-color: transparent;
}
.results {
  list-style: none;
  margin: 0;
  padding: 0;
}
.result {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px 4px 4px;
  border-radius: 12px;
  cursor: pointer;
}
.result:hover {
  background: var(--surfaceContainerHigh);
}
.result.highlight,
.result.highlight:hover {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
/* The row reacts to hover and highlight; the launch button inside stays transparent. */
.main,
.main:hover:not(:disabled) {
  background: transparent;
  color: inherit;
  flex: 1;
  min-width: 0;
  justify-content: flex-start;
  gap: 10px;
  padding: 6px 8px;
  text-align: left;
}
img {
  flex: none;
  width: 24px;
  height: 24px;
  object-fit: contain;
}
b {
  display: grid;
  place-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: var(--surfaceContainerHigh);
  font-weight: 600;
}
.name {
  flex: 0 1 auto;
  max-width: 46%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.source {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--surfaceContainerHigh);
}
.tail {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: right;
}
.source,
.tail {
  font-size: 12px;
  color: var(--onSurfaceVariant);
}
.result.highlight .source {
  background: color-mix(in srgb, var(--onPrimaryContainer) 14%, transparent);
  color: inherit;
}
.acts {
  display: flex;
  flex: none;
  gap: 2px;
}
.act {
  padding: 5px;
  border-radius: 7px;
  color: var(--onSurfaceVariant);
}
.act svg {
  width: 15px;
  height: 15px;
}
.result.highlight .act {
  color: inherit;
  opacity: 0.85;
}
p {
  margin: 0;
  font-size: 12px;
  color: var(--onSurfaceVariant);
}
</style>
