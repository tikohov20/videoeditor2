<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  AudioLines, Eye, EyeOff, Lock, Magnet, Maximize2, Plus, Scissors, Trash2, Unlock, Volume2, VolumeX, ZoomIn, ZoomOut, Film,
} from '@lucide/vue';
import { ASSET_DRAG_TYPE, useEditor } from '../context';
import ClipView from './ClipView.vue';
import TimeRuler from './TimeRuler.vue';
import * as cmd from '../../../core/commands';
import { clipsOnTrack, projectDuration } from '../../../core/project';
import {
  collectSnapTargets, pxToTime, snapRange, snapTime, snapToFrame, timeToPx, zoomToFit, MAX_ZOOM, MIN_ZOOM,
} from '../../../core/timeline';
import type { Clip, Id, Track } from '../../../core/types';
import { formatKey } from '../../../editor/shortcuts';
import { vFocus } from '../../components/vFocus';

const editor = useEditor();
const scroller = ref<HTMLElement | null>(null);
const HEADER_W = 184;
const RULER_H = 28;
const laneHeight = (t: Track) => (t.kind === 'audio' ? 48 : 60);

const project = computed(() => editor.project.value);
const zoom = computed(() => editor.zoom.value);
const tracks = computed(() => project.value.tracks);
const selection = computed(() => new Set(editor.selection.value));

/** Clips grouped by track, recomputed only when clips change. */
const clipsByTrack = computed(() => {
  const m = new Map<Id, Clip[]>();
  for (const t of tracks.value) m.set(t.id, clipsOnTrack(project.value, t.id));
  return m;
});

const contentWidth = computed(() => {
  const end = Math.max(projectDuration(project.value), editor.time.value) + 30_000;
  return Math.max(timeToPx(end, zoom.value), viewW.value);
});

// ---------------------------------------------------------------------------
// Scroll / viewport
// ---------------------------------------------------------------------------
const scrollLeft = ref(0);
const viewW = ref(800);
const BUCKET = 512;
/** Visible px range rounded to buckets so clips only re-render every BUCKET px of scroll. */
const viewRange = computed(() => ({
  left: Math.floor(scrollLeft.value / BUCKET) * BUCKET - BUCKET,
  right: Math.ceil((scrollLeft.value + viewW.value) / BUCKET) * BUCKET + BUCKET,
}));

function onScroll() {
  scrollLeft.value = scroller.value!.scrollLeft;
}

let ro: ResizeObserver | null = null;
onMounted(() => {
  ro = new ResizeObserver(() => {
    viewW.value = (scroller.value?.clientWidth ?? 800) - HEADER_W;
  });
  ro.observe(scroller.value!);
  if (Object.keys(project.value.clips).length) fit();
});
onBeforeUnmount(() => ro?.disconnect());

/** Keep the playhead visible during playback (page-flip scrolling). */
watch(editor.time, (t) => {
  if (!editor.playing.value || !scroller.value) return;
  const x = timeToPx(t, zoom.value);
  if (x > scrollLeft.value + viewW.value - 40 || x < scrollLeft.value) scroller.value.scrollLeft = Math.max(0, x - 40);
});

function setZoomAround(z: number, anchorPx: number) {
  const el = scroller.value!;
  const t = pxToTime(el.scrollLeft + anchorPx, zoom.value);
  editor.setZoom(z);
  requestAnimationFrame(() => {
    el.scrollLeft = Math.max(0, timeToPx(t, editor.zoom.value) - anchorPx);
  });
}

function onWheel(e: WheelEvent) {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    const rect = scroller.value!.getBoundingClientRect();
    const anchor = Math.max(0, e.clientX - rect.left - HEADER_W);
    setZoomAround(zoom.value * Math.exp(-e.deltaY * 0.0025), anchor);
  }
}

function zoomBy(f: number) {
  const anchor = Math.max(0, timeToPx(editor.time.value, zoom.value) - scrollLeft.value);
  setZoomAround(zoom.value * f, Math.min(anchor, viewW.value));
}

