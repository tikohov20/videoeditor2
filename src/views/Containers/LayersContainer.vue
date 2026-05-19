<script setup lang="ts">
import { storeToRefs } from "pinia";

import { useCanvasItemsStore } from "../../store/canvasItemsStore.ts";
import Actions from "@/views/Layers/Actions/Actions.vue";

const canvasItemsStore = useCanvasItemsStore();
const { canvasItems } = storeToRefs(canvasItemsStore);

</script>

<template>
  <div class="layers-container">
    <div class="layer-hat">
    </div>
    <Actions :layers="canvasItems" />
  </div>
</template>

<style lang="scss" scoped>
.layers-container {
  @include user-select-none;
  .layer-hat {
    height: 32px;
    //opacity: .2;
    background: #202020;
  }
}
</style>
