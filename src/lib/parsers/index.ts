import { getFrame as getImageFrame, parse as parseImage } from "./image.ts";
import { getFrame as getGifFrame, parse as parseGif } from "./gif.ts";
import { getFrame as getTextFrame, parse as parseText } from "./text.ts";
import { getFrame as getVideoFrame, parse as parseVideo } from "./video.ts";
import {
    CanvasSize,
    HtmlFileTypes,
    RenderItem,
    RenderItemGif,
    RenderItemImage,
    RenderItemText,
    RenderItemTypes,
    RenderItemVideo,
} from "../shared/types.ts";
import { isRenderItemVisible } from "../shared/helpers.ts";
import { normalizeTimeMs } from "@/lib/time";

export async function parse(file: File | string, canvasSize: CanvasSize): Promise<RenderItem> {
    if (file instanceof File) {
        const type = file.type;
        switch (type) {
            case HtmlFileTypes.IMAGE_PNG:
            case HtmlFileTypes.IMAGE_JPEG:
            case HtmlFileTypes.IMAGE_WEBP:
                return await parseImage(file, canvasSize);
            case HtmlFileTypes.IMAGE_GIF:
                return await parseGif(file, canvasSize)
            case HtmlFileTypes.VIDEO_MP4:
            case HtmlFileTypes.VIDEO_MOV:
                return await parseVideo(file, canvasSize)
            default:
                throw "File Type Unsupported"
        }
    }
    // TEXT
    return await parseText(file);
}

export function getFrame(timeStamp: number, renderItem: RenderItem) {
    timeStamp = normalizeTimeMs(timeStamp);

    const { itemType } = renderItem;
    if (!isRenderItemVisible(renderItem, timeStamp)) return null;
    switch(itemType) {
        case RenderItemTypes.IMAGE:
            return getImageFrame(renderItem as RenderItemImage)
        case RenderItemTypes.GIF:
            return getGifFrame(timeStamp, renderItem as RenderItemGif);
        case RenderItemTypes.TEXT:
            return getTextFrame(renderItem as RenderItemText)
        case RenderItemTypes.VIDEO:
            return getVideoFrame(timeStamp, renderItem as RenderItemVideo)
        default:
            throw "Item Type Not Supported"
    }
}
