<script setup lang="ts">
import { computed } from 'vue'
import { Wind } from '@lucide/vue'
import type { Prefs, WidgetData } from '../../../../shared/contracts'
import { condition } from './weather'

const props = defineProps<{ prefs: Prefs; data: WidgetData }>()
const weather = computed(() =>
  props.data.weather?.source === props.prefs.weatherSource ? props.data.weather : undefined,
)
</script>
<template>
  <div class="weather-panel">
    <template v-if="weather">
      <div class="summary">
        <b
          >{{ prefs.city }} · {{ weather.temp }}°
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
      </div>
    </template>
    <span v-else class="unavailable">{{ data.weatherError || '正在获取预报…' }}</span>
  </div>
</template>
<style scoped>
.summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
small {
  display: block;
  color: var(--onSurfaceVariant);
  font-size: 11px;
  max-width: none;
}
.sun {
  color: var(--tertiary);
}
.alert {
  font-size: 12px;
  background: var(--hover);
  padding: 8px 12px;
  margin-top: 10px;
  border-radius: 10px;
}
.alert summary {
  color: var(--error);
  font-weight: 600;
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
.summary:first-child,
.unavailable {
  min-height: 28px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}
</style>
