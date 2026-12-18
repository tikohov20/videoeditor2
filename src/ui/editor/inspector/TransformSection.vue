<script setup lang="ts">
import { computed } from 'vue';
import { RotateCcw } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import InspectorPanel from './InspectorPanel.vue';
import KeyframeButton from './KeyframeButton.vue';
import ArrangeSection from './ArrangeSection.vue';
import { useEditor } from '../context';
import { resolveTransform, findKeyframeIndex, EASING_LABELS } from '../../../core/keyframes';
import { BLEND_MODES, fitTransform } from '../../../core/project';
import * as cmd from '../../../core/commands';
import { ANIMATABLE_PROPS, type AnimatableProp, type BlendMode, type Easing, type Transform, type VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();

const t = computed(() => resolveTransform(props.clip, editor.slowTime.value));
const local = computed(() => editor.slowTime.value - props.clip.start);

function set(values: Partial<Transform>) {
  editor.setTransform(props.clip.id, values);
}

interface Row { prop: AnimatableProp; label: string; step: number; factor?: number; precision?: number; suffix: string; min?: number; max?: number }
/** Two to a row: position, size, scale and rotation, then opacity beside the blend mode. */
const rows: Row[] = [
  { prop: 'x', label: 'X', step: 1, suffix: 'px' },
  { prop: 'y', label: 'Y', step: 1, suffix: 'px' },
  { prop: 'width', label: 'W', step: 1, suffix: 'px', min: 1 },
  { prop: 'height', label: 'H', step: 1, suffix: 'px', min: 1 },
  { prop: 'scale', label: 'Scale', step: 0.5, factor: 100, suffix: '%', min: 0.001 },
  { prop: 'rotation', label: 'Rotate', step: 0.5, suffix: '°', precision: 1 },
  { prop: 'opacity', label: 'Opacity', step: 0.5, factor: 100, suffix: '%', min: 0, max: 1 },
];
const LABELS: Record<AnimatableProp, string> = { x: 'X', y: 'Y', width: 'Width', height: 'Height', scale: 'Scale', rotation: 'Rotation', opacity: 'Opacity' };

/** Values keyed where the playhead is, for the easing control. */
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
  <InspectorPanel id="transform" title="Transform">
    <template #actions>
      <KeyframeButton :clip="clip" :group="ANIMATABLE_PROPS" what="position, size, scale, rotation and opacity" nav testid="kf-transform" />
      <button class="icon-btn sm" title="Reset transform & keyframes" data-testid="transform-reset" @click="reset"><RotateCcw :size="13" /></button>
    </template>
    <ArrangeSection :clip="clip" />
    <div class="grid">
      <div v-for="r in rows" :key="r.prop" class="cell">
        <NumberField
          :model-value="t[r.prop]"
          :label="r.label"
          :title="LABELS[r.prop]"
          :step="r.step"
          :factor="r.factor ?? 1"
          :precision="r.precision ?? 0"
          :suffix="r.suffix"
          :min="r.min"
          :max="r.max"
          :data-testid="`prop-${r.prop}`"
          @scrubstart="editor.begin(LABELS[r.prop])"
          @scrubend="editor.commit()"
          @update:model-value="(v: number) => set({ [r.prop]: v })"
        />
        <KeyframeButton :clip="clip" :prop="r.prop" />
      </div>
      <label class="cell blend" title="Blend mode: how this clip mixes with what is under it">
        <span class="blend-lbl">Blend</span>
        <select class="input" data-testid="blend-mode" :value="clip.blendMode ?? ''" @change="editor.updateClip(clip.id, { blendMode: (($event.target as HTMLSelectElement).value as BlendMode) || undefined }, 'Blend mode')">
          <option value="">Normal</option>
          <option v-for="b in BLEND_MODES" :key="b.id" :value="b.id">{{ b.label }}</option>
        </select>
      </label>
    </div>
    <label v-if="keyedHere.length" class="easing" data-testid="easing">
      <span class="muted">Easing after this keyframe</span>
      <select class="input" :value="currentEasing" @change="setEasing(($event.target as HTMLSelectElement).value as Easing)">
        <option v-for="(label, key) in EASING_LABELS" :key="key" :value="key">{{ label }}</option>
      </select>
    </label>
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
.blend {
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  height: 28px;
  gap: 0;
}
.blend-lbl {
  flex: none !important;
  padding: 0 2px 0 8px;
  color: var(--text-2);
  font-size: 11px;
  font-weight: 600;
}
.blend select {
  border: none;
  background-color: transparent;
  height: 26px;
  padding-left: 4px;
  min-width: 0;
}
.easing {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
</style>
