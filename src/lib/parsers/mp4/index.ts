// @ts-ignore
import mp4box from 'mp4box';

type Mp4BoxArrayBuffer = ArrayBuffer & { fileStart: number };

async function parseMp4File(file: File) {
    const mp4BoxFile = mp4box.createFile();
    let config = {};
    let totalSamples: any[] = [];
    let videoInfo: any = {}

    mp4BoxFile.onReady = (info: any) => {
        videoInfo = info;
        const videoTrack = info.videoTracks.find((track: any) => track.type === 'video');
        config = {
            codec: videoTrack.codec.startsWith('vp08') ? 'vp8' : videoTrack.codec,
            codedHeight: videoTrack.video.height,
            codedWidth: videoTrack.video.width,
            description: getTrackDescription(videoTrack, mp4BoxFile),
        }

        mp4BoxFile.setExtractionOptions(videoTrack.id);
        mp4BoxFile.start();
    }

    mp4BoxFile.onSamples = (_id: any, _user: any, samples: any) => {
        for (let i = 0; i < samples.length; i++) {
            delete samples[i].data;
            totalSamples.push(samples[i]);
        }
    }

    const buffer = await file.arrayBuffer() as Mp4BoxArrayBuffer;
    buffer.fileStart = 0;

    mp4BoxFile.appendBuffer(buffer);

    return {
        config,
        samples: totalSamples,
        videoInfo
    }
}

const sleep = (delay) => new Promise((resolve) => setTimeout(resolve, delay))

async function getFrameExtractor(file: File, samples: any[], config: any) {
    if (config.codedHeight > 1440) {
        throw new Error("Video too large...");
    }
    let decodedChunk: Array<VideoFrame> = [];
    let decodedKeyFrame: number | null = null;
    let locked = false;

    const decoder = new VideoDecoder({
        output(frame) {
            decodedChunk.push(frame);
        },
        error(e) {
            decodedChunk = [];
            decodedKeyFrame = null;
            console.log(e);
        },
    });
    const keyFrames = samples.filter(sample => sample.is_sync);
    keyFrames[0].cts = 0; // TODO sometimes it's not 0 ??!!
    decoder.configure({ ...config });

    return {
        async extractFrameAtTimestamp(timestamp: number): Promise<VideoFrame | null> {
            let index = keyFrames.findIndex(frame => {
                return 1e3 * frame.cts / frame.timescale > timestamp
            });

            if (index === -1 || index === 0) return null;

            if (locked) {
                return null;
            }

            if (decodedKeyFrame === index - 1) {
                return decodedChunk.find(frame => frame.timestamp >= timestamp * 1e3) || decodedChunk[decodedChunk.length - 1] as VideoFrame;
            }

            locked = true;
            decodedChunk.forEach(frame => frame.close());
            decodedChunk = [];
            decodedKeyFrame = null;

            const slice = file.slice(keyFrames[index - 1].offset, keyFrames[index].offset);
            const slicedBuffer = await slice.arrayBuffer() as ArrayBuffer;

            const lastIndex = keyFrames[index] ? keyFrames[index].number : samples.length;
            for (let i = keyFrames[index - 1].number; i < lastIndex; i++) {
                decoder.decode(new EncodedVideoChunk({
                    type: samples[i].is_sync ? "key" : "delta",
                    timestamp: 1e6 * samples[i].cts / samples[i].timescale,
                    duration: 1e6 * samples[i].duration / samples[i].timescale,
                    data: new Uint8Array(slicedBuffer.slice(samples[i].offset - keyFrames[index - 1].offset, samples[i].size + samples[i].offset - keyFrames[index - 1].offset))
                }));
            }

            await decoder.flush();

            decodedKeyFrame = index - 1;
            locked = false;
            return decodedChunk.find(frame => frame.timestamp >= timestamp * 1e6) || decodedChunk[decodedChunk.length - 1] as VideoFrame;
        }
    }
}

function getTrackDescription(track: any, mp4BoxFile: any) {
    track = mp4BoxFile.getTrackById(track.id);
    for (const entry of track.mdia.minf.stbl.stsd.entries) {
        const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
        if (box) {
            const stream = new mp4box.DataStream(undefined, 0, mp4box.DataStream.BIG_ENDIAN);
            box.write(stream);
            return new Uint8Array(stream.buffer, 8);  // Remove the box header.
        }
    }
    throw new Error("avcC, hvcC, vpcC, or av1C box not found");
}

export {
    parseMp4File,
    getFrameExtractor
}