<script setup lang="ts">
import { computed } from 'vue';
import NumberField from '../../components/NumberField.vue';
import KeyframeButton from './KeyframeButton.vue';
import InspectorPanel from './InspectorPanel.vue';
import { useEditor } from '../context';
import { MASK_KEYS, resolveMask } from '../../../core/keyframes';
import type { ClipMask, ShapeKind, VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();

const SHAPES: { id: ShapeKind; label: string }[] = [
  { id: 'circle', label: 'Circle' },
  { id: 'rectangle', label: 'Rectangle' },
  { id: 'rounded', label: 'Rounded rectangle' },
  { id: 'star', label: 'Star' },
  { id: 'heart', label: 'Heart' },
  { id: 'hexagon', label: 'Hexagon' },
  { id: 'diamond', label: 'Diamond' },
];
const mask = computed(() => resolveMask(props.clip, editor.slowTime.value));
const NEW_MASK: ClipMask = { shape: 'circle', x: 0.5, y: 0.5, width: 0.7, height: 0.7, feather: 0 };

function setShape(shape: string) {
  editor.updateClip(props.clip.id, { mask: shape ? { ...(props.clip.mask ?? NEW_MASK), shape: shape as ShapeKind } : undefined }, 'Mask');
}
function set(patch: Partial<ClipMask>) {
  editor.updateClip(props.clip.id, { mask: { ...props.clip.mask!, ...patch } }, 'Mask');
}
const number = (key: 'x' | 'y' | 'width' | 'height' | 'feather', label: string, factor: number, suffix: string, min: number, max: number) => ({ key, label, factor, suffix, min, max });
const ROWS = [number('x', 'X', 100, '%', 0, 1), number('y', 'Y', 100, '%', 0, 1), number('width', 'W', 100, '%', 0.01, 2), number('height', 'H', 100, '%', 0.01, 2), number('feather', 'Soft', 1, 'px', 0, 300)];
</script>

<template>
  <InspectorPanel id="mask" title="Mask">
    <template v-if="clip.mask" #actions>
      <KeyframeButton :clip="clip" :group="MASK_KEYS" what="the mask's position, size and softness" nav testid="kf-mask" />
    </template>
    <select class="input" data-testid="mask-shape" :value="clip.mask?.shape ?? ''" @change="setShape(($event.target as HTMLSelectElement).value)">
      <option value="">None</option>
      <option v-for="s in SHAPES" :key="s.id" :value="s.id">{{ s.label }}</option>
    </select>
    <template v-if="clip.mask">
      <div class="grid">
        <div v-for="r in ROWS" :key="r.key" class="cell">
          <NumberField
            :model-value="mask?.[r.key] ?? 0"
            :label="r.label"
            :factor="r.factor"
            :suffix="r.suffix"
            :min="r.min"
            :max="r.max"
            :data-testid="`mask-${r.key}`"
            @scrubstart="editor.begin('Mask')"
            @scrubend="editor.commit()"
            @update:model-value="(v: number) => editor.setAnimated(clip.id, `mask.${r.key}`, v, 'Mask')"
          />
          <KeyframeButton :clip="clip" :prop="`mask.${r.key}`" />
        </div>
      </div>
      <label class="insp-inline"><input type="checkbox" :checked="!!clip.mask.invert" data-testid="mask-invert" @change="set({ invert: ($event.target as HTMLInputElement).checked })" /> Invert</label>
    </template>
  </InspectorPanel>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 8px;
}
.cell {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.cell > :first-child {
  flex: 1;
  min-width: 0;
}
</style>
