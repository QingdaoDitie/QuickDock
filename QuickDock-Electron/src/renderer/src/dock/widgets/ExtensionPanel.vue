<script setup lang="ts">
import { computed } from 'vue'
import type { Prefs, WidgetData, WidgetKind } from '../../../../shared/contracts'
import { pluginRegistry } from '../../../../shared/plugins'
import { pluginIcon } from '../../pluginIcons'

const props = defineProps<{ pluginId: WidgetKind; prefs: Prefs; data: WidgetData }>()
const state = computed(() => props.data.plugins?.[props.pluginId])
</script>
<template>
  <div class="summary">
    <component :is="pluginIcon(pluginId)" />
    <strong>{{ pluginRegistry[pluginId].label }}</strong>
    <small v-if="state?.stale">上次结果</small>
  </div>
  <div class="details">
    <p v-if="!state">正在加载…</p>
    <p v-if="state?.error" class="error" role="status">{{ state.error }}</p>
    <p v-if="state && !state.lines.length && !state.items?.length && !state.error">{{ state.text }}</p>
    <p v-for="(line, index) in state?.lines" :key="index">{{ line }}</p>
    <div v-for="(item, index) in state?.items" :key="index" class="item">
      {{ item.title }}<small v-if="item.subtitle">{{ item.subtitle }}</small>
    </div>
  </div>
</template>
<style scoped>
.summary { display: flex; align-items: center; min-height: 28px; gap: 8px; overflow-wrap: anywhere; }
svg { flex: none; width: 18px; height: 18px; color: var(--primary); }
.details { clear: both; overflow-wrap: anywhere; }
.item { padding: 7px 0; border-top: 1px solid var(--outlineVariant); }
small { display: block; color: var(--onSurfaceVariant); font-size: 12px; }
p { margin: 6px 0; }
.error { color: var(--error); }
</style>
