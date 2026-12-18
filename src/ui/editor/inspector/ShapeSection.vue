<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import type { ShapeClip } from '../../../core/types';

const props = defineProps<{ clip: ShapeClip }>();
const editor = useEditor();

/** A colour pick previews live; the whole pick is one undo step (closed by `change`). */
function liveColor(patch: Partial<ShapeClip>) {
  if (!editor.inTransaction) editor.begin('Shape color');
  editor.updateClip(props.clip.id, patch, 'Shape color');
}
const pickerValue = (color: string, fallback: string) => (color.startsWith('#') ? color : fallback);
</script>

<template>
  <InspectorPanel id="shape" title="Shape">
    <label class="insp-inline">
      <input type="checkbox" :checked="!!clip.fill" data-testid="shape-fill-on" @change="editor.updateClip(clip.id, { fill: ($event.target as HTMLInputElement).checked ? '#4f8cff' : '' }, 'Shape fill')" />
      Fill
      <input v-if="clip.fill" type="color" class="swatch" :value="pickerValue(clip.fill, '#4f8cff')" data-testid="shape-fill" @input="liveColor({ fill: ($event.target as HTMLInputElement).value })" @change="editor.commit()" />
    </label>
    <label class="insp-inline">
      <input type="checkbox" :checked="clip.strokeWidth > 0" data-testid="shape-stroke-on" @change="editor.updateClip(clip.id, { strokeWidth: ($event.target as HTMLInputElement).checked ? 8 : 0 }, 'Shape outline')" />
      Outline
      <input v-if="clip.strokeWidth > 0" type="color" class="swatch" :value="pickerValue(clip.stroke, '#ffffff')" @input="liveColor({ stroke: ($event.target as HTMLInputElement).value })" @change="editor.commit()" />
    </label>
    <NumberField v-if="clip.strokeWidth > 0" :model-value="clip.strokeWidth" label="Width" suffix="px" :min="1" :max="200" data-testid="shape-stroke-width" @scrubstart="editor.begin('Shape outline')" @scrubend="editor.commit()" @update:model-value="(v: number) => editor.updateClip(clip.id, { strokeWidth: Math.round(v) }, 'Shape outline')" />
    <NumberField v-if="clip.shape === 'rounded'" :model-value="clip.cornerRadius ?? 0" label="Corners" suffix="px" :min="0" :max="2000" data-testid="shape-corners" @scrubstart="editor.begin('Corners')" @scrubend="editor.commit()" @update:model-value="(v: number) => editor.updateClip(clip.id, { cornerRadius: Math.round(v) }, 'Corners')" />
  </InspectorPanel>
</template>
