<script setup lang="ts">

import { computed } from "vue";
import { createTimelineZoom, timeToPixels } from "@/core/timeline";
import { KeyFrame } from "@/lib/shared/types.ts";
import { useTimeStore } from "@/store/timeStore.ts";

interface Props {
  keyFrame: KeyFrame,
  time: number
}
const timeStore = useTimeStore();

const timelineZoom = computed(() => {
  return createTimelineZoom(timeStore.timelineScaling * 100);
});

const keyframeStyles = (time: number) => {
  return {
    transform: `translate(calc(${timeToPixels(time, timelineZoom.value)}px - 50%), -50%)`
  }
}

const { keyFrame, time } = defineProps<Props>();
const emit = defineEmits(['click'])

</script>

<template>
  <a @click="emit('click', { keyFrame, time })" class="keyframe" :style="keyframeStyles(time)">
  </a>
</template>

<style lang="scss" scoped>
.keyframe {
  background: #266dcd;
  display: block;
  cursor: pointer;
  position: absolute;
  pointer-events: all;
  width: 10px;
  height: 10px;
  top: calc($timelineLayerHeight / 2);
}
</style>
