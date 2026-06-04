<script setup lang="ts">
import { CanvasItem } from "@/types.ts";
import { useCanvasItemsStore } from "@/store/canvasItemsStore.ts";
import { number } from "mathjs";
import { useTimeStore } from "@/store/timeStore.ts";
import { computed } from "vue";
import { faClock } from "@fortawesome/free-regular-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";

interface Props {
  track: CanvasItem
}
const canvasItemsStore = useCanvasItemsStore();
const timeStore = useTimeStore();

const props = defineProps<Props>();
const { track } = props;

const disabled = computed(() => {
  if(!track.keyframes) return false;

  return !track.keyframes[timeStore.timeStamp];
})

function handleInput(e: HtmlInputEvent, key: keyof typeof track) {
  let value;
  try {
    value = number(e.target.value);
  } catch(error) {
    value = 0;
  }

  if (track.keyframes) {
    if(track.keyframes[timeStore.timeStamp]) {
      // @ts-ignore
      track.keyframes[timeStore.timeStamp][key] = value;
    }
    return;
  }

  const dimensions = {
    width: track.width,
    height: track.height
  }
  const coordinates = {
    x: track.x,
    y: track.y
  }

  let rotation = track.rotation;
  let opacity = track.opacity;

  if (key === 'x' || key === 'y') {
    coordinates[key] = value;
  }

  if (key === 'width' || key === 'height') {
    dimensions[key] = value;
  }

  if (key === 'rotation') {
    rotation = value;
  }

  if (key === 'opacity') {
    opacity = value;
  }

  canvasItemsStore.updateCanvasItemProperties(track.id, { coordinates, dimensions, rotation, opacity })
}

function addOrRemoveKeyframe() {
  if (!track) return;

  canvasItemsStore.addOrRemoveKeyFrameToCanvasItem(track.id, timeStore.timeStamp)
}
</script>

<template>
  <div class="track-action-transform">
    <div class="track-action-transform-actions">
      <a class="icon" @click="addOrRemoveKeyframe">
        <FontAwesomeIcon :icon="faClock" />
      </a>
      <div>
        <label>Position X</label>
        <input class="input" :disabled="disabled" :value="track.x" @input="e => handleInput(e as HtmlInputEvent, 'x')" type="text" />
      </div>
      <div>
        <label>Position Y</label>
        <input class="input" :disabled="disabled" :value="track.y" @input="e => handleInput(e as HtmlInputEvent, 'y')" type="text" />
      </div>
      <div></div>
      <div>
        <label>Width</label>
        <input class="input" :disabled="disabled" :value="track.width" @input="e => handleInput(e as HtmlInputEvent, 'width')" type="text" />
      </div>
      <div>
        <label>Height</label>
        <input class="input" :disabled="disabled" :value="track.height" @input="e => handleInput(e as HtmlInputEvent, 'height')" type="text" />
      </div>
      <div></div>
      <div>
        <label>Rotation</label>
        <input class="input" :disabled="disabled" :value="track.rotation" @input="e => handleInput(e as HtmlInputEvent, 'rotation')" type="text" />
      </div>
      <div></div>
      <div></div>
      <div>
        <label>Opacity</label>
        <input class="input" :disabled="disabled" :value="track.opacity" @input="e => handleInput(e as HtmlInputEvent, 'opacity')" type="text" />
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.track-action-transform-actions {
  display: grid;
  grid-template-columns: 16px auto auto;
  grid-column-gap: 8px;
  //row-gap: 16px;
  //column-gap: 24px;

  .icon {
    color: $color-primary-dark;
    margin-top: auto;
    padding-bottom: 3px;
  }

  > div {
    width: 100%;
    height: $timelineLayerHeight;
    label {
      line-height: 18px;
      font-size: 12px;
      display: block;
    }

    input {
      padding: 4px;
      //margin-top: 4px;
    }
  }
}
</style>
