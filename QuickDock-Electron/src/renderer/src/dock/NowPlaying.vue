<script setup lang="ts">
import { computed, ref, onUnmounted, watch } from 'vue'
import { AudioLines, SkipBack, SkipForward, Play, Pause, ChevronsUpDown } from '@lucide/vue'
import type { WidgetData } from '../../../shared/contracts'
import { lyricAt } from '../../../shared/draftTools'
const props = defineProps<{ media?: WidgetData['media'] }>()
const api = window.quickDock
const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 200)
onUnmounted(() => clearInterval(timer))
const preview = ref<number>()
const seeking = ref(false)
const track = computed(() => props.media?.trackId)
watch(track, () => {
  preview.value = undefined
})
function scrub(event: Event) {
  preview.value = (event.currentTarget as HTMLInputElement).valueAsNumber
}
async function seek(event: Event) {
  const id = track.value
  if (!id || !props.media?.canSeek || preview.value == null || seeking.value) return
  seeking.value = true
  try {
    await api.media({
      trackId: id,
      seekMs: Math.round((event.currentTarget as HTMLInputElement).valueAsNumber * 1000),
    })
  } finally {
    seeking.value = false
    preview.value = undefined
  }
}
const position = computed(() => {
  if (preview.value != null) return preview.value
  const m = props.media
  const elapsed = m?.playing ? Math.max(0, now.value - (m.sampledAt || now.value)) / 1000 : 0
  return Math.min(m?.duration || 0, (m?.position || 0) + elapsed * (m?.rate ?? 1))
})
// P57: a display-only offset for the current track. Positive shows lines earlier.
const offset = ref(0)
watch(track, () => {
  preview.value = undefined
  offset.value = 0
})
const lyric = computed(() => lyricAt(props.media?.lyrics || [], position.value, offset.value))
function shiftLyrics(delta: number) {
  offset.value = Math.max(-10, Math.min(10, Math.round((offset.value + delta) * 10) / 10))
}
const verse = ref<HTMLElement>()
const shift = ref(0)
watch(
  [lyric, verse],
  () => {
    const el = verse.value
    shift.value = el ? Math.max(0, el.scrollWidth - el.clientWidth) : 0
  },
  { flush: 'post' },
)
function clock(s: number) {
  return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
}
</script>
<template>
  <div class="player">
    <div class="art">
      <img v-if="media?.artwork" :src="media.artwork" alt="" />
      <AudioLines v-else :size="28" :stroke-width="3" />
    </div>
    <div class="song">
      <div class="source">
        <button
          v-if="(media?.sources || 0) > 1"
          title="切换播放器，依次切换后恢复自动选择"
          @click="api.media('source')"
        >
          {{ media?.automatic ? '自动 · ' : '' }}{{ media?.source }}<ChevronsUpDown />
        </button>
        <span v-else>{{ media?.source || '系统媒体' }}</span>
        <span v-if="media?.connected">{{ media.playing ? '播放中' : '已暂停' }}</span>
      </div>
      <div class="line" :title="lyric || media?.title">
        <b
          ref="verse"
          :key="lyric || media?.title"
          :class="{ scrolling: lyric && shift }"
          :style="{ '--distance': -shift + 'px' }"
          >{{ lyric || media?.title || (media?.connected ? '正在读取曲目' : '暂无播放') }}</b
        >
      </div>
      <div class="artist">
        {{
          media?.connected
            ? [lyric && media.title, media.artist].filter(Boolean).join(' · ')
            : media?.error
              ? '系统媒体暂不可用'
              : '在支持系统媒体控制的播放器中播放一首歌'
        }}
      </div>
      <div v-if="media?.lyrics?.length" class="offset" title="只影响歌词显示，不改变播放位置或歌词文件">
        <button type="button" data-offset="-0.5" title="歌词延后 0.5 秒" @click="shiftLyrics(-0.5)">延后</button>
        <button type="button" data-offset="0" title="复位歌词偏移" :disabled="!offset" @click="offset = 0">
          {{ offset ? (offset > 0 ? '提前 ' : '延后 ') + Math.abs(offset) + ' 秒' : '歌词同步' }}
        </button>
        <button type="button" data-offset="0.5" title="歌词提前 0.5 秒" @click="shiftLyrics(0.5)">提前</button>
      </div>
    </div>
    <div v-if="media?.connected" class="controls">
      <button title="上一首" :disabled="media.canPrev === false" @click="api.media('prev')">
        <SkipBack />
      </button>
      <button
        class="play"
        :title="media.playing ? '暂停' : '播放'"
        :disabled="media.canToggle === false"
        @click="api.media('toggle')"
      >
        <Pause v-if="media.playing" /><Play v-else />
      </button>
      <button title="下一首" :disabled="media.canNext === false" @click="api.media('next')">
        <SkipForward />
      </button>
    </div>
    <button v-else class="open" @click="api.media('open')">打开 QQ 音乐</button>
    <div class="timeline" v-if="media?.duration">
      {{ clock(position) }}
      <input
        type="range"
        min="0"
        :max="media.duration"
        step="any"
        :value="position"
        aria-label="播放进度"
        :aria-valuetext="clock(position)"
        :title="
          !media.canSeek
            ? '播放器未开放进度调整'
            : media.qqSeek
              ? '拖动跳转 · 最小化时会短暂显示 QQ 音乐窗口'
              : '点击或拖动跳转'
        "
        :disabled="!media.canSeek || seeking"
        :style="{ '--played': (position / media.duration) * 100 + '%' }"
        @input="scrub"
        @change="seek"
        @pointercancel="preview = undefined"
      />
      {{ clock(media.duration) }}
    </div>
  </div>
