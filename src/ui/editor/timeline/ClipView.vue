<script setup lang="ts">
/**
 * One clip on the timeline. Purely presentational: emits pointer events to Timeline.vue,
 * which owns all drag/trim logic. Only re-renders when its own props change (never on playhead
 * movement), which keeps large timelines fast.
 */
import { computed, onMounted, ref, watch } from 'vue';
import type { Asset, Clip } from '../../../core/types';
import type { AssetPreview } from '../../../editor/Editor';
import { clipVolumeAt, keyframeTimes } from '../../../core/keyframes';
import { timeToPx, pxToTime } from '../../../core/timeline';
import { clipSpeed } from '../../../core/project';
import { PEAKS_PER_SECOND } from '../../../engine/media/importer';

const props = defineProps<{
  clip: Clip;
  asset?: Asset;
  preview?: AssetPreview;
  zoom: number;
  selected: boolean;
  height: number;
  /** Visible horizontal range of the timeline in px (bucketed), for virtualising thumbnails. */
  viewLeft: number;
  viewRight: number;
}>();
const emit = defineEmits<{
  body: [e: PointerEvent];
  trim: [e: PointerEvent, edge: 'start' | 'end'];
  menu: [e: MouseEvent];
}>();

const left = computed(() => timeToPx(props.clip.start, props.zoom));
const width = computed(() => Math.max(2, timeToPx(props.clip.duration, props.zoom)));
const kind = computed(() => (props.clip.type === 'media' ? (props.clip.audioOnly ? 'audio' : (props.asset?.kind ?? 'missing')) : props.clip.type));
const speed = computed(() => clipSpeed(props.clip));
const sourceStart = computed(() => (props.clip.type === 'media' ? props.clip.sourceStart : 0));
const label = computed(() => (speed.value === 1 ? props.clip.name : `${speed.value}× ${props.clip.name}`));
/** Trim handles shrink on narrow clips so the middle stays grabbable for moving. */
const coarse = window.matchMedia('(pointer: coarse)').matches;
const trimWidth = computed(() => Math.min(coarse ? 16 : 8, width.value / 4) + 'px');

/** Part of the clip that is on screen, in clip-local px. */
const visible = computed(() => {
  const a = Math.max(0, props.viewLeft - left.value);
  const b = Math.min(width.value, props.viewRight - left.value);
  return { a, b: Math.max(a, b) };
});

// ---- video filmstrip (virtualised) ----
const tiles = computed(() => {
  const fs = props.preview?.filmstrip;
  if (!fs || kind.value !== 'video') return [];
  const tw = fs.tileWidth * (filmHeight.value / fs.tileHeight);
  const first = Math.floor(visible.value.a / tw);
  const last = Math.ceil(visible.value.b / tw);
  const out: { x: number; pos: string; w: number }[] = [];
  for (let i = first; i < last && out.length < 400; i++) {
    const x = i * tw;
    const t = sourceStart.value + pxToTime(x + tw / 2, props.zoom) * speed.value;
    const idx = Math.min(fs.count - 1, Math.max(0, Math.floor(t / fs.interval)));
    out.push({ x, w: tw, pos: `${-idx * tw}px 0` });
  }
  return out;
});
const filmHeight = computed(() => props.height - 18);
const filmBg = computed(() => {
  const fs = props.preview?.filmstrip;
  if (!fs) return {};
  const scale = filmHeight.value / fs.tileHeight;
  return { backgroundImage: `url(${fs.url})`, backgroundSize: `${fs.tileWidth * fs.count * scale}px ${filmHeight.value}px` };
});

// ---- waveform (canvas over the visible part) ----
const wave = ref<HTMLCanvasElement | null>(null);
function drawWave() {
  const c = wave.value;
  const peaks = props.preview?.peaks;
  if (!c || !peaks) return;
  const w = Math.max(1, Math.round(visible.value.b - visible.value.a));
  const h = c.clientHeight || 24;
  const dpr = window.devicePixelRatio || 1;
  c.width = w * dpr;
  c.height = h * dpr;
  const ctx = c.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = kind.value === 'audio' ? 'rgba(160, 240, 210, 0.75)' : 'rgba(200, 220, 255, 0.55)';
  const mid = h / 2;
  for (let x = 0; x < w; x++) {
    const t0 = sourceStart.value + pxToTime(visible.value.a + x, props.zoom) * speed.value;
    const t1 = sourceStart.value + pxToTime(visible.value.a + x + 1, props.zoom) * speed.value;
    const i0 = Math.floor((t0 / 1000) * PEAKS_PER_SECOND);
    const i1 = Math.max(i0 + 1, Math.floor((t1 / 1000) * PEAKS_PER_SECOND));
    let m = 0;
    for (let i = i0; i < i1 && i < peaks.length; i++) if (peaks[i] > m) m = peaks[i];
    const volume = props.clip.type === 'media' ? clipVolumeAt(props.clip, pxToTime(visible.value.a + x, props.zoom)) : 1;
    const amp = Math.min(1, m) * (mid - 1) * Math.min(volume, 1.5);
    if (amp > 0.3) ctx.fillRect(x, mid - amp, 1, amp * 2);
  }
}
const hasWave = computed(() => !!props.preview?.peaks && (kind.value === 'audio' || (kind.value === 'video' && props.asset?.hasAudio)));
// The visible range by value: moving a clip changes its position but not what part of it shows, so no redraw.
watch([() => props.preview?.peaks, () => visible.value.a, () => visible.value.b, () => props.zoom, sourceStart, speed, () => (props.clip.type === 'media' ? props.clip.volume : 1), () => (props.clip.type === 'media' ? props.clip.keyframes.volume : undefined)], () => drawWave(), { flush: 'post' });
onMounted(drawWave);

