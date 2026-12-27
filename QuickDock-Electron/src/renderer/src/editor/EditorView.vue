<script setup lang="ts">
import {
  ChevronDown,
  SlidersHorizontal,
  Palette,
  PanelsTopLeft,
  CloudSun,
  MousePointer2,
  HardDrive,
  LayoutGrid,
  Wrench,
  Settings as SettingsIcon,
  Search as SearchIcon,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  FolderOpen,
  Layers,
  Minus,
  Square,
  Copy,
  X,
} from '@lucide/vue'
import { initial, labels, displayName, MAX_ITEMS } from '../../../shared/model'
import Settings from './Settings.vue'
import Search from './Search.vue'
import { themeVars } from '../theme'
import { ref, onUnmounted } from 'vue'
const group = ref('appearance')
const groups = {
  appearance: ['外观', Palette],
  widgets: ['Dock 栏入口', PanelsTopLeft],
  weather: ['天气', CloudSun],
  motion: ['唤出与动画', MousePointer2],
  system: ['系统与备份', HardDrive],
} as const
const pages = { items: LayoutGrid, tools: Wrench, settings: SettingsIcon, search: SearchIcon }
const api = window.quickDock
const maximized = ref(false)
onUnmounted(
  api.onMaximized((value) => {
    maximized.value = value
  }),
)
const dragged = ref(-1)
import { useDraft } from './useDraft'
const {
  saved,
  prefs,
  savedPrefs,
  autoStart,
  tab,
  login,
  importData,
  exportData,
  chooseIcon,
  brandImage,
  resetToolIcon,
  scanned,
  dropFiles,
  icons,
  items,
  selected,
  index,
  current,
  checks,
  message,
  saving,
  loaded,
  conflict,
  nameInput,
  add,
  remove,
  move,
  pick,
  save,
  reload,
  cancel,
} = useDraft()
function escapeEditor(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat || saving.value) return
  if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))
    return
  event.preventDefault()
  void cancel()
}
function revealAdvanced(event: Event) {
  const panel = event.currentTarget as HTMLDetailsElement
  if (panel.open) panel.scrollIntoView({ block: 'nearest' })
}
</script>
<template>
  <form
    :style="{ ...themeVars(prefs), colorScheme: prefs.dark ? 'dark' : 'light' }"
    class="editor"
    @dragover.prevent
    @drop.prevent="dropFiles"
    @submit.prevent="save"
    @keydown.esc="escapeEditor"
  >
    <div class="titlebar">
      <button type="button" title="最小化" @click="api.windowAction('minimize')"><Minus /></button>
      <button
        type="button"
        :title="maximized ? '还原' : '最大化'"
        @click="api.windowAction('toggleMaximize')"
      >
        <Copy v-if="maximized" /><Square v-else />
      </button>
      <button type="button" title="关闭" :disabled="saving" @click="cancel"><X /></button>
    </div>
    <aside>
      <header>
        <img v-if="brandImage" :src="brandImage" width="28" height="28" alt="" draggable="false" />
        QuickDock <small title="快捷入口数量">{{ items.length }} / {{ MAX_ITEMS }}</small>
      </header>
      <div class="tabs">
        <button
          v-for="t in ['items', 'tools', 'settings', 'search'] as const"
          type="button"
          :class="{ chosen: tab === t }"
          @click="tab = t"
        >
          <component :is="pages[t]" />
          {{ { items: '入口', tools: '工具', settings: '设置', search: '搜索' }[t] }}
        </button>
      </div>
      <nav v-if="tab === 'settings'" class="groups">
        <small>偏好设置</small>
        <button
          v-for="([title, icon], key) in groups"
          :key="key"
          :data-group="key"
          :class="{ selected: group === key }"
          type="button"
          @click="group = key"
        >
          <component :is="icon" />{{ title }}
        </button>
      </nav>
      <nav v-else>
        <button
          v-for="(item, i) of items"
          draggable="true"
          @dragstart="dragged = i"
          @dragend="dragged = -1"
          @drop.prevent="
            () => {
              if (dragged >= 0 && !saving) {
                items.splice(i, 0, items.splice(dragged, 1)[0])
                dragged = -1
              }
            }
          "
          :key="item.id"
          type="button"
          :class="{ selected: selected === item.id }"
          @click="
            () => {
              selected = item.id
              tab = 'items'
            }
          "
        >
          <b
            ><img v-if="icons[item.id]" :src="icons[item.id]" width="26" height="26" alt="" /><template
              v-else
              >{{ initial(item) }}</template
            ></b
          >
          <span
            >{{ displayName(item) }}<small>{{ labels[item.type] }}</small></span
          >
          <i
            v-if="checks[item.id]"
            class="status"
            :class="checks[item.id].state"
            :title="checks[item.id].message"
          />
        </button>
      </nav>
      <div class="actions" v-if="tab !== 'settings'">
        <button type="button" :disabled="saving || !loaded || items.length >= MAX_ITEMS" @click="add">
          <Plus />新增
        </button>
        <button type="button" title="删除" :disabled="saving || !current" @click="remove">
          <Trash2 />
        </button>
        <button type="button" title="上移" :disabled="saving || index <= 0" @click="move(-1)">
          <ArrowUp />
        </button>
        <button
          type="button"
          title="下移"
          :disabled="saving || index < 0 || index >= items.length - 1"
          @click="move(1)"
        >
          <ArrowDown />
        </button>
      </div>
    </aside>
    <section v-if="tab === 'search'">
      <Search :entries="saved" :icons="icons" @message="message = $event" />
    </section>
    <section v-else-if="tab !== 'items'" :key="tab + group">
      <Settings
        :group="group"
        :saved="savedPrefs"
        :tab="tab"
        :disabled="saving"
        v-model="prefs"
        :icons="icons"
        :auto-start="autoStart"
        @choose-icon="chooseIcon"
        @reset-tool="resetToolIcon"
        @scanned="scanned"
        @login="login"
        @export="exportData"
        @import="importData()" @previous="importData(true)"
        @message="message = $event"
      />
    </section>
    <section v-else-if="current">
      <fieldset :disabled="saving">
        <div class="pair">
          <label>名称<input ref="nameInput" v-model="current.name" placeholder="留空自动命名" /></label>
          <label
            >类型<select v-model="current.type">
              <option v-for="(label, id) in labels" :key="id" :value="id">{{ label }}</option>
            </select></label
          >
        </div>
        <label>目标</label>
        <div class="field">
          <input
            v-model="current.target"
            aria-label="目标"
            :placeholder="current.type === 'Url' ? 'https://example.com/' : '输入路径或选择目标'"
          />
          <button type="button" :disabled="current.type === 'Url'" @click="pick()">
            <FolderOpen />浏览
          </button>
        </div>
        <small v-if="checks[current.id]" :class="checks[current.id].state">{{
          checks[current.id].message
        }}</small>
        <template v-if="current.type === 'Command' || current.type === 'App'">
          <label
            >参数<input v-model="current.arguments" placeholder="可选，包含空格的路径请加双引号"
          /></label>
          <label>工作目录</label>
          <div class="field">
            <input v-model="current.workingDirectory" aria-label="工作目录" placeholder="可选" />
            <button type="button" @click="pick(true)"><FolderOpen />浏览</button>
          </div>
        </template>
        <div class="options">
          <button type="button" @click="chooseIcon()">更换图标</button>
          <button
            type="button"
            v-if="current.icon"
            @click="
              () => {
                if (!current) return
                current.icon = ''
                delete icons[current.id]
              }
            "
          >
            恢复默认
          </button>
        </div>
        <p>支持 %USERPROFILE% 等环境变量。路径暂不可用时仍可保存，启动前会重新检查。</p>
        <details
          class="advanced"
          @toggle="revealAdvanced"
          v-if="current.type === 'App' || current.type === 'Url'"
          :key="current.id + current.type"
        >
          <summary>
            <SlidersHorizontal />高级
            <small v-if="current.admin || current.append">{{
              current.admin ? '管理员启动' : '追加剪贴板'
            }}</small><ChevronDown />
          </summary>
          <label v-if="current.type === 'App'"
            >管理员启动
            <input
              type="checkbox"
              role="switch"
              v-model="current.admin"
              @change="current.append = false"
            />
          </label>
          <label :class="{ muted: current.admin }"
            ><span
              >追加剪贴板<small>{{
                current.admin ? '管理员启动时不可用' : '每次启动前确认'
              }}</small></span
            >
            <input type="checkbox" role="switch" v-model="current.append" :disabled="current.admin" />
          </label>
        </details>
      </fieldset>
    </section>
    <section v-else class="empty">
      <Layers :size="38" />
      <h2>还没有快捷入口</h2>
      <button type="button" class="primary" :disabled="!loaded || saving" @click="add">
        <Plus />添加第一个入口
      </button>
    </section>
    <footer>
      <span role="alert">{{ message }}</span>
      <button v-if="conflict" type="button" @click="reload">重新加载</button>
      <button type="button" :disabled="saving" @click="cancel">取消</button>
      <button class="primary" :disabled="saving || !loaded">{{ saving ? '保存中…' : '保存' }}</button>
    </footer>
  </form>
