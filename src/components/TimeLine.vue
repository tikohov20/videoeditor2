<script setup lang="ts">
import Ruler from "./Ruler.vue";
import MediaTracks from "./MediaTracks/MediaTracks.vue";
import Indicator from "./Indicator.vue";
import { computed } from "vue";
import { TrackItems } from "../types.ts";
import { useCanvasItemsStore } from "../store/canvasItemsStore.ts";
import { useTimeStore } from "../store/timeStore.ts";
import { useCanvasUtilsStore } from "../store/canvas/canvasUtilsStore.ts";

interface Props {
  tracks: TrackItems,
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
</script>

<template>
  <div class="timeline">
    <Ruler />
    <Indicator v-model="indicatorOffset" />
    <MediaTracks
        :canvasItems="state.canvasItems"
        :tracks="tracks"
        @resizeTrackItem="(id, edge, deltaMs) => canvasUtilsStore.resizeTrackItem(id, edge, deltaMs)"
        @moveTrackItem="(id, startMs) => canvasUtilsStore.moveTrackItem(id, startMs)"
    />
  </div>
</template>

<style lang="scss" scoped>
.timeline {
  height: 100%;
  font-size: .625rem;
  overflow-x: auto;
  width: 100%;
  background: #242424;
  position: relative;
  @include user-select-none;
  @include hide-scrollbar;
}
</style>
