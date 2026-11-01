<script setup lang="ts">
import { storeToRefs } from "pinia";

import TimeLine from "../../components/TimeLine.vue";
import { useTrackStore } from "@/store/trackStore.ts";

const trackStore = useTrackStore();
const { trackList } = storeToRefs(trackStore);
</script>

<template>
  <div class="timeline-container">
    <TimeLine :tracks="trackList"/>
  </div>
</template>

<style lang="scss" scoped>

.timeline-container {
  overflow: hidden;
}
</style>
