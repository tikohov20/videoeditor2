<script setup lang="ts">
import { computed } from "vue";
import { Track } from "@/types.ts";
import { useCanvasItemsStore } from "@/store/canvasItemsStore.ts";
import { useTrackStore } from "@/store/trackStore.ts";
import AccordionWrapper from "@/views/Tracks/Actions/Accordion/AccordionWrapper.vue";

interface Props {
  track: Track
}

const canvasItemsStore = useCanvasItemsStore();
const trackStore = useTrackStore();
const props = defineProps<Props>();

const trackHidden = computed(() => {
  return props.track.itemIds.length > 0 &&
      props.track.itemIds.every(itemId => canvasItemsStore.canvasItem(itemId)?.isHidden);
});

function handleSave(e: FocusEvent) {
  const target = e.target;
  if (!(target instanceof HTMLElement)) return;

  trackStore.updateTrackName(props.track.id, target.innerText);
}

function handleDeleteTrack() {
  props.track.itemIds.forEach(itemId => {
    canvasItemsStore.removeCanvasItem(itemId);
  });
  trackStore.removeTrack(props.track.id);
}

function handleToggleTrackVisibility() {
  const nextHiddenValue = !trackHidden.value;
  props.track.itemIds.forEach(itemId => {
    const item = canvasItemsStore.canvasItem(itemId);
    if (item && !!item.isHidden !== nextHiddenValue) {
      canvasItemsStore.hideCanvasItem(itemId);
    }
  });
}

</script>

<template>
  <div class="track">
    <AccordionWrapper
        @delete-track="handleDeleteTrack"
        :visible="trackHidden"
        @update:visible="handleToggleTrackVisibility"
        icon-left
        :track="props.track"
    >
      <span contenteditable spellcheck="false" @keydown="(e) => e.stopPropagation()" @keydown.enter="(e) => e.preventDefault()" @blur="handleSave">
        {{ props.track.name }}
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
