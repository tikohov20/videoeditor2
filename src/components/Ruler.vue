<script setup lang="ts">
import { ref } from "vue";
import Markings from "./Markings.vue";
import { useTimeStore } from "@/store/timeStore.ts";

const durationMs = ref(30e3);

const timeStore = useTimeStore();

function handleClick(e: MouseEvent) {
  timeStore.setTimeStampByPixels(e.offsetX);
}


</script>

<template>
  <div @click="handleClick" class="ruler">
    <Markings :duration-ms="durationMs" />
  </div>
</template>

<style lang="scss" scoped>
.ruler {
  height: 32px;
  display: inline-flex;
  :deep(.markers) {
    pointer-events: none;
  }

  //pointer-events: none;
}
</style>
