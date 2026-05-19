import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { createTimelineZoom, pixelsToTime, timeToPixels } from "@/core/timeline";

const MIN_TIMESTAMP_MS = 0;
const MIN_TIMELINE_SCALING = 0.25;
const MAX_TIMELINE_SCALING = 16;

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
        setTimeStamp(timeStamp.value + increment);
    }
    function setTimeStamp(timeMs: number = MIN_TIMESTAMP_MS) {
        timeStamp.value = Math.max(MIN_TIMESTAMP_MS, timeMs);
    }
    function setTimeStampByPixels(pixels: number = 0) {
        setTimeStamp(pixelsToTime(pixels, timelineZoom.value));
    }
    function updateScaling(scale: Scale) {
        switch (scale) {
            case Scale.IN:
                timelineScaling.value = Math.min(MAX_TIMELINE_SCALING, timelineScaling.value * 2);
                break;
            case Scale.OUT:
                timelineScaling.value = Math.max(MIN_TIMELINE_SCALING, timelineScaling.value / 2);
        }
    }
    const timeStampToPixels = computed(() => {
        return timeToPixels(timeStamp.value, timelineZoom.value);
    })
    return {
        timeStamp,
        timelineScaling,
        timelineZoom,
        timeStampToPixels,
        incrementTimeStamp,
        setTimeStamp,
        setTimeStampByPixels,
        updateScaling,
    }
})