// ---- keyframe markers ----
const kfMarks = computed(() => {
  if (!('keyframes' in props.clip)) return [];
  return keyframeTimes(props.clip.keyframes)
    .filter((t) => t >= 0 && t <= props.clip.duration)
    .map((t) => timeToPx(t, props.zoom));
});
</script>

<template>
  <div
    class="clip"
    :class="[kind, { selected }]"
    :style="{ transform: `translateX(${left}px)`, width: width + 'px', height: height - 4 + 'px' }"
    :data-clip-id="clip.id"
    data-testid="clip"
    @pointerdown="emit('body', $event)"
    @contextmenu.prevent.stop="emit('menu', $event)"
  >
    <div v-if="tiles.length" class="film" :style="{ height: filmHeight + 'px' }">
      <div v-for="t in tiles" :key="t.x" class="tile" :style="{ ...filmBg, left: t.x + 'px', width: t.w + 'px', backgroundPosition: t.pos }" />
    </div>
    <canvas v-if="hasWave" ref="wave" class="wave" :class="{ under: kind === 'video' }" :style="{ left: visible.a + 'px', width: visible.b - visible.a + 'px' }" />
    <div class="label" :style="{ left: Math.max(0, visible.a) + 'px' }">
      <span>{{ label }}</span>
    </div>
    <span v-for="x in kfMarks" :key="x" class="kf" :style="{ left: x + 'px' }" />
    <div class="trim start" :style="{ width: trimWidth }" title="Drag to trim" @pointerdown.stop="emit('trim', $event, 'start')" />
    <div class="trim end" :style="{ width: trimWidth }" title="Drag to trim" @pointerdown.stop="emit('trim', $event, 'end')" />
  </div>
</template>

<style scoped>
.clip {
  /* By touch, swiping over a clip scrolls the timeline until the clip is selected; then a drag moves it. */
  touch-action: pan-x pan-y;
  position: absolute;
  top: 2px;
  left: 0;
  border-radius: 6px;
  background: var(--clip-media);
  border: 1px solid rgba(255, 255, 255, 0.12);
  overflow: hidden;
  cursor: grab;
  contain: layout paint;
  will-change: transform;
}
.clip.video {
  background: var(--clip-video);
}
.clip.audio {
  background: var(--clip-audio);
}
.clip.text {
  background: var(--clip-text);
}
.clip.solid {
  background: var(--clip-solid);
}
.clip.shape {
  background: #6d4fc4;
}
.clip.adjustment {
  background: repeating-linear-gradient(135deg, #5a4a2a, #5a4a2a 8px, #4a3d22 8px, #4a3d22 16px);
}
.clip.missing {
  background: repeating-linear-gradient(45deg, #3a1d22, #3a1d22 6px, #2a1418 6px, #2a1418 12px);
}
.clip.selected {
  touch-action: none;
  border-color: white;
  box-shadow: 0 0 0 1px white inset;
  z-index: 2;
}
.clip:active {
  cursor: grabbing;
}
.film {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  overflow: hidden;
  opacity: 0.9;
  pointer-events: none;
}
.tile {
  position: absolute;
  top: 0;
  bottom: 0;
  background-repeat: no-repeat;
  border-right: 1px solid rgba(0, 0, 0, 0.35);
}
.wave {
  position: absolute;
  top: 16px;
  bottom: 2px;
  height: calc(100% - 18px);
  pointer-events: none;
}
.wave.under {
  top: auto;
  height: 40%;
  bottom: 0;
  mix-blend-mode: screen;
}
.label {
  position: absolute;
  top: 0;
  right: 0;
  height: 16px;
  padding: 0 6px;
  font-size: 11px;
  line-height: 16px;
  color: rgba(255, 255, 255, 0.92);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
}
.kf {
  position: absolute;
  bottom: 3px;
  width: 7px;
  height: 7px;
  margin-left: -3.5px;
  background: var(--keyframe);
  transform: rotate(45deg);
  pointer-events: none;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
}
.trim {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 8px;
  cursor: ew-resize;
  z-index: 3;
}
.trim.start {
  left: 0;
}
.trim.end {
  right: 0;
}
.clip:hover .trim,
.clip.selected .trim {
  background: rgba(255, 255, 255, 0.18);
}
.trim:hover {
  background: rgba(255, 255, 255, 0.45) !important;
}
</style>
