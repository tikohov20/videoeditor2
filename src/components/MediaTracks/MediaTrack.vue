<script setup lang="ts">
import { computed, Ref, ref, toRefs } from "vue";

import { useTimeStore } from "@/store/timeStore.ts";
import { createTimelineZoom, pixelsToTime, timeToPixels } from "@/lib/timeline";
import { frameToTimeMs } from "@/lib/time";

import { CanvasItem } from "@/types.ts";
import { ResizeDirection } from "./MediaTracksTypes.ts";

import Draggable from "../Draggable.vue";
import Keyframes from "@/components/MediaTracks/Keyframes/Keyframes.vue";

interface Props {
  canvasItem: CanvasItem,
  scaling: number
}

const props = defineProps<Props>();
const { canvasItem, scaling } = toRefs(props);

const emit = defineEmits(['moveTrackItem', 'previewMoveTrackItem', 'clearTrackItemMovePreview', 'resizeTrackItem', 'selectTrackItem']);

const timeStore = useTimeStore();

const offset = ref(0);

interface DragEndPayload {
  event: MouseEvent;
  offset: number;
}

const timelineZoom = computed(() => {
  return createTimelineZoom(scaling.value * 100);
});

function getMinimumFrameDurationMs() {
  return frameToTimeMs(1, timeStore.fps);
}

function snapDurationToFrame(durationMs: number) {
  return Math.max(getMinimumFrameDurationMs(), timeStore.snapTimeDelta(durationMs));
}

function snapPixelsToFrameDelta(pixels: number) {
  return timeToPixels(
      timeStore.snapTimeDelta(pixelsToTime(pixels, timelineZoom.value)),
      timelineZoom.value,
  );
}

const startMs = computed(() => {
  return timeStore.snapTimeStamp(canvasItem.value.start);
});

const durationMs = computed(() => {
  return snapDurationToFrame(canvasItem.value.duration);
});

const leftPixels = computed(() => {
  return timeToPixels(startMs.value, timelineZoom.value);
});

const left = computed(() => {
  return leftPixels.value;
});

const width = computed(() => {
  return timeToPixels(durationMs.value, timelineZoom.value);
});

const resizing = ref(false) as Ref <ResizeDirection|boolean>

const mediaTrackItemStyles = computed(() => {
  return {
    width: `${width.value}px`,
    transform: `translateX(${left.value}px)`,
    backgroundImage: `url(${canvasItem.value.preview.src})`,
    backgroundSize: `${canvasItem.value.preview.size}px`,
  }
});

const resizePreviewStyles = computed(() => {
  const previewOffset = snapPixelsToFrameDelta(offset.value);

  return {
    left: resizing.value === ResizeDirection.Left ? `${previewOffset}px` : 0,
    right: resizing.value === ResizeDirection.Right ? `${-previewOffset}px` : 0,
  }
});

function getDropTrackId(event?: MouseEvent) {
  if (!event || typeof document.elementFromPoint !== "function") return undefined;

  const dropElement = document.elementFromPoint(event.clientX, event.clientY);
  return (dropElement?.closest("[data-track-id]") as HTMLElement | null)?.dataset.trackId;
}

function getMoveStartMs(dragOffset = 0) {
  const startPixels = Math.max(0, leftPixels.value + dragOffset);
  return timeStore.snapTimeStamp(pixelsToTime(startPixels, timelineZoom.value));
}

function selectTrackItem() {
  emit('selectTrackItem', canvasItem.value.id);
}

function handleClipDragStart() {
  selectTrackItem();
  emit('previewMoveTrackItem', canvasItem.value.id, startMs.value);
}

function handleClipDragMove(payload?: DragEndPayload) {
  emit(
      'previewMoveTrackItem',
      canvasItem.value.id,
      getMoveStartMs(payload?.offset),
      getDropTrackId(payload?.event),
  );
}

function handleClipDragEnd(payload?: DragEndPayload) {
  emit(
      'moveTrackItem',
      canvasItem.value.id,
      getMoveStartMs(payload?.offset),
      getDropTrackId(payload?.event),
  );
  emit('clearTrackItemMovePreview');
}

function resize(e: number) {
  const deltaMs = timeStore.snapTimeDelta(pixelsToTime(e, timelineZoom.value));

  switch (resizing.value) {
    case ResizeDirection.Left:
      emit('resizeTrackItem', canvasItem.value.id, 'start', deltaMs);
      break;
    case ResizeDirection.Right:
      emit('resizeTrackItem', canvasItem.value.id, 'end', deltaMs);
  }
}

function handleResizeDragStart(direction: ResizeDirection) {
  selectTrackItem();
  resizing.value = direction;
}

function handleKeyframeClick(time: number) {
  timeStore.setTimeStamp(time);
}
</script>

<template>
  <div class="media-track-clip" @click.stop="selectTrackItem">
    <Keyframes @update:time="handleKeyframeClick" :key-frames="canvasItem.keyframes" class="keyframes" />

    <Draggable
        :with-skalatone="true"
        :style="mediaTrackItemStyles"
        @drag-start="handleClipDragStart"
        @drag-move="handleClipDragMove"
        @drag-end="handleClipDragEnd"
        cursor="move"
        default-cursor="pointer"
        class="media-track-item"
        skalatone-border="none"
    >
      <template #skalatone></template>

      <Draggable
          v-model:offset="offset"
          :with-skalatone="true"
          :cursor-on-drag="false"
          @drag="resize"
          @drag-start="handleResizeDragStart(ResizeDirection.Left)"
          @drag-end="resizing = false"
          cursor="w-resize"
          class="media-track-item-resize-left"
          skalatone-border="none"
      >
        <template #skalatone></template>
      </Draggable>

      <Draggable
          v-model:offset="offset"
          :with-skalatone="true"
          :cursor-on-drag="false"
          @drag="resize"
          @drag-start="handleResizeDragStart(ResizeDirection.Right)"
          @drag-end="resizing = false"
          cursor="e-resize"
          class="media-track-item-resize-right"
          skalatone-border="none"
      >
        <template #skalatone></template>
      </Draggable>
      <div
          :style="resizePreviewStyles"
          v-if="resizing"
          class="media-track-placement-preview media-track-placement-preview--resize"
      ></div>
    </Draggable>
  </div>
</template>

<style lang="scss" scoped>
.media-track-clip {
  inset: 0;
  pointer-events: none;
  position: absolute;
}

.media-track-item {
  border: 2px solid transparent;
  box-sizing: border-box;
  height: $timelineLayerHeight;
  background-color: #1a1a1a;
  position: relative;
  background-size: contain;
  background-repeat: repeat-x;
  pointer-events: auto;
  &.resizing {
    border: 2px solid $blue;
    border-left: none;
  }
}

:deep(.keyframe) {
  pointer-events: auto;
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

.media-track-placement-preview {
  @include timeline-placement-preview;
}

.media-track-placement-preview--resize {
  position: absolute;
  left: 0;
  right: 0;
  height: 100%;
  top: 0;
  z-index: 2;
}
</style>
