<script setup lang="ts">
import { computed, toRefs } from "vue";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { faClock } from "@fortawesome/free-regular-svg-icons";
import { CanvasItem } from "@/types.ts";
import { useKeyFramesStore } from "@/store/canvas/keyFramesStore.js";
import { useCanvasItemsStore } from "@/store/canvasItemsStore.ts";
import { useTimeStore } from "@/store/timeStore.ts";

interface Props {
  canvasItem: CanvasItem | null
}

const keyFramesStore = useKeyFramesStore();
const canvasItemsStore = useCanvasItemsStore();
const timeStore = useTimeStore();
const props = defineProps<Props>();
const emits = defineEmits(['input']);
const { canvasItem } = toRefs(props);

const isDisabled = computed(() => {
  return false;
  return !!keyFramesStore.getKeyFrames(canvasItem.value?.id);
});

const hasKeyframeNow = computed(() => {
  return !!canvasItem.value?.keyframes?.[timeStore.timeStamp];
})

const canvasItemLayout = computed(
    {
      get() {
        return {
          id: canvasItem.value?.id,
          coordinates: {
            x: canvasItem.value?.x,
            y: canvasItem.value?.y
          },
          dimensions: {
            width: canvasItem.value?.width,
            height: canvasItem.value?.height
          },
          rotation: canvasItem.value?.rotation,
          opacity: canvasItem.value?.opacity
        }
      },
      set(e) {
        emits('input', e);
      }
    }
);

function handleInput(name: string, e: HtmlInputEvent) {
  const path = name.split('.');

  if (path.length > 1) {
    canvasItemLayout.value = {
      ...canvasItemLayout.value,
      [path[0]]: {
        ...(canvasItemLayout.value[path[0] as keyof typeof canvasItemLayout.value] as any),
        [path[1]]: Number(e.target.value)
      }
    }
    return;
  }

  canvasItemLayout.value = {
    ...canvasItemLayout.value,
    [path[0]]: Number(e.target.value)
  }
}
function addOrRemoveKeyframe() {
  if (!canvasItem.value) return;
  canvasItemsStore.addOrRemoveKeyFrameToCanvasItem(canvasItem.value.id, timeStore.timeStamp)
}
</script>

<template>
  <div class="layer-preview">
    <div class="layer-template" v-if="canvasItem">
      <div class="transform">
        <h2>Transform</h2>
        <a class="keyframe-button" :class="{active: hasKeyframeNow}" @click="addOrRemoveKeyframe">
          <FontAwesomeIcon size="sm" :icon="faClock" />
        </a>
      </div>
      <div class="form-group">
        <div class="form-item">
          <label>
            Position X
          </label>
          <div>
            <input
              :disabled="isDisabled"
              class="input"
              type="number"
              :value="canvasItemLayout.coordinates.x"
              @input="handleInput('coordinates.x', $event as HtmlInputEvent)"
            />
          </div>
        </div>
        <div class="form-item">
          <label>
            Position Y
          </label>
          <div>
            <input
              :disabled="isDisabled"
              class="input"
              type="number"
              v-model="canvasItemLayout.coordinates.y"
              @input="handleInput('coordinates.y', $event as HtmlInputEvent)"
            />
          </div>
        </div>
        <div class="form-item">
          <label>
            Width
          </label>
          <div>
            <input
              :disabled="isDisabled"
              class="input"
              type="number"
              v-model="canvasItemLayout.dimensions.width"
              @input="handleInput('dimensions.width', $event as HtmlInputEvent)"
            />
          </div>
        </div>
        <div class="form-item">
          <label>
            Height
          </label>
          <div>
            <input
              :disabled="isDisabled"
              class="input"
              type="number"
              v-model="canvasItemLayout.dimensions.height"
              @input="handleInput('dimensions.height', $event as HtmlInputEvent)"
            />
          </div>
        </div>
        <div class="form-item">
          <label>
            Rotation
          </label>
          <div>
            <input
                :disabled="isDisabled"
                class="input"
                type="number"
                step="0.1"
                v-model="canvasItemLayout.rotation"
                @input="handleInput('rotation', $event as HtmlInputEvent)"
            />
          </div>
        </div>
        <div class="form-item">
          <label>
            Opacity
          </label>
          <div>
            <input
                :disabled="isDisabled"
                class="input"
                type="number"
                step="0.01"
                v-model="canvasItemLayout.opacity"
                @input="handleInput('opacity', $event as HtmlInputEvent)"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.layer-preview {
  @include user-select-none;
  @include hide-scrollbar;
  padding: 12px;
  width:100%;
  height: 100%;
}

.layer-template {
  .transform {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
    .keyframe-button {
      color: $color-primary-dark;
      height: 14px;
      &.active {
        color: #266dcd;
      }
    }
    h2 {
      margin-bottom: 6px;
      font-size: 14px;
      line-height: 14px;
      font-weight: 600;
    }
  }
}

.form-group {
  display: grid;
  grid-template-columns: repeat(2, auto);
  column-gap: 12px;
  .form-item {
    label {
      line-height: 24px;
      font-size: 12px;
      font-weight: 500;
    }

    &.keyframes-form-item {
      grid-column-start: 1;
      grid-column-end: 3;
    }
  }
}
.keyframes-hat {
  display: flex;
  justify-content: space-between;

  label, a {
    line-height: 24px;
    font-size: 12px;
  }

  a {
    color: #ff0000;
  }
}
</style>
