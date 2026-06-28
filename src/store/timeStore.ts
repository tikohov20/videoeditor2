import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { createTimelineZoom, pixelsToTime, timeToPixels } from "@/lib/timeline";

const MIN_FRAME  = 0;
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
    const frame = ref(0);
    const fps = ref(30);
    const timelineZoom = computed(() => {
        return createTimelineZoom(timelineScaling.value * 100);
    });
    function incrementTimeStamp(increment: number = 1) {
        setTimeStamp(timeStamp.value + increment);
    }
    function setTimeStamp(timeMs: number = MIN_TIMESTAMP_MS) {
        timeStamp.value = Math.max(MIN_TIMESTAMP_MS, timeMs);
        frame.value = Math.floor(timeStamp.value / 1000 * fps.value);
    }
    function setTimeStampByPixels(pixels: number = 0) {
        setTimeStamp(pixelsToTime(pixels, timelineZoom.value));
    }
    function setFrame(frameNum: number = 0) {
        frame.value = Math.max(MIN_FRAME, frameNum);
        timeStamp.value = Math.floor(frame.value * 1000 / fps.value);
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
        frame,
        incrementTimeStamp,
        setTimeStamp,
        setTimeStampByPixels,
        updateScaling,
        setFrame,
    }
})
