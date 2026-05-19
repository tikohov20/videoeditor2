import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useCanvasItemsStore } from "../../../../src/store/canvasItemsStore";
import { useKeyFramesStore } from "../../../../src/store/canvas/canvasItems/keyFramesStore";
import { createCanvasItem } from "../../../helpers/canvasItem";

describe("canvas item keyframes store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    it("reads keyframes from the canvas item", () => {
        const canvasItems = useCanvasItemsStore();
        const keyFramesStore = useKeyFramesStore();
        const keyframes = { 0: { x: 0 }, 1_000: { x: 100 } };
        canvasItems.addCanvasItem(createCanvasItem({ id: 1, keyframes }));

        expect(keyFramesStore.getKeyFrames(1)).toEqual(keyframes);
        expect(keyFramesStore.getKeyFrames(2)).toBeNull();
    });

    it("writes keyframes to both the lookup map and canvas item", () => {
        const canvasItems = useCanvasItemsStore();
        const keyFramesStore = useKeyFramesStore();
        const keyframes = { 0: { opacity: 1 }, 500: { opacity: 0.5 } };
        canvasItems.addCanvasItem(createCanvasItem({ id: 1 }));

        keyFramesStore.setKeyFrames(1, keyframes);

        expect(keyFramesStore.keyFrames[1]).toEqual(keyframes);
        expect(canvasItems.canvasItem(1)?.keyframes).toEqual(keyframes);
    });
});
