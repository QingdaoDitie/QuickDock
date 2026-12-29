<script setup lang="ts">
import { computed } from 'vue'
import { Terminal, Sparkles, ChartNoAxesColumn } from '@lucide/vue'
import type { WidgetData } from '../../../shared/contracts'
const props = defineProps<{ limits?: WidgetData['limits']; interval: number }>()
const providers = computed(() => [...new Set(props.limits?.map((l) => l.provider))])
function time(reset: number) {
  const date = new Date(reset * 1000)
  const today = new Date()
  const tomorrow = new Date()
  tomorrow.setDate(today.getDate() + 1)
  const day =
    date.toDateString() === today.toDateString()
      ? '今天'
      : date.toDateString() === tomorrow.toDateString()
        ? '明天'
        : date.getMonth() + 1 + '月' + date.getDate() + '日'
  return (
    day + ' ' + date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  )
}
</script>
<template>
  <div class="heading"><ChartNoAxesColumn :size="17" />剩余额度<small>每 {{ interval }} 分钟更新</small></div>
  <div v-for="provider in providers" :key="provider" class="account">
    <div class="brand">
      <Terminal v-if="provider === 'Codex'" :size="16" /><Sparkles v-else :size="16" />{{ provider }}
    </div>
    <div class="budgets">
      <div
        v-for="l in limits?.filter((l) => l.provider === provider)"
        :key="l.period"
        :class="{ low: l.left <= 15 }"
      >
        <div class="row">
          {{ l.period.replace('h', ' 小时').replace('d', ' 天') }}<strong>{{ l.left }}%</strong>
        </div>
        <progress max="100" :value="l.left" :aria-label="provider + l.period + '剩余额度'" />
        <small>{{ time(l.reset) }} 重置</small>
      </div>
    </div>
  </div>
  <div v-if="!providers.length" class="account">
    {{ limits ? '暂无有效额度，请检查本机账户登录状态' : '正在读取本机额度…' }}
  </div>
</template>
<style scoped>
.heading,
.brand,
.row {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 600;
}
.heading {
  min-height: 28px;
  flex-wrap: wrap;
  font-size: 14px;
}
.heading svg {
  color: var(--primary);
}
small {
  font-size: 11px;
  color: var(--onSurfaceVariant);
  font-weight: 400;
}
.heading small,
strong {
  margin-left: auto;
}
.account {
  margin-top: 10px;
  padding: 12px 15px;
  border-radius: 13px;
  background: var(--surface);
  border: 1px solid color-mix(in srgb, var(--outlineVariant) 55%, transparent);
}
.brand {
  font-size: 14px;
}
.brand svg {
  padding: 4px;
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
.budgets {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
  gap: 22px;
  margin-top: 6px;
}
.row {
  font-size: 12px;
  color: var(--onSurfaceVariant);
}
strong {
  font-size: 19px;
  color: var(--onSurface);
}
progress {
  display: block;
  appearance: none;
  width: 100%;
  height: 6px;
  margin: 4px 0 7px;
}
progress::-webkit-progress-bar {
  background: var(--surfaceContainerHighest);
  border-radius: 8px;
}
progress::-webkit-progress-value {
  background: var(--primary);
  border-radius: 8px;
}
.low strong {
  color: var(--error);
}
.low progress::-webkit-progress-value {
  background: var(--error);
}
</style>
