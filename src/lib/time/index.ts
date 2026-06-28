export const DEFAULT_FPS = 30;
export const SECOND_MS = 1_000;
export const MIN_FRAME = 0;
export const MIN_TIME_MS = 0;

export function normalizeTimeMs(timeMs: number): number {
    return Math.max(MIN_TIME_MS, Math.round(Number.isFinite(timeMs) ? timeMs : MIN_TIME_MS));
}

export function normalizeFrame(frame: number): number {
    return Math.max(MIN_FRAME, Math.round(Number.isFinite(frame) ? frame : MIN_FRAME));
}

export function normalizeFps(fps: number): number {
    if (!Number.isFinite(fps) || fps <= 0) {
        throw new Error("FPS must be greater than 0.");
    }

    return Math.max(1, Math.round(fps));
}

export function frameToTimeMs(frame: number, fps = DEFAULT_FPS): number {
    return Math.round((normalizeFrame(frame) * SECOND_MS) / normalizeFps(fps));
}

export function timeMsToFrame(timeMs: number, fps = DEFAULT_FPS): number {
    return normalizeFrame((normalizeTimeMs(timeMs) / SECOND_MS) * normalizeFps(fps));
}

export function snapTimeMsToFrame(timeMs: number, fps = DEFAULT_FPS): number {
    return frameToTimeMs(timeMsToFrame(timeMs, fps), fps);
}

export function snapTimeDeltaMsToFrame(deltaMs: number, fps = DEFAULT_FPS): number {
    const frameDelta = Math.round(((Number.isFinite(deltaMs) ? deltaMs : 0) / SECOND_MS) * normalizeFps(fps));
    return Math.round((frameDelta * SECOND_MS) / normalizeFps(fps));
}
