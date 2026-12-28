<script setup lang="ts">
import { ref, onUnmounted } from 'vue'
import type { DraftToken, UpdateState } from '../../../shared/contracts'
const props = defineProps<{ draftToken: () => DraftToken }>()
const info = ref<UpdateState>()
const api = window.quickDock
let timer = 0
let active = true
async function run(action: Parameters<typeof api.update>[0]) {
  if (action === 'install' && !confirm('安装会退出 QuickDock，未保存的修改将丢失。确定现在安装？'))
    return
  clearTimeout(timer)
  const draft = action === 'install' ? props.draftToken() : undefined
  const job = api.update(action, draft)
  if (action === 'download' || action === 'check') timer = window.setTimeout(() => run('status'), 300)
  const result = await job
  if (!active) return
  if (!result.ok) {
    if (info.value) info.value = { ...info.value, message: result.message }
    return
  }
  info.value = result.value
  clearTimeout(timer)
  if (['checking', 'downloading', 'installing'].includes(info.value.stage))
    timer = window.setTimeout(() => run('status'), info.value.stage === 'installing' ? 500 : 700)
}
onUnmounted(() => {
  active = false
  clearTimeout(timer)
})
void run('status')
</script>
<template>
  <div class="card" v-if="info">
    <div class="setting-line">
      <b>QuickDock {{ info.version }}</b>
      <div class="row">
        <button type="button" @click="run('releases')">发布页</button>
        <template v-if="info.installed">
          <button v-if="info.stage === 'available'" type="button" @click="run('download')">
            下载更新
          </button>
          <button v-else-if="info.stage === 'ready'" type="button" @click="run('install')">
            重启并更新
          </button>
          <button
            v-else
            type="button"
            :disabled="['checking', 'downloading', 'installing'].includes(info.stage)"
            @click="run('check')"
          >
            检查更新
          </button>
        </template>
      </div>
    </div>
    <p role="status">{{ info.message }}</p>
  </div>
  <slot v-if="info?.installed" />
</template>
<style scoped>
.row {
  display: flex;
  gap: 8px;
}
button {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
button:hover:enabled {
  background: var(--surfaceContainerHighest);
  color: var(--onSurface);
}
p {
  font-size: 12px;
}
</style>
