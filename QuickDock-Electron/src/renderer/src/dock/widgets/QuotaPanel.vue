<script setup lang="ts">
import Quota from '../Quota.vue'
import type { Prefs, WidgetData } from '../../../../shared/contracts'

defineProps<{ prefs: Prefs; data: WidgetData }>()
</script>
<template>
  <Quota :limits="data.limits" :interval="prefs.quotaInterval" />
</template>
