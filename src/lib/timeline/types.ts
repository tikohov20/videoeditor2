export interface TimelineZoom {
    pixelsPerSecond: number;
}

export interface ClipTiming {
    startMs: number;
    durationMs: number;
}

export type TrimEdge = "start" | "end";

export interface TrimClipOptions {
    minDurationMs?: number;
    minStartMs?: number;
}
