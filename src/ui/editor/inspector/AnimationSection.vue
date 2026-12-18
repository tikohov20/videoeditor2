<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import { computed } from 'vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import { ANIMATION_TYPES, DEFAULT_ANIMATION_DURATION, LOOP_TYPES } from '../../../core/animations';
import type { AnimationType, LoopType, VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();
const options = computed(() => ANIMATION_TYPES.filter((a) => !a.textOnly || props.clip.type === 'text'));

function setType(key: 'animIn' | 'animOut', type: string) {
  const patch = type ? { type: type as AnimationType, duration: props.clip[key]?.duration ?? DEFAULT_ANIMATION_DURATION } : undefined;
  editor.updateClip(props.clip.id, { [key]: patch }, 'Animation');
}
function setLoop(type: string) {
  const found = LOOP_TYPES.find((l) => l.id === type);
  editor.updateClip(props.clip.id, { loop: found ? { type: found.id as LoopType, period: found.period } : undefined }, 'Animation');
}
function setLength(key: 'animIn' | 'animOut', seconds: number) {
  editor.updateClip(props.clip.id, { [key]: { ...props.clip[key]!, duration: Math.round(seconds * 1000) } }, 'Animation');
}
</script>

<template>
  <InspectorPanel id="animation" title="Animation">
    <div v-for="side in [{ key: 'animIn', label: 'In' }, { key: 'animOut', label: 'Out' }] as const" :key="side.key" class="row">
      <span class="muted">{{ side.label }}</span>
      <select class="input" :data-testid="`${side.key}-type`" :value="clip[side.key]?.type ?? ''" @change="setType(side.key, ($event.target as HTMLSelectElement).value)">
        <option value="">None</option>
        <option v-for="a in options" :key="a.id" :value="a.id">{{ a.label }}</option>
      </select>
      <NumberField
        v-if="clip[side.key]"
        :model-value="clip[side.key]!.duration / 1000"
        label="Len"
        suffix="s"
        :step="0.05"
        :precision="2"
        :min="0.05"
        :max="clip.duration / 1000"
        :data-testid="`${side.key}-duration`"
        class="length"
        @scrubstart="editor.begin('Animation')"
        @scrubend="editor.commit()"
        @update:model-value="(v: number) => setLength(side.key, v)"
      />
    </div>
    <div class="row">
      <span class="muted">Loop</span>
      <select class="input" data-testid="loop-type" :value="clip.loop?.type ?? ''" @change="setLoop(($event.target as HTMLSelectElement).value)">
        <option value="">None</option>
        <option v-for="l in LOOP_TYPES" :key="l.id" :value="l.id">{{ l.label }}</option>
      </select>
    </div>
  </InspectorPanel>
</template>

<style scoped>
.row {
  display: grid;
  grid-template-columns: 30px 1fr;
  align-items: center;
  gap: 6px;
}
.length {
  grid-column: 2;
}
</style>
