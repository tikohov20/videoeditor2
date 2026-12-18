<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import { computed } from 'vue';
import { Crop as CropIcon, RotateCcw } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import type { Crop, MediaClip } from '../../../core/types';

const props = defineProps<{ clip: MediaClip }>();
const editor = useEditor();
const crop = computed<Crop>(() => props.clip.crop ?? { left: 0, top: 0, right: 0, bottom: 0 });
const SIDES: { key: keyof Crop; label: string }[] = [
  { key: 'left', label: 'Left' },
  { key: 'right', label: 'Right' },
  { key: 'top', label: 'Top' },
  { key: 'bottom', label: 'Bottom' },
];
</script>

<template>
  <InspectorPanel id="crop" title="Crop">
    <template #actions>
      <button class="icon-btn sm" title="Remove crop" data-testid="crop-reset" :disabled="!clip.crop" @click="editor.setCrop(clip.id, undefined)"><RotateCcw :size="13" /></button>
    </template>
    <button class="btn drag" :class="{ active: editor.cropping.value === clip.id }" data-testid="crop-mode" @click="editor.cropping.value = editor.cropping.value === clip.id ? null : clip.id">
      <CropIcon :size="14" /> {{ editor.cropping.value === clip.id ? 'Finish cropping' : 'Crop on the preview' }}
    </button>
    <div class="grid">
      <NumberField
        v-for="s in SIDES"
        :key="s.key"
        :model-value="crop[s.key]"
        :label="s.label"
        suffix="%"
        :factor="100"
        :min="0"
        :max="0.95"
        :data-testid="`crop-${s.key}`"
        @scrubstart="editor.begin('Crop')"
        @scrubend="editor.commit()"
        @update:model-value="(v: number) => editor.setCrop(clip.id, { ...crop, [s.key]: v })"
      />
    </div>
  </InspectorPanel>
</template>

<style scoped>
.drag {
  justify-content: center;
}
.drag.active {
  color: var(--accent);
  border-color: var(--accent);
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
</style>
