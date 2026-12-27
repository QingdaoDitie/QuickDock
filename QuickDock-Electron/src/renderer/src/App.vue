<script setup lang="ts">
import DockView from './dock/DockView.vue'
import EditorView from './editor/EditorView.vue'
import ToastView from './toast/ToastView.vue'
import './base.css'
const role = location.hash.slice(1)
</script>
<template>
  <DockView v-if="role === 'dock'" />
  <EditorView v-else-if="role === 'editor'" />
  <ToastView v-else-if="role === 'toast'" />
  <p v-else>无法识别窗口</p>
</template>
