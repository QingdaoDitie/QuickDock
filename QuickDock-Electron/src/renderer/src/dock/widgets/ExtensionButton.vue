<script setup lang="ts">
import { computed } from 'vue'
import type { Prefs, WidgetData, WidgetKind } from '../../../../shared/contracts'
import { pluginRegistry } from '../../../../shared/plugins'
import { pluginIcon } from '../../pluginIcons'

const props = defineProps<{ pluginId: WidgetKind; prefs: Prefs; data: WidgetData; active: boolean; compact: boolean }>()
defineEmits<{ toggle: [] }>()
const meta = computed(() => pluginRegistry[props.pluginId])
const width = computed(() => props.compact ? meta.value.compactWidth : meta.value.width)
const state = computed(() => props.data.plugins?.[props.pluginId])
const text = computed(() => state.value?.text || meta.value.label)
const title = computed(() => [...new Set([meta.value.label, text.value, state.value?.error])].filter(Boolean).join(' · '))
</script>
<template>
  <button type="button" class="widget" :class="{ active }" :style="{ width: width + 'px' }"
    :title="title" :aria-label="title" :aria-expanded="active" @click="$emit('toggle')">
    <component :is="pluginIcon(pluginId)" />
    <span v-if="width >= 64">{{ text }}</span>
    <i v-if="state?.error || state?.stale" />
  </button>
</template>
<style scoped>
.widget {
  position: relative;
  height: 40px;
  flex: none;
  padding: 0 6px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
}
.widget:hover:not(:disabled), .widget.active { background: var(--hover); }
.widget svg { flex: none; color: var(--primary); width: 19px; height: 19px; }
span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
i { position: absolute; top: 4px; right: 3px; width: 6px; height: 6px; border-radius: 50%; background: var(--error); }
</style>
