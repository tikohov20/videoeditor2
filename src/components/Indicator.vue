<script setup lang="ts">
import { computed, ref } from "vue";
import Draggable from "./Draggable.vue";

const props = defineProps({
  modelValue: {
    required: true,
    type: Number
  }
});

const emit = defineEmits(['update:modelValue']);
const dragging = ref(false);
const draftOffset = ref(0);

const displayedOffset = computed(() => {
  return dragging.value ? draftOffset.value : props.modelValue;
});

const markerOffset = computed({
  get() {
    return displayedOffset.value;
  },
  set(value) {
    if (value >= 0) emit('update:modelValue', value);
    else emit('update:modelValue', 0);
  }
});

const markerStyle = computed(() => {
  return {
    transform: `translate3d(${displayedOffset.value}px, 0, 0)`
  }
});

function handleDragStart() {
  dragging.value = true;
  draftOffset.value = props.modelValue;
}

function handleDrag(e: number) {
  draftOffset.value = Math.max(0, draftOffset.value + e);
  markerOffset.value = draftOffset.value;
}

function handleDragEnd() {
  dragging.value = false;
}
</script>

<template>
  <Draggable
      @drag-start="handleDragStart"
      @drag="handleDrag"
      @drag-end="handleDragEnd"
      cursor="ew-resize"
      :cursor-on-drag="false"
  >
    <div :style="markerStyle" class="indicator"></div>
  </Draggable>
</template>

<style scoped>
.indicator {
  position: absolute;
  z-index: 1;
  /*border-left: 2px solid #266dcd*/
  background-color: #266dcd;
  /* border-top: 20px solid #266dcd; */
  width: 2px;
  cursor: ew-resize;
  bottom: 0;
  top: 0;

  &::before {
    background: url(@/assets/svg/indicator.svg) no-repeat;
    content: "";
    display: block;
    width: 14px;
    height: 100%;
    position: relative;
    left: 50%;
    transform: translate(-50%, -1px);
  }
}
</style>
