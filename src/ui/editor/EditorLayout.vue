<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import type { Editor } from '../../editor/Editor';
import { provideEditor } from './context';
import TopBar from './TopBar.vue';
import MediaPanel from './MediaPanel.vue';
import Viewer from './viewer/Viewer.vue';
import Inspector from './inspector/Inspector.vue';
import Timeline from './timeline/Timeline.vue';
import ExportDialog from './ExportDialog.vue';
import ShortcutsDialog from './ShortcutsDialog.vue';
import Toast from '../components/Toast.vue';
import { FolderOpen, SlidersHorizontal, X } from '@lucide/vue';

const props = defineProps<{ editor: Editor }>();
const editor = props.editor;
provideEditor(editor);
const timelineHeight = ref(Number(safeGet('ve.timelineHeight')) || 300);
const showExport = ref(false);
const showShortcuts = ref(false);
/**
 * Phones (either way up) and short screens show the panels one at a time: media over everything,
 * the inspector in place of the timeline so the preview stays in sight while editing.
 */
const COMPACT = '(max-width: 820px), (max-height: 520px) and (orientation: landscape)';
const compactQuery = window.matchMedia(COMPACT);
const compact = ref(compactQuery.matches);
const onCompactChange = () => {
  compact.value = compactQuery.matches;
  if (!compact.value) drawer.value = null;
};
compactQuery.addEventListener('change', onCompactChange);
onBeforeUnmount(() => compactQuery.removeEventListener('change', onCompactChange));
const drawer = ref<'media' | 'inspector' | null>(null);
function toggleDrawer(name: 'media' | 'inspector') {
  drawer.value = drawer.value === name ? null : name;
}
// The Add drawer covers the editor: once something from it lands on the timeline (a clip, text, a transition,
// a filter), close it to show the result. Importing files into the library leaves it open to pick from.
watch(
  () => editor.project.value.clips,
  (now, before) => {
    if (compact.value && drawer.value === 'media' && now !== before) drawer.value = null;
  },
);

function safeGet(k: string) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

function startResize(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const startY = e.clientY;
  const start = timelineHeight.value;
  const move = (ev: PointerEvent) => {
    timelineHeight.value = Math.max(160, Math.min(window.innerHeight - 260, start - (ev.clientY - startY)));
  };
  const up = () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    try {
      localStorage.setItem('ve.timelineHeight', String(timelineHeight.value));
    } catch {
      /* ignore */
    }
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
}

function onGlobalKey(e: KeyboardEvent) {
  if (e.key === '?' && !document.querySelector('[role="dialog"]') && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
    showShortcuts.value = true;
  }
}
window.addEventListener('keydown', onGlobalKey);
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKey));
</script>

<template>
  <div class="layout" :class="{ compact, sheet: compact && drawer === 'inspector' }" :style="compact ? undefined : { gridTemplateRows: `44px minmax(200px, 1fr) 6px ${timelineHeight}px` }">
    <TopBar class="top" @export="showExport = true" @shortcuts="showShortcuts = true" />
    <MediaPanel class="media" :class="{ open: drawer === 'media' }" />
    <Viewer class="viewer" />
    <Inspector class="inspector" :class="{ open: drawer === 'inspector' }" />
    <div class="splitter" title="Drag to resize" @pointerdown="startResize" />
    <Timeline class="timeline" />
    <ExportDialog v-if="showExport" @close="showExport = false" />
    <ShortcutsDialog v-if="showShortcuts" @close="showShortcuts = false" />
    <button v-if="drawer === 'media'" class="drawer-close btn" aria-label="Close panel" data-testid="drawer-close" @click="drawer = null"><X :size="16" /></button>
    <nav v-if="compact" class="dock" aria-label="Panels">
      <button class="btn" :class="{ active: drawer === 'media' }" :aria-pressed="drawer === 'media'" data-testid="dock-media" @click="toggleDrawer('media')"><FolderOpen :size="16" /> Add</button>
      <button class="btn" :class="{ active: drawer === 'inspector' }" :aria-pressed="drawer === 'inspector'" data-testid="dock-inspector" @click="toggleDrawer('inspector')"><SlidersHorizontal :size="16" /> Edit</button>
    </nav>
    <Toast :notice="editor.notice.value" />
  </div>
</template>

