<script setup lang="ts">
import { CanvasItem } from "@/types.ts";
import { useCanvasItemsStore } from "@/store/canvasItemsStore.ts";
import AccordionWrapper from "@/views/Tracks/Actions/Accordion/AccordionWrapper.vue";

interface Props {
  track: CanvasItem
}

const { removeCanvasItem, hideCanvasItem, updateCanvasItemName } = useCanvasItemsStore();

const { track } = defineProps<Props>();

function handleSave(e: FocusEvent, track: CanvasItem) {
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;

  updateCanvasItemName(track.id, target.innerText);
}

</script>

<template>
  <div class="track">
    <AccordionWrapper
        @delete-track="() => removeCanvasItem(track.id)"
        :visible="!!track.isHidden"
        @update:visible="() => hideCanvasItem(track.id)"
        icon-left
        :track="track"
    >
      <span contenteditable spellcheck="false" @keydown.enter="(e) => e.preventDefault()" @blur="e => handleSave(e, track)">
        {{ track.name }}
      </span>
    </AccordionWrapper>
  </div>
</template>

<style lang="scss" scoped>
.track {
  min-height: $timelineLayerHeight;
  display: flex;
  .accordion {
    margin: auto 0;
    width: 100%;
  }
}
</style>
