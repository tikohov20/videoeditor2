<script setup lang="ts">
import { computed, ref } from 'vue';
import Modal from '../components/Modal.vue';
import { dragExited } from './pointerDrag';
import { AudioLines, Blend, Film, Image as ImageIcon, Loader2, Plus, Square, Trash2, Type, Upload, AlertTriangle, Wand2, Subtitles, SlidersHorizontal, Sparkles, MonitorUp, Video, Download } from '@lucide/vue';
import { ASSET_DRAG_TYPE, TRANSITION_DRAG_TYPE, useEditor } from './context';
import { ACCEPTED_FILE_TYPES } from '../../engine/media/importer';
import { formatDuration } from '../../core/timeline';
import { FILTER_PRESETS, SHAPE_PRESETS, TRANSITION_TYPES, sameFilter } from '../../core/project';
import { LOOP_TYPES } from '../../core/animations';
import ShapeIcon from './ShapeIcon.vue';
import EffectThumb from './EffectThumb.vue';
import AutoCaptionDialog from './AutoCaptionDialog.vue';
import { captionCues, toSrt, toWebVtt } from '../../core/subtitles';
import { downloadBlob } from '../../engine/export/download';
import type { Asset } from '../../core/types';

const editor = useEditor();
const tab = ref<'media' | 'text' | 'elements' | 'transitions' | 'filters'>('media');
/** Filter of the one selected clip, to mark its preset. */
const selectedFilter = computed(() => {
  const clips = editor.selectedClips;
  return clips.length === 1 && 'filter' in clips[0] ? clips[0].filter : undefined;
});
const dragging = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);

// Edits replace the project on every drag step; these stay the same objects unless what they show changed,
// so the media cards don't re-render while clips are being moved.
const assetMap = computed(() => editor.project.value.assets);
const assets = computed(() => Object.values(assetMap.value).filter((a) => !a.matteOf).sort((a, b) => b.createdAt - a.createdAt));
const usage = computed<Record<string, number>>((previous) => {
  const counts: Record<string, number> = {};
  for (const c of Object.values(editor.project.value.clips)) if (c.type === 'media') counts[c.assetId] = (counts[c.assetId] ?? 0) + 1;
  const same = previous && Object.keys(previous).length === Object.keys(counts).length && Object.entries(counts).every(([id, n]) => previous[id] === n);
  return same ? previous : counts;
});

function onFiles(files: FileList | File[] | null | undefined) {
  if (files && files.length) void editor.importFiles(files);
}
function onDrop(e: DragEvent) {
  dragging.value = false;
  onFiles(e.dataTransfer?.files);
}
function onDragStart(e: DragEvent, a: Asset) {
  e.dataTransfer?.setData(ASSET_DRAG_TYPE, a.id);
  e.dataTransfer?.setData('text/plain', a.name);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
  editor.draggedAsset.value = a.id;
}
/** Removing media also removes its clips, so ask first when it is in use. */
const showCaptions = ref(false);
const hasCaptions = computed(() => Object.values(editor.project.value.clips).some((c) => c.type === 'text' && !!c.caption && !!c.text.trim()));
function downloadCaptions(format: 'srt' | 'vtt') {
  const cues = captionCues(editor.project.value);
  const text = format === 'srt' ? toSrt(cues) : toWebVtt(cues);
  const name = editor.project.value.name.replace(/[\\/:*?"<>|]+/g, '_') || 'captions';
  downloadBlob(new Blob([text], { type: format === 'srt' ? 'application/x-subrip' : 'text/vtt' }), `${name}.${format}`);
}
const confirmRemove = ref<Asset | null>(null);
function requestRemove(a: Asset) {
  if (usage.value[a.id]) confirmRemove.value = a;
  else editor.removeAsset(a.id);
}
function doRemove() {
  if (confirmRemove.value) editor.removeAsset(confirmRemove.value.id);
  confirmRemove.value = null;
}
function onDragOver(e: DragEvent) {
  if (e.dataTransfer?.types.includes('Files')) {
    e.preventDefault();
    dragging.value = true;
  }
}
function onCaptionFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) void editor.importCaptions(file);
  input.value = '';
}
const kindIcon = { image: ImageIcon, gif: ImageIcon, video: Film, audio: AudioLines };

