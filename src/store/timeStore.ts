import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { createTimelineZoom, pixelsToTime, timeToPixels } from "@/core/timeline";

export enum Scale {
    IN = 'in',
    OUT = 'out'
}
export const useTimeStore = defineStore('timeStore', () => {
    const timeStamp = ref(0);
    const timelineScaling = ref(1);
    const timelineZoom = computed(() => {
        return createTimelineZoom(timelineScaling.value * 100);
    });
    function incrementTimeStamp(increment: number = 1) {
        timeStamp.value += increment;
    }
    function setTimeStampByPixels(pixels: number = 0) {
        timeStamp.value = pixelsToTime(pixels, timelineZoom.value);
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
        return timeToPixels(timeStamp.value, timelineZoom.value);
    })
    return {
        timeStamp,
        timelineScaling,
        timeStampToPixels,
        incrementTimeStamp,
        setTimeStampByPixels,
        updateScaling,
    }
})
