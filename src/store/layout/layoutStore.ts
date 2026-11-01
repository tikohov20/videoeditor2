import { defineStore } from "pinia";
import { reactive, ref } from "vue";
import { CanvasItemId } from "@/types.ts";
import environment from "@/environment.ts";

export const DEFAULT_LAYER_TRACK_HEIGHT = 0;
type TrackLayoutId = CanvasItemId | string;

export const useLayoutStore = defineStore('layoutStore', () => {
    const canvasData = reactive({
        width: environment.canvasDefaultWidth,
        height: environment.canvasDefaultHeight,
    })

    const layerTrackHeight = ref<Record<string, number>>({});

    const getLayerTrackHeight = (id: TrackLayoutId): number => {
        return layerTrackHeight.value[id] ?? DEFAULT_LAYER_TRACK_HEIGHT;
    }
    const setLayerTrackHeight = (id: TrackLayoutId, height: number) => {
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
