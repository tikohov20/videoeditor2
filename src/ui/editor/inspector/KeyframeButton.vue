<script setup lang="ts">
import { computed } from 'vue';
import { ChevronLeft, ChevronRight } from '@lucide/vue';
import { useEditor } from '../context';
import { findKeyframeIndex } from '../../../core/keyframes';
import type { AnimatableProp, VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase; prop: AnimatableProp }>();
const editor = useEditor();

const frames = computed(() => props.clip.keyframes[props.prop] ?? []);
const local = computed(() => editor.slowTime.value - props.clip.start);
const onKey = computed(() => findKeyframeIndex(frames.value, local.value) >= 0);
const animated = computed(() => frames.value.length > 0);
const prev = computed(() => [...frames.value].reverse().find((k) => k.time < local.value - 1));
const next = computed(() => frames.value.find((k) => k.time > local.value + 1));

const title = computed(() =>
  onKey.value ? 'Remove keyframe' : animated.value ? 'Add keyframe at playhead' : 'Animate: add first keyframe at playhead',
);
</script>

<template>
  <div class="kf">
    <button v-if="animated" class="nav" :disabled="!prev" title="Previous keyframe" @click="prev && editor.seek(clip.start + prev.time)">
      <ChevronLeft :size="12" />
    </button>
    <button
      class="diamond"
      :class="{ on: onKey, animated }"
      :title="title"
      :data-testid="`kf-${prop}`"
      @click="editor.toggleKeyframe(clip.id, prop)"
    >
      <svg viewBox="0 0 10 10" width="11" height="11"><path d="M5 0.8 9.2 5 5 9.2 0.8 5Z" /></svg>
    </button>
    <button v-if="animated" class="nav" :disabled="!next" title="Next keyframe" @click="next && editor.seek(clip.start + next.time)">
      <ChevronRight :size="12" />
    </button>
  </div>
</template>

<style scoped>
.kf {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  width: 54px;
}
button {
  display: grid;
  place-items: center;
  border: none;
  background: transparent;
  color: var(--text-2);
  padding: 0;
  height: 22px;
}
.nav {
  width: 14px;
}
.nav:disabled {
  opacity: 0.25;
}
.diamond {
  width: 22px;
  border-radius: 4px;
}
.diamond path {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.2;
}
.diamond:hover {
  color: var(--text-0);
  background: var(--bg-3);
}
.diamond.animated {
  color: var(--keyframe);
}
.diamond.on path {
  fill: var(--keyframe);
  stroke: var(--keyframe);
}
</style>
