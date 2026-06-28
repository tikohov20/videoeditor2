<script setup lang="ts">
import MediaTrack from "./MediaTrack.vue";
import { CanvasItems, TrackItems } from "../../types.ts";
import { useTimeStore } from "@/store/timeStore.ts";
import { storeToRefs } from "pinia";
import { computed } from "vue";

interface Props {
  tracks: TrackItems,
  canvasItems: CanvasItems
}
const { canvasItems }     = defineProps<Props>();
const emit                = defineEmits(['moveTrackItem', 'resizeTrackItem']);
const timeStore           = useTimeStore();
const { timelineScaling } = storeToRefs(timeStore);
const scaling = computed(() => timelineScaling.value ?? 1);
</script>

<template>
  <div class="media-tracks">
    <MediaTrack
        :class="{active: canvasItem.isActive}"
        :scaling="scaling"
        v-for="canvasItem in canvasItems"
        :key="canvasItem.preview.id"
        :track="canvasItem.preview"
        :canvasItem="canvasItem"
        @moveTrackItem="(id, startMs) => emit('moveTrackItem', id, startMs)"
        @resizeTrackItem="(id, edge, deltaMs) => emit('resizeTrackItem', id, edge, deltaMs)"
    />
  </div>
</template>

<style lang="scss" scoped>
.active {
  :deep(.media-track-item) {
    border: 2px solid #266dcd !important;
  }
}
</style>
