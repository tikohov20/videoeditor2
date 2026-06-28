<script setup lang="ts">

import { faMagnifyingGlassPlus, faMagnifyingGlassMinus, faCirclePlay, faCirclePause, faForwardStep, faBackwardStep } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";
import { Scale } from "@/store/timeStore.ts";
import { ref } from "vue";


const emits = defineEmits(['zoom', 'play']);

const playing = ref(false);

function onZoom(zoom: Scale) {
  emits('zoom', zoom);
}

// Maybe should be in App.vue
window.addEventListener('keydown', function(ev: KeyboardEvent) {
  if (ev.code === 'Space')
  {
    ev.preventDefault();
    return void onPlay();
  }
});
function onPlay() {
  playing.value = !playing.value;
  emits('play');
}

</script>

<template>
  <div class="canvas-actions">
    <div>
    </div>
    <div class="center-actions">
      <a>
        <FontAwesomeIcon :icon="faBackwardStep" />
      </a>
      <a @click="onPlay" class="play">
        <FontAwesomeIcon size="xl"  :icon="playing ? faCirclePause : faCirclePlay" />
      </a>
      <a>
        <FontAwesomeIcon :icon="faForwardStep" />
      </a>
    </div>
    <div class="right-actions">
      <a @click="onZoom(Scale.OUT)">
        <FontAwesomeIcon :icon="faMagnifyingGlassMinus" />
      </a>
      <a @click="onZoom(Scale.IN)">
        <FontAwesomeIcon :icon="faMagnifyingGlassPlus" />
      </a>
    </div>
  </div>
</template>

<style lang="scss" scoped>

.canvas-actions {
  display: grid;
  grid-template-columns: 1fr 1fr 1fr;
  border: 1px solid #454545;
  height: 40px;
  .right-actions {
    @include flex-container(flex-end, center);
  }
  .center-actions {
    @include flex-container(center, center);
  }
  .right-actions, .center-actions {
    > a {
      @include icon-button();
      margin-right: 16px;
    }
  }
}
</style>
