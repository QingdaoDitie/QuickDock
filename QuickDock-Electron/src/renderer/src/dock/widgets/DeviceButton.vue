<script setup lang="ts">
import type { Prefs, WidgetData } from '../../../../shared/contracts'

defineProps<{ prefs: Prefs; data: WidgetData; active: boolean; compact: boolean }>()
defineEmits<{ toggle: [] }>()
</script>
<template>
  <button type="button" class="widget device-toggle" title="设备状态" :class="{ active, compact }" @click="$emit('toggle')">
    <span class="value"
      >CPU {{ data.cpu ?? '–' }}%<small>内存 {{ data.mem ?? '–' }}%</small></span
    >
  </button>
</template>
<style scoped>
.widget {
  height: 40px;
  flex: none;
  padding: 0 9px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 1.45;
  font-weight: 600;
  text-align: left;
}
.widget:hover:not(:disabled),
.widget.active {
  background: var(--hover);
}
.active {
  color: var(--primary);
}
small {
  display: block;
  color: var(--onSurfaceVariant);
  font-size: 11px;
  font-weight: 400;
  white-space: nowrap;
}
.device-toggle.compact small {
  display: none;
}
</style>
