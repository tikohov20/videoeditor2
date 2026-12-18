<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import { computed } from 'vue';
import { useEditor } from '../context';
import { MATTE_MODEL_MB } from '../../../engine/ai/aiJobs';
import type { MediaClip } from '../../../core/types';

const props = defineProps<{ clip: MediaClip }>();
const editor = useEditor();
const job = computed(() => (editor.matteJob.value?.clipId === props.clip.id ? editor.matteJob.value : null));
const busy = computed(() => !!editor.matteJob.value && !job.value);
const isVideo = computed(() => editor.project.value.assets[props.clip.assetId]?.kind === 'video');
const status = computed(() => {
  const j = job.value;
  if (!j) return '';
  const pct = `${Math.round(j.fraction * 100)}%`;
  return j.stage === 'download' ? `Downloading the model: ${pct}` : `Finding the subject: ${pct}`;
});
</script>

<template>
  <InspectorPanel id="background" title="Background">
    <template v-if="job">
      <p class="muted note" data-testid="matte-status">{{ status }}</p>
      <button class="btn" data-testid="matte-cancel" @click="editor.cancelMatte()">Cancel</button>
    </template>
    <button v-else-if="clip.matte" class="btn" data-testid="matte-off" @click="editor.updateClip(clip.id, { matte: undefined }, 'Show background')">Show the background again</button>
    <template v-else>
      <button class="btn" :disabled="busy" data-testid="matte-on" @click="editor.removeBackground(clip.id)">Remove background</button>
      <p class="muted note">Works best with people. The first use downloads a {{ MATTE_MODEL_MB }} MB model.{{ isVideo ? ' Video is slow: it can take 10 seconds or more for each second of footage. You can keep editing, and cancel at any time.' : '' }}</p>
    </template>
  </InspectorPanel>
</template>

<style scoped>
.note {
  margin: 0;
  font-size: 12px;
}
.btn {
  justify-content: center;
}
</style>
