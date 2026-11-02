<script setup lang="ts">
import { computed } from 'vue';
import { RotateCcw } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import KeyframeButton from './KeyframeButton.vue';
import { useEditor } from '../context';
import { resolveTransform, findKeyframeIndex, EASING_LABELS } from '../../../core/keyframes';
import { fitTransform } from '../../../core/project';
import * as cmd from '../../../core/commands';
import { ANIMATABLE_PROPS, type AnimatableProp, type Easing, type Transform, type VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();

const t = computed(() => resolveTransform(props.clip, editor.slowTime.value));
const local = computed(() => editor.slowTime.value - props.clip.start);

function set(values: Partial<Transform>) {
  editor.setTransform(props.clip.id, values);
}

const rows: { prop: AnimatableProp; label: string; step: number; factor?: number; precision?: number; suffix: string; min?: number; max?: number }[] = [
  { prop: 'x', label: 'X', step: 1, suffix: 'px' },
  { prop: 'y', label: 'Y', step: 1, suffix: 'px' },
  { prop: 'scale', label: 'Scale', step: 0.5, factor: 100, suffix: '%', min: 0.001 },
  { prop: 'rotation', label: 'Rotate', step: 0.5, suffix: '°', precision: 1 },
  { prop: 'opacity', label: 'Opacity', step: 0.5, factor: 100, suffix: '%', min: 0, max: 1 },
];

/** Keyframes the playhead is on, for the easing control. */
const keyedHere = computed(() =>
  ANIMATABLE_PROPS.filter((p) => findKeyframeIndex(props.clip.keyframes[p], local.value) >= 0),
);
const currentEasing = computed<Easing | ''>(() => {
  const p = keyedHere.value[0];
  if (!p) return '';
  const f = props.clip.keyframes[p]!;
  return f[findKeyframeIndex(f, local.value)].easing;
});
function setEasing(e: Easing) {
  editor.apply('Easing', (proj) => keyedHere.value.reduce((acc, p) => cmd.setKeyframeEasing(acc, props.clip.id, p, local.value, e), proj));
}

function reset() {
  const p = editor.project.value;
  const asset = props.clip.type === 'media' ? p.assets[(props.clip as unknown as { assetId: string }).assetId] : undefined;
  const base = asset?.width ? fitTransform(p.settings, asset.width, asset.height ?? asset.width) : null;
  editor.apply('Reset transform', (proj) => {
    let out = ANIMATABLE_PROPS.reduce((acc, prop) => cmd.clearKeyframes(acc, props.clip.id, prop), proj);
    if (props.clip.type === 'media' && (props.clip as unknown as { crop?: unknown }).crop) out = cmd.setCrop(out, props.clip.id, undefined, editor.time.value);
    out = cmd.setTransform(
      out,
      props.clip.id,
      base ?? { x: p.settings.width / 2, y: p.settings.height / 2, scale: 1, rotation: 0, opacity: 1 },
      editor.time.value,
    );
    return out;
  });
}
</script>

<template>
  <div class="section">
    <div class="head">
      <span class="section-title">Transform</span>
      <button class="icon-btn sm" title="Reset transform & keyframes" @click="reset"><RotateCcw :size="13" /></button>
    </div>
    <div v-for="r in rows" :key="r.prop" class="row">
      <NumberField
        :model-value="t[r.prop]"
        :label="r.label"
        :step="r.step"
        :factor="r.factor ?? 1"
        :precision="r.precision ?? 0"
        :suffix="r.suffix"
        :min="r.min"
        :max="r.max"
        :data-testid="`prop-${r.prop}`"
        @scrubstart="editor.begin(r.label)"
        @scrubend="editor.commit()"
        @update:model-value="(v: number) => set({ [r.prop]: v })"
      />
      <KeyframeButton :clip="clip" :prop="r.prop" />
    </div>
    <div v-if="keyedHere.length" class="row easing">
      <label class="muted">Easing</label>
      <select class="input" :value="currentEasing" @change="setEasing(($event.target as HTMLSelectElement).value as Easing)">
        <option v-for="(label, key) in EASING_LABELS" :key="key" :value="key">{{ label }}</option>
      </select>
    </div>
    <div class="row two">
      <NumberField :model-value="clip.transform.width" label="W" suffix="px" :min="1" @scrubstart="editor.begin('Width')" @scrubend="editor.commit()" @update:model-value="(v: number) => set({ width: v })" />
      <NumberField :model-value="clip.transform.height" label="H" suffix="px" :min="1" @scrubstart="editor.begin('Height')" @scrubend="editor.commit()" @update:model-value="(v: number) => set({ height: v })" />
    </div>
  </div>
</template>

<style scoped>
.section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.row {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  gap: 4px;
}
.row.two {
  grid-template-columns: 1fr 1fr;
  padding-right: 58px;
}
.row.easing {
  grid-template-columns: 60px 1fr;
  padding-right: 58px;
}
</style>
