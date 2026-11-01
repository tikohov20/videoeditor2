import { defineStore, storeToRefs } from "pinia";
import { ref, watch } from "vue";
import { renderTimestamp } from "@/lib/renderer";
import { useTimeStore } from "../timeStore.ts";
import { useCanvasItemsStore } from "../canvasItemsStore.ts";
import { useTrackStore } from "@/store/trackStore.ts";

function createOffscreenCanvas(width: number, height: number) {
    if (OffscreenCanvas) {
        return new OffscreenCanvas(width, height);
    }
    // if (typeof document !== "undefined") {
    //     return document.createElement("canvas");
    // }
    return null;
}

export const useCanvasContextStore = defineStore('canvas/canvasContextStore', () => {
    const timeStore = useTimeStore();
    const canvasItemsStore = useCanvasItemsStore();
    const trackStore = useTrackStore();
    const allowRendering = ref(true);
    const { timeStamp} = storeToRefs(timeStore);
    const { canvasItems } = storeToRefs(canvasItemsStore);
    const { tracks } = storeToRefs(trackStore);

    const canvas = ref<HTMLCanvasElement | null>(null);
    const context = ref<CanvasRenderingContext2D | null>(null);

    const offscreenCanvasHtml = createOffscreenCanvas(1, 1);
    const offscreenCanvas = ref<OffscreenCanvas | HTMLCanvasElement | null>(
        offscreenCanvasHtml
    );
    const offscreenCanvasContext = ref<OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null>(offscreenCanvasHtml?.getContext("2d", {
        desynchronized: true,
        willReadFrequently: true
    }) ?? null);
    function setup(htmlCanvas: HTMLCanvasElement) {
        canvas.value = htmlCanvas;
        context.value = htmlCanvas.getContext("2d", {
            desynchronized: true,
            alpha: false
        });
    }

    async function renderCanvas() {
        if (!canvas.value || !context.value || !allowRendering.value) return
        await renderTimestamp(
            canvas.value,
            context.value,
            timeStore.timeStamp,
            trackStore.getCanvasItemsInRenderOrder(canvasItemsStore.canvasItems),
        );
    }

    function initRenderWatchers() {
        watch(timeStamp, () => {
            renderCanvas();
        });
        watch(canvasItems, () => {
            renderCanvas();
        }, {
            deep: true
        });
        watch(tracks, () => {
            renderCanvas();
        }, {
            deep: true
        });
    }
    return {
        canvas,
        context,
        offscreenCanvas,
        offscreenCanvasContext,
        allowRendering,

        setup,
        renderCanvas,
        initRenderWatchers
    }
})
