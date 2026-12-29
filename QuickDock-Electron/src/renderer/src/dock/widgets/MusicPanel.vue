<script setup lang="ts">
import NowPlaying from '../NowPlaying.vue'
import type { Prefs, WidgetData } from '../../../../shared/contracts'

defineProps<{ prefs: Prefs; data: WidgetData }>()
</script>
<template>
  <NowPlaying :media="data.media" />
</template>
