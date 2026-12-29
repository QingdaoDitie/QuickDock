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
  Undo2,
  FolderSearch,
  Replace,
  CopyX,
} from '@lucide/vue'
import { initial, labels, displayName, MAX_ITEMS } from '../../../shared/model'
import { shortcutConflicts } from '../../../shared/shortcuts'
import { pluginKinds, pluginRegistry } from '../../../shared/plugins'
import Settings from './Settings.vue'
import Search from './Search.vue'
import ShortcutInput from './ShortcutInput.vue'
import { themeVars } from '../theme'
import { computed, ref, onUnmounted } from 'vue'
const group = ref('appearance')
const groups: Record<string, readonly [string, typeof Palette]> = {
  appearance: ['外观', Palette],
  widgets: ['插件管理', PanelsTopLeft],
  ...(pluginKinds.includes('weather') ? { weather: ['天气', CloudSun] as const } : {}),
  motion: ['唤出与动画', MousePointer2],
  system: ['系统与备份', HardDrive],
} as const
const pages = {
  search: ['搜索', SearchIcon],
  items: ['入口', LayoutGrid],
  tools: ['工具', Wrench],
  settings: ['设置', SettingsIcon],
} as const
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
  applyImport,
  cancelImport,
  pendingImport,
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
  dirty,
  dark,
  nameInput,
  add,
  remove,
  move,
  reorder,
  pick,
  relocate,
  duplicates,
  duplicateIds,
  removeDuplicates,
  prefix,
  previewPrefix,
  applyPrefix,
  editFromSearch,
  toolFilter,
  toolSelection,
  toolFocus,
  visibleTools,
  selectedVisible,
  bulk,
  undo,
  undoLabel,
  undoDepth,
  guide,
  closeGuide,
  diagCategories,
  diagPreview,
  loadDiagPreview,
  exportDiagnostics,
  save,
  reload,
  cancel,
  draftToken,
} = useDraft()
const title = computed(() => (dirty.value ? 'QuickDock 入口管理 · 未保存' : 'QuickDock 入口管理'))
// P09/P24: conflicts inside the draft are found without asking the main process.
const shortcutProblems = computed(() =>
  shortcutConflicts(
    items.value.map((x) => ({ id: x.id, label: '入口“' + displayName(x) + '”', shortcut: x.shortcut || '' })),
    [
      { id: 'preview', label: '唤出 Dock', shortcut: prefs.value.shortcut },
      { id: 'search', label: '快速搜索', shortcut: prefs.value.searchShortcut },
    ],
  ),
)
const shortcutProblem = (id: string) => shortcutProblems.value[id] ?? ''
function escapeEditor(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat || saving.value) return
  if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]'))
    return
  event.preventDefault()
  void cancel()
}
function saveFromKeyboard(event: KeyboardEvent) {
  if (event.isComposing) {
    event.preventDefault()
    return
  }
  void save()
}
function revealAdvanced(event: Event) {
  const panel = event.currentTarget as HTMLDetailsElement
  if (panel.open) panel.scrollIntoView({ block: 'nearest' })
}
const first = <T,>(rows: T[], n = 8) => rows.slice(0, n)
const more = (rows: unknown[], n = 8) => Math.max(0, rows.length - n)
const importSame = computed(() => {
  const d = pendingImport.value?.diff
  return !!d && !d.added.length && !d.changed.length && !d.removed.length && !d.prefsChanged.length
})
const prefNames: Record<string, string> = {
  tools: '工具',
  theme: '主题',
  dark: '深色模式',
  followSystem: '跟随系统',
  shortcut: '唤出快捷键',
  searchShortcut: '搜索快捷键',
  showTools: '工具箱按钮',
  showSearch: '快速搜索按钮',
  showAdd: '添加入口按钮',
  deviceGpu: 'GPU 监控',
  quotaProvider: '额度来源',
  quotaInterval: '额度刷新间隔',
  widgetOrder: '插件顺序',
  widgetRight: '右侧插件',
  hotWidth: '横向触发宽度',
  edge: '触发高度',
  city: '城市',
  playerPath: '默认播放器',
  lockLayout: '锁定布局',
}
for (const id of pluginKinds) {
  const plugin = pluginRegistry[id]
  prefNames[id] = plugin.label
  for (const field of plugin.preferences) prefNames[field.key] ??= `${plugin.label} · ${field.label}`
}
</script>
<template>
  <form
    :style="{ ...themeVars({ ...prefs, dark }), colorScheme: dark ? 'dark' : 'light' }"
    class="editor"
    @dragover.prevent
    @drop.prevent="dropFiles"
    @submit.prevent="save({ close: true })"
    @keydown.esc="escapeEditor"
    @keydown.ctrl.s.prevent="saveFromKeyboard"
    @keydown.meta.s.prevent="saveFromKeyboard"
    @keydown.ctrl.z.prevent="!$event.isComposing && undo()"
    @keydown.meta.z.prevent="!$event.isComposing && undo()"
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
      <header :title="title">
        <img v-if="brandImage" :src="brandImage" width="28" height="28" alt="" draggable="false" />
        QuickDock <small title="快捷入口数量">{{ items.length }} / {{ MAX_ITEMS }}</small>
        <b v-if="dirty" class="dirty" data-dirty title="有未保存的修改">未保存</b>
      </header>
      <div class="tabs">
        <button
          v-for="([label, icon], t) in pages"
          :key="t"
          :data-tab="t"
          type="button"
          :class="{ chosen: tab === t }"
          @click="tab = t"
        >
          <component :is="icon" />{{ label }}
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
          :key="item.id"
          draggable="true"
          @dragstart="dragged = i"
          @dragend="dragged = -1"
          @drop.prevent="
            () => {
              reorder(dragged, i)
              dragged = -1
            }
          "
          type="button"
          :class="{ selected: selected === item.id, duplicate: duplicateIds.has(item.id) }"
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
            v-if="shortcutProblem(item.id)"
            class="status conflict"
            :title="shortcutProblem(item.id)"
          />
          <i
            v-else-if="checks[item.id]"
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
      <div class="tools-row" v-if="tab === 'items'">
        <button
          type="button"
          class="tool-action"
          title="批量替换入口路径的目录前缀"
          :disabled="saving || !items.length"
          @click="prefix = { open: true, from: '', to: '', error: '', changes: [] }"
        >
          <Replace />替换路径
        </button>
        <button
          v-if="duplicates.length"
          type="button"
          class="tool-action"
          :title="'发现 ' + duplicates.length + ' 组重复入口'"
          :disabled="saving"
          @click="removeDuplicates"
        >
          <CopyX />移除重复
        </button>
      </div>
    </aside>
    <section v-if="tab === 'items' && current">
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
        <!-- P06: a broken target is repaired in place; nothing is deleted. -->
        <button
          v-if="checks[current.id]?.state === 'missing' && current.type !== 'Url'"
          type="button"
          class="repair"
          title="重新定位后保留名称、参数、工作目录和图标"
          @click="relocate"
        >
          <FolderSearch />重新定位
        </button>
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
        <label>搜索别名<input v-model="current.aliases" aria-label="搜索别名" placeholder="可选，多个别名用分号分隔" /></label>
        <label>标签<input v-model="current.tags" aria-label="标签" placeholder="可选，多个标签用分号分隔，搜索时用 #标签 筛选" /></label>
        <div class="shortcut-line">
          <span>全局快捷键</span>
          <ShortcutInput v-model="current.shortcut" :owner-id="current.id" label="入口快捷键" />
          <small v-if="shortcutProblem(current.id)" class="conflict-text">{{ shortcutProblem(current.id) }}</small>
        </div>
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
    <section v-else-if="tab === 'items'" class="empty">
      <Layers :size="38" />
      <h2>还没有快捷入口</h2>
      <button type="button" class="primary" :disabled="!loaded || saving" @click="add">
        <Plus />添加第一个入口
      </button>
    </section>
    <!-- Kept mounted so a detour into editing returns to the same query and highlight. -->
    <section v-show="tab === 'search'" class="search-pane">
      <Search
        :entries="saved"
        :icons="icons"
        :active="tab === 'search'"
        @message="message = $event"
        @edit="editFromSearch"
        @escape="cancel"
      />
    </section>
    <section v-if="tab === 'tools' || tab === 'settings'" :key="tab + group">
      <Settings
        :group="group"
        :saved="savedPrefs"
        :draft-token="draftToken"
        :tab="tab"
        :disabled="saving"
        v-model="prefs"
        v-model:tool-filter="toolFilter"
        v-model:tool-selection="toolSelection"
        :icons="icons"
        :auto-start="autoStart"
        :visible-tools="visibleTools"
        :selected-visible="selectedVisible"
        :tool-focus="toolFocus"
        @choose-icon="chooseIcon"
        @reset-tool="resetToolIcon"
        @scanned="scanned"
        @login="login"
        @export="exportData"
        @export-diagnostics="loadDiagPreview()"
        @import="importData()" @previous="importData(true)"
        @guide="guide = true"
        @bulk="bulk"
        @message="message = $event"
      />
    </section>
    <div v-if="pendingImport" class="modal" role="dialog" aria-labelledby="import-title" @click.self="cancelImport">
      <div class="dialog">
        <h2 id="import-title">导入预览 · {{ pendingImport.source }}</h2>
        <p v-if="importSame" data-import="same">内容与当前草稿完全相同，应用后不会产生修改。</p>
        <ul v-else class="diff" data-import="diff">
          <li v-if="pendingImport.diff.added.length">新增 {{ pendingImport.diff.added.length }} 项：{{ first(pendingImport.diff.added.map((x) => displayName(x))).join('、') }}<template v-if="more(pendingImport.diff.added)"> 等 {{ pendingImport.diff.added.length }} 项</template></li>
          <li v-if="pendingImport.diff.changed.length">修改 {{ pendingImport.diff.changed.length }} 项：{{ first(pendingImport.diff.changed.map((x) => displayName(x.before))).join('、') }}</li>
          <li v-if="pendingImport.diff.removed.length">移除 {{ pendingImport.diff.removed.length }} 项：{{ first(pendingImport.diff.removed.map((x) => displayName(x))).join('、') }}</li>
          <li v-if="pendingImport.diff.prefsChanged.length">设置变化：{{ first(pendingImport.diff.prefsChanged.map((k) => prefNames[k] ?? k), 6).join('、') }}<template v-if="more(pendingImport.diff.prefsChanged, 6)"> 等 {{ pendingImport.diff.prefsChanged.length }} 项</template></li>
        </ul>
        <p class="hint">应用后只更新草稿，保存后才会写入配置。图标文件需另行备份。</p>
        <div class="row">
          <button type="button" @click="cancelImport">取消</button>
          <button type="button" class="primary" data-action="apply-import" :disabled="importSame" @click="applyImport">应用到草稿</button>
        </div>
      </div>
    </div>
    <div v-if="prefix.open" class="modal" role="dialog" aria-labelledby="prefix-title" @click.self="prefix.open = false">
      <div class="dialog">
        <h2 id="prefix-title">替换路径前缀</h2>
        <p class="hint">软件目录移动或盘符变化后，一次修正多个入口。按目录边界匹配，可撤销。</p>
        <label>旧目录<input v-model="prefix.from" aria-label="旧目录" placeholder="D:\Tools" @input="prefix.changes = []" /></label>
        <label>新目录<input v-model="prefix.to" aria-label="新目录" placeholder="E:\Apps\Tools" @input="prefix.changes = []" @keydown.enter.prevent="previewPrefix" /></label>
        <p v-if="prefix.error" class="conflict-text" role="alert">{{ prefix.error }}</p>
        <div class="row">
          <button type="button" data-action="preview-prefix" @click="previewPrefix">预览</button>
          <button type="button" @click="prefix.open = false">取消</button>
          <button type="button" class="primary" data-action="apply-prefix" :disabled="!prefix.changes.length" @click="applyPrefix">
            应用 {{ prefix.changes.length ? prefix.changes.length + ' 处' : '' }}
          </button>
        </div>
        <ul v-if="prefix.changes.length" class="diff" data-prefix="changes">
          <li v-for="c in first(prefix.changes, 12)" :key="c.id + c.field">{{ c.name }}：{{ c.before }} → {{ c.after }}</li>
          <li v-if="more(prefix.changes, 12)">另有 {{ more(prefix.changes, 12) }} 处</li>
        </ul>
      </div>
    </div>
    <div v-if="guide" class="modal" role="dialog" aria-labelledby="guide-title">
      <div class="dialog guide">
        <h2 id="guide-title">QuickDock 使用引导</h2>
        <ol>
          <li><b>唤出</b>：把鼠标移到屏幕顶部中央并稍作停留，启动栏会从上方滑出；离开后自动收起。</li>
          <li><b>添加</b>：把程序、快捷方式或文件夹拖到屏幕顶部稍停，再移到启动栏上松开；也可以点 ＋ 手动添加。</li>
          <li><b>搜索</b>：放大镜按名称、路径、拼音或 #标签 查找已保存的入口，回车启动。</li>
          <li><b>设置</b>：齿轮里可以调整外观、组件、热区和更新；右键托盘图标随时可以打开。</li>
        </ol>
        <p class="hint">本引导不添加示例入口，也不修改任何配置。可在“设置 → 系统与备份”重播。</p>
        <div class="row">
          <button type="button" class="primary" data-action="close-guide" @click="closeGuide">知道了</button>
        </div>
      </div>
    </div>
    <div v-if="diagPreview.open" class="modal" role="dialog" aria-labelledby="diag-title" @click.self="diagPreview.open = false">
      <div class="dialog diag">
        <h2 id="diag-title">诊断预览（{{ diagPreview.count }} 条）</h2>
        <p class="hint">路径、参数、账户、城市与歌曲不会写入诊断。确认内容后再保存，不会自动上传。</p>
        <div class="row diag-filter">
          <button v-for="[key, label] in diagCategories" :key="key" type="button" :class="{ primary: diagPreview.category === key }" :data-diag-cat="key" @click="loadDiagPreview(key)">{{ label }}</button>
        </div>
        <pre data-diag-text>{{ diagPreview.text }}</pre>
        <div class="row">
          <button type="button" data-action="cancel-export-diagnostics" @click="diagPreview.open = false">取消</button>
          <button type="button" class="primary" data-action="confirm-export-diagnostics" @click="exportDiagnostics">保存到文件…</button>
        </div>
      </div>
    </div>
    <footer>
      <span role="alert">{{ message }}</span>
      <button v-if="undoDepth" type="button" data-action="undo" :title="'撤销：' + undoLabel" :disabled="saving" @click="undo">
        <Undo2 />撤销
      </button>
      <button v-if="conflict" type="button" @click="reload">重新加载</button>
      <button type="button" :disabled="saving" @click="cancel">取消</button>
      <button type="button" data-action="save" title="Ctrl+S 保存并继续编辑" :disabled="saving || !loaded" @click="save()">
        {{ saving ? '保存中…' : '保存' }}
      </button>
      <button class="primary" data-action="save-close" title="保存并关闭窗口" :disabled="saving || !loaded" @click="save({ close: true })">
        {{ saving ? '保存中…' : '保存并关闭' }}
      </button>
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
.options button,
.tool-action {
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
footer,
.tools-row,
.shortcut-line {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  -webkit-app-region: drag;
  font-size: 17px;
  font-weight: 600;
  padding: 16px 20px;
  white-space: nowrap;
}
header small {
  margin-left: auto;
}
.dirty {
  font-size: 11px;
  line-height: 18px;
  padding: 0 8px;
  border-radius: 9px;
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
@media (max-width: 860px) {
  header { padding-inline: 12px; gap: 5px; font-size: 15px; }
  header img { width: 24px; height: 24px; }
  .dirty { padding-inline: 5px; }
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
nav .duplicate span::after {
  content: '重复';
  margin-left: 6px;
  font-size: 10px;
  color: var(--error);
}
.status.conflict {
  background: var(--error);
}
.actions {
  padding: 10px;
  gap: 3px;
}
.actions button:first-child {
  margin-right: auto;
}
.tools-row {
  padding: 0 10px 10px;
  flex-wrap: wrap;
}
.tool-action {
  font-size: 12px;
  padding: 6px 10px;
}
.tool-action svg {
  width: 14px;
  height: 14px;
}
section {
  overflow: auto;
  padding: 12px 26px 22px;
}
.search-pane {
  padding-top: 20px;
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
.repair {
  margin-top: 8px;
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
.repair svg {
  width: 15px;
  height: 15px;
}
.shortcut-line {
  margin-top: 14px;
  font-weight: 500;
  font-size: 13px;
  flex-wrap: wrap;
}
.shortcut-line > span {
  min-width: 84px;
}
.ok {
  color: var(--primary);
}
.missing,
.conflict-text,
footer span {
  color: var(--error);
}
.conflict-text {
  flex-basis: 100%;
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
.modal {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: grid;
  place-items: center;
  background: rgb(0 0 0 / 0.38);
  padding: 20px;
}
.dialog {
  width: min(560px, 96vw);
  max-height: 86vh;
  overflow: auto;
  background: var(--surfaceContainerLow);
  color: var(--onSurface);
  border: 1px solid var(--outlineVariant);
  border-radius: 20px;
  padding: 20px 22px;
  box-shadow: 0 12px 36px rgb(0 0 0 / 0.3);
}
.dialog h2 {
  margin: 0 0 10px;
  font-size: 17px;
}
.dialog label {
  margin: 10px 0 0;
}
.dialog .row {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
  flex-wrap: wrap;
}
.dialog .row button {
  border-radius: 20px;
  padding: 8px 16px;
  background: var(--surfaceContainerHigh);
}
.dialog .row button.primary,
.dialog .row button.primary:hover:not(:disabled) {
  background: var(--primary);
  color: var(--onPrimary);
}
.hint {
  margin: 8px 0;
  line-height: 1.6;
}
.diag pre {
  max-height: 260px;
  overflow: auto;
  margin: 8px 0;
  padding: 10px;
  border-radius: 10px;
  background: var(--surfaceContainerLow);
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.diag-filter {
  flex-wrap: wrap;
  gap: 6px;
}
.diff {
  margin: 8px 0 0;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.guide ol {
  margin: 8px 0;
  padding-left: 20px;
  line-height: 1.8;
  font-size: 13px;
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
