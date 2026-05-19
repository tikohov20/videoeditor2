<script setup lang="ts">
import { computed } from "vue";
import { useTimeStore } from "@/store/timeStore.ts";
import { storeToRefs } from "pinia";
import { createTimelineZoom, timeToPixels } from "@/core/timeline";

const props = defineProps({
  end: {
    type: Number,
    required: true
  },
  mapper: {
    type: Function,
    default: (val:number) => {
      if (val < 10) return `0${val}:00`;
      return `${val}:00`
    }
  }
});

const timeStore = useTimeStore();
const { timelineScaling } = storeToRefs(timeStore);

const scale = computed(() => {
  return timelineScaling.value || 1;
})

const timelineZoom = computed(() => {
  return createTimelineZoom(scale.value * 100);
});

const markerWidth = computed(() => {
  return timeToPixels(1_000 / scale.value, timelineZoom.value);
});

const markerStyles = computed(() => {
  return {
    width: `${markerWidth.value}px`
  }
});

const markerDividerStyles = computed(() => {
  return {
    width: `${markerWidth.value / 10}px`
  }
});

const mapper2 = (val:number) => {
  return val / scale.value;

  // if (val < 10) return `0${val / scale}:00`;
  // return `${val}:00`
}

const markers = computed(() => {
  return Array(Math.floor(props.end * scale.value )).fill({}).map((_value, index, _array) => {
    return {
      id: index,
      text: mapper2(index)
      // text: props.mapper(index)
    }
  });
})
</script>

<template>
  <div class="markers">
    <div :style="markerStyles" class="marker" v-for="marker in markers">
      <div class="marker-timestamp">
        <span>
          {{ marker.text }}
        </span>
      </div>
      <div class="marker-dividers">
        <span v-for="index in 10" class="marker-divider" :class="{ central: index === 1, middle: index === 6 }" :style="markerDividerStyles" />
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.markers {
  height: 100%;
  display: flex;

  .marker {
    flex-shrink: 0;
    flex-direction: column;
    display: flex;
    justify-content: space-between;
  }

  .marker-timestamp {
    > span {
      transform: translateX(-50%);
      display: inline-block;
    }
  }

  .marker-dividers {
    display: flex;
    height: 12px;
    align-items: baseline;
  }

  .marker-divider {
    border-left: 1px solid rgba(255, 255, 255, 0.62);
    display: block;
    flex-shrink: 0;
    flex-grow: 0;
    height: 6px;

    &.central {
      height: 12px;
    }

    &.middle {
      height: 10px;
    }
  }
}
</style>
