import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import canvasItemsState from "../../states/state-2.json";
import { useCanvasItemsStore } from "../../../src/store/canvasItemsStore";
import { useCanvasUtilsStore } from "../../../src/store/canvas/canvasUtilsStore";
import { createCanvasItem } from "../../helpers/canvasItem";
import { CanvasItemAction } from "../../../src/types";
import { useSettingsStore } from "../../../src/store/settingsStore";
import { installCanvasContextStub } from "../../helpers/canvasContext";

vi.mock("@/store/canvas/canvasContextStore.ts", () => {
    return {
        useCanvasContextStore: () => ({
            renderCanvas: vi.fn(),
        }),
    };
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("canvas utils timeline actions", () => {
    beforeEach(() => {
        const pinia = createPinia();
        pinia.state.value = structuredClone(canvasItemsState);
        setActivePinia(pinia);
        installCanvasContextStub();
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

describe("canvas utils canvas selection", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        installCanvasContextStub();
    });

    it("selects the first visible item under the cursor because it renders on top", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const top = createCanvasItem({ id: 1, x: 0, y: 0, width: 100, height: 100 });
        const bottom = createCanvasItem({ id: 2, x: 0, y: 0, width: 100, height: 100 });

        canvasItemsStore.addCanvasItem(top);
        canvasItemsStore.addCanvasItem(bottom);

        const result = canvasUtilsStore.clickOnCanvas(50, 50);

        expect(result.clickedItem.value?.id).toBe(top.id);
        expect(top.isActive).toBe(true);
    });

    it("skips hidden or invisible items during hit testing", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const visible = createCanvasItem({ id: 1, x: 0, y: 0, width: 100, height: 100 });
        const hidden = createCanvasItem({ id: 2, x: 0, y: 0, width: 100, height: 100, isHidden: true });

        canvasItemsStore.addCanvasItem(visible);
        canvasItemsStore.addCanvasItem(hidden);

        const result = canvasUtilsStore.clickOnCanvas(50, 50);

        expect(result.clickedItem.value?.id).toBe(visible.id);
    });

    it("resets drag session state after mouse up", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const settingsStore = useSettingsStore();
        const item = createCanvasItem({ id: 1, x: 10, y: 10 });
        canvasItemsStore.addCanvasItem(item);
        settingsStore.magnetise = false;
        settingsStore.setCanvasSize(1024, 576);
        settingsStore.setCanvasContainerSize(1024, 576);

        canvasUtilsStore.initCanvasItemMouseMoveAction(item, item.x, item.y, 10, 10, CanvasItemAction.DRAG);
        canvasUtilsStore.canvasItemMouseMoveAction({ offsetX: 30, offsetY: 40 } as MouseEvent);
        canvasUtilsStore.resetCanvasItemMouseMoveAction();
        canvasUtilsStore.canvasItemMouseMoveAction({ offsetX: 90, offsetY: 90 } as MouseEvent);

        expect(item.x).toBe(30);
        expect(item.y).toBe(40);
    });
});
