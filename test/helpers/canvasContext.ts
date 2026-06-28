import { vi } from "vitest";

interface MatrixInit {
    a?: number;
    b?: number;
    c?: number;
    d?: number;
    e?: number;
    f?: number;
}

interface TestDOMMatrixInstance {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    f: number;
    m11: number;
    m12: number;
    m21: number;
    m22: number;
    m41: number;
    m42: number;
    is2D: boolean;
    isIdentity: boolean;
    scale: (scaleX?: number, scaleY?: number) => TestDOMMatrixInstance;
}

export const TestDOMMatrix = vi.fn(function TestDOMMatrix(this: TestDOMMatrixInstance, init: MatrixInit = {}) {
    this.a = init.a ?? 1;
    this.b = init.b ?? 0;
    this.c = init.c ?? 0;
    this.d = init.d ?? 1;
    this.e = init.e ?? 0;
    this.f = init.f ?? 0;
    this.m11 = this.a;
    this.m12 = this.b;
    this.m21 = this.c;
    this.m22 = this.d;
    this.m41 = this.e;
    this.m42 = this.f;
    this.is2D = true;
    this.isIdentity = this.a === 1 && this.b === 0 && this.c === 0 && this.d === 1 && this.e === 0 && this.f === 0;
});

TestDOMMatrix.prototype.scale = vi.fn(function scale(this: TestDOMMatrixInstance, scaleX = 1, scaleY = scaleX) {
    return createTestDOMMatrix({
        a: this.a * scaleX,
        b: this.b,
        c: this.c,
        d: this.d * scaleY,
        e: this.e,
        f: this.f,
    });
});

function createTestDOMMatrix(init: MatrixInit = {}): TestDOMMatrixInstance {
    return new TestDOMMatrix(init) as unknown as TestDOMMatrixInstance;
}

class TestCanvasRenderingContext2D {
    private matrix = createTestDOMMatrix();
    resetTransform = vi.fn(() => {
        this.matrix = createTestDOMMatrix();
    });
    translate = vi.fn((x: number, y: number) => {
        this.matrix = createTestDOMMatrix({
            a: this.matrix.a,
            b: this.matrix.b,
            c: this.matrix.c,
            d: this.matrix.d,
            e: this.matrix.e + x,
            f: this.matrix.f + y,
        });
    });
    rotate = vi.fn();
    scale = vi.fn((scaleX: number, scaleY: number) => {
        this.matrix = this.matrix.scale(scaleX, scaleY);
    });
    getTransform = vi.fn(() => this.matrix);
}

class TestOffscreenCanvas {
    getContext() {}
}
export function installDOMMatrixStub() {
    vi.stubGlobal("DOMMatrix", TestDOMMatrix);
    vi.stubGlobal("CanvasRenderingContext2D", TestCanvasRenderingContext2D);
    vi.stubGlobal("OffscreenCanvasRenderingContext2D", TestCanvasRenderingContext2D);
    vi.stubGlobal("OffscreenCanvas", TestOffscreenCanvas);
}

export function createCanvasContextStub() {
    return new TestCanvasRenderingContext2D() as unknown as CanvasRenderingContext2D;
}
export function createOffscreenCanvasContextStub() {
    return new TestCanvasRenderingContext2D() as unknown as OffscreenCanvasRenderingContext2D;
}

export function installCanvasContextStub() {
    installDOMMatrixStub();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(createCanvasContextStub());
    vi.spyOn(OffscreenCanvas.prototype, "getContext").mockReturnValue(createOffscreenCanvasContextStub());
}
