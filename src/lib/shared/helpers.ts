import { Frame, GifReader } from "omggif";
import { inv } from 'mathjs';
import { RenderItem } from "./types.ts";

export async function createImageBitMapFromHtmlImg(img :HTMLImageElement): Promise<ImageBitmap> {
    const canvas = getOffscreenCanvas(img.width, img.height);
    const ctx = canvas.getContext("2d", {
        desynchronized: true
    });

    if (!ctx) throw "Error";

    ctx.drawImage(img, 0, 0);
    const imageData = ctx.getImageData(0, 0, img.width, img.height);

    return await window.createImageBitmap(imageData);
}

export async function createGifBitMapArrayFromGifReader(gifInfo: GifReader):Promise<ImageBitmap[]> {
    // Canvas is a workaround for Gif quirks :3
    const canvas = new OffscreenCanvas(gifInfo.width, gifInfo.height);
    const ctx = canvas.getContext("2d", {
        desynchronized: true,
        willReadFrequently: true
    });
    if (!ctx) throw "Error";

    return await Promise.all(
        new Array(gifInfo.numFrames()).fill(0).map(async (_, k) => {
            // @ts-ignore
            const frameInfo = gifInfo.frameInfo(k);
            const image = new ImageData(gifInfo.width, gifInfo.height);

            gifInfo.decodeAndBlitFrameRGBA(k, image.data);

            const initialBitMap = await window.createImageBitmap(image);

            ctx.drawImage(initialBitMap, 0, 0, gifInfo.width, gifInfo.height);
            return await window.createImageBitmap(ctx.getImageData(0, 0, gifInfo.width, gifInfo.height));
        })
    );
}

export async function urlFromImageData(imageData: ImageData) {
    const canvas = getOffscreenCanvas(imageData.width, imageData.height);
    const ctx = canvas.getContext("2d", {
        desynchronized: true,
        willReadFrequently: true
    });
    if (!ctx) throw "Error";

    ctx.putImageData(imageData, 0, 0);

    const blob = "convertToBlob" in canvas
        ? await canvas.convertToBlob()
        : await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Could not create blob from canvas")));
        });

    return URL.createObjectURL(blob);
}

export function getFrameInfoArray(gifInfo: GifReader): Array<Frame> {
   return Array(gifInfo.numFrames()).fill(0).map((_, k) => {
        return gifInfo.frameInfo(k);
   })
}

function buildTransformationContext() {
    let transformationContext: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
    return function() {
        if (transformationContext)
            return transformationContext;
        const canvas = getOffscreenCanvas(1, 1);
        let context = canvas.getContext("2d", {
            desynchronized: true,
            willReadFrequently: true
        });
        if (context instanceof OffscreenCanvasRenderingContext2D || context instanceof CanvasRenderingContext2D)
        {
            transformationContext = context;
            return transformationContext;
        }
        console.warn('Couldnt get correct context', context);
        return null;
    }
}
const getTransformationContext = buildTransformationContext();

export function getTransformationMatrix(point: { x: number, y: number, rotation: {angle: number, x: number, y: number}, scaleX: number, scaleY: number }) {
    const ctx = getTransformationContext();
    if(!ctx)
        throw new Error('Couldnt get Transformation Context');
    ctx.resetTransform();
    ctx.translate(point.x, point.y);
    ctx.translate(point.rotation.x, point.rotation.y);
    ctx.rotate(point.rotation.angle * Math.PI / 180);
    ctx.translate(-point.rotation.x, -point.rotation.y);
    ctx.scale(point.scaleX, point.scaleY);
    return ctx.getTransform();
}

export function getIndexMatrix() {
    return getTransformationMatrix({ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: { angle: 0, x: 0, y: 0 }});
}

export function inverseMatrix(matrix: number[][]) {
    return inv(matrix);
}

export function isRenderItemVisible(renderItem: RenderItem, timeStamp: number): boolean {
    return renderItem.start <= timeStamp && timeStamp < renderItem.start + renderItem.duration
}

export function getArrayBufferFromFile(file: File): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.readAsArrayBuffer(file);
        fr.onload = async function() {
            const arrayBuffer = fr.result as ArrayBufferLike;
            resolve(arrayBuffer);
        }
        fr.onerror = function() {
            reject("Error parsing file")
        }
    });
}

export function getOffscreenCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
    if (window.OffscreenCanvas) {
        return new OffscreenCanvas(width, height);
    }
    const canvasElement = document.createElement("canvas");
    canvasElement.width = width;
    canvasElement.height = height;
    return canvasElement;
}
