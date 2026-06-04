import { defineStore } from "pinia";
import { reactive, ref } from "vue";
import { CanvasItemId } from "@/types.ts";
import environment from "@/environment.ts";

export const DEFAULT_LAYER_TRACK_HEIGHT = 0;

export const useLayoutStore = defineStore('layoutStore', () => {
    const canvasData = reactive({
        width: environment.canvasDefaultWidth,
        height: environment.canvasDefaultHeight,
    })

    const layerTrackHeight = ref<{ [key: number]: number }>({});

    const getLayerTrackHeight = (id: CanvasItemId): number => {
        console.log(layerTrackHeight.value)
        return layerTrackHeight.value[id] ?? DEFAULT_LAYER_TRACK_HEIGHT;
    }
    const setLayerTrackHeight = (id: CanvasItemId, height: number) => {
        layerTrackHeight.value[id] = height;
    }
    const setCanvasSize = (width: number, height: number) => {
        canvasData.width = width;
        canvasData.height = height;
    }

    return {
        layerTrackHeight,
        canvasData,

        getLayerTrackHeight,
        setLayerTrackHeight,
        setCanvasSize,
    }
})
