import { describe, it, expect, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { Scale, useTimeStore } from "../../src/store/timeStore";

describe('time store', () => {
    beforeEach(() => {
        setActivePinia(createPinia())
    })

    it('increments', () => {
        const timeStore = useTimeStore()
        expect(timeStore.timeStamp).toBe(0)
        timeStore.incrementTimeStamp()
        expect(timeStore.timeStamp).toBe(1)
    })

    it('increments by amount', () => {
        const timeStore = useTimeStore()
        timeStore.incrementTimeStamp(10)
        expect(timeStore.timeStamp).toBe(10)
    })

    it("clamps timestamps at zero", () => {
        const timeStore = useTimeStore();

        timeStore.incrementTimeStamp(-10);

        expect(timeStore.timeStamp).toBe(0);
    });

    it("converts pixels to milliseconds using the current zoom", () => {
        const timeStore = useTimeStore();

        timeStore.setTimeStampByPixels(100);

        expect(timeStore.timeStamp).toBe(1_000);
        expect(timeStore.timeStampToPixels).toBe(100);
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
