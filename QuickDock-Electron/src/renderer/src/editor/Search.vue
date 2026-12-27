<script setup lang="ts">
import { ref, computed, watch, onMounted, nextTick } from 'vue'
type Entry = { name: string; id: string; tool: boolean; path: string }
const props = defineProps<{ entries: Entry[]; icons: Record<string, string> }>()
const emit = defineEmits<{ message: [string] }>()
const needle = ref(''),
  index = ref(0),
  input = ref<HTMLInputElement>()
const rows = computed(() =>
  props.entries.filter((e) =>
    (e.name + ' ' + e.path).toLowerCase().includes(needle.value.toLowerCase().trim()),
  ),
)
watch(needle, () => (index.value = 0))
onMounted(() => input.value?.focus())
function move(delta: number) {
  if (!rows.value.length) return
  index.value = (index.value + delta + rows.value.length) % rows.value.length
  nextTick(() => document.querySelector('.highlight')?.scrollIntoView({ block: 'nearest' }))
}
async function run(row?: Entry) {
  if (!row) return
  const r = await (row.tool ? window.quickDock.tool(row.id) : window.quickDock.launch(row.id))
  emit('message', r.ok ? '已启动 ' + row.name : r.message)
}
</script>
<template>
  <input
    type="search"
    ref="input"
    placeholder="按名称或路径搜索已保存入口与工具"
    v-model="needle"
    @keydown.up.prevent="move(-1)"
    @keydown.down.prevent="move(1)"
    @keydown.enter.prevent="run(rows[index])"
  />
  <p v-if="!rows.length">没有匹配的入口</p>
  <button
    type="button"
    v-for="(row, i) in rows"
    :key="row.id"
    :class="{ highlight: i === index }"
    @click="run(row)"
    :title="row.path"
  >
    <img v-if="icons[row.id]" :src="icons[row.id]" alt="" width="24" height="24" />
    <span>{{ row.name }}</span><small>{{ row.tool ? '工具' : '入口' }}　↵</small>
  </button>
</template>
<style scoped>
input {
  padding: 12px;
  background: var(--surfaceContainer);
  width: 100%;
  border: 1px solid var(--outlineVariant);
  border-radius: 10px;
  outline-color: var(--primary);
  margin-bottom: 12px;
}
button {
  width: 100%;
  justify-content: flex-start;
  padding: 10px 14px;
  gap: 12px;
}
.highlight {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
small {
  margin-left: auto;
  color: var(--onSurfaceVariant);
}
</style>
