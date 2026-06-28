<script setup lang="ts">
import { CanvasItems } from "@/types.ts";
import { nextTick, onBeforeUnmount, onMounted, ref, toRefs, watch } from "vue";
import { useLayoutStore } from "@/store/layout/layoutStore.ts";
import { number } from "mathjs";
import Action from "@/views/Tracks/Actions/Action.vue";

const layoutStore = useLayoutStore();

interface Props {
  tracks: CanvasItems,
}

const props = defineProps<Props>();
const { tracks } = toRefs(props);

const tracksElement = ref<HTMLElement[] | null>(null);

const observers = new Map<number, ResizeObserver>();

function stopObservers() {
  observers.forEach(observer => {
    observer.disconnect();
  });
  observers.clear();
}

async function refreshObservers() {
  stopObservers();
  await nextTick();

  if (typeof ResizeObserver === "undefined") return;

  // why is this?
  tracksElement.value?.forEach((element) => {
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!(entry.target instanceof HTMLElement)) return;

      layoutStore.setLayerTrackHeight(number(entry.target.dataset.trackId), entry.contentRect.height)
    });
    const trackId = number(element.dataset.trackId);

    observer.observe(element);
    observers.set(trackId, observer);
  });
}

watch(tracks, () => {
  void refreshObservers();
}, {
  deep: true,
  flush: "post",
})

onMounted(() => {
  void refreshObservers();
});

onBeforeUnmount(stopObservers);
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
