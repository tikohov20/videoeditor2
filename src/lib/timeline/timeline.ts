import type { ClipTiming, TimelineZoom, TrimClipOptions, TrimEdge } from "./types.ts";
import { DEFAULT_FPS, normalizeFps, normalizeFrame } from "@/lib/time";

export const DEFAULT_PIXELS_PER_SECOND = 200;
export const MS = 1;
export const SECOND = 1_000 * MS;
export const MIN_CLIP_DURATION_MS = MS;

export function createTimelineZoom(pixelsPerSecond = DEFAULT_PIXELS_PER_SECOND): TimelineZoom {
    if (pixelsPerSecond <= 0) {
        throw new Error("Timeline zoom must be greater than 0 pixels per second.");
    }
    return { pixelsPerSecond };
}

export function timeToPixels(timeMs: number, zoom: TimelineZoom): number {
    return (timeMs / SECOND) * zoom.pixelsPerSecond;
}

export function frameToPixels(frame: number, zoom: TimelineZoom, fps = DEFAULT_FPS): number {
    return (normalizeFrame(frame) / normalizeFps(fps)) * zoom.pixelsPerSecond;
}

export function pixelsToTime(pixels: number, zoom: TimelineZoom): number {
    return (pixels / zoom.pixelsPerSecond) * SECOND;
}

export function moveClip(timing: ClipTiming, startMs: number, minStartMs = 0): ClipTiming {
    return {
        ...timing,
        startMs: Math.max(minStartMs, startMs),
    };
}

export function trimClip(
    timing: ClipTiming,
    edge: TrimEdge,
    deltaMs: number,
    options: TrimClipOptions = {},
): ClipTiming {
    const {
        minDurationMs = MIN_CLIP_DURATION_MS,
        minStartMs = 0
    } = options;
    if (minDurationMs <= 0)
        throw new Error("Minimum clip duration must be greater than 0 milliseconds.");
    if (edge === "start") {
        const maxStartMs = timing.startMs + timing.durationMs - minDurationMs;
        const startMs = clamp(timing.startMs + deltaMs, minStartMs, maxStartMs);
        return {
            startMs,
            durationMs: timing.durationMs + timing.startMs - startMs,
        };
    }
    return {
        ...timing,
        durationMs: Math.max(minDurationMs, timing.durationMs + deltaMs),
    };
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}
