import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useCanvasItemsStore } from "../../src/store/canvasItemsStore";
import { RenderItemTypes } from "../../src/lib/shared/types";
import { createCanvasItem } from "../helpers/canvasItem";
import { installCanvasContextStub, TestDOMMatrix } from "../helpers/canvasContext";
import { CanvasItem } from "@/types";

describe("canvas items store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        installCanvasContextStub();
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.clearAllMocks();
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
    // ?????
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
    it("updateCanvasItemName works", () => {
        const store = useCanvasItemsStore();
        store.addCanvasItem(createCanvasItem({ id: 1, name: "Original" }));
        const item = store.canvasItem(1) as CanvasItem;
        expect(item).toBeTruthy();
        expect(() => store.updateCanvasItemName(999, "Missing")).toThrowError('Item doesnt exist');
        expect(() => store.updateCanvasItemName(1, "")).toThrowError('name is required')
        expect(item.name).toBe("Original");
        store.updateCanvasItemName(1, "Updated");
        expect(store.canvasItem(1)?.name).toBe("Updated");
    });
    it("updateCanvasItemProperties works", () => {
        const store = useCanvasItemsStore();
        store.addCanvasItem(createCanvasItem({
            id: 1,
            itemType: RenderItemTypes.IMAGE,
            initialWidth: 100,
            initialHeight: 50,
        }));
        const updated = store.updateCanvasItemProperties(1, {
            coordinates: { x: 24, y: 32 },
            dimensions: { width: 200, height: 100 },
            rotation: 45,
            opacity: 0.5,
        }) as CanvasItem;
        expect(updated).toBeTruthy();
        expect(updated.x).toBe(24);
        expect(updated.y).toBe(32);
        expect(updated.width).toBe(200);
        expect(updated.height).toBe(100);
        expect(updated.rotation).toBe(45);
        expect(updated.opacity).toBe(0.5);
        expect(updated.scaleX).toBe(2);
        expect(updated.scaleY).toBe(2);
    });
    it("moveCanvasItem works and updates matrix", () => {
        const store = useCanvasItemsStore();
        const item = createCanvasItem({ id: 1, x: 0, y: 0 });
        store.addCanvasItem(item);
        TestDOMMatrix.mockClear();
        const updated = store.moveCanvasItem(1, 40, 55);
        expect(updated.matrix).toBeInstanceOf(DOMMatrix);
        expect(updated.matrix.e).toBe(40);
        expect(updated.matrix.f).toBe(55);
        expect(TestDOMMatrix).toHaveBeenCalled();
        expect(TestDOMMatrix).toHaveBeenLastCalledWith(expect.objectContaining({
            a: 1,
            d: 1,
            e: 40,
            f: 55,
        }));
    });
    it("sets exactly one active item and clears active state", () => {
        const store = useCanvasItemsStore();
        const first = createCanvasItem({ id: 1, isActive: true });
        const second = createCanvasItem({ id: 2 });

        store.addCanvasItem(first);
        store.addCanvasItem(second);

        const activeItem = store.setActiveCanvasItem(second.id);

        expect(activeItem?.id).toBe(second.id);
        expect(first.isActive).toBe(false);
        expect(second.isActive).toBe(true);

        store.clearActiveCanvasItem();

        expect(first.isActive).toBe(false);
        expect(second.isActive).toBe(false);
    });
    // TODO check if we have this usecase and delete.
    if(0)
    it("moves an item without recomputing non-DOMMatrix matrix values", () => {
        const store = useCanvasItemsStore();
        const matrix = { e: 1, f: 2 } as DOMMatrix;
        const item = createCanvasItem({ id: 1, matrix });
        store.addCanvasItem(item);
        const updated = store.moveCanvasItem(1, 40, 50);
        expect(updated.matrix).not.toBeInstanceOf(DOMMatrix);
        expect(updated.matrix.e).toBe(1);
        expect(updated.matrix.f).toBe(2);
        expect(updated.x).toBe(40);
        expect(updated.y).toBe(50);
    });
    it("addOrRemoveKeyFrameToCanvasItem works", () => {
        const store = useCanvasItemsStore();
        store.addCanvasItem(createCanvasItem({ id: 1, x: 10, y: 20 }));
        store.addOrRemoveKeyFrameToCanvasItem(1, 500);
        expect(store.canvasItem(1)?.keyframes?.[0]).toMatchObject({ x: 10, y: 20 });
        expect(store.canvasItem(1)?.keyframes?.[500]).toMatchObject({ x: 10, y: 20 });
        store.addOrRemoveKeyFrameToCanvasItem(1, 500);
        expect(store.canvasItem(1)?.keyframes?.[500]).toBeUndefined();
        expect(store.canvasItem(1)?.keyframes?.[0]).toBeDefined();
    });

    it("stores keyframes under frame-snapped integer timestamps", () => {
        const store = useCanvasItemsStore();
        store.addCanvasItem(createCanvasItem({ id: 1, x: 10, y: 20 }));

        store.addOrRemoveKeyFrameToCanvasItem(1, 34.4);

        expect(store.canvasItem(1)?.keyframes?.[34.4]).toBeUndefined();
        expect(store.canvasItem(1)?.keyframes?.[33]).toMatchObject({ x: 10, y: 20 });
    });
});
