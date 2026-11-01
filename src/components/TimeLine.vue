<script setup lang="ts">
import Ruler from "./Ruler.vue";
import MediaTracks from "./MediaTracks/MediaTracks.vue";
import Indicator from "./Indicator.vue";
import { computed } from "vue";
import { Tracks } from "../types.ts";
import { useCanvasItemsStore } from "../store/canvasItemsStore.ts";
import { useTimeStore } from "../store/timeStore.ts";
import { useCanvasUtilsStore } from "../store/canvas/canvasUtilsStore.ts";

interface Props {
  tracks: Tracks,
}

const state = useCanvasItemsStore();
const canvasUtilsStore = useCanvasUtilsStore();
const timeStore = useTimeStore();
const { tracks } = defineProps<Props>();

const indicatorOffset = computed({
  get() {
    return timeStore.timeStampToPixels;
  },
  set(value) {
    timeStore.setTimeStampByPixels(value);
  }
});

function handleTimelineClick(event: MouseEvent) {
  const target = event.target;

  if (target instanceof Element && target.closest(".media-track-clip")) {
    return;
  }

  canvasUtilsStore.clearActiveCanvasItem();
}
</script>

<template>
  <div class="timeline" @click="handleTimelineClick">
    <Ruler />
    <Indicator v-model="indicatorOffset" />
    <MediaTracks
        :canvasItems="state.canvasItems"
        :tracks="tracks"
        @resizeTrackItem="(id, edge, deltaMs) => canvasUtilsStore.resizeTrackItem(id, edge, deltaMs)"
        @moveTrackItem="(id, startMs, targetTrackId) => canvasUtilsStore.moveTrackItem(id, startMs, targetTrackId)"
        @selectTrackItem="(id) => canvasUtilsStore.setActiveCanvasItem(id)"
    />
  </div>
</template>

<style lang="scss" scoped>
.timeline {
  height: 100%;
  font-size: 10px;
  overflow-x: auto;
  width: 100%;
  background: #242424;
  position: relative;
  @include user-select-none;
  @include hide-scrollbar;
}
</style>
