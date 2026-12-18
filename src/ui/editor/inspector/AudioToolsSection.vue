<script setup lang="ts">
import InspectorPanel from './InspectorPanel.vue';
import { computed, ref } from 'vue';
import { formatDuration } from '../../../core/timeline';
import { useEditor } from '../context';
import type { MediaClip } from '../../../core/types';

const props = defineProps<{ clip: MediaClip }>();
const editor = useEditor();

const SENSITIVITY = [
  { label: 'Only true silence', threshold: 0.03 },
  { label: 'Normal', threshold: 0.08 },
  { label: 'Include quiet sound', threshold: 0.18 },
];
const sensitivity = ref(1);
const proposal = computed(() => (editor.silenceProposal.value?.clipId === props.clip.id ? editor.silenceProposal.value : null));
const total = computed(() => proposal.value?.ranges.reduce((sum, r) => sum + r.end - r.start, 0) ?? 0);
const denoising = computed(() => editor.denoising.value);
const asset = computed(() => editor.project.value.assets[props.clip.assetId]);
const find = () => editor.findSilences(props.clip.id, SENSITIVITY[sensitivity.value].threshold);
</script>

<template>
  <InspectorPanel id="audio-tools" title="Audio tools">
    <template v-if="proposal">
      <p class="muted note" data-testid="silence-result">{{ proposal.ranges.length ? `Found ${proposal.ranges.length} ${proposal.ranges.length === 1 ? 'place' : 'places'} to cut, ${formatDuration(total)} in all, marked on the timeline.` : 'Nothing found to remove.' }}</p>
      <select v-model.number="sensitivity" class="input" title="What counts as a pause" data-testid="silence-sensitivity" @change="find">
        <option v-for="(s, i) in SENSITIVITY" :key="s.label" :value="i">{{ s.label }}</option>
      </select>
      <div class="row">
        <button class="btn primary" :disabled="!proposal.ranges.length" data-testid="silence-apply" @click="editor.applySilenceRemoval()">Remove</button>
        <button class="btn" data-testid="silence-cancel" @click="editor.cancelSilenceProposal()">Cancel</button>
      </div>
    </template>
    <template v-else>
      <button class="btn" data-testid="find-silences" @click="find">Find pauses to remove</button>
      <button v-if="editor.hasTranscript(clip)" class="btn" title="Uses this clip's auto-captions. The speech model often leaves filler sounds out, so it may not catch them all." data-testid="find-fillers" @click="editor.findFillers(clip.id)">Find “um” and “uh” to remove</button>
    </template>
    <button class="btn" title="Turns this clip down while any other clip has sound, using volume keyframes you can edit" data-testid="duck" @click="editor.duckClip(clip.id)">Lower under other sound</button>
    <button class="btn" title="Adds a timeline marker on each beat of this clip" data-testid="mark-beats" @click="editor.markBeats(clip.id)">Add markers on beats</button>
    <button v-if="asset?.denoiseOf" class="btn" data-testid="noise-restore" @click="editor.restoreNoise(clip.id)">Restore original sound</button>
    <button v-else class="btn" :disabled="!!denoising" title="Makes a cleaned copy of the sound. Works best on steady noise such as hiss, hum or fans." data-testid="reduce-noise" @click="editor.reduceNoise(clip.id)">
      {{ denoising ? `Reducing noise ${Math.round(denoising.progress * 100)}%` : 'Reduce noise' }}
    </button>
  </InspectorPanel>
</template>

<style scoped>
.note {
  margin: 0;
  font-size: 12px;
}
.row {
  display: flex;
  gap: 6px;
}
.row .btn {
  flex: 1;
  justify-content: center;
}
.btn {
  justify-content: center;
}
</style>
