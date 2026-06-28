import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { Scale, useTimeStore } from "../../src/store/timeStore";

describe('time store', () => {
    beforeEach(() => {
        setActivePinia(createPinia())
    })

    it('increments by frame-sized timestamp amounts', () => {
        const timeStore = useTimeStore()
        expect(timeStore.timeStamp).toBe(0)
        timeStore.incrementTimeStamp(33)
        expect(timeStore.frame).toBe(1)
        expect(timeStore.timeStamp).toBe(33)
    })

    it('sets frames as the preferred source of time', () => {
        const timeStore = useTimeStore()
        timeStore.setFrame(2)
        expect(timeStore.frame).toBe(2)
        expect(timeStore.timeStamp).toBe(67)
    })

    it("clamps timestamps at zero", () => {
        const timeStore = useTimeStore();

        timeStore.incrementTimeStamp(-10);

        expect(timeStore.timeStamp).toBe(0);
        expect(timeStore.frame).toBe(0);
    });

    it("converts pixels to frame-snapped milliseconds using the current zoom", () => {
        const timeStore = useTimeStore();

        timeStore.setTimeStampByPixels(100);

        expect(timeStore.timeStamp).toBe(1_000);
        expect(timeStore.timeStampToPixels).toBe(100);
    });

    it("uses frame geometry for playhead pixels", () => {
        const timeStore = useTimeStore();

        for (let index = 0; index < 4; index++) {
            timeStore.updateScaling(Scale.IN);
        }
        timeStore.setFrame(1);

        expect(timeStore.timeStamp).toBe(33);
        expect(timeStore.timeStampToPixels).toBeCloseTo(53.333, 3);
    });

    it("snaps decimal timestamps to integer frame timestamps", () => {
        const timeStore = useTimeStore();

        timeStore.setTimeStamp(33.8);

        expect(timeStore.frame).toBe(1);
        expect(timeStore.timeStamp).toBe(33);
    });

    it("zooms in and out within safe bounds", () => {
        const timeStore = useTimeStore();

        timeStore.updateScaling(Scale.IN);
        expect(timeStore.timelineScaling).toBe(2);

        for (let index = 0; index < 10; index++) {
            timeStore.updateScaling(Scale.OUT);
        }

        expect(timeStore.timelineScaling).toBe(0.25);
    });
})
