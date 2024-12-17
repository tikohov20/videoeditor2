import { defineStore } from "pinia";
import { computed, ref } from "vue";

export const useTimeStore = defineStore('timeStore', () => {
    const timeStamp = ref(0);
    const timelineScaling = ref(2);

    function incrementTimeStamp(newTimeStamp: number = 0) {
        timeStamp.value = newTimeStamp / timelineScaling.value;
    }

    function setTimeStampByPixels(pixels: number = 0) {
        timeStamp.value = pixels * 1e1 / timelineScaling.value;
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
        setTimeStampByPixels
    }
})