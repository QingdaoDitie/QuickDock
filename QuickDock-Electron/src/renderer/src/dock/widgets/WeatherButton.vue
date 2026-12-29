<script setup lang="ts">
import { computed } from 'vue'
import { Cloud } from '@lucide/vue'
import type { Prefs, WidgetData } from '../../../../shared/contracts'
import { condition } from './weather'

const props = defineProps<{ prefs: Prefs; data: WidgetData; active: boolean; compact: boolean }>()
defineEmits<{ toggle: [] }>()
const weather = computed(() =>
  props.data.weather?.source === props.prefs.weatherSource ? props.data.weather : undefined,
)
const title = computed(() => {
  const w = weather.value
  return props.compact && w
    ? w.temp + '° ' + (w.rainState || condition(w.code)[0]) + (w.alerts?.length ? ' · 气象预警 ' + w.alerts.length : '')
    : '天气预报'
})
</script>
<template>
  <button type="button" :title="title" class="widget weather-toggle" :class="{ active, compact }" @click="$emit('toggle')">
    <component :is="weather ? condition(weather.code)[1] : Cloud" class="sun" />
    <span class="value"
      >{{ weather ? weather.temp + '° ' + (weather.rainState || condition(weather.code)[0]) : '天气'
      }}<small :class="{ warning: weather?.alerts?.length }">{{
        weather?.alerts?.length
          ? (weather.stale ? '缓存预警' : '气象预警') + ' · ' + weather.alerts.length
          : prefs.city.split(' · ')[0]
      }}</small></span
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
.active {
  color: var(--primary);
}
.sun {
  color: var(--tertiary);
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
.warning {
  color: var(--error);
  font-weight: 600;
}
.weather-toggle.compact {
  padding: 0 7px;
}
.weather-toggle.compact .value {
  display: none;
}
</style>
