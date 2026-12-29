<script setup lang="ts">
import { computed } from 'vue'
import { pluginIcon } from '../pluginIcons'
import { Plus, Search, Settings, Wrench } from '@lucide/vue'
import type { Prefs } from '../../../shared/contracts'
import { pluginRegistry, pluginsOnSide, type PluginSide } from '../../../shared/plugins'

const props = defineProps<{
  prefs: Prefs
  icons: Record<string, string>
}>()
const apps = computed(() => Object.values(props.icons).filter(Boolean).slice(0, 4))
const enabled = (side: PluginSide) => pluginsOnSide(props.prefs, side).filter((id) => props.prefs[id])
</script>

<template>
  <div class="preview" role="group" aria-label="Dock 外观预览">
    <div :style="{ gap: `min(${prefs.gap}px, 1.4cqi)`, '--preview-alpha': prefs.opacity }">
      <component v-for="id in enabled('left')" :key="id" :is="pluginIcon(id)" class="accent"
        :aria-label="pluginRegistry[id].label" />
      <img v-for="(src, key) in apps" :key="key" :src="src" :width="prefs.size" :height="prefs.size" alt="" />
      <span v-if="!apps.length">应用区</span>
      <component v-for="id in enabled('right')" :key="id" :is="pluginIcon(id)" class="accent"
        :aria-label="pluginRegistry[id].label" />
      <Wrench v-if="prefs.showTools" class="accent" />
      <Search v-if="prefs.showSearch" />
      <Plus v-if="prefs.showAdd" />
      <Settings />
    </div>
  </div>
</template>

<style scoped>
span {
  white-space: nowrap;
  padding: 5px 10px;
  margin: 0 4px;
  border: 1px dashed var(--outlineVariant);
  border-radius: 8px;
  font-size: 12px;
}
</style>
