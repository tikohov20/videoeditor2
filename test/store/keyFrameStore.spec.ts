import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useKeyFrameStore } from "../../src/store/keyFrameStore";

describe("keyframe store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    it("stores and retrieves keyframes by canvas item id", () => {
        const store = useKeyFrameStore();
        const keyframes = {
            0: { x: 0, y: 0 },
            500: { x: 20, y: 40 },
        };

        store.setCanvasItemKeyFrames(1, keyframes);

        expect(store.getCanvasItemKeyFrames(1)).toEqual(keyframes);
        expect(store.getCanvasItemKeyFrames(2)).toBeUndefined();
    });
});