function fit() {
  editor.setZoom(zoomToFit(projectDuration(project.value) || 10_000, viewW.value));
  requestAnimationFrame(() => scroller.value && (scroller.value.scrollLeft = 0));
}

const zoomSlider = computed({
  get: () => Math.log(zoom.value / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM),
  set: (v: number) => setZoomAround(MIN_ZOOM * Math.pow(MAX_ZOOM / MIN_ZOOM, v), Math.min(viewW.value / 2, timeToPx(editor.time.value, zoom.value) - scrollLeft.value)),
});

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
function xToTime(clientX: number): number {
  const rect = scroller.value!.getBoundingClientRect();
  return Math.max(0, pxToTime(clientX - rect.left - HEADER_W + scroller.value!.scrollLeft, zoom.value));
}

/** Track under a client Y coordinate (or null when outside lanes). */
function trackAtY(clientY: number): Track | null {
  const rect = scroller.value!.getBoundingClientRect();
  let y = clientY - rect.top - RULER_H + scroller.value!.scrollTop;
  for (const t of tracks.value) {
    const h = laneHeight(t);
    if (y >= 0 && y < h) return t;
    y -= h;
  }
  return null;
}

const snapThreshold = () => pxToTime(8, zoom.value);
const snapLine = ref<number | null>(null);

// ---------------------------------------------------------------------------
// Clip interactions
// ---------------------------------------------------------------------------
function track(e: PointerEvent, label: string, onMove: (ev: PointerEvent) => void, onClick?: () => void) {
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const sx = e.clientX;
  const sy = e.clientY;
  let started = false;
  const move = (ev: PointerEvent) => {
    if (!started) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return;
      started = true;
      editor.begin(label);
    }
    onMove(ev);
  };
  const up = (ev: PointerEvent) => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    snapLine.value = null;
    if (!started) onClick?.();
    else if (ev.type === 'pointercancel') editor.cancel();
    else editor.commit();
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

function isLocked(clip: Clip) {
  return tracks.value.find((t) => t.id === clip.trackId)?.locked ?? false;
}

function onClipDown(e: PointerEvent, clip: Clip) {
  if (e.button !== 0) return;
  e.stopPropagation();
  const additive = e.shiftKey || e.metaKey || e.ctrlKey;
  if (additive) {
    editor.toggleSelect(clip.id);
    return;
  }
  const wasSelected = selection.value.has(clip.id);
  if (!wasSelected) editor.select([clip.id]);
  if (isLocked(clip)) return;

  const group = wasSelected && editor.selection.value.length > 1 ? [...editor.selection.value] : [clip.id];
  const grabOffset = xToTime(e.clientX) - clip.start;
  const startClip = clip;
  const targets = collectSnapTargets(project.value, editor.time.value, new Set(group));

  track(
    e,
    group.length > 1 ? 'Move clips' : 'Move clip',
    (ev) => {
      let start = Math.max(0, xToTime(ev.clientX) - grabOffset);
      if (editor.snapping.value !== ev.altKey) {
        const s = snapRange(start, startClip.duration, targets, snapThreshold());
        start = s.time;
        snapLine.value = s.target;
      } else snapLine.value = null;
      start = snapToFrame(start, project.value.settings.fps);
      if (group.length > 1) {
        // `start` is where the grabbed clip should be; move the group by the remaining delta.
        editor.apply('Move clips', (p) => cmd.moveClipsBy(p, group, start - (p.clips[startClip.id]?.start ?? startClip.start)));
      } else {
        const over = trackAtY(ev.clientY);
        editor.apply('Move clip', (p) => cmd.moveClip(p, startClip.id, start, over && !over.locked ? over.id : undefined));
      }
    },
    () => {
      // Plain click on an already-selected clip within a multi-selection: select just it.
      if (wasSelected && editor.selection.value.length > 1) editor.select([clip.id]);
    },
  );
}

