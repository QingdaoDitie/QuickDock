<script setup lang="ts">
import type { Prefs } from '../../../shared/contracts'
import { computed } from 'vue'
import { levels, selected, detail } from './presets'
const props = defineProps<{ kind: string; saved: Prefs }>()
const prefs = defineModel<Prefs>({ required: true })
const preset = computed(() => levels(props.kind, props.saved))
const active = computed(() => selected(prefs.value, preset.value))
</script>
<template>
  <div class="setting-line level">
    <span
      >{{ preset.label }}
      <p v-if="detail(prefs, kind)">{{ detail(prefs, kind) }}</p></span
    >
    <div class="segment" role="group" :aria-label="preset.label" :data-level="kind">
      <button
        type="button"
        v-for="([label, value], index) in preset.options"
        :key="label"
        :title="detail({ ...prefs, ...value }, kind) || label"
        :aria-pressed="index === active"
        @click="Object.assign(prefs, value)"
      >
        {{ label
        }}<span v-if="index === preset.original && detail(saved, kind)" class="original">原值</span>
      </button>
    </div>
  </div>
</template>
<style scoped>
.preferences .setting-line.level {
  flex-wrap: wrap;
  row-gap: 5px;
  padding: 8px 0;
}
.level p {
  font-variant-numeric: tabular-nums;
}
.level .segment {
  flex-wrap: wrap;
}
.level .segment button {
  padding-inline: 10px;
  gap: 4px;
}
.original {
  font-size: 10px;
  line-height: 16px;
  padding: 0 4px;
  border-radius: 5px;
  background: color-mix(in srgb, currentColor 14%, transparent);
}
</style>
