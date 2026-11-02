<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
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
/** Small screens show the panels one at a time, over the rest. */
const drawer = ref<'media' | 'inspector' | null>(null);
function toggleDrawer(name: 'media' | 'inspector') {
  drawer.value = drawer.value === name ? null : name;
}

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
  <div class="layout" :style="{ gridTemplateRows: `44px minmax(200px, 1fr) 6px ${timelineHeight}px` }">
    <TopBar class="top" @export="showExport = true" @shortcuts="showShortcuts = true" />
    <MediaPanel class="media" :class="{ open: drawer === 'media' }" />
    <Viewer class="viewer" />
    <Inspector class="inspector" :class="{ open: drawer === 'inspector' }" />
    <div class="splitter" title="Drag to resize" @pointerdown="startResize" />
    <Timeline class="timeline" />
    <ExportDialog v-if="showExport" @close="showExport = false" />
    <ShortcutsDialog v-if="showShortcuts" @close="showShortcuts = false" />
    <button v-if="drawer" class="drawer-close btn" aria-label="Close panel" data-testid="drawer-close" @click="drawer = null"><X :size="16" /></button>
    <nav class="dock" aria-label="Panels">
      <button class="btn" :class="{ active: drawer === 'media' }" data-testid="dock-media" @click="toggleDrawer('media')"><FolderOpen :size="16" /> Add</button>
      <button class="btn" :class="{ active: drawer === 'inspector' }" data-testid="dock-inspector" @click="toggleDrawer('inspector')"><SlidersHorizontal :size="16" /> Edit</button>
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
.dock,
.drawer-close {
  display: none;
}
@media (max-width: 1100px) {
  .layout {
    grid-template-columns: 220px minmax(300px, 1fr) 260px;
  }
}
@media (max-width: 820px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
    /* The inline rows are for the three-column layout. */
    grid-template-rows: 44px minmax(0, 1fr) 6px minmax(160px, 38%) 48px !important;
    grid-template-areas: 'top' 'viewer' 'split' 'timeline' 'dock';
  }
  .media,
  .inspector {
    position: fixed;
    inset: 44px 0 48px;
    z-index: 30;
    display: none;
    border: none;
  }
  .media.open,
  .inspector.open {
    display: flex;
  }
  .dock {
    grid-area: dock;
    display: flex;
    gap: 8px;
    padding: 6px 8px;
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
  .drawer-close {
    position: fixed;
    top: 50px;
    right: 8px;
    z-index: 31;
    display: inline-flex;
    width: 36px;
    height: 36px;
    padding: 0;
    align-items: center;
    justify-content: center;
  }
}
@media (pointer: coarse) {
  .splitter {
    touch-action: none;
  }
}
</style>