function onTrim(e: PointerEvent, clip: Clip, edge: 'start' | 'end') {
  if (e.button !== 0 || isLocked(clip)) return;
  editor.select([clip.id]);
  const targets = collectSnapTargets(project.value, editor.time.value, new Set([clip.id]));
  track(e, 'Trim clip', (ev) => {
    let t = xToTime(ev.clientX);
    if (editor.snapping.value !== ev.altKey) {
      const s = snapTime(t, targets, snapThreshold());
      t = s.time;
      snapLine.value = s.target;
    }
    t = snapToFrame(t, project.value.settings.fps);
    editor.apply('Trim clip', (p) => (edge === 'start' ? cmd.trimStart(p, clip.id, t) : cmd.trimEnd(p, clip.id, t)));
  });
}

function onLaneDown(e: PointerEvent) {
  if (e.button !== 0) return;
  if (!(e.shiftKey || e.metaKey || e.ctrlKey)) editor.select([]);
  // Clicking empty space also moves the playhead (like most editors).
  editor.seek(xToTime(e.clientX));
}

// ---------------------------------------------------------------------------
// Drag & drop assets / files from outside
// ---------------------------------------------------------------------------
const dropPreview = ref<{ trackId: Id | null; time: number } | null>(null);
function onDragOver(e: DragEvent) {
  const types = e.dataTransfer?.types ?? [];
  if (!types.includes(ASSET_DRAG_TYPE) && !types.includes('Files')) return;
  e.preventDefault();
  const t = trackAtY(e.clientY);
  dropPreview.value = { trackId: t?.id ?? null, time: xToTime(e.clientX) };
}
async function onDrop(e: DragEvent) {
  e.preventDefault();
  const at = dropPreview.value;
  dropPreview.value = null;
  const time = at?.time ?? xToTime(e.clientX);
  const snapped = editor.snapping.value ? snapTime(time, collectSnapTargets(project.value, editor.time.value), snapThreshold()).time : time;
  const assetId = e.dataTransfer?.getData(ASSET_DRAG_TYPE);
  if (assetId) {
    editor.addAssetToTimeline(assetId, snapped, at?.trackId ?? undefined);
    return;
  }
  const files = e.dataTransfer?.files;
  if (files?.length) {
    let t = snapped;
    for (const a of await editor.importFiles(files)) {
      const id = editor.addAssetToTimeline(a.id, t, at?.trackId ?? undefined);
      if (id) t = editor.project.value.clips[id].start + editor.project.value.clips[id].duration;
    }
  }
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------
const renamingTrack = ref<Id | null>(null);
function toggleTrack(t: Track, key: 'hidden' | 'muted' | 'locked') {
  editor.apply(key === 'hidden' ? 'Toggle visibility' : key === 'muted' ? 'Toggle mute' : 'Toggle lock', (p) => cmd.updateTrack(p, t.id, { [key]: !t[key] }));
}
function renameTrack(t: Track, name: string) {
  renamingTrack.value = null;
  if (name.trim() && name !== t.name) editor.apply('Rename track', (p) => cmd.updateTrack(p, t.id, { name: name.trim() }));
}
function removeTrack(t: Track) {
  editor.apply('Delete track', (p) => cmd.removeTrack(p, t.id));
}
function addTrack(kind: 'visual' | 'audio') {
  editor.apply('Add track', (p) => cmd.addTrack(p, kind).project);
}

const playheadX = computed(() => timeToPx(editor.time.value, zoom.value));
const totalLaneHeight = computed(() => tracks.value.reduce((s, t) => s + laneHeight(t), 0));
</script>

<template>
  <section class="timeline">
    <div class="toolbar">
      <button class="icon-btn" :title="`Split at playhead (${formatKey('s')})`" data-testid="split" @click="editor.splitAtPlayhead()"><Scissors :size="16" /></button>
      <button class="icon-btn" :disabled="!editor.selection.value.length" :title="`Delete (${formatKey('Delete')})`" @click="editor.deleteSelection()"><Trash2 :size="16" /></button>
      <div class="sep" />
      <button class="icon-btn" :class="{ active: editor.snapping.value }" :title="`Snapping ${editor.snapping.value ? 'on' : 'off'} (N, hold Alt to invert)`" @click="editor.snapping.value = !editor.snapping.value">
        <Magnet :size="16" />
      </button>
      <div class="spacer" />
      <button class="icon-btn" title="Zoom out (-)" @click="zoomBy(1 / 1.4)"><ZoomOut :size="16" /></button>
      <input v-model.number="zoomSlider" class="zoom" type="range" min="0" max="1" step="0.001" aria-label="Timeline zoom" />
      <button class="icon-btn" title="Zoom in (+)" @click="zoomBy(1.4)"><ZoomIn :size="16" /></button>
      <button class="icon-btn" title="Fit timeline" @click="fit"><Maximize2 :size="15" /></button>
    </div>

    <div ref="scroller" class="scroller" @scroll="onScroll" @wheel="onWheel" @dragover="onDragOver" @dragleave.self="dropPreview = null" @drop="onDrop">
      <div class="grid" :style="{ width: contentWidth + HEADER_W + 'px', gridTemplateColumns: `${HEADER_W}px ${contentWidth}px` }">
        <!-- corner -->
        <div class="corner" :style="{ height: RULER_H + 'px' }" />
        <!-- ruler -->
        <TimeRuler class="ruler" :height="RULER_H" :zoom="zoom" :scroll-left="scrollLeft" :width="viewW" :content-width="contentWidth" />

        <!-- track headers -->
        <div class="headers">
          <div v-for="t in tracks" :key="t.id" class="th" :class="t.kind" :style="{ height: laneHeight(t) + 'px' }">
            <component :is="t.kind === 'audio' ? AudioLines : Film" :size="13" class="muted" />
            <input
              v-if="renamingTrack === t.id"
              class="input tname-input"
              :value="t.name"
              v-focus
              @blur="renameTrack(t, ($event.target as HTMLInputElement).value)"
              @keydown.enter="($event.target as HTMLInputElement).blur()"
            />
            <span v-else class="tname" title="Double-click to rename" @dblclick="renamingTrack = t.id">{{ t.name }}</span>
            <div class="tbtns">
              <button v-if="t.kind === 'visual'" class="icon-btn sm" :class="{ off: t.hidden }" :title="t.hidden ? 'Show track' : 'Hide track'" @click="toggleTrack(t, 'hidden')">
                <EyeOff v-if="t.hidden" :size="13" /><Eye v-else :size="13" />
              </button>
              <button class="icon-btn sm" :class="{ off: t.muted }" :title="t.muted ? 'Unmute' : 'Mute'" @click="toggleTrack(t, 'muted')">
                <VolumeX v-if="t.muted" :size="13" /><Volume2 v-else :size="13" />
              </button>
              <button class="icon-btn sm" :class="{ on: t.locked }" :title="t.locked ? 'Unlock' : 'Lock'" @click="toggleTrack(t, 'locked')">
                <Lock v-if="t.locked" :size="13" /><Unlock v-else :size="13" />
              </button>
              <button v-if="tracks.length > 1" class="icon-btn sm del" title="Delete track" @click="removeTrack(t)"><Trash2 :size="13" /></button>
            </div>
          </div>
          <div class="add-tracks">
            <button class="btn ghost" @click="addTrack('visual')"><Plus :size="13" /> Track</button>
            <button class="btn ghost" @click="addTrack('audio')"><Plus :size="13" /> Audio</button>
          </div>
        </div>

        <!-- lanes -->
        <div class="lanes" @pointerdown="onLaneDown">
          <div
            v-for="t in tracks"
            :key="t.id"
            class="lane"
            :class="[t.kind, { hidden: t.hidden, locked: t.locked, drop: dropPreview?.trackId === t.id }]"
            :style="{ height: laneHeight(t) + 'px' }"
            :data-track-id="t.id"
          >
            <ClipView
              v-for="c in clipsByTrack.get(t.id)"
              :key="c.id"
              :clip="c"
              :asset="c.type === 'media' ? project.assets[c.assetId] : undefined"
              :preview="c.type === 'media' ? editor.previews.value[c.assetId] : undefined"
              :zoom="zoom"
              :selected="selection.has(c.id)"
              :height="laneHeight(t)"
              :view-left="viewRange.left"
              :view-right="viewRange.right"
              @body="onClipDown($event, c)"
              @trim="(ev, edge) => onTrim(ev, c, edge)"
            />
          </div>
          <div v-if="!Object.keys(project.clips).length" class="lane-empty">Drag media here</div>
          <div v-if="snapLine != null" class="snap-line" :style="{ transform: `translateX(${timeToPx(snapLine, zoom)}px)`, height: totalLaneHeight + 'px' }" />
          <div v-if="dropPreview" class="drop-line" :style="{ transform: `translateX(${timeToPx(dropPreview.time, zoom)}px)`, height: totalLaneHeight + 'px' }" />
        </div>
        <!-- playhead line (the draggable head is drawn by the ruler) -->
        <div class="playhead" :style="{ transform: `translateX(${HEADER_W + playheadX}px)` }" data-testid="playhead" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.timeline {
  display: flex;
  flex-direction: column;
  background: var(--bg-1);
  min-height: 0;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 38px;
  padding: 0 8px;
  border-bottom: 1px solid var(--line);
  flex: none;
}
.sep {
  width: 1px;
  height: 18px;
  background: var(--line);
  margin: 0 6px;
}
.spacer {
  flex: 1;
}
.zoom {
  width: 140px;
}
.scroller {
  position: relative;
  flex: 1;
  overflow: auto;
  min-height: 0;
  overscroll-behavior: contain;
}
.grid {
  position: relative;
  display: grid;
  grid-template-rows: auto 1fr;
  min-height: 100%;
}
.corner {
  position: sticky;
  left: 0;
  top: 0;
  z-index: 6;
  background: var(--bg-1);
  border-bottom: 1px solid var(--line);
  border-right: 1px solid var(--line);
}
.ruler {
  position: sticky;
  top: 0;
  z-index: 5;
}
.headers {
  position: sticky;
  left: 0;
  z-index: 4;
  background: var(--bg-1);
  border-right: 1px solid var(--line);
}
.th {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 0 10px;
  border-bottom: 1px solid var(--line);
}
.tname {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-1);
  cursor: default;
}
.tname-input {
  flex: 1;
  height: 22px;
}
.tbtns {
  display: flex;
}
.tbtns .icon-btn {
  width: 22px;
  height: 22px;
}
.tbtns .off {
  color: var(--warn);
}
.tbtns .on {
  color: var(--accent);
}
.tbtns .del {
  display: none;
}
.th:hover .del {
  display: grid;
}
.add-tracks {
  display: flex;
  gap: 4px;
  padding: 6px;
}
.add-tracks .btn {
  height: 24px;
  padding: 0 8px;
  font-size: 12px;
  color: var(--text-2);
}
.lanes {
  position: relative;
}
.lane {
  position: relative;
  border-bottom: 1px solid var(--line);
  background: var(--bg-0);
}
.lane.audio {
  background: #0d100f;
}
.lane.hidden :deep(.clip) {
  opacity: 0.4;
}
.lane.locked {
  background-image: repeating-linear-gradient(135deg, transparent, transparent 8px, rgba(255, 255, 255, 0.025) 8px, rgba(255, 255, 255, 0.025) 16px);
}
.lane.locked :deep(.clip) {
  cursor: not-allowed;
}
.lane.drop {
  background: var(--accent-soft);
}
.lane-empty {
  position: absolute;
  left: 16px;
  top: 18px;
  color: var(--text-2);
  pointer-events: none;
}
.snap-line,
.drop-line {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  background: #ff4fd8;
  pointer-events: none;
  z-index: 3;
}
.drop-line {
  background: var(--accent);
  width: 2px;
}
.playhead {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 100%;
  background: #ff5a5a;
  pointer-events: none;
  z-index: 3;
  will-change: transform;
}
</style>
