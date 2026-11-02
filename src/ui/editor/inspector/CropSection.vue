<script setup lang="ts">
import { computed } from 'vue';
import { RotateCcw } from '@lucide/vue';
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
  <div class="insp-section">
    <div class="head">
      <span class="section-title">Crop</span>
      <button class="icon-btn sm" title="Remove crop" data-testid="crop-reset" :disabled="!clip.crop" @click="editor.setCrop(clip.id, undefined)"><RotateCcw :size="13" /></button>
    </div>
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
  </div>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
</style>
