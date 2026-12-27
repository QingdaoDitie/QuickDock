<script setup lang="ts">
import { ref, onUnmounted } from 'vue'
const text = ref('')
const api = window.quickDock
onUnmounted(api.onToast((t) => (text.value = t)))
api.ready()
</script>
<template>
  <div v-if="text" :key="text" role="status">{{ text }}</div>
</template>
<style scoped>
div {
  margin: 8px auto;
  width: fit-content;
  max-width: 95%;
  background: #1c2935;
  color: white;
  padding: 10px 16px;
  border-radius: 12px;
  animation: appear 0.16s ease-out;
  overflow-wrap: anywhere;
}
@keyframes appear {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}
</style>
