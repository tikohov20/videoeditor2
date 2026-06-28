import {
    DEFAULT_FPS,
    frameToTimeMs,
    normalizeFps,
    normalizeFrame,
    timeMsToFrame,
} from "@/lib/time";
import { frameToPixels } from "./timeline.ts";
import type {
    CreateRulerTicksOptions,
    RulerLabelMode,
    RulerStep,
    RulerTick,
    TimelineZoom,
} from "./types.ts";

const MIN_MAJOR_TICK_PX = 52;
const MIN_MINOR_TICK_PX = 10;
const BASE_FRAME_STEPS = [1, 2, 5, 10];
const SECOND_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

export function createRulerTicks(options: CreateRulerTicksOptions): RulerTick[] {
    const fps = normalizeFps(options.fps ?? DEFAULT_FPS);
    const durationFrames = timeMsToFrame(options.durationMs, fps);
    const rulerStep = getRulerStep(options.zoom, fps, {
        minMajorTickPx: options.minMajorTickPx,
        minMinorTickPx: options.minMinorTickPx,
    });
    const ticks: RulerTick[] = [];

    for (let frame = 0; frame <= durationFrames; frame += rulerStep.minorFrameStep) {
        const major = frame % rulerStep.majorFrameStep === 0;
        const timeMs = frameToTimeMs(frame, fps);

        ticks.push({
            id: `${frame}-${major ? "major" : "minor"}`,
            frame,
            timeMs,
            leftPx: frameToPixels(frame, options.zoom, fps),
            major,
            label: major ? formatRulerLabel(frame, fps, rulerStep.labelMode) : "",
        });
    }

    return ticks;
}

export function getRulerStep(
    zoom: TimelineZoom,
    fps = DEFAULT_FPS,
    options: Pick<CreateRulerTicksOptions, "minMajorTickPx" | "minMinorTickPx"> = {},
): RulerStep {
    const normalizedFps = normalizeFps(fps);
    const pixelsPerFrame = zoom.pixelsPerSecond / normalizedFps;
    const frameSteps = createFrameStepCandidates(normalizedFps);
    const minMajorTickPx = options.minMajorTickPx ?? MIN_MAJOR_TICK_PX;
    const minMinorTickPx = options.minMinorTickPx ?? MIN_MINOR_TICK_PX;
    const majorFrameStep =
        frameSteps.find((step) => step * pixelsPerFrame >= minMajorTickPx) ??
        frameSteps[frameSteps.length - 1];
    const minorFrameStep = getMinorFrameStep(majorFrameStep, frameSteps, pixelsPerFrame, minMinorTickPx);

    return {
        majorFrameStep,
        minorFrameStep,
        labelMode: getRulerLabelMode(majorFrameStep, normalizedFps),
    };
}

export function formatTimecode(frame: number, fps = DEFAULT_FPS): string {
    const normalizedFps = normalizeFps(fps);
    const normalizedFrame = normalizeFrame(frame);
    const frames = normalizedFrame % normalizedFps;
    const totalSeconds = Math.floor(normalizedFrame / normalizedFps);
    const seconds = totalSeconds % 60;
    const minutes = Math.floor(totalSeconds / 60) % 60;
    const hours = Math.floor(totalSeconds / 3_600);

    return [
        hours,
        minutes,
        seconds,
        frames,
    ].map(padTimecodePart).join(":");
}

function formatRulerLabel(frame: number, fps: number, mode: RulerLabelMode): string {
    if (mode === "frames") {
        return `${normalizeFrame(frame)}f`;
    }

    return formatTimecode(frame, fps);
}

function getRulerLabelMode(majorFrameStep: number, fps: number): RulerLabelMode {
    return majorFrameStep < fps ? "frames" : "timecode";
}

function createFrameStepCandidates(fps: number): number[] {
    const halfSecondStep = fps % 2 === 0 ? [fps / 2] : [];
    const secondFrameSteps = SECOND_STEPS.map((seconds) => fps * seconds);

    return [...new Set([
        ...BASE_FRAME_STEPS,
        ...halfSecondStep,
        ...secondFrameSteps,
    ])]
        .map(normalizeFrame)
        .filter((step) => step > 0)
        .sort((a, b) => a - b);
}

function getMinorFrameStep(
    majorFrameStep: number,
    frameSteps: number[],
    pixelsPerFrame: number,
    minMinorTickPx: number,
): number {
    return frameSteps.find((step) => {
        return step < majorFrameStep &&
            majorFrameStep % step === 0 &&
            step * pixelsPerFrame >= minMinorTickPx;
    }) ?? majorFrameStep;
}

function padTimecodePart(value: number): string {
    return value.toString().padStart(2, "0");
}
