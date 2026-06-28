import { describe, expect, it } from "vitest";
import { handleKeyframes } from "@/lib/keyframes";

describe("keyframes", () => {
    it("normalizes decimal timestamps before interpolation", () => {
        const result = handleKeyframes(49.6, {
            0: { x: 0, y: 0, width: 0, height: 0, opacity: 0, rotation: 0 },
            100: { x: 100, y: 100, width: 100, height: 100, opacity: 1, rotation: 100 },
        });

        expect(result?.x).toBe(50);
        expect(result?.y).toBe(50);
        expect(result?.rotation).toBe(50);
    });
});
