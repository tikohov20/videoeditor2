<script setup lang="ts">
import './lib/keyframes/index.ts';
import { onMounted, ref } from "vue";
import { storeToRefs } from "pinia";
import { parse } from "./lib/parsers";
import pinia from "./store/index.ts";
import { useCanvasItemsStore } from "./store/canvasItemsStore.ts";
import { useTrackStore } from "@/store/trackStore.js";
import { exportCanvas } from "./lib/export";
import { useActionHistoryStore } from "./store/actionHistoryStore.ts";
import { useCanvasContextStore } from "./store/canvas/canvasContextStore.ts";
import { ParsedFile, useFilesStore } from "./store/filesStore.ts";

import Upload from "./components/Upload/Upload.vue";
import TracksContainer from "./views/Containers/TracksContainer.vue";
import TimeLineContainer from "./views/Containers/TimeLineContainer.vue";
import LayerPreviewContainer from "./views/Containers/LayerPreviewContainer.vue";
import Canvas from "./views/Canvas/Canvas.vue";
import Files from "./views/Files/Files.vue";
import { useLayoutStore } from "@/store/layout/layoutStore.ts";
import { useSettingsStore } from "@/store/settingsStore.ts";
import CanvasActions from "@/views/CanvasActions/CanvasActions.vue";
import { Scale, useTimeStore } from "@/store/timeStore.ts";
import { ANIMATION_STATE, createAnimation } from "@/lib/animate.ts";

const settingsStore = useSettingsStore();
const actionHistoryStore = useActionHistoryStore();
const canvasContextStore = useCanvasContextStore();
const canvasItemsStore = useCanvasItemsStore();
const filesStore = useFilesStore();
const layoutStore = useLayoutStore();
const timeStore = useTimeStore();
const trackStore = useTrackStore();
const { canvasItems } = storeToRefs(canvasItemsStore);
const { magnetise, canvasContainerWidth, canvasContainerHeight } = storeToRefs(settingsStore);

const canvasComponent = ref<InstanceType<typeof Canvas>>();
const files = ref<IFile[]>([]);
const cursor = ref('initial');

const animation = createAnimation(timeStore.fps, (_increment) => {
  console.log('here');
  timeStore.setFrame(timeStore.frame + 1);
})

onMounted(() => {
  canvasContextStore.initRenderWatchers();
})

async function handleUpload(file: File) {
  await filesStore.parseFile(file);
}

function exportCanvasMP4() {
  exportCanvas(canvasContextStore.canvas as HTMLCanvasElement, canvasItems.value, 0, 4000, timeStore.fps, 3_500_000, layoutStore.canvasData.width, layoutStore.canvasData.height);
}

function handleZoom(scale: Scale) {
  timeStore.updateScaling(scale);
}

function handlePlay() {
  if (animation.getState() === ANIMATION_STATE.PAUSED) {
    animation.start();
  } else {
    animation.stop();
  }
}

onMounted(() => {
  let isPreviousMetaOrCtrl = false;
  window.addEventListener('keydown', function(ev: KeyboardEvent) {
    isPreviousMetaOrCtrl = ev.metaKey || ev.ctrlKey;
    if (ev.code === 'ArrowRight')
    {
      ev.stopPropagation();
      ev.preventDefault();
      return void timeStore.setFrame(timeStore.frame + 1);
    }
    if (ev.code === 'ArrowLeft')
    {
      ev.stopPropagation();
      ev.preventDefault();
      return void timeStore.setFrame(timeStore.frame - 1);
    }
    if (isPreviousMetaOrCtrl && ev.code === 'KeyZ') {
      if (ev.target instanceof HTMLBodyElement){
        ev.preventDefault();
        return void actionHistoryStore.moveBack();
      }
    }
  });
});

async function handleAddFileToCanvas(parsedFile: ParsedFile) {
  const canvasWidth = layoutStore.canvasData.width;
  const canvasHeight = layoutStore.canvasData.height;

  const canvasItem = await parse(parsedFile.file, { width: canvasWidth, height: canvasHeight });
  canvasItemsStore.addCanvasItem(canvasItem);
  const id = trackStore.createTrack({});
  trackStore.addItemToTrack(id, canvasItem);
  console.log(trackStore);
  actionHistoryStore.saveCanvasItemAdd(canvasItem);
}

function exportPinia() {
  pinia.$_export();
}

</script>

<template>
  <div :style="{cursor}">
    <div class="main-content">
      <div class="top-container">

        <div></div>

        <div class="player-hat">
          <label for="magnetise">Magnetise</label>
          <input id="magnetise" v-model="magnetise" type="checkbox"/>
        </div>

        <div></div>

        <div class="left-container">
          <Files @add-file-to-canvas="handleAddFileToCanvas" />
        </div>
        <div class="player-container" :style="{width: canvasContainerWidth + 'px', height: canvasContainerHeight + 'px'}">
          <Canvas v-model:cursor="cursor" ref="canvasComponent" />
        </div>
        <LayerPreviewContainer />
      </div>
      <div class="bottom-container">

        <CanvasActions @zoom="handleZoom" @play="handlePlay" />

        <div class="tracks">
          <TracksContainer />
          <TimeLineContainer />
        </div>
      </div>
      <div>
        <Upload @upload="handleUpload" v-model="files" :allowed-types="['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/quicktime']"/>
        <button @click="exportCanvasMP4">Download</button>
        <button @click="actionHistoryStore.moveBack">Back</button>
        <button @click="exportPinia">Export state</button>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.main-content {
  display: flex;
  align-items: center;
  flex-direction: column;
  .top-container {
    margin-bottom: 28px;
    width: 100%;
    display: grid;
    grid-template-columns: auto 1024px 300px;

    .player-hat {
      height: 48px;
      margin: 0 auto;
      width: 100%;
      border: 1px solid #555555;
    }
  }
  .player-container {
    background-color: #161515;
  }
}
.timeline-container {
  max-width: 100%;
}
.bottom-container {
  width: 100%;
  .tracks {
    display: grid;
    width: 100%;
    grid-template-columns: 300px auto;
  }
}
.left-container {
  width: 300px;
}
</style>
