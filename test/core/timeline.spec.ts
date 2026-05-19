import { describe, expect, it } from "vitest";
import {
    createTimelineZoom,
    moveClip,
    pixelsToTime,
    timeToPixels,
    trimClip,
    SECOND,
} from "../../src/core/timeline";

describe("timeline", () => {
    it("converts milliseconds to pixels using pixels per second", () => {
        const zoom = createTimelineZoom(200);
        expect(timeToPixels(SECOND * 5, zoom)).toBe(zoom.pixelsPerSecond * 5);
        expect(timeToPixels(250, zoom)).toBe(50);
    });
    it("converts pixels back to milliseconds", () => {
        const zoom = createTimelineZoom(400);
        expect(pixelsToTime(200, zoom)).toBe(500);
    });
    it("rejects non-positive zoom values", () => {
        expect(() => createTimelineZoom(0)).toThrow("Timeline zoom");
        expect(() => createTimelineZoom(-1)).toThrow("Timeline zoom");
    });
    it("moves a clip", () => {
        const timing = { startMs: 1_000, durationMs: 2_000 };
        expect(moveClip(timing, 3_000)).toEqual({
            startMs: 3_000,
            durationMs: 2_000,
        });
    });
    it("clamps clip movement to the minimum start", () => {
        expect(moveClip({ startMs: 1_000, durationMs: 2_000 }, -500)).toEqual({
            startMs: 0,
            durationMs: 2_000,
        });
    });
    it("trims the start while preserving the clip end", () => {
        expect(trimClip({ startMs: 1_000, durationMs: 4_000 }, "start", 750)).toEqual({
            startMs: 1_750,
            durationMs: 3_250,
        });
    });
    it("trims the end by changing duration only", () => {
        expect(trimClip({ startMs: 1_000, durationMs: 4_000 }, "end", -1_500)).toEqual({
            startMs: 1_000,
            durationMs: 2_500,
        });
    });
    it("keeps trims above the minimum duration", () => {
        expect(
            trimClip(
                { startMs: 1_000, durationMs: 4_000 },
                "start",
                10_000,
                { minDurationMs: 500 },
            ),
        ).toEqual({
            startMs: 4_500,
            durationMs: 500,
        });
        expect(
            trimClip(
                { startMs: 1_000, durationMs: 4_000 },
                "end",
                -10_000,
                { minDurationMs: 500 },
            ),
        ).toEqual({
            startMs: 1_000,
            durationMs: 500,
        });
    });
});
