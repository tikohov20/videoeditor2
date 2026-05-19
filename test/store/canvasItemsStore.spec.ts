import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useCanvasItemsStore } from "../../src/store/canvasItemsStore";
import { RenderItemTypes } from "../../src/lib/shared/types";
import { createCanvasItem } from "../helpers/canvasItem";
import { installCanvasContextStub } from "../helpers/canvasContext";

describe("canvas items store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        installCanvasContextStub();
    });

    it("adds and removes canvas items in order", () => {
        const store = useCanvasItemsStore();
        const first = createCanvasItem({ id: 1, name: "First" });
        const second = createCanvasItem({ id: 2, name: "Second" });

        store.addCanvasItem(first);
        store.addCanvasItem(second);
        store.removeCanvasItem(first.id);

        expect(store.canvasItems).toEqual([second]);
    });

    it("toggles visibility through one visible/hidden pair", () => {
        const store = useCanvasItemsStore();
        store.addCanvasItem(createCanvasItem({ id: 1, isVisible: true, isHidden: false }));

        store.hideCanvasItem(1);

        expect(store.canvasItem(1)?.isHidden).toBe(true);
        expect(store.canvasItem(1)?.isVisible).toBe(false);

        store.hideCanvasItem(1);

        expect(store.canvasItem(1)?.isHidden).toBe(false);
        expect(store.canvasItem(1)?.isVisible).toBe(true);
    });

    it("renames existing items and ignores missing ids or empty names", () => {
        const store = useCanvasItemsStore();
        store.addCanvasItem(createCanvasItem({ id: 1, name: "Original" }));

        expect(store.updateCanvasItemName(999, "Missing")).toBeUndefined();
        store.updateCanvasItemName(1, "");
        expect(store.canvasItem(1)?.name).toBe("Original");

        store.updateCanvasItemName(1, "Updated");
        expect(store.canvasItem(1)?.name).toBe("Updated");
    });

    it("updates transform properties and keeps text scale normalized", () => {
        const store = useCanvasItemsStore();
        store.addCanvasItem(createCanvasItem({
            id: 1,
            itemType: RenderItemTypes.TEXT,
            initialWidth: 100,
            initialHeight: 50,
        }));

        const updated = store.updateCanvasItemProperties(1, {
            coordinates: { x: 24, y: 32 },
            dimensions: { width: 200, height: 100 },
            rotation: 45,
            opacity: 0.5,
        });

        expect(updated?.x).toBe(24);
        expect(updated?.y).toBe(32);
        expect(updated?.width).toBe(200);
        expect(updated?.height).toBe(100);
        expect(updated?.rotation).toBe(45);
        expect(updated?.opacity).toBe(0.5);
        expect(updated?.scaleX).toBe(1);
        expect(updated?.scaleY).toBe(1);
    });

    it("adds and removes keyframes while creating a baseline keyframe", () => {
        const store = useCanvasItemsStore();
        store.addCanvasItem(createCanvasItem({ id: 1, x: 10, y: 20 }));

        store.addOrRemoveKeyFrameToCanvasItem(1, 500);

        expect(store.canvasItem(1)?.keyframes?.[0]).toMatchObject({ x: 10, y: 20 });
        expect(store.canvasItem(1)?.keyframes?.[500]).toMatchObject({ x: 10, y: 20 });

        store.addOrRemoveKeyFrameToCanvasItem(1, 500);

        expect(store.canvasItem(1)?.keyframes?.[500]).toBeUndefined();
        expect(store.canvasItem(1)?.keyframes?.[0]).toBeDefined();
    });
});
