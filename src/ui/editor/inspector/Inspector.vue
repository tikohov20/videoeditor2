<script setup lang="ts">
import { computed, ref } from 'vue';
import { AudioLines, Film, Image as ImageIcon, Lock, Shapes, SlidersHorizontal, Square, Trash2, Type } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import InspectorPanel from './InspectorPanel.vue';
import { useEditor } from '../context';
import { INSPECTOR_TABS, sectionTab, sectionsFor, type InspectorTab } from './registry';
import './MiscSections';
import * as cmd from '../../../core/commands';
import { RESOLUTION_PRESETS } from '../../../core/project';
import { listShortcuts, formatKey } from '../../../editor/shortcuts';

const editor = useEditor();
const project = computed(() => editor.project.value);
const selected = computed(() => editor.selectedClips);
const clip = computed(() => (selected.value.length === 1 ? selected.value[0] : null));

const sections = computed(() => {
  const c = clip.value;
  if (!c) return [];
  return sectionsFor(c.type)
    .filter((s) => !s.when || s.when(c as never, project.value as never))
    .map((s) => ({ ...s, tabId: sectionTab(s, c, project.value) }));
});

/** The tab the user last picked; kept while moving between clips, like other editors do. */
const chosenTab = ref<InspectorTab>('main');
const tabs = computed(() => INSPECTOR_TABS.filter((t) => sections.value.some((s) => s.tabId === t)));
const activeTab = computed<InspectorTab>(() => (tabs.value.includes(chosenTab.value) ? chosenTab.value : (tabs.value[0] ?? 'main')));
const visibleSections = computed(() => sections.value.filter((s) => s.tabId === activeTab.value));

const assetKind = computed(() => {
  const c = clip.value;
  return c?.type === 'media' ? project.value.assets[c.assetId]?.kind : undefined;
});
const kindIcon = computed(() => {
  const c = clip.value;
  if (!c) return Square;
  if (c.type === 'text') return Type;
  if (c.type === 'solid') return Square;
  if (c.type === 'shape') return Shapes;
  if (c.type === 'adjustment') return SlidersHorizontal;
  return assetKind.value === 'audio' ? AudioLines : assetKind.value === 'video' ? Film : ImageIcon;
});
const mainLabel = computed(() => {
  const c = clip.value;
  if (!c) return '';
  if (c.type === 'text') return 'Text';
  if (c.type === 'shape') return 'Shape';
  if (c.type === 'solid') return 'Color';
  if (c.type === 'adjustment') return 'Adjust';
  return assetKind.value === 'audio' ? 'Audio' : assetKind.value === 'video' ? 'Video' : 'Image';
});
const TAB_LABELS: Record<InspectorTab, string> = { main: '', animate: 'Animate', effects: 'Effects', audio: 'Audio', speed: 'Speed' };
const tabLabel = (t: InspectorTab) => (t === 'main' ? mainLabel.value : TAB_LABELS[t]);

/**
 * A tab picked with the mouse lets go of the focus, so Space and the arrows keep playing and stepping
 * frames; one reached with the keyboard keeps it and the arrows move between tabs.
 */
function pickTab(t: InspectorTab, e: MouseEvent) {
  chosenTab.value = t;
  if (e.detail > 0) (e.currentTarget as HTMLElement).blur();
}

function onTabKey(e: KeyboardEvent) {
  const i = tabs.value.indexOf(activeTab.value);
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  e.stopPropagation();
  chosenTab.value = tabs.value[(i + step + tabs.value.length) % tabs.value.length];
  (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-tab="${chosenTab.value}"]`)?.focus();
}

const locked = computed(() => !!clip.value && cmd.isClipLocked(project.value, clip.value));

// ---- project settings (no selection) ----
const presetIndex = computed(() =>
  RESOLUTION_PRESETS.findIndex((r) => r.width === project.value.settings.width && r.height === project.value.settings.height),
);
function setPreset(i: number) {
  const r = RESOLUTION_PRESETS[i];
  if (r) editor.apply('Resolution', (p) => cmd.updateSettings(p, { width: r.width, height: r.height }));
}
const tips = computed(() => listShortcuts().filter((s) => ['play', 'split', 'delete', 'undo', 'duplicate', 'text', 'keyframe'].includes(s.id)));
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
      <div v-if="tabs.length > 1" class="tabs" role="tablist" aria-label="Clip settings" @keydown="onTabKey">
        <button
          v-for="t in tabs"
          :key="t"
          type="button"
          role="tab"
          class="tab"
          :data-tab="t"
          :aria-selected="t === activeTab"
          :tabindex="t === activeTab ? 0 : -1"
          :data-testid="`insp-tab-${t}`"
          @click="pickTab(t, $event)"
        >
          {{ tabLabel(t) }}
        </button>
      </div>
      <fieldset class="body" :disabled="locked" role="tabpanel" :aria-label="tabLabel(activeTab)">
        <div v-if="locked" class="locked-note" data-testid="locked-note"><Lock :size="13" /> Track is locked</div>
        <component :is="s.component" v-for="s in visibleSections" :key="s.id + clip.id" :clip="clip" />
      </fieldset>
    </template>

    <!-- Multiple clips -->
    <template v-else-if="selected.length > 1">
      <header class="clip-head"><b>{{ selected.length }} clips selected</b></header>
      <div class="body padded">
        <button class="btn" @click="editor.duplicateSelection()">Duplicate</button>
        <button class="btn danger" @click="editor.deleteSelection()"><Trash2 :size="14" /> Delete</button>
        <button class="btn" title="Shift+K" @click="editor.keyframeSelection()">Keyframe all at the playhead</button>
      </div>
    </template>

    <!-- Nothing selected: project settings -->
    <template v-else>
      <header class="clip-head"><b>Project</b></header>
      <div class="body">
        <InspectorPanel id="project-format" title="Format">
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
        </InspectorPanel>
        <InspectorPanel id="project-tips" title="Tips">
          <p class="muted tip-text">
            Select a clip on the timeline or in the preview to edit it. Drag a number's label to scrub it. Click ◇ beside a value to animate it,
            or the ◇ in a section's title to keyframe all of its values at once.
          </p>
          <div v-for="s in tips" :key="s.id" class="tip">
            <span>{{ s.description }}</span><span class="kbd">{{ formatKey(s.keys[0]) }}</span>
          </div>
        </InspectorPanel>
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
.tabs {
  display: flex;
  flex: none;
  gap: 2px;
  padding: 0 8px;
  border-bottom: 1px solid var(--line);
  overflow-x: auto;
  scrollbar-width: none;
}
.tab {
  position: relative;
  flex: 1 0 auto;
  height: 34px;
  padding: 0 8px;
  border: none;
  background: transparent;
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.tab:hover {
  color: var(--text-0);
}
.tab[aria-selected='true'] {
  color: var(--text-0);
}
.tab[aria-selected='true']::after {
  content: '';
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--accent);
}
.tab:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -4px;
  border-radius: 6px;
}
.body {
  flex: 1;
  overflow: auto;
  display: flex;
  flex-direction: column;
}
.body.padded {
  padding: 12px;
  gap: 8px;
}
fieldset.body {
  border: 0;
  margin: 0;
  padding: 0;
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
  padding: 10px 12px 0;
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
.tip-text {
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
