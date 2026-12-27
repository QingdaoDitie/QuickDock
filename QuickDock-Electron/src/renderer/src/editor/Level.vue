<script setup lang="ts">
import type { Prefs } from '../../../shared/contracts'
import { computed } from 'vue'
import { presets, selected } from './presets'
const props = defineProps<{ kind: string }>()
const prefs = defineModel<Prefs>({ required: true })
const preset = computed(() => presets[props.kind])
const active = computed(() => selected(prefs.value, preset.value))
</script>
<template>
  <div class="setting-line">
    <span
      >{{ preset.label }}
      <small v-if="active < 0" title="保留旧版参数，点击档位可替换">原值</small></span
    >
    <div class="segment" role="group" :aria-label="preset.label" :data-level="kind">
      <button
        type="button"
        v-for="([label, value], index) in preset.options"
        :key="label"
        :aria-pressed="index === active"
        @click="Object.assign(prefs, value)"
      >
        {{ label }}
      </button>
    </div>
  </div>
</template>
