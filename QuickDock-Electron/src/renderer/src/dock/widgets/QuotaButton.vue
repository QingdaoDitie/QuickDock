<script setup lang="ts">
import { computed } from 'vue'
import { ChartPie } from '@lucide/vue'
import type { Prefs, WidgetData } from '../../../../shared/contracts'

const props = defineProps<{ prefs: Prefs; data: WidgetData; active: boolean; compact: boolean }>()
defineEmits<{ toggle: [] }>()
const short = computed(
  () => props.data.limits?.find((l) => l.provider === 'Codex') ?? props.data.limits?.[0],
)
</script>
<template>
  <button type="button" title="AI 剩余额度" class="widget quota-toggle" :class="{ active, compact }" @click="$emit('toggle')">
    <ChartPie class="mint" /><span class="value"
      >{{ short ? short.left + '%' : '额度' }}<small>{{ short?.period || 'AI' }}</small></span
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
  gap: 6px;
}
.widget:hover:not(:disabled),
.widget.active {
  background: var(--hover);
}
.active,
.mint {
  color: var(--primary);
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
}
.quota-toggle.compact small {
  display: none;
}
</style>