const TEXT_PRESETS = [
  { label: 'Title', text: 'Title', style: { fontSize: 120, fontWeight: 800 } },
  { label: 'Subtitle', text: 'Subtitle', style: { fontSize: 64, fontWeight: 500 } },
  { label: 'Caption', text: 'Caption text', style: { fontSize: 48, fontWeight: 600, background: 'rgba(0,0,0,0.6)' } },
  { label: 'Outline', text: 'OUTLINE', style: { fontSize: 110, fontWeight: 900, color: '#ffffff', strokeColor: '#000000', strokeWidth: 6 } },
];
const COLORS = ['#000000', '#ffffff', '#1e293b', '#4f8cff', '#f05252', '#3ccf91', '#f5a524', '#a855f7'];

const STICKERS = ['😀', '😂', '😍', '😎', '🤔', '😱', '👍', '👎', '👉', '👏', '🙌', '🔥', '⭐', '❤️', '💯', '🎉', '✅', '❌', '⚠️', '❓', '💡', '⚡', '📌', '🎵'];

const loopOf = (id: string) => {
  const l = LOOP_TYPES.find((x) => x.id === id)!;
  return { type: l.id, period: l.period };
};
const ANIMATED_STICKERS = [
  { emoji: '❤️', loop: loopOf('pulse') },
  { emoji: '👋', loop: loopOf('wiggle') },
  { emoji: '☁️', loop: loopOf('float') },
  { emoji: '😱', loop: loopOf('shake') },
  { emoji: '⭐', loop: loopOf('spin') },
  { emoji: '⚠️', loop: loopOf('blink') },
];

function addTextPreset(p: (typeof TEXT_PRESETS)[number]) {
  editor.addText(p.text, editor.time.value, p.style);
}
/** Media load errors (re-evaluated whenever media state changes). */
const errors = computed<Map<string, string>>((previous) => {
  void editor.mediaVersion.value;
  const now = editor.media.errors;
  // The version also moves on every decoded frame; only a change in the errors themselves should re-render.
  if (previous && previous.size === now.size && [...now].every(([id, m]) => previous.get(id) === m)) return previous;
  return new Map(now);
});
</script>

