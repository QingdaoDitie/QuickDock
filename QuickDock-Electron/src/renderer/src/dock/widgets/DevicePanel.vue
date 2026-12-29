<script setup lang="ts">
import { computed } from 'vue'
import type { Prefs, WidgetData } from '../../../../shared/contracts'

const props = defineProps<{ prefs: Prefs; data: WidgetData }>()
const meters = computed(() => {
  const list: (readonly [string, number | null | undefined])[] = [
    ['CPU', props.data.cpu],
    ['内存', props.data.mem],
  ]
  if (props.prefs.deviceGpu !== false) list.push(['GPU', props.data.gpu])
  return list
})
</script>
<template>
  <div class="device-panel">
    <div v-for="[key, value] in meters" :key="key" class="meter">
      {{ key }}　{{ value == null ? '采集中' : value + '%'
      }}<progress :value="value ?? 0" max="100" />
    </div>
  </div>
</template>
<style scoped>
.device-panel {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.meter {
  flex: 1;
  min-width: 0;
}
progress {
  display: block;
  width: 100%;
  accent-color: var(--primary);
  height: 10px;
  margin: 6px 0;
}
</style>
