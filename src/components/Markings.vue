<script setup lang="ts">
import { computed } from "vue";
import { useTimeStore } from "@/store/timeStore.ts";
import { storeToRefs } from "pinia";
import { createRulerTicks, timeToPixels } from "@/lib/timeline";

const props = defineProps<{
  durationMs: number;
}>();

const timeStore = useTimeStore();
const { fps, timelineZoom } = storeToRefs(timeStore);

const markersStyle = computed(() => {
  return {
    width: `${timeToPixels(props.durationMs, timelineZoom.value)}px`
  };
});

const markers = computed(() => {
  return createRulerTicks({
    durationMs: props.durationMs,
    fps: fps.value,
    zoom: timelineZoom.value,
  }).map((marker) => ({
    ...marker,
    style: {
      left: `${marker.leftPx}px`
    }
  }));
});
</script>

<template>
  <div :style="markersStyle" class="markers">
    <span
      v-for="marker in markers"
      :key="marker.id"
      :style="marker.style"
      class="marker"
      :class="{ major: marker.major }"
    >
      <span v-if="marker.label" class="marker-label">
        {{ marker.label }}
      </span>
    </span>
  </div>
</template>

<style lang="scss" scoped>
.markers {
  min-width: 100%;
  height: 100%;
  position: relative;
  flex-shrink: 0;

  .marker {
    background: rgba(255, 255, 255, 0.42);
    bottom: 0;
    display: block;
    height: 6px;
    position: absolute;
    width: 1px;

    &.major {
      background: rgba(255, 255, 255, 0.72);
      height: 14px;
    }
  }

  .marker-label {
    color: rgba(255, 255, 255, 0.86);
    display: block;
    font-size: 10px;
    left: 0;
    line-height: 1;
    position: absolute;
    top: -16px;
    transform: translateX(-50%);
    white-space: nowrap;
  }
}
</style>
