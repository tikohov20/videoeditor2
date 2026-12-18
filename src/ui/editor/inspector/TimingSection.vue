<script setup lang="ts">
import { computed } from 'vue';
import NumberField from '../../components/NumberField.vue';
import InspectorPanel from './InspectorPanel.vue';
import { useEditor } from '../context';
import * as cmd from '../../../core/commands';
import { maxClipDuration } from '../../../core/project';
import type { Clip } from '../../../core/types';

const props = defineProps<{ clip: Clip }>();
const editor = useEditor();

function setStart(sec: number) {
  const c = props.clip;
  editor.apply('Move clip', (p) => cmd.moveClip(p, c.id, sec * 1000));
  if (Math.abs(editor.project.value.clips[c.id].start - sec * 1000) > 1) editor.toast('Another clip is in the way: moved as close as possible');
}
function setDuration(sec: number) {
  const c = props.clip;
  editor.apply('Trim clip', (p) => cmd.trimEnd(p, c.id, c.start + sec * 1000));
  if (Math.abs(editor.project.value.clips[c.id].duration - sec * 1000) > 1) editor.toast('Length is limited by the next clip or the source media');
}
const maxDur = computed(() => maxClipDuration(editor.project.value, props.clip) / 1000);
</script>

<template>
  <InspectorPanel id="timing" title="Timing">
    <div class="two">
      <NumberField :model-value="clip.start / 1000" label="Start" :step="0.05" :precision="2" suffix="s" :min="0" data-testid="clip-start" @update:model-value="setStart" />
      <NumberField :model-value="clip.duration / 1000" label="Length" :step="0.05" :precision="2" suffix="s" :min="0.1" :max="maxDur" data-testid="clip-length" @update:model-value="setDuration" />
    </div>
  </InspectorPanel>
</template>

<style scoped>
.two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 8px;
}
</style>
