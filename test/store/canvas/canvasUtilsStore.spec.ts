import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import canvasItemsState from "../../states/state-2.json";
import { useCanvasItemsStore } from "../../../src/store/canvasItemsStore";
import { useCanvasUtilsStore } from "../../../src/store/canvas/canvasUtilsStore";

vi.mock("@/store/canvas/canvasContextStore.ts", () => {
    return {
        useCanvasContextStore: () => ({
            renderCanvas: vi.fn(),
        }),
    };
});

describe("canvas utils timeline actions", () => {
    beforeEach(() => {
        const pinia = createPinia();
        pinia.state.value = structuredClone(canvasItemsState);
        setActivePinia(pinia);
    });

    it("moves timeline items using milliseconds", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const canvasItem = canvasItemsStore.canvasItems[0];

        canvasUtilsStore.moveTrackItem(canvasItem.id, 2_500);

        expect(canvasItem.start).toBe(2_500);
        expect(canvasItem.duration).toBe(1_000);
        expect(canvasItem.preview.start).toBe(2_500);
    });

    it("trims timeline item starts while preserving their end time", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const canvasItem = canvasItemsStore.canvasItems[0];

        canvasItem.start = 1_000;
        canvasItem.duration = 4_000;

        canvasUtilsStore.resizeTrackItem(canvasItem.id, "start", 750);

        expect(canvasItem.start).toBe(1_750);
        expect(canvasItem.duration).toBe(3_250);
        expect(canvasItem.preview.start).toBe(1_750);
    });

    it("trims timeline item ends by changing duration only", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const canvasItem = canvasItemsStore.canvasItems[0];

        canvasItem.start = 1_000;
        canvasItem.duration = 4_000;

        canvasUtilsStore.resizeTrackItem(canvasItem.id, "end", -1_500);

        expect(canvasItem.start).toBe(1_000);
        expect(canvasItem.duration).toBe(2_500);
        expect(canvasItem.preview.start).toBe(1_000);
    });
});
