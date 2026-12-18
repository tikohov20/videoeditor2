<script setup lang="ts">
import { computed } from 'vue';
import { ChevronLeft, ChevronRight } from '@lucide/vue';
import { useEditor } from '../context';
import { findKeyframeIndex, groupKeyframeTimes } from '../../../core/keyframes';
import type { KeyframeProp, VisualClipBase } from '../../../core/types';

/**
 * A keyframe diamond. With `prop` it keys one value; with `group` it keys all of them at once (a section's
 * title row). `nav` adds arrows to jump to the previous and next keyframe.
 */
const props = defineProps<{
  clip: VisualClipBase;
  prop?: KeyframeProp;
  group?: readonly KeyframeProp[];
  /** What the group is, for the tooltip, e.g. "position, size, scale, rotation and opacity". */
  what?: string;
  nav?: boolean;
  testid?: string;
}>();
const editor = useEditor();

const keys = computed(() => props.group ?? (props.prop ? [props.prop] : []));
const local = computed(() => editor.slowTime.value - props.clip.start);
const keyedHere = computed(() => keys.value.filter((k) => findKeyframeIndex(props.clip.keyframes[k], local.value) >= 0).length);
const onKey = computed(() => keys.value.length > 0 && keyedHere.value === keys.value.length);
const partly = computed(() => keyedHere.value > 0 && !onKey.value);
const times = computed(() => groupKeyframeTimes(props.clip.keyframes, keys.value));
const animated = computed(() => times.value.length > 0);
const prev = computed(() => [...times.value].reverse().find((t) => t < local.value - 1));
const next = computed(() => times.value.find((t) => t > local.value + 1));

const title = computed(() => {
  if (props.group) {
    return onKey.value ? `Remove the keyframes here (${props.what ?? 'all values'})` : `Keyframe ${props.what ?? 'all values'} at the playhead`;
  }
  return onKey.value ? 'Remove keyframe' : animated.value ? 'Add keyframe at playhead' : 'Animate: add first keyframe at playhead';
});

function toggle() {
  if (props.group) editor.toggleKeyframes(props.clip.id, props.group);
  else if (props.prop) editor.toggleKeyframe(props.clip.id, props.prop);
}
</script>

<template>
  <div class="kf" :class="{ group: !!group }">
    <button v-if="nav && animated" type="button" class="nav" :disabled="prev == null" title="Previous keyframe" :data-testid="testid ? `${testid}-prev` : undefined" @click="prev != null && editor.seek(clip.start + prev)">
      <ChevronLeft :size="12" />
    </button>
    <button
      type="button"
      class="diamond"
      :class="{ on: onKey, partly, animated }"
      :title="title"
      :aria-label="title"
      :aria-pressed="onKey"
      :data-testid="testid ?? `kf-${prop}`"
      @click="toggle"
    >
      <svg viewBox="0 0 10 10" :width="group ? 12 : 10" :height="group ? 12 : 10"><path d="M5 0.8 9.2 5 5 9.2 0.8 5Z" /></svg>
    </button>
    <button v-if="nav && animated" type="button" class="nav" :disabled="next == null" title="Next keyframe" :data-testid="testid ? `${testid}-next` : undefined" @click="next != null && editor.seek(clip.start + next)">
      <ChevronRight :size="12" />
    </button>
  </div>
</template>

<style scoped>
.kf {
  display: flex;
  align-items: center;
  flex: none;
}
button {
  display: grid;
  place-items: center;
  border: none;
  background: transparent;
  color: var(--text-2);
  padding: 0;
  height: 24px;
}
.nav {
  width: 16px;
  border-radius: 4px;
}
.nav:hover:not(:disabled) {
  color: var(--text-0);
  background: var(--bg-3);
}
.nav:disabled {
  opacity: 0.25;
}
.diamond {
  width: 20px;
  border-radius: 4px;
}
.group .diamond {
  width: 24px;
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
.diamond.partly path {
  fill: color-mix(in srgb, var(--keyframe) 35%, transparent);
}
.diamond.on path {
  fill: var(--keyframe);
  stroke: var(--keyframe);
}
</style>
