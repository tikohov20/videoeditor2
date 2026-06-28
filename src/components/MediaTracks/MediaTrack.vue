<script setup lang="ts">
import { computed, Ref, ref, toRefs } from "vue";
import { storeToRefs } from "pinia";

import { useLayoutStore } from "@/store/layout/layoutStore.ts";
import { useTimeStore } from "@/store/timeStore.ts";
import { createTimelineZoom, pixelsToTime, timeToPixels } from "@/lib/timeline";

import { CanvasItem, TrackItem } from "@/types.ts";
import { ResizeDirection } from "./MediaTracksTypes.ts";

import Draggable from "../Draggable.vue";
import Keyframes from "@/components/MediaTracks/Keyframes/Keyframes.vue";

interface Props {
  track: TrackItem,
  canvasItem: CanvasItem,
  scaling: number
}

const props = defineProps<Props>();
const { track, canvasItem, scaling } = toRefs(props);

const emit = defineEmits(['moveTrackItem', 'resizeTrackItem']);

const layoutStore = useLayoutStore();
const timeStore = useTimeStore();
const { timeStamp } = storeToRefs(timeStore);

const offset = ref(0);

const timelineZoom = computed(() => {
  return createTimelineZoom(scaling.value * 100);
});

const leftPixels = computed(() => {
  return timeToPixels(canvasItem.value.start, timelineZoom.value);
});

const left = computed(() => {
  return leftPixels.value;
});

const width = computed(() => {
  return timeToPixels(canvasItem.value.duration, timelineZoom.value);
});

const resizing = ref(false) as Ref <ResizeDirection|boolean>

const mediaTrackItemStyles = computed(() => {
  return {
    width: `${width.value}px`,
    transform: `translateX(${left.value}px)`,
    backgroundImage: `url(${track.value.src})`,
    backgroundSize: `${track.value.size}px`,
  }
});

const skalatoneStyles = computed(() => {
  return {
    left: resizing.value === ResizeDirection.Left ? `${offset.value}px` : 0,
    right: resizing.value === ResizeDirection.Right ? `${-offset.value}px` : 0,
  }
});

const height = computed(() => {
  return layoutStore.getLayerTrackHeight(track.value.renderItemId)
});

function handleDrag(e: number) {
  const startPixels = Math.max(0, leftPixels.value + e);
  emit('moveTrackItem', track.value.renderItemId, pixelsToTime(startPixels, timelineZoom.value));
}

function resize(e: number) {
  switch (resizing.value) {
    case ResizeDirection.Left:
      emit('resizeTrackItem', track.value.renderItemId, 'start', pixelsToTime(e, timelineZoom.value));
      break;
    case ResizeDirection.Right:
      emit('resizeTrackItem', track.value.renderItemId, 'end', pixelsToTime(e, timelineZoom.value));
  }
}

function handleKeyframeClick(time: number) {
  timeStore.setTimeStamp(time);
}
</script>

<template>
  <div class="media-track" :style="{height: `${height}px`}">
    <Keyframes @update:time="handleKeyframeClick" :key-frames="canvasItem.keyframes" class="keyframes" />

    <Draggable
        :with-skalatone="true"
        :style="mediaTrackItemStyles"
        @drag="handleDrag"
        cursor="move"
        default-cursor="pointer"
        class="media-track-item"
    >
      <Draggable
          v-model:offset="offset"
          :with-skalatone="true"
          :cursor-on-drag="false"
          @drag="resize"
          @drag-start="resizing = ResizeDirection.Left"
          @drag-end="resizing = false"
          cursor="w-resize"
          class="media-track-item-resize-left"
          skalatone-border="none"
      />

      <Draggable
          v-model:offset="offset"
          :with-skalatone="true"
          :cursor-on-drag="false"
          @drag="resize"
          @drag-start="resizing = ResizeDirection.Right"
          @drag-end="resizing = false"
          cursor="e-resize"
          class="media-track-item-resize-right"
          skalatone-border="none"
      />
      <div :style="skalatoneStyles" v-if="resizing" class="media-track-item-resize-skalatone"></div>
    </Draggable>
  </div>
</template>

<style lang="scss" scoped>
.media-track-item {
  border: 2px solid transparent;
  height: $timelineLayerHeight;
  background-color: #1a1a1a;
  position: relative;
  background-size: contain;
  background-repeat: repeat-x;
  &.resizing {
    border: 1px solid #266dcd;
    border-left: none;
  }
}
.media-track {
  position: relative;
}
.media-track-item-resize-right {
  position: absolute;
  width: 8px;
  top: 0;
  bottom: 0;
  right: 0;
}
.media-track-item-resize-left {
  position: absolute;
  width: 8px;
  top: 0;
  bottom: 0;
  left: 0;
}

.media-track-item-resize-skalatone {
  position: absolute;
  left: 0;
  right: 0;
  height: 100%;
  border: 1px solid #266dcd;
  top: 0;
}
</style>
