import { describe, expect, it } from "vitest";
import {
    frameToTimeMs,
    snapTimeDeltaMsToFrame,
    snapTimeMsToFrame,
    timeMsToFrame,
} from "@/lib/time";

describe("frame time helpers", () => {
    it("converts frames to integer millisecond timestamps", () => {
        expect(frameToTimeMs(0, 30)).toBe(0);
        expect(frameToTimeMs(1, 30)).toBe(33);
        expect(frameToTimeMs(2, 30)).toBe(67);
        expect(frameToTimeMs(30, 30)).toBe(1_000);
    });

    it("converts milliseconds to the nearest frame", () => {
        expect(timeMsToFrame(0, 30)).toBe(0);
        expect(timeMsToFrame(16, 30)).toBe(0);
        expect(timeMsToFrame(17, 30)).toBe(1);
        expect(timeMsToFrame(1_000, 30)).toBe(30);
    });

    it("snaps timestamps and deltas to frame boundaries", () => {
        expect(snapTimeMsToFrame(34, 30)).toBe(33);
        expect(snapTimeMsToFrame(50, 30)).toBe(67);
        expect(snapTimeDeltaMsToFrame(34, 30)).toBe(33);
        expect(snapTimeDeltaMsToFrame(-34, 30)).toBe(-33);
    });
});
