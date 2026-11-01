import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import canvasItemsState from "../../states/state-2.json";
import { useCanvasItemsStore } from "../../../src/store/canvasItemsStore";
import { useCanvasUtilsStore } from "../../../src/store/canvas/canvasUtilsStore";
import { createCanvasItem } from "../../helpers/canvasItem";
import { CanvasItemAction } from "../../../src/types";
import { useSettingsStore } from "../../../src/store/settingsStore";
import { installCanvasContextStub } from "../../helpers/canvasContext";
import { useTrackStore } from "../../../src/store/trackStore";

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

    it("snaps moved timeline items to the nearest frame", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const canvasItem = canvasItemsStore.canvasItems[0];

        canvasItem.start = 5;
        canvasItem.duration = 1_010;
        canvasItem.preview.start = canvasItem.start;

        canvasUtilsStore.moveTrackItem(canvasItem.id, 515);

        expect(canvasItem.start).toBe(500);
        expect(canvasItem.duration).toBe(1_000);
        expect(canvasItem.preview.start).toBe(500);
    });

    it("trims timeline item starts while preserving their end time", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const canvasItem = canvasItemsStore.canvasItems[0];

        canvasItem.start = 1_000;
        canvasItem.duration = 4_000;

        canvasUtilsStore.resizeTrackItem(canvasItem.id, "start", 750);

        expect(canvasItem.start).toBe(1_767);
        expect(canvasItem.duration).toBe(3_233);
        expect(canvasItem.preview.start).toBe(1_767);
    });

    it("snaps start trims to frame boundaries", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const canvasItem = canvasItemsStore.canvasItems[0];

        canvasItem.start = 5;
        canvasItem.duration = 1_010;
        canvasItem.preview.start = canvasItem.start;

        canvasUtilsStore.resizeTrackItem(canvasItem.id, "start", 20);

        expect(canvasItem.start).toBe(33);
        expect(canvasItem.duration).toBe(967);
        expect(canvasItem.preview.start).toBe(33);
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

    it("snaps end trims to frame boundaries", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const canvasItem = canvasItemsStore.canvasItems[0];

        canvasItem.start = 5;
        canvasItem.duration = 1_010;
        canvasItem.preview.start = canvasItem.start;

        canvasUtilsStore.resizeTrackItem(canvasItem.id, "end", 20);

        expect(canvasItem.start).toBe(0);
        expect(canvasItem.duration).toBe(1_033);
        expect(canvasItem.preview.start).toBe(0);
    });

    it("places an item after a blocking item when moved left over it", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const trackStore = useTrackStore();
        const first = canvasItemsStore.canvasItems[0];
        const second = canvasItemsStore.canvasItems[1];

        first.start = 0;
        first.duration = 1_000;
        first.preview.start = first.start;
        second.start = 1_500;
        second.duration = 1_000;
        second.preview.start = second.start;
        trackStore.createTrack({ itemIds: [first.id, second.id] });

        canvasUtilsStore.moveTrackItem(second.id, 500);

        expect(second.start).toBe(1_000);
        expect(second.preview.start).toBe(1_000);

        canvasUtilsStore.moveTrackItem(second.id, 1_000);

        expect(second.start).toBe(1_000);
        expect(second.preview.start).toBe(1_000);
    });

    it("places an item before a blocking item when moved right over it", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const trackStore = useTrackStore();
        const first = canvasItemsStore.canvasItems[0];
        const second = canvasItemsStore.canvasItems[1];

        first.start = 0;
        first.duration = 1_000;
        first.preview.start = first.start;
        second.start = 1_500;
        second.duration = 1_000;
        second.preview.start = second.start;
        trackStore.createTrack({ itemIds: [first.id, second.id] });

        canvasUtilsStore.moveTrackItem(first.id, 800);

        expect(first.start).toBe(500);
        expect(first.preview.start).toBe(500);
    });

    it("clamps an end resize to the next item boundary", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const trackStore = useTrackStore();
        const first = canvasItemsStore.canvasItems[0];
        const second = canvasItemsStore.canvasItems[1];

        first.start = 0;
        first.duration = 1_000;
        first.preview.start = first.start;
        second.start = 1_500;
        second.duration = 1_000;
        second.preview.start = second.start;
        trackStore.createTrack({ itemIds: [first.id, second.id] });

        canvasUtilsStore.resizeTrackItem(first.id, "end", 1_000);

        expect(first.start).toBe(0);
        expect(first.duration).toBe(1_500);
        expect(first.preview.start).toBe(0);
    });

    it("clamps a start resize to the previous item boundary", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const trackStore = useTrackStore();
        const first = canvasItemsStore.canvasItems[0];
        const second = canvasItemsStore.canvasItems[1];

        first.start = 0;
        first.duration = 1_000;
        first.preview.start = first.start;
        second.start = 1_500;
        second.duration = 1_000;
        second.preview.start = second.start;
        trackStore.createTrack({ itemIds: [first.id, second.id] });

        canvasUtilsStore.resizeTrackItem(second.id, "start", -1_000);

        expect(second.start).toBe(1_000);
        expect(second.duration).toBe(1_500);
        expect(second.preview.start).toBe(1_000);
    });

    it("moves items between tracks when the target track has room", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const trackStore = useTrackStore();
        const canvasItem = canvasItemsStore.canvasItems[0];
        canvasItem.start = 0;
        canvasItem.duration = 1_000;
        canvasItem.preview.start = canvasItem.start;
        const sourceTrackId = trackStore.createTrack({ itemIds: [canvasItem.id] });
        const targetTrackId = trackStore.createTrack({});

        canvasUtilsStore.moveTrackItem(canvasItem.id, 500, targetTrackId);

        expect(canvasItem.start).toBe(500);
        expect(trackStore.tracks.get(sourceTrackId)?.itemIds).toEqual([]);
        expect(trackStore.tracks.get(targetTrackId)?.itemIds).toEqual([canvasItem.id]);
    });

    it("places items at a legal boundary when moved between tracks over another item", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const trackStore = useTrackStore();
        const movingItem = canvasItemsStore.canvasItems[0];
        const existingItem = canvasItemsStore.canvasItems[1];

        movingItem.start = 2_500;
        movingItem.duration = 1_000;
        movingItem.preview.start = movingItem.start;
        existingItem.start = 1_000;
        existingItem.duration = 1_000;
        existingItem.preview.start = existingItem.start;
        const sourceTrackId = trackStore.createTrack({ itemIds: [movingItem.id] });
        const targetTrackId = trackStore.createTrack({ itemIds: [existingItem.id] });

        canvasUtilsStore.moveTrackItem(movingItem.id, 1_500, targetTrackId);

        expect(movingItem.start).toBe(2_000);
        expect(movingItem.preview.start).toBe(2_000);
        expect(trackStore.tracks.get(sourceTrackId)?.itemIds).toEqual([]);
        expect(trackStore.tracks.get(targetTrackId)?.itemIds).toEqual([existingItem.id, movingItem.id]);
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

    it("selects the item on the higher timeline track even when it was added later", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const trackStore = useTrackStore();
        const top = createCanvasItem({ id: 1, x: 0, y: 0, width: 100, height: 100 });
        const bottom = createCanvasItem({ id: 2, x: 0, y: 0, width: 100, height: 100 });

        canvasItemsStore.addCanvasItem(bottom);
        canvasItemsStore.addCanvasItem(top);
        trackStore.createTrack({ name: "Top", itemIds: [top.id] });
        trackStore.createTrack({ name: "Bottom", itemIds: [bottom.id] });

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

    it("clears active item state when clicking empty canvas space", () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const item = createCanvasItem({ id: 1, x: 0, y: 0, width: 100, height: 100 });
        canvasItemsStore.addCanvasItem(item);
        canvasItemsStore.setActiveCanvasItem(item.id);

        const result = canvasUtilsStore.clickOnCanvas(200, 200);

        expect(result.clickedItem.value).toBeNull();
        expect(item.isActive).toBe(false);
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
