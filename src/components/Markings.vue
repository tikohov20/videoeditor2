<script setup lang="ts">
import { computed } from "vue";
import { useTimeStore } from "@/store/timeStore.ts";
import { storeToRefs } from "pinia";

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
// const nearestpower = 1 << 31 - Math.clz32(scale);

const markerStyles = computed(() => {
  return {
    width: `${6.25 * (1 + scale.value % 1)}rem`
  }
});

const markerDividerStyles = computed(() => {
  return {
    width: `${0.625 * (1 + scale.value % 1)}rem`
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
    height: .75rem;
    align-items: baseline;
  }

  .marker-divider {
    border-left: 1px solid rgba(255, 255, 255, 0.62);
    //width: calc(0.625rem);
    display: block;
    flex-shrink: 0;
    flex-grow: 0;
    height: .4rem;

    &.central {
      height: .75rem;
    }

    &.middle {
      height: .6rem;
    }
  }
}
</style>