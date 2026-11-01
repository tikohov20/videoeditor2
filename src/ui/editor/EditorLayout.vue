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

const props = defineProps<{ editor: Editor }>();
const editor = props.editor;
provideEditor(editor);
const timelineHeight = ref(Number(safeGet('ve.timelineHeight')) || 300);
const showExport = ref(false);
const showShortcuts = ref(false);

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
    <MediaPanel class="media" />
    <Viewer class="viewer" />
    <Inspector class="inspector" />
    <div class="splitter" title="Drag to resize" @pointerdown="startResize" />
    <Timeline class="timeline" />
    <ExportDialog v-if="showExport" @close="showExport = false" />
    <ShortcutsDialog v-if="showShortcuts" @close="showShortcuts = false" />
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
@media (max-width: 1100px) {
  .layout {
    grid-template-columns: 220px minmax(300px, 1fr) 260px;
  }
}
</style>
