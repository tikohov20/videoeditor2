<script setup lang="ts">
import { computed } from 'vue';
import { Trash2 } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import { DEFAULT_TRANSITION_DURATION, MAX_TRANSITION_DURATION, MIN_TRANSITION_DURATION, TRANSITION_TYPES } from '../../../core/project';
import type { TransitionType, VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();
const transition = computed(() => props.clip.transition);

function setType(type: string) {
  if (!type) editor.updateClip(props.clip.id, { transition: undefined }, 'Transition');
  else editor.updateClip(props.clip.id, { transition: { type: type as TransitionType, duration: transition.value?.duration ?? DEFAULT_TRANSITION_DURATION } }, 'Transition');
}
function setDuration(seconds: number) {
  editor.updateClip(props.clip.id, { transition: { ...transition.value!, duration: Math.round(seconds * 1000) } }, 'Transition');
}
</script>

<template>
  <div class="insp-section">
    <div class="head">
      <span class="section-title">Transition to next clip</span>
      <button v-if="transition" class="icon-btn sm" title="Remove transition" data-testid="transition-remove" @click="setType('')"><Trash2 :size="13" /></button>
    </div>
    <select class="input" data-testid="transition-type" :value="transition?.type ?? ''" @change="setType(($event.target as HTMLSelectElement).value)">
      <option value="">None</option>
      <option v-for="t in TRANSITION_TYPES" :key="t.id" :value="t.id">{{ t.label }}</option>
    </select>
    <NumberField
      v-if="transition"
      :model-value="transition.duration / 1000"
      label="Length"
      suffix="s"
      :step="0.05"
      :precision="2"
      :min="MIN_TRANSITION_DURATION / 1000"
      :max="MAX_TRANSITION_DURATION / 1000"
      data-testid="transition-duration"
      @scrubstart="editor.begin('Transition')"
      @scrubend="editor.commit()"
      @update:model-value="setDuration"
    />
  </div>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
</style>