<style scoped>
.layout {
  height: 100%;
  display: grid;
  grid-template-columns: 280px minmax(300px, 1fr) 300px;
  grid-template-areas:
    'top top top'
    'media viewer inspector'
    'split split split'
    'timeline timeline timeline';
  background: var(--bg-0);
}
.top {
  grid-area: top;
}
.media {
  grid-area: media;
  border-right: 1px solid var(--line);
}
.viewer {
  grid-area: viewer;
}
.inspector {
  grid-area: inspector;
  border-left: 1px solid var(--line);
}
.splitter {
  grid-area: split;
  cursor: row-resize;
  background: var(--bg-1);
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}
.splitter:hover {
  background: var(--accent-soft);
}
.timeline {
  grid-area: timeline;
  min-height: 0;
}
.drawer-close {
  display: none;
}
@media (max-width: 1100px) {
  .layout {
    grid-template-columns: 220px minmax(300px, 1fr) 260px;
  }
}
/* ---- phones and short screens ---- */
.layout.compact {
  --top-h: 44px;
  --dock-h: calc(48px + env(safe-area-inset-bottom, 0px));
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: var(--top-h) minmax(0, 1fr) 6px minmax(160px, 38%) var(--dock-h);
  grid-template-areas: 'top' 'viewer' 'split' 'timeline' 'dock';
}
.compact .media {
  position: fixed;
  inset: var(--top-h) 0 var(--dock-h);
  z-index: 30;
  display: none;
  border: none;
}
.compact .media.open {
  display: flex;
}
/* Room for the close button at the end of the tab row. */
.compact .media :deep(.tabs) {
  padding-right: 48px;
}
.compact .inspector {
  display: none;
  border: none;
}
.layout.sheet {
  grid-template-rows: var(--top-h) minmax(0, 1fr) 0 minmax(200px, 50%) var(--dock-h);
}
.sheet .inspector.open {
  grid-area: timeline;
  display: flex;
  border-top: 1px solid var(--line-strong);
  border-radius: 12px 12px 0 0;
  box-shadow: 0 -8px 24px rgba(0, 0, 0, 0.35);
}
.sheet .timeline,
.sheet .splitter {
  display: none;
}
.compact .dock {
  grid-area: dock;
  display: flex;
  gap: 8px;
  padding: 6px max(8px, env(safe-area-inset-right, 0px)) calc(6px + env(safe-area-inset-bottom, 0px)) max(8px, env(safe-area-inset-left, 0px));
  border-top: 1px solid var(--line);
  background: var(--bg-1);
}
.dock .btn {
  flex: 1;
  justify-content: center;
}
.dock .btn.active {
  color: var(--accent);
  border-color: var(--accent);
}
.compact .drawer-close {
  position: fixed;
  top: calc(var(--top-h) + 9px);
  right: max(8px, env(safe-area-inset-right, 0px));
  z-index: 31;
  display: inline-flex;
  width: 36px;
  height: 36px;
  padding: 0;
  align-items: center;
  justify-content: center;
}
/* A phone on its side: the preview and the timeline side by side, so neither is squeezed flat. */
@media (max-height: 520px) and (orientation: landscape) {
  .layout.compact {
    --top-h: 40px;
    --dock-h: calc(44px + env(safe-area-inset-bottom, 0px));
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
    grid-template-rows: var(--top-h) minmax(0, 1fr) var(--dock-h);
    grid-template-areas: 'top top' 'viewer timeline' 'dock dock';
  }
  .compact .splitter {
    display: none;
  }
  .compact .timeline {
    border-left: 1px solid var(--line);
  }
  .layout.sheet {
    grid-template-rows: var(--top-h) minmax(0, 1fr) var(--dock-h);
  }
  .sheet .inspector.open {
    border-radius: 0;
    border-top: none;
    border-left: 1px solid var(--line);
    box-shadow: none;
  }
  .compact .dock {
    padding-top: 4px;
    padding-bottom: calc(4px + env(safe-area-inset-bottom, 0px));
  }
}
/* Messages sit above the panel buttons, not over them. */
.compact :deep(.toast) {
  bottom: calc(var(--dock-h) + 12px);
}
/* A bigger grip for fingers than the 6px bar shows. */
.splitter {
  position: relative;
  touch-action: none;
}
@media (pointer: coarse) {
  .splitter::before {
    content: '';
    position: absolute;
    inset: -11px 0;
    z-index: 5;
  }
}
</style>
