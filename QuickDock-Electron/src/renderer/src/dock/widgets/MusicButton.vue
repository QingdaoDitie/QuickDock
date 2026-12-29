<script setup lang="ts">
import { computed } from 'vue'
import { Music, AudioLines } from '@lucide/vue'
import type { Prefs, WidgetData } from '../../../../shared/contracts'

const props = defineProps<{ prefs: Prefs; data: WidgetData; active: boolean; compact: boolean }>()
defineEmits<{ toggle: [] }>()
const media = computed(() => props.data.media)
</script>
<template>
  <button
    type="button"
    class="utility player-toggle"
    :class="{ active: active || media?.playing }"
    aria-label="音乐"
    :title="media?.title || '系统媒体'"
    @click="$emit('toggle')"
  >
    <AudioLines v-if="media?.playing" :stroke-width="3" /><Music v-else fill="currentColor" />
  </button>
</template>
<style scoped>
.utility {
  width: 40px;
  height: 40px;
  flex: none;
  padding: 0;
  border-radius: 10px;
}
.utility:hover:not(:disabled) {
  background: var(--hover);
}
.utility.active {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
.utility svg {
  width: 22px;
  height: 22px;
}
.player-toggle svg {
  width: 22px;
  height: 22px;
}
</style>
