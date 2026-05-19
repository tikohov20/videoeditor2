import { RenderItemTypes } from "../../src/lib/shared/types";
import type { CanvasItem } from "../../src/types";

interface CanvasItemOverrides extends Omit<Partial<CanvasItem>, "preview"> {
    preview?: Partial<CanvasItem["preview"]>;
}

function createTestMatrix(overrides: Partial<DOMMatrix> = {}): DOMMatrix {
    const values = {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: 0,
        f: 0,
        ...overrides,
    };
    Object.defineProperty(values, "scale", {
        value: () => values,
        enumerable: false,
    });

    return values as DOMMatrix;
}

export function createCanvasItem(overrides: CanvasItemOverrides = {}): CanvasItem {
    const { preview, ...itemOverrides } = overrides;
    const id = overrides.id ?? 1;
    const width = overrides.width ?? 100;
    const height = overrides.height ?? 50;

    const canvasItem: CanvasItem = {
        id,
        name: "Layer",
        itemType: RenderItemTypes.IMAGE,
        maxDuration: -1,
        duration: 1_000,
        start: 0,
        initialWidth: width,
        initialHeight: height,
        width,
        height,
        x: 0,
        y: 0,
        matrix: createTestMatrix(overrides.matrix),
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        opacity: 1,
        bitMap: null,
        isActive: false,
        isVisible: true,
        isHidden: false,
        preview: {
            id: id + 100,
            src: "preview.png",
            size: 100,
            start: 0,
            renderItemId: id,
            ...preview,
        },
        keyframes: null,
        ...itemOverrides,
    };

    return canvasItem;
}
