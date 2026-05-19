import {
    CanvasSize,
    DefaultImagePreviewSize,
    DefaultOpacity,
    DefaultRotation,
    DefaultStart,
    InitialX,
    InitialY,
    RenderItemTypes,
    RenderItemVideo
} from "../shared/types.ts";

import { getIndexMatrix } from "@/lib/shared/helpers.ts";
import { getFrameExtractor, parseMp4File } from "@/lib/parsers/mp4";

export async function parse(file: File, canvasSize: CanvasSize): Promise<RenderItemVideo> {

    const { config, samples, videoInfo } = await parseMp4File(file);
    const frameExtractor = await getFrameExtractor(file, samples, config);

    const id = Math.random();
    const matrix = getIndexMatrix();
    const height = videoInfo.videoTracks[0].video.height;

    let scale = 1;
    if (height > canvasSize.height) {
        scale = canvasSize.height / height;
    }

    matrix.scaleSelf(scale);

    return {
        id,
        name: file.name,
        itemType: RenderItemTypes.VIDEO,
        maxDuration: 1000,
        duration: videoInfo.duration,
        start: DefaultStart,
        initialWidth: videoInfo.videoTracks[0].video.width,
        initialHeight: videoInfo.videoTracks[0].video.height,
        width: Math.round(videoInfo.videoTracks[0].video.width * scale),
        height: Math.round(videoInfo.videoTracks[0].video.height * scale),
        scaleX: scale,
        scaleY: scale,
        x: InitialX,
        y: InitialY,
        bitMap: frameExtractor.extractFrameAtTimestamp,
        preview: {
            id: Math.random(),
            src: 'https://picsum.photos/200/300',
            size: DefaultImagePreviewSize,
            start: DefaultStart,
            renderItemId: id
        },
        videoData: {
            frameCount: videoInfo.videoTracks[0].nb_samples,
            delay: 16.666
        },
        matrix,
        rotation: DefaultRotation,
        opacity: DefaultOpacity,
        keyframes: null,
    }
}


export function getFrame(timeStamp: number, renderItem: RenderItemVideo) {
    // if(!Array.isArray(renderItem.bitMap)) return null;

    // How far along are we in a gif
    const relativeTimeStamp = timeStamp - renderItem.start;
    // const currentFrame = Math.floor(relativeTimeStamp / renderItem.videoData.delay) % renderItem.videoData.frameCount;

    // return renderItem.bitMap[currentFrame];

    return renderItem.bitMap(relativeTimeStamp);
}
