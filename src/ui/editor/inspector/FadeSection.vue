<script setup lang="ts">
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import type { Clip } from '../../../core/types';

const props = defineProps<{ clip: Clip }>();
const editor = useEditor();

function set(key: 'fadeIn' | 'fadeOut', seconds: number) {
  editor.updateClip(props.clip.id, { [key]: Math.round(seconds * 1000) || undefined }, 'Fade');
}
</script>

<template>
  <div class="insp-section">
    <span class="section-title">Fade</span>
    <div class="row">
      <NumberField :model-value="(clip.fadeIn ?? 0) / 1000" label="In" suffix="s" :step="0.05" :precision="2" :min="0" :max="clip.duration / 1000" data-testid="fade-in" @scrubstart="editor.begin('Fade')" @scrubend="editor.commit()" @update:model-value="(v: number) => set('fadeIn', v)" />
      <NumberField :model-value="(clip.fadeOut ?? 0) / 1000" label="Out" suffix="s" :step="0.05" :precision="2" :min="0" :max="clip.duration / 1000" data-testid="fade-out" @scrubstart="editor.begin('Fade')" @scrubend="editor.commit()" @update:model-value="(v: number) => set('fadeOut', v)" />
    </div>
  </div>
</template>

<style scoped>
.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
</style>
