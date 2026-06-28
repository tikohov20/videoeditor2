import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { createTimelineZoom, frameToPixels, pixelsToTime } from "@/lib/timeline";
import {
    DEFAULT_FPS,
    frameToTimeMs,
    normalizeFrame,
    normalizeFps,
    snapTimeDeltaMsToFrame,
    snapTimeMsToFrame,
    timeMsToFrame,
} from "@/lib/time";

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
    const fps = ref(DEFAULT_FPS);
    const timelineZoom = computed(() => {
        return createTimelineZoom(timelineScaling.value * 100);
    });
    function incrementTimeStamp(increment: number = 1) {
        setTimeStamp(timeStamp.value + increment);
    }
    function setTimeStamp(timeMs: number = 0) {
        setFrame(timeMsToFrame(timeMs, fps.value));
    }
    function setTimeStampByPixels(pixels: number = 0) {
        setTimeStamp(pixelsToTime(pixels, timelineZoom.value));
    }
    function setFrame(frameNum: number = 0) {
        frame.value = normalizeFrame(frameNum);
        timeStamp.value = frameToTimeMs(frame.value, fps.value);
    }
    function setFps(nextFps: number) {
        fps.value = normalizeFps(nextFps);
        setFrame(frame.value);
    }
    function snapTimeStamp(timeMs: number) {
        return snapTimeMsToFrame(timeMs, fps.value);
    }
    function snapTimeDelta(timeMs: number) {
        return snapTimeDeltaMsToFrame(timeMs, fps.value);
    }
    function $_hydrate() {
        setTimeStamp(timeStamp.value);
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
        return frameToPixels(frame.value, timelineZoom.value, fps.value);
    })
    return {
        timeStamp,
        timelineScaling,
        timelineZoom,
        timeStampToPixels,
        frame,
        fps,
        incrementTimeStamp,
        setTimeStamp,
        setTimeStampByPixels,
        updateScaling,
        setFrame,
        setFps,
        snapTimeStamp,
        snapTimeDelta,
        $_hydrate,
    }
})
