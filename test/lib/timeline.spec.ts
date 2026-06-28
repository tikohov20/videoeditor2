import { describe, expect, it } from "vitest";
import {
    createRulerTicks,
    createTimelineZoom,
    frameToPixels,
    formatTimecode,
    getRulerStep,
    moveClip,
    pixelsToTime,
    timeToPixels,
    trimClip,
    SECOND,
} from "@/lib/timeline";

describe("timeline", () => {
    it("converts milliseconds to pixels using pixels per second", () => {
        const zoom = createTimelineZoom(200);
        expect(timeToPixels(SECOND * 5, zoom)).toBe(zoom.pixelsPerSecond * 5);
        expect(timeToPixels(250, zoom)).toBe(50);
    });
    it("converts frames to evenly spaced pixels", () => {
        const zoom = createTimelineZoom(1_600);
        expect(frameToPixels(1, zoom, 30)).toBeCloseTo(53.333, 3);
        expect(frameToPixels(2, zoom, 30)).toBeCloseTo(106.667, 3);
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

    it("formats timeline timecode from frames", () => {
        expect(formatTimecode(0, 30)).toBe("00:00:00:00");
        expect(formatTimecode(31, 30)).toBe("00:00:01:01");
        expect(formatTimecode(1_830, 30)).toBe("00:01:01:00");
    });

    it("uses one-frame major ticks at the closest zoom", () => {
        const zoom = createTimelineZoom(1_600);
        expect(getRulerStep(zoom, 30)).toMatchObject({
            majorFrameStep: 1,
            minorFrameStep: 1,
            labelMode: "frames",
        });

        const majorTicks = createRulerTicks({
            durationMs: 200,
            fps: 30,
            zoom,
        }).filter((tick) => tick.major);

        expect(majorTicks.slice(0, 4).map((tick) => tick.label)).toEqual(["0f", "1f", "2f", "3f"]);
        expect(majorTicks[1].leftPx).toBeCloseTo(53.333, 3);
        expect(majorTicks[2].leftPx).toBeCloseTo(106.667, 3);
    });

    it("uses two-frame major ticks when single frames would be too dense", () => {
        const zoom = createTimelineZoom(800);
        expect(getRulerStep(zoom, 30)).toMatchObject({
            majorFrameStep: 2,
            minorFrameStep: 1,
            labelMode: "frames",
        });

        const majorTicks = createRulerTicks({
            durationMs: 200,
            fps: 30,
            zoom,
        }).filter((tick) => tick.major);

        expect(majorTicks.slice(0, 3).map((tick) => tick.label)).toEqual(["0f", "2f", "4f"]);
    });

    it("uses timecode labels when the ruler is zoomed to seconds", () => {
        const zoom = createTimelineZoom(100);
        expect(getRulerStep(zoom, 30)).toMatchObject({
            majorFrameStep: 30,
            minorFrameStep: 5,
            labelMode: "timecode",
        });

        const ticks = createRulerTicks({
            durationMs: 2_000,
            fps: 30,
            zoom,
        });

        expect(ticks.filter((tick) => tick.major).map((tick) => tick.label)).toEqual([
            "00:00:00:00",
            "00:00:01:00",
            "00:00:02:00",
        ]);
        expect(ticks.filter((tick) => !tick.major).slice(0, 3).map((tick) => tick.frame)).toEqual([5, 10, 15]);
    });
});
