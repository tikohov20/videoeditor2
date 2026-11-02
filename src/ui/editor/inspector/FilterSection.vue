<script setup lang="ts">
import { computed } from 'vue';
import { RotateCcw } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import { isNeutralFilter } from '../../../core/project';
import type { ClipFilter, VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();
const filter = computed(() => props.clip.filter ?? {});

const ROWS: { key: keyof ClipFilter; label: string; factor: number; suffix: string; min: number; max: number }[] = [
  { key: 'brightness', label: 'Brightness', factor: 100, suffix: '%', min: -1, max: 1 },
  { key: 'contrast', label: 'Contrast', factor: 100, suffix: '%', min: -1, max: 1 },
  { key: 'saturation', label: 'Saturation', factor: 100, suffix: '%', min: -1, max: 1 },
  { key: 'temperature', label: 'Warmth', factor: 100, suffix: '%', min: -1, max: 1 },
  { key: 'tint', label: 'Tint', factor: 100, suffix: '%', min: -1, max: 1 },
  { key: 'hue', label: 'Hue', factor: 1, suffix: '°', min: -180, max: 180 },
  { key: 'sepia', label: 'Sepia', factor: 100, suffix: '%', min: 0, max: 1 },
  { key: 'vignette', label: 'Vignette', factor: 100, suffix: '%', min: 0, max: 1 },
  { key: 'sharpen', label: 'Sharpen', factor: 100, suffix: '%', min: 0, max: 1 },
  { key: 'blur', label: 'Blur', factor: 1, suffix: 'px', min: 0, max: 100 },
];

function set(key: keyof ClipFilter, value: number) {
  editor.updateClip(props.clip.id, { filter: { ...filter.value, [key]: value } }, 'Filter');
}
</script>

<template>
  <div class="insp-section">
    <div class="head">
      <span class="section-title">Filter</span>
      <button class="icon-btn sm" title="Reset filter" data-testid="filter-reset" :disabled="isNeutralFilter(filter)" @click="editor.updateClip(clip.id, { filter: undefined }, 'Filter')"><RotateCcw :size="13" /></button>
    </div>
    <NumberField
      v-for="r in ROWS"
      :key="r.key"
      :model-value="filter[r.key] ?? 0"
      :label="r.label"
      :factor="r.factor"
      :suffix="r.suffix"
      :min="r.min"
      :max="r.max"
      :step="1"
      :data-testid="`filter-${r.key}`"
      @scrubstart="editor.begin('Filter')"
      @scrubend="editor.commit()"
      @update:model-value="(v: number) => set(r.key, v)"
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
