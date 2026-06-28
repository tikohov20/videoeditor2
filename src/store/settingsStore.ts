import { defineStore } from "pinia";
import { computed, ref } from "vue";
import environment from "@/environment.ts";

export const useSettingsStore = defineStore('settingsStore', () => {
    const magnetise = ref(true);
    const canvasContainerWidth = ref(1024);
    const canvasContainerHeight = ref(576);

    const canvasWidth = ref(environment.canvasDefaultWidth);
    const canvasHeight = ref(environment.canvasDefaultHeight);

    const canvasRatio = computed(() => {
        return {
            x: canvasWidth.value / Math.max(1, canvasContainerWidth.value),
            y: canvasHeight.value / Math.max(1, canvasContainerHeight.value),
        }
    })

    function setCanvasContainerSize(width: number, height: number) {
        canvasContainerWidth.value = width;
        canvasContainerHeight.value = height;
    }

    function setCanvasSize(width: number, height: number) {
        canvasWidth.value = width;
        canvasHeight.value = height;
    }

    return {
        magnetise,

        canvasContainerWidth,
        canvasContainerHeight,
        canvasWidth,
        canvasHeight,
        canvasRatio,

        setCanvasContainerSize,
        setCanvasSize,
    }
})