<template>
  <aside class="panel">
    <nav class="tabs" role="tablist">
      <button role="tab" :aria-selected="tab === 'media'" :class="{ active: tab === 'media' }" @click="tab = 'media'"><Film :size="15" /> Media</button>
      <button role="tab" :aria-selected="tab === 'text'" :class="{ active: tab === 'text' }" @click="tab = 'text'"><Type :size="15" /> Text</button>
      <button role="tab" :aria-selected="tab === 'elements'" :class="{ active: tab === 'elements' }" @click="tab = 'elements'"><Square :size="15" /> Elements</button>
      <button role="tab" :aria-selected="tab === 'transitions'" :class="{ active: tab === 'transitions' }" @click="tab = 'transitions'"><Blend :size="15" /> Transitions</button>
      <button role="tab" :aria-selected="tab === 'filters'" :class="{ active: tab === 'filters' }" @click="tab = 'filters'"><Wand2 :size="15" /> Filters</button>
    </nav>

    <section v-if="tab === 'media'" class="content" :class="{ dragging }" @dragover="onDragOver" @dragleave="dragExited($event) && (dragging = false)" @drop.prevent="onDrop">
      <button class="btn import" data-testid="import" @click="fileInput?.click()"><Upload :size="15" /> Import media</button>
      <input ref="fileInput" type="file" multiple :accept="ACCEPTED_FILE_TYPES" hidden data-testid="file-input" @change="onFiles(($event.target as HTMLInputElement).files); ($event.target as HTMLInputElement).value = ''" />

      <div class="record-row">
        <button class="btn" :class="{ active: editor.recordingKind.value === 'screen' }" data-testid="record-screen" :disabled="editor.recording.value && editor.recordingKind.value !== 'screen'" @click="editor.toggleRecording('screen')"><MonitorUp :size="14" /> {{ editor.recordingKind.value === 'screen' ? 'Stop' : 'Screen' }}</button>
        <button class="btn" :class="{ active: editor.recordingKind.value === 'camera' }" data-testid="record-camera" :disabled="editor.recording.value && editor.recordingKind.value !== 'camera'" @click="editor.toggleRecording('camera')"><Video :size="14" /> {{ editor.recordingKind.value === 'camera' ? 'Stop' : 'Camera' }}</button>
      </div>
      <ul class="jobs" v-if="editor.imports.value.length">
        <li v-for="j in editor.imports.value" :key="j.id" :class="j.status">
          <Loader2 v-if="j.status === 'importing'" :size="14" class="spin" />
          <AlertTriangle v-else :size="14" />
          <span :title="j.error ?? j.name">{{ j.status === 'error' ? j.error : j.name }}</span>
        </li>
      </ul>

      <div v-if="!assets.length && !editor.imports.value.length" class="empty-state">
        <Upload :size="28" />
        <div>Drop videos, images or audio here</div>
        <div class="muted">MP4, MOV, WebM, GIF, PNG, JPG, MP3, WAV…</div>
      </div>

      <ul class="assets" data-testid="asset-list">
        <li
          v-for="a in assets"
          :key="a.id"
          class="asset"
          draggable="true"
          :title="`${a.name}\nDrag to the timeline or click + to add at the playhead`"
          data-testid="asset"
          @dragstart="onDragStart($event, a)"
          @dragend="editor.draggedAsset.value = null"
          @dblclick="editor.addAssetToTimeline(a.id)"
        >
          <div class="thumb">
            <img v-if="editor.previews.value[a.id]?.thumbUrl" :src="editor.previews.value[a.id]?.thumbUrl" alt="" draggable="false" />
            <component :is="kindIcon[a.kind]" v-else :size="22" class="muted" />
            <span v-if="a.durationMs && a.kind !== 'image'" class="dur">{{ formatDuration(a.durationMs) }}</span>
            <span v-if="usage[a.id]" class="used" :title="`Used ${usage[a.id]}× in timeline`">{{ usage[a.id] }}</span>
            <span v-if="editor.proxyProgress.value[a.id] != null" class="optimizing" data-testid="proxy-status" title="Making a smaller copy for smooth previewing. Export uses the original.">Optimizing {{ Math.round(editor.proxyProgress.value[a.id] * 100) }}%</span>
            <span v-if="errors.has(a.id)" class="bad" :title="errors.get(a.id)"><AlertTriangle :size="14" /></span>
            <div class="actions">
              <button class="icon-btn sm add" title="Add at playhead" data-testid="add-asset" @click.stop="editor.addAssetToTimeline(a.id)"><Plus :size="15" /></button>
              <button class="icon-btn sm" title="Remove from project" data-testid="remove-asset" @click.stop="requestRemove(a)"><Trash2 :size="14" /></button>
            </div>
          </div>
          <div class="name">
            <component :is="kindIcon[a.kind]" :size="12" />
            <span>{{ a.name }}</span>
          </div>
        </li>
      </ul>
    </section>

    <section v-else-if="tab === 'text'" class="content">
      <label class="btn import" title="SRT or VTT file: each caption becomes a text clip on a new track">
        <Subtitles :size="15" /> Import captions
        <input type="file" accept=".srt,.vtt,text/vtt" class="visually-hidden" data-testid="caption-input" @change="onCaptionFile" />
      </label>
      <button class="btn import" data-testid="auto-captions" title="Turn speech on the timeline into captions" @click="showCaptions = true"><Sparkles :size="15" /> Auto-captions</button>
      <AutoCaptionDialog v-if="showCaptions" @close="showCaptions = false" />
      <div v-if="hasCaptions" class="record-row">
        <button class="btn" title="Download the captions as a subtitle file, for YouTube and video players" data-testid="download-srt" @click="downloadCaptions('srt')"><Download :size="14" /> SRT</button>
        <button class="btn" title="Download the captions as a WebVTT file, for web video" data-testid="download-vtt" @click="downloadCaptions('vtt')"><Download :size="14" /> VTT</button>
      </div>
      <p class="hint muted">Click to add at the playhead</p>
      <div class="presets">
        <button v-for="p in TEXT_PRESETS" :key="p.label" class="text-preset" :data-testid="`text-${p.label}`" @click="addTextPreset(p)">
          <span
            :style="{
              fontWeight: p.style.fontWeight,
              fontSize: Math.round(p.style.fontSize / 5) + 'px',
              WebkitTextStroke: p.style.strokeWidth ? '1px #000' : undefined,
              background: p.style.background,
              padding: p.style.background ? '2px 6px' : undefined,
            }"
            >{{ p.text }}</span
          >
          <span class="muted">{{ p.label }}</span>
        </button>
      </div>
    </section>

    <section v-else-if="tab === 'transitions'" class="content">
      <p class="hint muted">Click to add to the selected clip's cut, or the cut nearest the playhead</p>
      <div class="effects">
        <button v-for="t in TRANSITION_TYPES" :key="t.id" class="effect" draggable="true" title="Click, or drag onto a cut" :data-testid="`transition-${t.id}`" @dragstart="$event.dataTransfer?.setData(TRANSITION_DRAG_TYPE, t.id)" @click="editor.setTransition(t.id)">
          <EffectThumb :transition="t.id" />
          <span>{{ t.label }}</span>
        </button>
      </div>
    </section>

    <section v-else-if="tab === 'filters'" class="content">
      <button class="btn import" data-testid="add-adjustment" title="Filters everything on the tracks below it" @click="editor.addAdjustment()"><SlidersHorizontal :size="15" /> Add adjustment layer</button>
      <p class="hint muted">Click to apply to the selected clip or layer</p>
      <div class="effects">
        <button v-for="f in FILTER_PRESETS" :key="f.id" class="effect" :class="{ on: editor.selectedClips.length === 1 && sameFilter(selectedFilter, f.filter) }" :data-testid="`filter-preset-${f.id}`" @click="editor.applyFilter(f.filter)">
          <EffectThumb :filter="f.filter" />
          <span>{{ f.label }}</span>
        </button>
      </div>
    </section>

    <section v-else class="content">
      <p class="hint muted">Click to add at the playhead</p>
      <h3 class="group">Shapes</h3>
      <div class="elements">
        <button v-for="s in SHAPE_PRESETS" :key="s.id" class="element" :title="s.label" :aria-label="s.label" :data-testid="`shape-${s.id}`" @click="editor.addShape(s)"><ShapeIcon :preset="s" /></button>
      </div>
      <h3 class="group">Stickers</h3>
      <div class="elements">
        <button v-for="e in STICKERS" :key="e" class="element sticker" :aria-label="`Sticker ${e}`" :data-testid="`sticker-${e}`" @click="editor.addSticker(e)">{{ e }}</button>
      </div>
      <h3 class="group">Animated stickers</h3>
      <div class="elements">
        <button v-for="s in ANIMATED_STICKERS" :key="s.emoji + s.loop.type" class="element sticker" :class="`moves-${s.loop.type}`" :title="`${s.emoji} ${s.loop.type}`" :data-testid="`animated-${s.loop.type}`" @click="editor.addSticker(s.emoji, editor.time.value, s.loop)">{{ s.emoji }}</button>
      </div>
      <h3 class="group">Color backgrounds</h3>
      <div class="colors">
        <button v-for="c in COLORS" :key="c" class="color" :style="{ background: c }" :title="c" @click="editor.addSolid(c)" />
      </div>
    </section>
    <Modal v-if="confirmRemove" title="Remove media?" @close="confirmRemove = null">
      <p>
        <b>{{ confirmRemove.name }}</b> is used by {{ usage[confirmRemove.id] }} clip{{ usage[confirmRemove.id] > 1 ? 's' : '' }} on the timeline. Removing it also removes {{ usage[confirmRemove.id] > 1 ? 'them' : 'it' }}.
      </p>
      <template #footer>
        <button class="btn" @click="confirmRemove = null">Cancel</button>
        <button class="btn primary" style="background: var(--danger); border-color: var(--danger)" data-testid="confirm-remove" @click="doRemove">Remove</button>
      </template>
    </Modal>
  </aside>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bg-1);
}
.tabs {
  display: flex;
  gap: 2px;
  padding: 6px;
  border-bottom: 1px solid var(--line);
}
.tabs button {
  flex: 1;
  min-width: 0;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  height: 42px;
  padding: 0;
  font-size: 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-2);
  font-weight: 500;
}
.tabs button:hover {
  color: var(--text-0);
}
.tabs button.active {
  background: var(--bg-3);
  color: var(--text-0);
}
.content {
  flex: 1;
  overflow: auto;
  padding: 10px;
  position: relative;
}
.content.dragging {
  outline: 2px dashed var(--accent);
  outline-offset: -6px;
  background: var(--accent-soft);
}
.record-row {
  display: flex;
  gap: 6px;
  margin-bottom: 10px;
}
.record-row .btn {
  flex: 1;
  justify-content: center;
}
.record-row .btn.active {
  color: #ff5a5a;
  border-color: #ff5a5a;
}
.import {
  width: 100%;
  justify-content: center;
  margin-bottom: 10px;
}
.jobs {
  list-style: none;
  margin: 0 0 10px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.jobs li {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-1);
}
.jobs li span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.jobs li.error {
  color: var(--danger);
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.assets {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
  gap: 10px;
}
.asset {
  cursor: grab;
  min-width: 0;
}
.thumb {
  position: relative;
  aspect-ratio: 16 / 10;
  border-radius: 6px;
  background: var(--bg-0);
  border: 1px solid var(--line);
  display: grid;
  place-items: center;
  overflow: hidden;
}
.asset:hover .thumb {
  border-color: var(--line-strong);
}
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.effects {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: 8px;
}
.effect {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-0);
  color: var(--text-1);
  font-size: 11px;
}
.effect:hover {
  border-color: var(--line-strong);
}
.effect.on {
  border-color: var(--accent);
  color: var(--text-0);
}
.group {
  margin: 14px 0 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-1);
}
.elements {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(48px, 1fr));
  gap: 6px;
}
.element {
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-0);
}
.element:hover {
  border-color: var(--line-strong);
}
.sticker {
  font-size: 24px;
}
.optimizing {
  position: absolute;
  left: 4px;
  top: 4px;
  padding: 0 4px;
  border-radius: 3px;
  font-size: 10px;
  color: white;
  background: rgba(0, 0, 0, 0.7);
}
.dur {
  position: absolute;
  right: 4px;
  bottom: 4px;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.7);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}
