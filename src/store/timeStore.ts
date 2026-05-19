import { defineStore } from "pinia";
import { computed, ref } from "vue";

export enum Scale {
    IN = 'in',
    OUT = 'out'
}

export const useTimeStore = defineStore('timeStore', () => {
    const timeStamp = ref(0);
    const timelineScaling = ref(2);

    function incrementTimeStamp(increment: number = 1) {
        timeStamp.value += increment;
    }

    function setTimeStampByPixels(pixels: number = 0) {
        timeStamp.value = pixels * 1e1 / timelineScaling.value;
    }

    function updateScaling(scale: Scale) {
        switch (scale) {
            case Scale.IN:
                timelineScaling.value *= 2;
                break;
            case Scale.OUT:
                timelineScaling.value /= 2;
        }
    }

    const timeStampToPixels = computed(() => {
        return timeStamp.value * timelineScaling.value * 1e-1
    })

    const timeStampToRems = computed(() => {
        return timeStampToPixels.value / 16
    })

    return {
        timeStamp,
        timelineScaling,

        timeStampToPixels,
        timeStampToRems,

        incrementTimeStamp,
        setTimeStampByPixels,
        updateScaling
    }
})
