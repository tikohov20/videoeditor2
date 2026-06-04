<script setup lang="ts">
import { CanvasItems } from "@/types.ts";
import { ref, toRefs, watch } from "vue";
import { ResizeObserverEntry, useResizeObserver } from "@vueuse/core";
import { useLayoutStore } from "@/store/layout/layoutStore.ts";
import { number } from "mathjs";
import Action from "@/views/Tracks/Actions/Action.vue";

const layoutStore = useLayoutStore();

interface Props {
  tracks: CanvasItems,
}

const props = defineProps<Props>();
const { tracks } = toRefs(props);

const tracksElement = ref<any[] | null>(null);

let observers: Array<any> = [];

watch(tracks, () => {
  observers.forEach(observer => {
    observer.stop();
  });
  // why is this?
  tracksElement.value?.forEach((element) => {
    observers[element.attributes['data-track-id'].value] = useResizeObserver(element, (entries: ReadonlyArray<ResizeObserverEntry>) => {
      const entry = entries[0];
      // @ts-ignore
      layoutStore.setLayerTrackHeight(number(entry.target.attributes['data-track-id'].value), entry.contentRect.height)
    });
  });
}, {
  deep: true
})
</script>

<template>
  <div class="tracks">
    <div ref="tracksElement" v-for="track in tracks" :key="track.id" :data-track-id="track.id">
      <Action :track="track" :id="track.id" />
    </div>
  </div>
</template>

<style lang="scss" scoped>
.tracks {
  :deep(.track) {
    &:not(:last-child) {
      border-bottom: 1px solid #1a1a1a;
    }
    &:nth-child(1) {
      flex-grow: 1;
      width: 100%;
    }

    > div {
      text-align: right;
    }
  }
}
</style>
