<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import { computed } from 'vue';
import { Rewind } from '@lucide/vue';
import NumberField from '../../components/NumberField.vue';
import { useEditor } from '../context';
import { MAX_SPEED, MIN_SPEED, clipSpeed } from '../../../core/project';
import type { MediaClip } from '../../../core/types';

const props = defineProps<{ clip: MediaClip }>();
const editor = useEditor();
const PRESETS = [0.25, 0.5, 1, 1.5, 2, 3, 4];

const asset = computed(() => editor.project.value.assets[props.clip.assetId]);
const canReverse = computed(() => asset.value?.kind === 'video' || asset.value?.kind === 'audio');
const reversing = computed(() => editor.reversing.value);
</script>

<template>
  <InspectorPanel id="speed" title="Speed">
    <div class="presets">
      <button v-for="s in PRESETS" :key="s" class="btn ghost" :class="{ active: clipSpeed(clip) === s }" :data-testid="`speed-${s}`" @click="editor.setClipSpeed(props.clip.id, s)">{{ s }}×</button>
    </div>
    <NumberField
      :model-value="clipSpeed(clip)"
      label="Speed"
      suffix="×"
      :step="0.01"
      :precision="2"
      :min="MIN_SPEED"
      :max="MAX_SPEED"
      data-testid="speed"
      @scrubstart="editor.begin('Speed')"
      @scrubend="editor.commit()"
      @update:model-value="(v: number) => editor.setClipSpeed(props.clip.id, v)"
    />
    <label class="insp-inline">
      <input type="checkbox" :checked="clip.keepPitch !== false" data-testid="keep-pitch" @change="editor.updateClip(props.clip.id, { keepPitch: ($event.target as HTMLInputElement).checked }, 'Keep pitch')" />
      Keep original pitch
    </label>
    <button v-if="canReverse" class="btn" data-testid="reverse" :disabled="!!reversing" @click="editor.reverseClip(clip.id)">
      <Rewind :size="14" /> {{ reversing ? `Reversing ${Math.round(reversing.progress * 100)}%` : 'Reverse' }}
    </button>
  </InspectorPanel>
</template>

<style scoped>
.presets {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
}
.presets .btn {
  height: 24px;
  padding: 0 6px;
  font-size: 12px;
}
.presets .btn.active {
  color: var(--accent);
}
</style>