</template>
<style scoped>
.player {
  display: grid;
  grid-template-columns: 60px 1fr auto;
  gap: 9px 14px;
  align-items: center;
}
.art {
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  border-radius: 12px;
  overflow: hidden;
  background: var(--primaryContainer);
  color: var(--onPrimaryContainer);
}
.art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.song {
  min-width: 0;
}
.source,
.controls,
.timeline {
  display: flex;
  align-items: center;
}
.source {
  font-size: 11px;
  font-weight: 600;
  color: var(--primary);
  gap: 8px;
}
.source span + span,
.source button + span {
  color: var(--onSurfaceVariant);
  font-weight: 400;
}
.source button {
  padding: 0;
  gap: 2px;
}
.source button svg {
  width: 13px;
  height: 13px;
}
.line,
.artist {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.line {
  font-size: 16px;
  line-height: 1.55;
}
.line b {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  animation: enter 0.22s ease-out;
}
.line b.scrolling {
  overflow: visible;
  animation: slide 4s ease-in-out both;
}
@keyframes slide {
  0%,
  15% {
    transform: translateX(0);
  }
  85%,
  100% {
    transform: translateX(var(--distance));
  }
}
@media (prefers-reduced-motion: reduce) {
  .line b.scrolling {
    animation: none;
  }
}
@keyframes enter {
  from {
    opacity: 0.4;
    transform: translateY(4px);
  }
}
.artist,
.timeline {
  font-size: 12px;
  color: var(--onSurfaceVariant);
}
.offset {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--onSurfaceVariant);
}
.offset button {
  height: 22px;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 400;
  color: var(--onSurfaceVariant);
}
.controls {
  gap: 4px;
}
.controls button {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  padding: 0;
}
.controls svg {
  fill: currentColor;
}
button:hover:enabled {
  background: var(--hover);
}
.controls .play,
.open {
  background: var(--primary);
  color: var(--onPrimary);
}
.controls .play {
  width: 38px;
  height: 38px;
}
.controls .play:hover:enabled,
.open:hover:enabled {
  background: var(--primary);
  filter: brightness(1.1);
}
.timeline {
  grid-column: 1/-1;
  gap: 10px;
  font-size: 11px;
}
.timeline input {
  appearance: none;
  flex: 1;
  min-width: 0;
  margin: 0;
  height: 20px;
  cursor: pointer;
  background: transparent;
  touch-action: none;
}
.timeline input::-webkit-slider-runnable-track {
  height: 5px;
  border-radius: 8px;
  background: linear-gradient(
    to right,
    var(--primary) var(--played),
    var(--outlineVariant) var(--played)
  );
}
.timeline input::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  margin-top: -3.5px;
  border-radius: 50%;
  background: var(--primary);
}
.timeline input:hover:enabled::-webkit-slider-thumb {
  box-shadow: 0 0 0 5px color-mix(in srgb, var(--primary) 18%, transparent);
}
.timeline input:disabled {
  cursor: default;
}
.timeline input:disabled::-webkit-slider-thumb {
  opacity: 0;
}
</style>
