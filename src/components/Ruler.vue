<script setup lang="ts">
import {computed, ref} from "vue";
import Markings from "./Markings.vue";
import { useTimeStore } from "@/store/timeStore.ts";

let duration = ref(30e3);

const markingsEnd = computed(() => {
  return duration.value * 1e-3;
});

const timeStore = useTimeStore();

function handleClick(e: MouseEvent) {
  timeStore.setTimeStampByPixels(e.offsetX)
}


</script>

<template>
  <div @click="handleClick" class="ruler">
    <Markings :end="markingsEnd" />
  </div>
</template>

<style lang="scss" scoped>
.ruler {
  height: 2rem;
  display: inline-flex;
  :deep {
    .markers {
      pointer-events: none;
    }
  }
  //pointer-events: none;
}
</style>