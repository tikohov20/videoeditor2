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
            x: canvasWidth.value / canvasContainerWidth.value,
            y: canvasHeight.value / canvasContainerHeight.value,
        }
    })
    return {
        magnetise,

        canvasContainerWidth,
        canvasContainerHeight,
        canvasRatio
    }
})