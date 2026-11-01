import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { DEFAULT_LAYER_TRACK_HEIGHT, useLayoutStore } from "../../../src/store/layout/layoutStore";
import environment from "../../../src/environment";

describe("layout store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    it("starts with explicit canvas dimensions", () => {
        const layout = useLayoutStore();

        expect(layout.canvasData).toEqual({
            width: environment.canvasDefaultWidth,
            height: environment.canvasDefaultHeight,
        });
    });

    it("returns a safe track height for unknown layers", () => {
        const layout = useLayoutStore();

        expect(layout.getLayerTrackHeight(999)).toBe(DEFAULT_LAYER_TRACK_HEIGHT);
    });

    it("stores track heights and canvas size updates", () => {
        const layout = useLayoutStore();

        layout.setLayerTrackHeight(4, 72);
        layout.setLayerTrackHeight("track-1", 96);
        layout.setCanvasSize(1280, 720);

        expect(layout.getLayerTrackHeight(4)).toBe(72);
        expect(layout.getLayerTrackHeight("track-1")).toBe(96);
        expect(layout.canvasData).toEqual({ width: 1280, height: 720 });
    });
});
