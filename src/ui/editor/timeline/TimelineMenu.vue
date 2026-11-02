<script setup lang="ts">
/** Right-click menu for a clip, or for empty lane space when `clip` is absent. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useEditor } from '../context';
import { formatKey } from '../../../editor/shortcuts';
import { clipAfter, clipSpeed } from '../../../core/project';
import type { Clip } from '../../../core/types';

const props = defineProps<{ x: number; y: number; clip?: Clip; gap: boolean }>();
const emit = defineEmits<{ close: [] }>();
const editor = useEditor();

const asset = computed(() => (props.clip?.type === 'media' ? editor.project.value.assets[props.clip.assetId] : undefined));
const isVideo = computed(() => asset.value?.kind === 'video' && props.clip?.type === 'media' && !props.clip.audioOnly);
const canSeparate = computed(() => isVideo.value && asset.value?.hasAudio && props.clip?.type === 'media' && props.clip.volume > 0);
const canFreeze = computed(() => isVideo.value && !!props.clip && editor.time.value >= props.clip.start && editor.time.value < props.clip.start + props.clip.duration);
const canTransition = computed(() => !!props.clip && 'transform' in props.clip && !!clipAfter(editor.project.value, props.clip) && props.clip.type !== 'adjustment' && !(props.clip.type === 'media' && props.clip.audioOnly));
const hasTransition = computed(() => !!props.clip && 'transition' in props.clip && !!props.clip.transition);
const canReverse = computed(() => asset.value?.kind === 'video' || asset.value?.kind === 'audio');
const hasSpeed = computed(() => !!asset.value && asset.value.kind !== 'image');

function run(action: () => void) {
  action();
  emit('close');
}
/** Opens at the pointer, moved as needed to stay fully inside the window. */
const element = ref<HTMLElement | null>(null);
const position = ref({ left: props.x, top: props.y });
const MARGIN = 8;
const close = () => emit('close');
const onKey = (e: KeyboardEvent) => {
  if (e.key !== 'Escape') return;
  e.stopPropagation();
  close();
};
onMounted(() => {
  const { width, height } = element.value!.getBoundingClientRect();
  position.value = {
    left: Math.max(MARGIN, Math.min(props.x, window.innerWidth - width - MARGIN)),
    top: Math.max(MARGIN, Math.min(props.y, window.innerHeight - height - MARGIN)),
  };
  window.addEventListener('pointerdown', close);
  window.addEventListener('keydown', onKey, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', close);
  window.removeEventListener('keydown', onKey, true);
});
</script>

<template>
  <Teleport to="body">
    <div ref="element" class="menu" role="menu" data-testid="timeline-menu" :style="{ left: position.left + 'px', top: position.top + 'px' }" @pointerdown.stop @contextmenu.prevent>
      <template v-if="clip">
        <button role="menuitem" @click="run(() => editor.splitAtPlayhead())">Split at playhead <kbd>{{ formatKey('s') }}</kbd></button>
        <button role="menuitem" @click="run(() => editor.duplicateSelection())">Duplicate <kbd>{{ formatKey('mod+d') }}</kbd></button>
        <button role="menuitem" @click="run(() => editor.copySelection())">Copy <kbd>{{ formatKey('mod+c') }}</kbd></button>
        <button role="menuitem" @click="run(() => editor.cutSelection())">Cut <kbd>{{ formatKey('mod+x') }}</kbd></button>
        <hr />
        <button v-if="canFreeze" role="menuitem" data-testid="menu-freeze" @click="run(() => void editor.freezeFrame(clip!.id))">Freeze frame</button>
        <button v-if="canSeparate" role="menuitem" data-testid="menu-separate" @click="run(() => editor.separateAudio(clip!.id))">Separate audio</button>
        <button v-if="canTransition && !hasTransition" role="menuitem" data-testid="menu-transition" @click="run(() => editor.setTransition('dissolve', clip!.id))">Add transition</button>
        <button v-if="canTransition && hasTransition" role="menuitem" data-testid="menu-remove-transition" @click="run(() => editor.updateClip(clip!.id, { transition: undefined }, 'Transition'))">Remove transition</button>
        <button v-if="canReverse" role="menuitem" data-testid="menu-reverse" @click="run(() => void editor.reverseClip(clip!.id))">Reverse</button>
        <div v-if="hasSpeed" class="speeds">
          <span>Speed</span>
          <button v-for="s in [0.5, 1, 2]" :key="s" :class="{ on: clipSpeed(clip) === s }" :data-testid="`menu-speed-${s}`" @click="run(() => editor.setClipSpeed(clip!.id, s))">{{ s }}×</button>
        </div>
        <hr v-if="canFreeze || canSeparate || hasSpeed || canTransition" />
        <button role="menuitem" data-testid="menu-delete" @click="run(() => editor.deleteSelection())">Delete <kbd>{{ formatKey('Delete') }}</kbd></button>
        <button role="menuitem" @click="run(() => editor.deleteSelection(true))">Ripple delete <kbd>{{ formatKey('shift+Delete') }}</kbd></button>
      </template>
      <template v-else>
        <button role="menuitem" data-testid="menu-paste" @click="run(() => editor.paste())">Paste at playhead <kbd>{{ formatKey('mod+v') }}</kbd></button>
        <button v-if="gap" role="menuitem" data-testid="menu-delete-gap" @click="run(() => editor.deleteSelection())">Delete gap <kbd>{{ formatKey('Delete') }}</kbd></button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.menu {
  position: fixed;
  z-index: 100;
  min-width: 200px;
  padding: 4px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--bg-1);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.5);
  font-size: 13px;
}
.menu > button {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  padding: 5px 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-0);
  text-align: left;
}
.menu > button:hover {
  background: var(--accent-soft);
}
kbd {
  color: var(--text-2);
  font: inherit;
}
hr {
  margin: 4px 0;
  border: none;
  border-top: 1px solid var(--line);
}
.speeds {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  color: var(--text-0);
}
.speeds span {
  flex: 1;
}
.speeds button {
  padding: 1px 6px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: transparent;
  color: var(--text-1);
}
.speeds button:hover,
.speeds button.on {
  color: var(--accent);
  border-color: var(--accent);
}
</style>
