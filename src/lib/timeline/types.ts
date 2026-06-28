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

export type RulerLabelMode = "frames" | "timecode";

export interface RulerStep {
    majorFrameStep: number;
    minorFrameStep: number;
    labelMode: RulerLabelMode;
}

export interface RulerTick {
    id: string;
    frame: number;
    timeMs: number;
    leftPx: number;
    major: boolean;
    label: string;
}

export interface CreateRulerTicksOptions {
    durationMs: number;
    zoom: TimelineZoom;
    fps?: number;
    minMajorTickPx?: number;
    minMinorTickPx?: number;
}
