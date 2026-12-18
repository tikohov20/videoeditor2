<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import { computed } from 'vue';
import { RotateCcw } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import KeyframeButton from './KeyframeButton.vue';
import { useEditor } from '../context';
import { isNeutralFilter } from '../../../core/project';
import { FILTER_KEYS, resolveFilter } from '../../../core/keyframes';
import * as cmd from '../../../core/commands';
import { FILTER_PROPS, type FilterProp, type VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();
const filter = computed(() => resolveFilter(props.clip, editor.slowTime.value) ?? {});

const ROWS: { key: FilterProp; label: string; factor: number; suffix: string; min: number; max: number }[] = [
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

function reset() {
  editor.apply('Filter', (p) => {
    const cleared = FILTER_PROPS.reduce((acc, prop) => cmd.clearKeyframes(acc, props.clip.id, `filter.${prop}`), p);
    // The green screen has its own section and keeps working.
    const { keyColor, keySimilarity, keySmoothness } = props.clip.filter ?? {};
    return cmd.updateClip(cleared, props.clip.id, { filter: keyColor ? { keyColor, keySimilarity, keySmoothness } : undefined } as never);
  });
}
</script>

<template>
  <InspectorPanel id="filter" title="Filter">
    <template #actions>
      <KeyframeButton :clip="clip" :group="FILTER_KEYS" what="every filter value" nav testid="kf-filter" />
      <button class="icon-btn sm" title="Reset filter" data-testid="filter-reset" :disabled="isNeutralFilter(filter)" @click="reset"><RotateCcw :size="13" /></button>
    </template>
    <div v-for="r in ROWS" :key="r.key" class="row">
      <NumberField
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
        @update:model-value="(v: number) => editor.setAnimated(clip.id, `filter.${r.key}`, v, 'Filter')"
      />
      <KeyframeButton :clip="clip" :prop="`filter.${r.key}`" />
    </div>
  </InspectorPanel>
</template>

<style scoped>
.row {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 4px;
}
</style>