.used {
  position: absolute;
  left: 4px;
  bottom: 4px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 8px;
  background: var(--accent);
  font-size: 10px;
  font-weight: 700;
  display: grid;
  place-items: center;
}
.bad {
  position: absolute;
  left: 4px;
  top: 4px;
  color: var(--warn);
}
.actions {
  position: absolute;
  top: 3px;
  right: 3px;
  display: flex;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.1s;
}
.asset:hover .actions,
.asset:focus-within .actions {
  opacity: 1;
}
@media (pointer: coarse) {
  .actions {
    opacity: 1;
  }
}
.actions .icon-btn {
  background: rgba(0, 0, 0, 0.65);
  color: white;
}
.actions .add {
  background: var(--accent);
}
.name {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--text-1);
}
.name span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.name svg {
  flex: none;
  color: var(--text-2);
}
.hint {
  margin: 0 0 10px;
  font-size: 12px;
}
.presets {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.text-preset {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 80px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--bg-2);
  overflow: hidden;
}
.text-preset:hover {
  border-color: var(--accent);
}
.text-preset .muted {
  font-size: 11px;
}
.colors {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}
.color {
  aspect-ratio: 1;
  border-radius: 8px;
  border: 1px solid var(--line-strong);
}
.color:hover {
  outline: 2px solid var(--accent);
}
</style>
