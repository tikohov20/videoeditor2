import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useActionHistoryStore } from "../../src/store/actionHistoryStore";
import { useCanvasItemsStore } from "../../src/store/canvasItemsStore";
import { createCanvasItem } from "../helpers/canvasItem";

describe("action history store", () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });

    it("restores a saved canvas item snapshot on undo", () => {
        const canvasItems = useCanvasItemsStore();
        const history = useActionHistoryStore();
        const item = createCanvasItem({ id: 1, x: 10 });

        canvasItems.addCanvasItem(item);
        history.saveCanvasItemAction(item);
        item.x = 40;

        history.moveBack();

        expect(canvasItems.canvasItem(1)?.x).toBe(10);
        expect(history.historyIdArray).toHaveLength(0);
    });

    it("removes an added canvas item on undo", () => {
        const canvasItems = useCanvasItemsStore();
        const history = useActionHistoryStore();
        const item = createCanvasItem({ id: 1 });

        canvasItems.addCanvasItem(item);
        history.saveCanvasItemAdd(item);

        history.moveBack();

        expect(canvasItems.canvasItems).toHaveLength(0);
    });
});
