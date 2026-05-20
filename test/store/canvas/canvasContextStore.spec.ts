import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import { useCanvasContextStore } from "../../../src/store/canvas/canvasContextStore";
import { useCanvasItemsStore } from "../../../src/store/canvasItemsStore";
import { useTimeStore } from "../../../src/store/timeStore";
import { createCanvasItem } from "../../helpers/canvasItem";
import { installCanvasContextStub } from "../../helpers/canvasContext";

const renderTimestampMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/renderer", () => ({
    renderTimestamp: renderTimestampMock,
}));

describe("canvas context store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        renderTimestampMock.mockReset();
        installCanvasContextStub();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("stores canvas and context refs during setup", () => {
        const store = useCanvasContextStore();
        const canvas = document.createElement("canvas");

        store.setup(canvas);

        expect(store.canvas).toBe(canvas);
        expect(store.context).toBeTruthy();
    });

    it("skips rendering when disabled or uninitialized", async () => {
        const store = useCanvasContextStore();

        await store.renderCanvas();
        expect(renderTimestampMock).not.toHaveBeenCalled();

        store.setup(document.createElement("canvas"));
        store.allowRendering = false;
        await store.renderCanvas();

        expect(renderTimestampMock).not.toHaveBeenCalled();
    });

    it("renders with the current timestamp and canvas items", async () => {
        const context = useCanvasContextStore();
        const time = useTimeStore();
        const canvasItems = useCanvasItemsStore();
        const item = createCanvasItem({ id: 1 });
        const canvas = document.createElement("canvas");

        time.setTimeStamp(250);
        canvasItems.addCanvasItem(item);
        context.setup(canvas);

        await context.renderCanvas();

        expect(renderTimestampMock).toHaveBeenCalledWith(canvas, context.context, 250, [item]);
    });

    it("render watchers respond to time and item changes", async () => {
        const context = useCanvasContextStore();
        const time = useTimeStore();
        const canvasItems = useCanvasItemsStore();

        context.setup(document.createElement("canvas"));
        context.initRenderWatchers();

        time.setTimeStamp(100);
        canvasItems.addCanvasItem(createCanvasItem({ id: 1 }));
        await nextTick();

        expect(renderTimestampMock).toHaveBeenCalled();
    });
});
