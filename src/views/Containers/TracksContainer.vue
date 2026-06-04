<script setup lang="ts">
import { storeToRefs } from "pinia";

import { useCanvasItemsStore } from "@/store/canvasItemsStore.ts";
import { watch, computed } from 'vue';
import Actions from "@/views/Tracks/Actions/Actions.vue";
import {use_track_store} from "@/store/track_store.ts";

const canvasItemsStore = useCanvasItemsStore();
const tracks_store = use_track_store();
const { canvasItems } = storeToRefs(canvasItemsStore);
const { tracks } = storeToRefs(tracks_store);
const _tracks = computed(() => Array.from(tracks.value.values()));
watch(_tracks, () => {
  console.log(_tracks.value);
})
</script>

<template>
  <div class="tracks-container">
    <div class="layer-hat">
    </div>
    <Actions :tracks="canvasItems" />
  </div>
</template>

<style lang="scss" scoped>
.tracks-container {
  @include user-select-none;
  .layer-hat {
    height: 32px;
    //opacity: .2;
    background: #202020;
  }
}
</style>
