<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import type { ClipFilter, VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();

function set(patch: ClipFilter) {
  editor.updateClip(props.clip.id, { filter: { ...props.clip.filter, ...patch } }, 'Green screen');
}
function liveColor(keyColor: string) {
  if (!editor.inTransaction) editor.begin('Green screen');
  set({ keyColor });
}
</script>

<template>
  <InspectorPanel id="key" title="Green screen">
    <label class="insp-inline">
      <input type="checkbox" :checked="!!clip.filter?.keyColor" data-testid="key-on" @change="set({ keyColor: ($event.target as HTMLInputElement).checked ? '#00ff00' : undefined })" />
      Remove a color
      <input v-if="clip.filter?.keyColor" type="color" class="swatch" :value="clip.filter.keyColor" data-testid="key-color" @input="liveColor(($event.target as HTMLInputElement).value)" @change="editor.commit()" />
    </label>
    <template v-if="clip.filter?.keyColor">
      <NumberField :model-value="clip.filter.keySimilarity ?? 0.4" label="Strength" suffix="%" :factor="100" :min="0" :max="1" data-testid="key-similarity" @scrubstart="editor.begin('Green screen')" @scrubend="editor.commit()" @update:model-value="(v: number) => set({ keySimilarity: v })" />
      <NumberField :model-value="clip.filter.keySmoothness ?? 0.2" label="Softness" suffix="%" :factor="100" :min="0" :max="1" @scrubstart="editor.begin('Green screen')" @scrubend="editor.commit()" @update:model-value="(v: number) => set({ keySmoothness: v })" />
    </template>
  </InspectorPanel>
</template>