</template>
<style scoped>
.tabs,
.options {
  display: flex;
  gap: 5px;
  align-items: center;
  flex-wrap: wrap;
}
.tabs {
  padding: 0 12px 12px;
}
.tabs button {
  flex: 1;
  padding: 9px 2px;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  border-radius: 15px;
}
.chosen,
.options button {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
.options {
  margin-top: 18px;
}
.advanced {
  scroll-margin-bottom: 12px;
  margin-top: 20px;
  padding: 0 16px;
  background: var(--surfaceContainer);
  border-radius: 18px;
}
.advanced summary,
.advanced label {
  display: flex;
  align-items: center;
  min-height: 50px;
  gap: 10px;
  margin: 0;
  cursor: pointer;
  font-size: 14px;
}
.advanced label {
  justify-content: space-between;
  border-top: 1px solid var(--outlineVariant);
  padding: 9px 0;
}
.advanced summary {
  font-weight: 600;
  list-style: none;
}
.advanced summary svg {
  width: 18px;
  color: var(--primary);
}
.advanced summary svg:last-child {
  margin-left: auto;
  transition: transform 0.16s;
}
.advanced[open] summary svg:last-child {
  transform: rotate(180deg);
}
.advanced .muted {
  opacity: 0.58;
  cursor: default;
}
.advanced small {
  display: block;
}
form {
  display: grid;
  height: 100vh;
  grid-template-columns: clamp(232px, 32%, 300px) 1fr;
  grid-template-rows: 40px minmax(0, 1fr) auto;
  background: var(--surface);
  color: var(--onSurface);
  accent-color: var(--primary);
}
.titlebar {
  grid-column: 2;
  grid-row: 1;
  -webkit-app-region: drag;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  padding: 6px 9px 0;
  gap: 3px;
  color: var(--onSurfaceVariant);
}
.titlebar button {
  -webkit-app-region: no-drag;
  width: 34px;
  height: 30px;
}
.titlebar button svg {
  width: 15px;
  height: 15px;
}
.titlebar button:last-child:hover:not(:disabled) {
  background: #c63742;
  color: white;
}
aside {
  grid-row: 1 / 3;
  grid-column: 1;
  display: flex;
  flex-direction: column;
  background: var(--surfaceContainerLow);
  border-right: 1px solid var(--outlineVariant);
  min-width: 0;
}
header,
.actions,
.field,
footer {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  -webkit-app-region: drag;
  font-size: 17px;
  font-weight: 600;
  padding: 16px 20px;
}
header small {
  margin-left: auto;
}
small,
p {
  font-size: 12px;
  color: var(--onSurfaceVariant);
  font-weight: 400;
}
nav {
  flex: 1;
  overflow: auto;
  padding: 0 10px;
}
nav button {
  width: 100%;
  justify-content: flex-start;
  text-align: left;
  gap: 12px;
  margin-bottom: 3px;
}
nav span {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
nav small {
  display: block;
}
nav b {
  display: grid;
  place-content: center;
  background: var(--surfaceContainer);
  width: 36px;
  height: 36px;
  border: 1px solid var(--outlineVariant);
  border-radius: 10px;
}
nav .selected,
nav .selected:hover {
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
.actions {
  padding: 10px;
  gap: 3px;
}
.actions button:first-child {
  margin-right: auto;
}
section {
  overflow: auto;
  padding: 12px 26px 22px;
}
fieldset {
  border: none;
  padding: 0;
  margin: 0;
  min-width: 0;
}
label {
  display: block;
  margin: 14px 0 5px;
  font-weight: 500;
  font-size: 13px;
}
input,
select {
  display: block;
  width: 100%;
  min-width: 0;
  font:
    14px 'Segoe UI',
    'Microsoft YaHei UI';
  padding: 9px 10px;
  border: 1px solid var(--outlineVariant);
  border-radius: 7px;
  background: var(--surfaceContainer);
}
label input,
select {
  margin-top: 5px;
}
input:focus,
select:focus {
  outline: 2px solid var(--primaryContainer);
  border-color: var(--primary);
}
.pair {
  display: grid;
  gap: 16px;
  grid-template-columns: 1fr 128px;
}
.pair label {
  margin: 0;
}
.field button {
  flex: none;
  background: var(--surfaceContainerHigh);
}
.field + small {
  display: block;
  margin-top: 6px;
  overflow-wrap: anywhere;
}
.ok {
  color: var(--primary);
}
.missing,
footer span {
  color: var(--error);
}
footer {
  grid-column: 1/-1;
  border-top: 1px solid var(--outlineVariant);
  padding: 12px 18px;
}
footer span {
  flex: 1;
  font-size: 12px;
  max-height: 64px;
  overflow: auto;
  overflow-wrap: anywhere;
}
footer button {
  min-width: 78px;
}
.primary,
.primary:hover:not(:disabled) {
  background: var(--primary);
  color: var(--onPrimary);
}
.primary:hover:not(:disabled) {
  background: color-mix(in srgb, var(--primary), var(--onPrimary) 10%);
}
.empty {
  display: grid;
  justify-items: center;
  align-content: center;
  color: var(--onSurfaceVariant);
}
.empty h2 {
  font-size: 17px;
}
.groups {
  padding: 0 16px;
}
.groups > small {
  display: block;
  margin: 16px 10px 12px;
  color: var(--primary);
  font-weight: 600;
}
.groups button {
  padding: 12px 16px;
  border-radius: 22px;
  gap: 14px;
  margin: 4px 0;
}
.groups button svg {
  width: 19px;
  height: 19px;
}
footer button {
  border-radius: 22px;
  padding: 9px 18px;
}
section {
  scrollbar-width: thin;
  scrollbar-color: var(--outlineVariant) transparent;
}
button:focus-visible {
  outline-color: var(--primary);
}
</style>
<style>
:where(.editor) button:hover:not(:disabled) {
  background-color: var(--surfaceContainerHighest);
  color: var(--onSurface);
}
.editor :focus-visible {
  outline-color: var(--primary);
}
</style>
