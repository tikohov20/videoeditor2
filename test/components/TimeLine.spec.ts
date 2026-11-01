import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

import TimeLine from "../../src/components/TimeLine.vue";
import { useCanvasItemsStore } from "../../src/store/canvasItemsStore";
import { useCanvasUtilsStore } from "../../src/store/canvas/canvasUtilsStore";
import { createCanvasItem } from "../helpers/canvasItem";
import { installCanvasContextStub } from "../helpers/canvasContext";

describe("TimeLine", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        installCanvasContextStub();
    });

    afterEach(() => {
        window.dispatchEvent(new MouseEvent("mouseup"));
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("selects media track items and clears selection when clicking outside clips", async () => {
        const canvasItemsStore = useCanvasItemsStore();
        const canvasUtilsStore = useCanvasUtilsStore();
        const item = createCanvasItem({ id: 1 });
        canvasItemsStore.addCanvasItem(item);

        const wrapper = mount(TimeLine, {
            props: {
                tracks: [{ id: "track-1", name: "Video", itemIds: [item.id] }],
            },
        });

        await wrapper.find(".media-track-item").trigger("click");

        expect(item.isActive).toBe(true);
        expect(canvasUtilsStore.activeItem?.id).toBe(item.id);

        await wrapper.find(".timeline").trigger("click");

        expect(item.isActive).toBe(false);
        expect(canvasUtilsStore.activeItem).toBeNull();
    });
});
