<script setup lang="ts">
import { computed } from 'vue';
import { AudioLines, Film, Image as ImageIcon, Lock, Shapes, SlidersHorizontal, Square, Trash2, Type } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import { sectionsFor } from './registry';
import './MiscSections';
import * as cmd from '../../../core/commands';
import { RESOLUTION_PRESETS, maxClipDuration } from '../../../core/project';
import { listShortcuts, formatKey } from '../../../editor/shortcuts';

const editor = useEditor();
const project = computed(() => editor.project.value);
const selected = computed(() => editor.selectedClips);
const clip = computed(() => (selected.value.length === 1 ? selected.value[0] : null));

const sections = computed(() => {
  const c = clip.value;
  if (!c) return [];
  return sectionsFor(c.type).filter((s) => !s.when || s.when(c as never, project.value as never));
});

const kindIcon = computed(() => {
  const c = clip.value;
  if (!c) return Square;
  if (c.type === 'text') return Type;
  if (c.type === 'solid') return Square;
  if (c.type === 'shape') return Shapes;
  if (c.type === 'adjustment') return SlidersHorizontal;
  const k = project.value.assets[c.assetId]?.kind;
  return k === 'audio' ? AudioLines : k === 'video' ? Film : ImageIcon;
});

const locked = computed(() => !!clip.value && cmd.isClipLocked(project.value, clip.value));

function setStart(sec: number) {
  const c = clip.value!;
  editor.apply('Move clip', (p) => cmd.moveClip(p, c.id, sec * 1000));
  if (Math.abs(editor.project.value.clips[c.id].start - sec * 1000) > 1) editor.toast('Another clip is in the way: moved as close as possible');
}
function setDuration(sec: number) {
  const c = clip.value!;
  editor.apply('Trim clip', (p) => cmd.trimEnd(p, c.id, c.start + sec * 1000));
  if (Math.abs(editor.project.value.clips[c.id].duration - sec * 1000) > 1) editor.toast('Length is limited by the next clip or the source media');
}
const maxDur = computed(() => (clip.value ? maxClipDuration(project.value, clip.value) / 1000 : Infinity));

// ---- project settings (no selection) ----
const presetIndex = computed(() =>
  RESOLUTION_PRESETS.findIndex((r) => r.width === project.value.settings.width && r.height === project.value.settings.height),
);
function setPreset(i: number) {
  const r = RESOLUTION_PRESETS[i];
  if (r) editor.apply('Resolution', (p) => cmd.updateSettings(p, { width: r.width, height: r.height }));
}
const tips = computed(() => listShortcuts().filter((s) => ['play', 'split', 'delete', 'undo', 'duplicate', 'text'].includes(s.id)));
</script>

<template>
  <aside class="inspector" data-testid="inspector">
    <!-- Single clip -->
    <template v-if="clip">
      <header class="clip-head">
        <component :is="kindIcon" :size="16" class="muted" />
        <input
          class="name input"
          :value="clip.name"
          title="Clip name"
          @change="editor.updateClip(clip.id, { name: ($event.target as HTMLInputElement).value }, 'Rename clip')"
          @keydown.enter="($event.target as HTMLInputElement).blur()"
        />
        <button class="icon-btn sm" title="Delete clip (Del)" @click="editor.deleteSelection()"><Trash2 :size="14" /></button>
      </header>
      <fieldset class="body" :disabled="locked">
        <div v-if="locked" class="locked-note" data-testid="locked-note"><Lock :size="13" /> Track is locked</div>
        <div class="section">
          <span class="section-title">Timing</span>
          <div class="two">
            <NumberField :model-value="clip.start / 1000" label="Start" :step="0.05" :precision="2" suffix="s" :min="0" @update:model-value="setStart" />
            <NumberField :model-value="clip.duration / 1000" label="Length" :step="0.05" :precision="2" suffix="s" :min="0.1" :max="maxDur" @update:model-value="setDuration" />
          </div>
        </div>
        <component :is="s.component" v-for="s in sections" :key="s.id + clip.id" :clip="clip" />
      </fieldset>
    </template>

    <!-- Multiple clips -->
    <template v-else-if="selected.length > 1">
      <header class="clip-head"><b>{{ selected.length }} clips selected</b></header>
      <div class="body">
        <button class="btn" @click="editor.duplicateSelection()">Duplicate</button>
        <button class="btn danger" @click="editor.deleteSelection()"><Trash2 :size="14" /> Delete</button>
      </div>
    </template>

    <!-- Nothing selected: project settings -->
    <template v-else>
      <header class="clip-head"><b>Project</b></header>
      <div class="body">
        <div class="section">
          <span class="section-title">Format</span>
          <select class="input" :value="presetIndex" data-testid="resolution" @change="setPreset(Number(($event.target as HTMLSelectElement).value))">
            <option v-if="presetIndex < 0" :value="-1">Custom ({{ project.settings.width }}×{{ project.settings.height }})</option>
            <option v-for="(r, i) in RESOLUTION_PRESETS" :key="r.label" :value="i">{{ r.label }}</option>
          </select>
          <div class="two">
            <NumberField :model-value="project.settings.width" data-testid="project-width" label="W" suffix="px" :min="16" :max="7680" @update:model-value="(v: number) => editor.apply('Resolution', (p) => cmd.updateSettings(p, { width: Math.round(v / 2) * 2 }))" />
            <NumberField :model-value="project.settings.height" data-testid="project-height" label="H" suffix="px" :min="16" :max="7680" @update:model-value="(v: number) => editor.apply('Resolution', (p) => cmd.updateSettings(p, { height: Math.round(v / 2) * 2 }))" />
          </div>
          <div class="two">
            <label class="lbl">Frame rate</label>
            <select class="input" :value="project.settings.fps" data-testid="project-fps" @change="editor.apply('Frame rate', (p) => cmd.updateSettings(p, { fps: Number(($event.target as HTMLSelectElement).value) }))">
              <option v-for="f in [24, 25, 30, 50, 60]" :key="f" :value="f">{{ f }} fps</option>
            </select>
          </div>
          <div class="two">
            <label class="lbl">Background</label>
            <input type="color" class="swatch" :value="project.settings.background" @input="editor.liveEdit('Background', (p) => cmd.updateSettings(p, { background: ($event.target as HTMLInputElement).value }))" @change="editor.commit()" />
          </div>
        </div>
        <div class="section tips">
          <span class="section-title">Tips</span>
          <p class="muted">Select a clip on the timeline or in the preview to edit it. Drag numbers' labels to scrub values; click ◇ to animate a property.</p>
          <div v-for="s in tips" :key="s.id" class="tip">
            <span>{{ s.description }}</span><span class="kbd">{{ formatKey(s.keys[0]) }}</span>
          </div>
        </div>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.inspector {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--bg-1);
}
.clip-head {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 43px;
  padding: 0 10px 0 12px;
  border-bottom: 1px solid var(--line);
  flex: none;
}
.name {
  flex: 1;
  font-weight: 600;
  background: transparent;
  border-color: transparent;
}
.name:hover {
  border-color: var(--line);
}
.body {
  flex: 1;
  overflow: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
fieldset.body {
  border: 0;
  margin: 0;
  min-width: 0;
}
fieldset.body:disabled {
  opacity: 0.75;
}
.locked-note {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--warn);
  font-size: 12px;
}
.section,
.body :deep(.insp-section) {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.body :deep(.insp-inline) {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-1);
}
.two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  align-items: center;
}
.lbl {
  color: var(--text-1);
}
.tips p {
  margin: 0 0 4px;
  font-size: 12px;
}
.tip {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-1);
}
</style>
