<script setup lang="ts">
import { storeToRefs } from "pinia";

import { useTrackStore } from "@/store/trackStore.ts";
import Actions from "@/views/Tracks/Actions/Actions.vue";

const trackStore = useTrackStore();
const { trackList } = storeToRefs(trackStore);
</script>

<template>
  <div class="tracks-container">
    <div class="layer-hat">
    </div>
    <Actions :tracks="trackList" />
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
