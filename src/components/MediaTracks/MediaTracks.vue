<script setup lang="ts">
import MediaTrack from "./MediaTrack.vue";
import { CanvasItem, CanvasItemId, CanvasItems, Track, Tracks } from "../../types.ts";
import { useTimeStore } from "@/store/timeStore.ts";
import { storeToRefs } from "pinia";
import { computed, ref } from "vue";
import { useLayoutStore } from "@/store/layout/layoutStore.ts";
import { createTimelineZoom, timeToPixels } from "@/lib/timeline";
import { useTrackStore } from "@/store/trackStore.ts";
import { frameToTimeMs } from "@/lib/time";

interface Props {
  tracks: Tracks,
  canvasItems: CanvasItems
}
const props               = defineProps<Props>();
const emit                = defineEmits(['moveTrackItem', 'resizeTrackItem', 'selectTrackItem']);
const timeStore           = useTimeStore();
const layoutStore         = useLayoutStore();
const trackStore          = useTrackStore();
const { timelineScaling } = storeToRefs(timeStore);
const scaling = computed(() => timelineScaling.value ?? 1);
const timelineZoom = computed(() => {
  return createTimelineZoom(scaling.value * 100);
});

interface TrackMovePreview {
  itemId: CanvasItemId;
  trackId: string;
  styles: Record<string, string>;
}

const trackMovePreview = ref<TrackMovePreview | null>(null);

const canvasItemById = computed(() => {
  return new Map(props.canvasItems.map((canvasItem) => [canvasItem.id, canvasItem]));
});

function getTrackCanvasItems(track: Track): CanvasItem[] {
  return track.itemIds
      .map(itemId => canvasItemById.value.get(itemId))
      .filter((canvasItem): canvasItem is CanvasItem => !!canvasItem);
}

function getTrackHeight(track: Track) {
  return layoutStore.getLayerTrackHeight(track.id);
}

function getTrackIdForCanvasItem(itemId: CanvasItemId) {
  return props.tracks.find(track => track.itemIds.includes(itemId))?.id;
}

function getMinimumFrameDurationMs() {
  return frameToTimeMs(1, timeStore.fps);
}

function snapDurationToFrame(durationMs: number) {
  return Math.max(getMinimumFrameDurationMs(), timeStore.snapTimeDelta(durationMs));
}

function previewMoveTrackItem(itemId: CanvasItemId, startMs: number, targetTrackId?: string) {
  const canvasItem = canvasItemById.value.get(itemId);
  const trackId = targetTrackId ?? getTrackIdForCanvasItem(itemId);

  if (!canvasItem || !trackId) {
    trackMovePreview.value = null;
    return;
  }

  const desiredTiming = {
    startMs: timeStore.snapTimeStamp(startMs),
    durationMs: snapDurationToFrame(canvasItem.duration),
  };
  const timing = trackStore.tracks.has(trackId)
      ? trackStore.resolveMoveTiming(
          trackId,
          itemId,
          desiredTiming,
          props.canvasItems,
          { startMs: canvasItem.start, durationMs: canvasItem.duration },
      )
      : desiredTiming;

  if (trackStore.tracks.has(trackId) && !trackStore.canPlaceItem(trackId, itemId, timing, props.canvasItems)) {
    trackMovePreview.value = null;
    return;
  }

  trackMovePreview.value = {
    itemId,
    trackId,
    styles: {
      width: `${timeToPixels(timing.durationMs, timelineZoom.value)}px`,
      transform: `translateX(${timeToPixels(timing.startMs, timelineZoom.value)}px)`,
    },
  };
}

function clearTrackItemMovePreview() {
  trackMovePreview.value = null;
}

function selectTrackItem(itemId: CanvasItemId) {
  emit('selectTrackItem', itemId);
}
</script>

<template>
  <div class="media-tracks">
    <div
      v-for="track in tracks"
      :key="track.id"
      class="media-track"
      :data-track-id="track.id"
      :style="{ height: `${getTrackHeight(track)}px` }"
    >
      <MediaTrack
          v-for="canvasItem in getTrackCanvasItems(track)"
          :class="{active: canvasItem.isActive}"
          :scaling="scaling"
          :key="canvasItem.preview.id"
          :canvasItem="canvasItem"
          @moveTrackItem="(id, startMs, targetTrackId) => emit('moveTrackItem', id, startMs, targetTrackId)"
          @previewMoveTrackItem="previewMoveTrackItem"
          @clearTrackItemMovePreview="clearTrackItemMovePreview"
          @resizeTrackItem="(id, edge, deltaMs) => emit('resizeTrackItem', id, edge, deltaMs)"
          @selectTrackItem="selectTrackItem"
      />
      <div
          v-if="trackMovePreview?.trackId === track.id"
          :style="trackMovePreview.styles"
          class="media-track-placement-preview media-track-placement-preview--move"
      ></div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.media-track {
  min-height: $timelineLayerHeight;
  position: relative;
}

.media-track-placement-preview {
  @include timeline-placement-preview;
}

.media-track-placement-preview--move {
  height: $timelineLayerHeight;
  left: 0;
  opacity: 0.95;
  position: absolute;
  top: 0;
  z-index: 2;
}

.active {
  :deep(.media-track-item) {
    border: 2px solid #266dcd !important;
  }
}
</style>
