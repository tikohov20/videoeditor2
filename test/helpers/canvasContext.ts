import { vi } from "vitest";

export function createCanvasContextStub() {
    return {
        resetTransform: vi.fn(),
        translate: vi.fn(),
        rotate: vi.fn(),
        scale: vi.fn(),
        getTransform: vi.fn(() => ({
            a: 1,
            b: 0,
            c: 0,
            d: 1,
            e: 0,
            f: 0,
        })),
    } as unknown as CanvasRenderingContext2D;
}

export function installCanvasContextStub() {
    return vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(createCanvasContextStub());
}
