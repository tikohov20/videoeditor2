<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { Editor } from '../../editor/Editor';
import { handleShortcut } from '../../editor/shortcuts';
import { repository } from '../repository';
import { navigate } from '../router';
import { takePendingImport } from '../pendingImport';
import EditorLayout from './EditorLayout.vue';

const props = defineProps<{ projectId: string }>();
const editor = shallowRef<Editor | null>(null);
const error = ref('');

// Provide a stable getter; children only render once the editor exists.
const holder = { current: null as Editor | null };

async function load() {
  try {
    const project = await repository.getProject(props.projectId);
    if (!project) {
      error.value = 'This project does not exist (it may have been deleted).';
      return;
    }
    const ed = new Editor(project, repository);
    holder.current = ed;
    editor.value = ed;
    const pending = takePendingImport();
    if (pending.length) {
      const assets = await ed.importFiles(pending);
      let t = 0;
      for (const a of assets) {
        const id = ed.addAssetToTimeline(a.id, t, ed.project.value.tracks[0].id);
        if (id) t = ed.project.value.clips[id].start + ed.project.value.clips[id].duration;
      }
      ed.seek(0);
    }
  } catch (e) {
    error.value = 'Could not open project: ' + ((e as Error).message || e);
  }
}

function onKey(e: KeyboardEvent) {
  // Dialogs own the keyboard: nothing may edit the project behind them.
  if (editor.value && !e.defaultPrevented && !document.querySelector('[role="dialog"]')) handleShortcut(editor.value, e);
}
/** Closed dropdowns keep focus and would swallow shortcuts such as Space. */
function onChange(e: Event) {
  if (e.target instanceof HTMLSelectElement) e.target.blur();
}
/** A file dropped outside a drop zone must not navigate away from the editor. */
function onDragOver(e: DragEvent) {
  if (e.defaultPrevented || !e.dataTransfer) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'none';
}
function onDrop(e: DragEvent) {
  e.preventDefault();
}
function onHide() {
  void editor.value?.save();
}
function onBeforeUnload(e: BeforeUnloadEvent) {
  const s = editor.value?.saveStatus.value;
  void editor.value?.save();
  if (s === 'saving' || s === 'dirty') e.preventDefault();
}

onMounted(() => {
  void load();
  window.addEventListener('keydown', onKey);
  window.addEventListener('change', onChange);
  window.addEventListener('dragover', onDragOver);
  window.addEventListener('drop', onDrop);
  window.addEventListener('pagehide', onHide);
  window.addEventListener('beforeunload', onBeforeUnload);
  document.addEventListener('visibilitychange', onHide);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  window.removeEventListener('change', onChange);
  window.removeEventListener('dragover', onDragOver);
  window.removeEventListener('drop', onDrop);
  window.removeEventListener('pagehide', onHide);
  window.removeEventListener('beforeunload', onBeforeUnload);
  document.removeEventListener('visibilitychange', onHide);
  void holder.current?.dispose();
});
</script>

<template>
  <div v-if="error" class="err">
    <p>{{ error }}</p>
    <button class="btn" @click="navigate({ name: 'home' })">Back to projects</button>
  </div>
  <div v-else-if="!editor" class="loading">Opening project…</div>
  <EditorLayout v-else :editor="editor" />
</template>


<style scoped>
.loading,
.err {
  height: 100%;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 12px;
  color: var(--text-2);
}
</style>
