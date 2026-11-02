/**
 * Heavy, self-contained media work. Runs in a worker (see mediaJobs.ts) so importing never makes the
 * editor stutter: timeline thumbnails, waveform peaks and low-resolution preview copies.
 */
import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, QUALITY_MEDIUM, canEncodeVideo } from 'mediabunny';
import type { Asset } from '../../core/types';
import { generateFilmstrip, generatePeaks, type Filmstrip } from './importer';

/** Videos with a longer side than this get a preview copy of this size. */
export const PROXY_MAX_SIDE = 1280;
const PROXY_FPS = 30;

export const needsProxy = (asset: Asset) => asset.kind === 'video' && Math.max(asset.width ?? 0, asset.height ?? 0) > PROXY_MAX_SIDE;

export type MediaTask = { kind: 'filmstrip'; blob: Blob; durationMs: number } | { kind: 'peaks'; blob: Blob } | { kind: 'proxy'; blob: Blob };
export type MediaTaskResult = Filmstrip | Float32Array | Blob | null;

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Transcode to a small, frequent-keyframe H.264 file that decodes and seeks far faster than the original. */
async function createProxy(blob: Blob, onProgress: (fraction: number) => void): Promise<Blob | null> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const k = Math.min(1, PROXY_MAX_SIDE / Math.max(track.displayWidth, track.displayHeight));
    const width = even(track.displayWidth * k);
    const height = even(track.displayHeight * k);
    if (!(await canEncodeVideo('avc', { width, height }))) return null;
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      audio: { discard: true },
      video: { width, height, fit: 'fill', codec: 'avc', bitrate: QUALITY_MEDIUM, frameRate: PROXY_FPS, keyFrameInterval: 1, forceTranscode: true },
    });
    if (!conversion.isValid) return null;
    conversion.onProgress = onProgress;
    await conversion.execute();
    return new Blob([output.target.buffer!], { type: 'video/mp4' });
  } finally {
    input.dispose();
  }
}

export function runMediaTask(task: MediaTask, onProgress: (fraction: number) => void): Promise<MediaTaskResult> {
  if (task.kind === 'filmstrip') return generateFilmstrip(task.blob, task.durationMs);
  if (task.kind === 'peaks') return generatePeaks(task.blob);
  return createProxy(task.blob, onProgress);
}
