import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderTimestamp } from "@/lib/renderer";
import { createCanvasItem } from "../helpers/canvasItem";

const getFrameMock = vi.hoisted(() => vi.fn());

vi.mock("../../src/lib/parsers", () => ({
    getFrame: getFrameMock,
}));

class TestImageBitmap {
    constructor(readonly id: number) {}
}

class TestVideoFrame {}

function createContext() {
    return {
        reset: vi.fn(),
        resetTransform: vi.fn(),
        setTransform: vi.fn(),
        drawImage: vi.fn(),
        beginPath: vi.fn(),
        stroke: vi.fn(),
        closePath: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        rect: vi.fn(),
        arc: vi.fn(),
        fillText: vi.fn(),
        measureText: vi.fn(() => ({ width: 0 })),
        globalAlpha: 1,
        filter: "none",
    } as unknown as CanvasRenderingContext2D;
}

describe("renderer", () => {
    beforeEach(() => {
        vi.stubGlobal("ImageBitmap", TestImageBitmap);
        vi.stubGlobal("VideoFrame", TestVideoFrame);
        getFrameMock.mockImplementation(async (_timeStamp, item) => new TestImageBitmap(item.id));
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });
    it("draws later render items first so they appear below earlier items", async () => {
        const context = createContext();
        const topItem = createCanvasItem({ id: 1 });
        const bottomItem = createCanvasItem({ id: 2 });
        await renderTimestamp(
            { width: 100, height: 100 } as HTMLCanvasElement,
            context,
            0,
            [topItem, bottomItem],
            false,
        );
        expect(context.drawImage).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: bottomItem.id }), 0, 0);
        expect(context.drawImage).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: topItem.id }), 0, 0);
    });

    it("draws active item edit boxes after every render item", async () => {
        const context = createContext();
        const topItem = createCanvasItem({ id: 1 });
        const bottomItem = createCanvasItem({ id: 2, isActive: true });

        await renderTimestamp(
            { width: 100, height: 100 } as HTMLCanvasElement,
            context,
            0,
            [topItem, bottomItem],
        );

        const secondImageDrawOrder = vi.mocked(context.drawImage).mock.invocationCallOrder[1];
        const firstEditBoxDrawOrder = vi.mocked(context.beginPath).mock.invocationCallOrder[0];

        expect(firstEditBoxDrawOrder).toBeGreaterThan(secondImageDrawOrder);
    });

    it("normalizes decimal timestamps before resolving frames", async () => {
        const context = createContext();
        const item = createCanvasItem({ id: 1 });

        await renderTimestamp(
            { width: 100, height: 100 } as HTMLCanvasElement,
            context,
            33.8,
            [item],
            false,
        );

        expect(getFrameMock).toHaveBeenCalledWith(34, item);
    });
});
