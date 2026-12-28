<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import { acceleratorProblem, formatAccelerator, normalizeAccelerator } from '../../../shared/shortcuts'
// Records a global shortcut by pressing it. Occupancy is probed before the draft is saved.
const props = defineProps<{ modelValue?: string; ownerId?: string; disabled?: boolean; label?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; problem: [text: string] }>()
const api = window.quickDock
const listening = ref(false),
  problem = ref(''),
  input = ref<HTMLInputElement>()
let probe = 0
async function check(value: string | undefined) {
  const id = ++probe
  const reason = acceleratorProblem(value)
  if (reason) {
    problem.value = value ? reason : ''
    emit('problem', problem.value)
    return
  }
  if (!value) {
    problem.value = ''
    emit('problem', '')
    return
  }
  const r = await api.shortcutProbe(value, props.ownerId)
  if (id !== probe) return
  problem.value = r.ok ? r.value.reason : r.message
  emit('problem', problem.value)
}
watch(() => props.modelValue, check)
const named: Record<string, string> = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Home: 'Home',
  End: 'End',
  Insert: 'Insert',
  Delete: 'Delete',
  Tab: 'Tab',
  Esc: 'Escape',
  Escape: 'Escape',
}
const punctuation = new Set(['`', '-', '=', '[', ']', '\\', ';', "'", ',', '.', '/', '+'])
function capture(event: KeyboardEvent) {
  if (!listening.value || event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey) {
    listening.value = false
    return
  }
  const modifiers = [
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    event.metaKey && 'Win',
  ].filter(Boolean)
  let key = named[event.key] ?? (/^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : event.key)
  if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3)
  else if (/^Digit\d$/.test(event.code)) key = event.code.slice(5)
  // Modifier-only presses keep listening; unsupported keys are ignored.
  if (!key || (key.length !== 1 && !/^F\d{1,2}$/.test(key) && !named[event.key] && !punctuation.has(key)))
    return
  const typed = [...modifiers, key].join('+')
  const value = normalizeAccelerator(typed)
  if (!value) {
    problem.value = acceleratorProblem(typed)
    emit('problem', problem.value)
    return
  }
  listening.value = false
  emit('update:modelValue', value)
  void check(value)
}
function start() {
  if (props.disabled) return
  problem.value = ''
  listening.value = true
  input.value?.focus()
}
function stop() {
  listening.value = false
}
function clear() {
  listening.value = false
  emit('update:modelValue', '')
  void check('')
}
onUnmounted(stop)
</script>
<template>
  <span class="shortcut-input" :class="{ listening }">
    <input
      ref="input"
      type="text"
      readonly
      :value="listening ? '请按下组合键，Esc 取消' : formatAccelerator(modelValue || '')"
      :aria-label="label || '快捷键'"
      :title="listening ? '按下组合键' : '点击后按下组合键'"
      :disabled="disabled"
      @click="start"
      @keydown="capture"
      @blur="stop"
    />
    <button v-if="modelValue" type="button" title="清除快捷键" aria-label="清除快捷键" :disabled="disabled" @click="clear">
      ×
    </button>
    <small v-if="problem" class="problem" role="status">{{ problem }}</small>
  </span>
</template>
<style scoped>
.shortcut-input {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  position: relative;
  flex-wrap: wrap;
}
input {
  width: 11em;
  cursor: pointer;
  text-align: center;
  background: var(--surfaceContainer);
  color: var(--onSurface);
  border: 1px solid var(--outlineVariant);
  border-radius: 7px;
  padding: 8px 10px;
  font: 14px 'Segoe UI', 'Microsoft YaHei UI';
}
input[readonly] {
  opacity: 1;
}
.listening input {
  outline: 2px solid var(--primary);
  border-color: var(--primary);
  color: var(--onSurfaceVariant);
}
button {
  padding: 4px 8px;
  background: var(--surfaceContainerHigh);
}
.problem {
  flex-basis: 100%;
  color: var(--error);
  font-size: 11px;
}
</style>
