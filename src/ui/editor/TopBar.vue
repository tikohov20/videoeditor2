<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronLeft, Cloud, CloudAlert, CloudUpload, Download, Keyboard, Redo2, Undo2 } from '@lucide/vue';
import { useEditor } from './context';
import { navigate } from '../router';
import * as cmd from '../../core/commands';
import { formatKey } from '../../editor/shortcuts';
import { vFocus } from '../components/vFocus';

const emit = defineEmits<{ export: []; shortcuts: [] }>();
const editor = useEditor();
const editingName = ref(false);
const nameText = ref('');

const status = computed(() => {
  switch (editor.saveStatus.value) {
    case 'saved':
      return { icon: Cloud, text: 'Saved', cls: 'ok' };
    case 'saving':
    case 'dirty':
      return { icon: CloudUpload, text: 'Saving…', cls: '' };
    default:
      return { icon: CloudAlert, text: 'Save failed', cls: 'err' };
  }
});

function startEdit() {
  nameText.value = editor.project.value.name;
  editingName.value = true;
}
function commitName() {
  if (!editingName.value) return;
  editingName.value = false;
  editor.apply('Rename project', (p) => cmd.renameProject(p, nameText.value));
}
async function back() {
  await editor.save();
  navigate({ name: 'home' });
}
</script>

<template>
  <header class="bar">
    <button class="btn ghost back" title="Back to projects" aria-label="Back to projects" @click="back"><ChevronLeft :size="16" /> <span class="label">Projects</span></button>
    <div class="divider" />
    <input
      v-if="editingName"
      v-model="nameText"
      class="input name-input"
      v-focus
      @blur="commitName"
      @keydown.enter="($event.target as HTMLInputElement).blur()"
      @keydown.esc="editingName = false"
    />
    <button v-else class="name" title="Rename project" data-testid="project-name" @click="startEdit">{{ editor.project.value.name }}</button>
    <span class="status" :class="status.cls" :title="status.text" data-testid="save-status"><component :is="status.icon" :size="14" /> <span class="label">{{ status.text }}</span></span>

    <div class="spacer" />

    <button class="icon-btn" :disabled="!editor.canUndo.value" :title="`Undo ${editor.undoLabel ?? ''} (${formatKey('mod+z')})`" @click="editor.undo()">
      <Undo2 :size="17" />
    </button>
    <button class="icon-btn" :disabled="!editor.canRedo.value" :title="`Redo ${editor.redoLabel ?? ''} (${formatKey('mod+shift+z')})`" @click="editor.redo()">
      <Redo2 :size="17" />
    </button>
    <button class="icon-btn" title="Keyboard shortcuts (?)" @click="emit('shortcuts')"><Keyboard :size="17" /></button>
    <div class="divider" />
    <button class="btn primary" data-testid="export" @click="emit('export')"><Download :size="15" /> Export</button>
  </header>
</template>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  background: var(--bg-1);
  border-bottom: 1px solid var(--line);
}
.divider {
  width: 1px;
  height: 20px;
  background: var(--line);
  margin: 0 4px;
}
.name {
  border: none;
  background: transparent;
  font-weight: 600;
  font-size: 14px;
  padding: 4px 6px;
  border-radius: 5px;
  max-width: 360px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.name:hover {
  background: var(--bg-3);
}
.name-input {
  width: 280px;
}
.status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-2);
  font-size: 12px;
  margin-left: 4px;
}
.status.ok svg {
  color: var(--ok);
}
.status.err {
  color: var(--danger);
}
.spacer {
  flex: 1;
}
/* After the rules above, so these win on small screens. */
@media (max-width: 820px) {
  .bar {
    gap: 2px;
    padding: 0 6px;
    /* Clear of the notch when a phone is on its side. */
    padding: 0 max(6px, env(safe-area-inset-right)) 0 max(6px, env(safe-area-inset-left));
  }
  .back {
    padding: 0 6px;
  }
  .back .label,
  .status .label,
  .bar .btn.primary :deep(svg),
  .bar .icon-btn[title^='Keyboard'] {
    display: none;
  }
  .divider {
    margin: 0 2px;
  }
  .name {
    min-width: 0;
    max-width: none;
    flex: 0 1 auto;
  }
  .name-input {
    width: auto;
    flex: 1;
  }
  .status {
    margin-left: 0;
    flex: none;
  }
}
</style>
