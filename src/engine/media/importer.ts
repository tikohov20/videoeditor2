/**
 * Turning user files into Assets (+ thumbnail), and generating timeline previews
 * (video filmstrips, audio waveform peaks).
 *
 * To support a new file type: add a detector to `detectKind` and a branch to `probeFile`.
 */
import { ALL_FORMATS, AudioSampleSink, BlobSource, CanvasSink, EncodedPacketSink, Input, type InputVideoTrack } from 'mediabunny';
import type { Asset, AssetKind } from '../../core/types';
import { createId } from '../../core/project';
import { readGifInfo } from './sources';
import { canDecodeTrack, decodeAdvice, describeError } from './codecs';

export class ImportError extends Error {}

const EXT_KIND: Record<string, AssetKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', avif: 'image', bmp: 'image', svg: 'image',
  gif: 'gif',
  mp4: 'video', m4v: 'video', mov: 'video', webm: 'video', mkv: 'video',
  mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', oga: 'audio', opus: 'audio', flac: 'audio',
};

export const ACCEPTED_FILE_TYPES = 'image/*,video/*,audio/*,.mkv,.mov,.m4a,.flac,.opus';

export function detectKind(file: { name: string; type: string }): AssetKind | null {
  const t = file.type;
  if (t === 'image/gif') return 'gif';
  if (t.startsWith('image/')) return 'image';
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('audio/')) return 'audio';
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXT_KIND[ext] ?? null;
}

const THUMB_SIZE = 240;

async function canvasToBlob(canvas: HTMLCanvasElement | OffscreenCanvas, quality = 0.8): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', quality));
}

/** Draw `src` into a small canvas (cover-fit square-ish) and encode as JPEG. */
export async function makeThumbnail(src: CanvasImageSource, w: number, h: number, size = THUMB_SIZE): Promise<Blob> {
  const k = Math.min(1, size / Math.max(w, h));
  const c = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return canvasToBlob(c);
}

export interface ProbeResult {
  asset: Asset;
  thumbnail: Blob | null;
  /** Something the user should know, though the file did import. */
  warning?: string;
}

/** Read metadata and make a thumbnail. Throws ImportError with a user-friendly message. */
export async function probeFile(file: File): Promise<ProbeResult> {
  const kind = detectKind(file);
  if (!kind) throw new ImportError(`"${file.name}" is not a supported image, video or audio file.`);
  const base = {
    id: createId('a_'),
    name: file.name,
    kind,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    createdAt: Date.now(),
  };

  try {
    if (kind === 'image') {
      const bmp = await createImageBitmap(file);
      const thumbnail = await makeThumbnail(bmp, bmp.width, bmp.height);
      const asset: Asset = { ...base, width: bmp.width, height: bmp.height };
      bmp.close();
      return { asset, thumbnail };
    }
    if (kind === 'gif') {
      const info = readGifInfo(new Uint8Array(await file.arrayBuffer()));
      const bmp = await createImageBitmap(file);
      const thumbnail = await makeThumbnail(bmp, bmp.width, bmp.height);
      bmp.close();
      return { asset: { ...base, width: info.width, height: info.height, durationMs: info.durationMs }, thumbnail };
    }
    return await probeAv(file, base, kind);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError(`Could not import "${file.name}": ${describeError(e)}`);
  }
}

/** A frame a little way in (the very first is often black), made small. */
async function videoThumbnail(video: InputVideoTrack, durationMs: number): Promise<Blob | null> {
  const sink = new CanvasSink(video, { width: Math.min(THUMB_SIZE * 2, video.displayWidth), fit: 'contain' });
  const first = await video.getFirstTimestamp();
  const frame = await sink.getCanvas(first + Math.min(1, durationMs / 1000 / 10));
  return frame ? makeThumbnail(frame.canvas, frame.canvas.width, frame.canvas.height) : null;
}

/** The thumbnail of media already in a project: backups leave thumbnails out, so a restored project remakes them. */
export async function remakeThumbnail(blob: Blob, asset: Asset): Promise<Blob | null> {
  if (asset.kind === 'audio') return null;
  if (asset.kind === 'image' || asset.kind === 'gif') {
    const bmp = await createImageBitmap(blob);
    try {
      return await makeThumbnail(bmp, bmp.width, bmp.height);
    } finally {
      bmp.close();
    }
  }
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    return video ? await videoThumbnail(video, asset.durationMs ?? 0) : null;
  } finally {
    input.dispose();
  }
}

async function probeAv(file: File, base: Omit<Asset, 'kind'> & { kind: AssetKind }, kind: AssetKind): Promise<ProbeResult> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const durationMs = Math.round((await input.computeDuration()) * 1000);
    if (video && kind !== 'audio') {
      if (!(await canDecodeTrack(video))) throw new ImportError(`Can't import "${file.name}". ${decodeAdvice('video', video.codec)}`);
      const width = video.displayWidth;
      const height = video.displayHeight;
      const thumbnail = await videoThumbnail(video, durationMs);
      const hasAudio = !!audio && (await canDecodeTrack(audio));
      const warnings: string[] = [];
      if (audio && !hasAudio) warnings.push(`"${file.name}" was imported without its sound. ${decodeAdvice('audio', audio.codec)}`);
      const hdr = await video.hasHighDynamicRange().catch(() => false);
      if (hdr) warnings.push(`"${file.name}" is HDR video. The editor works in standard range, so its colours may look washed out or dull, in the preview and in exports.`);
      const frameRate = await video
        .computePacketStats(120)
        .then((s) => Math.round(s.averagePacketRate * 100) / 100)
        .catch(() => undefined);
      return { asset: { ...base, kind: 'video', width, height, durationMs, hasAudio, hdr: hdr || undefined, frameRate }, thumbnail, warning: warnings.join(' ') || undefined };
    }
    if (audio) {
      if (!(await canDecodeTrack(audio))) throw new ImportError(`Can't import "${file.name}". ${decodeAdvice('audio', audio.codec)}`);
      return { asset: { ...base, kind: 'audio', durationMs }, thumbnail: null };
    }
    throw new ImportError(`"${file.name}" has no video or sound in it that can be played.`);
  } finally {
    input.dispose();
  }
}

// ---------------------------------------------------------------------------
// Filmstrip (timeline thumbnails for video)
// ---------------------------------------------------------------------------

export interface Filmstrip {
  /** Horizontal sprite with `count` tiles. */
  sprite: Blob;
  count: number;
  tileWidth: number;
  tileHeight: number;
  /** Source time (ms) of tile i is i * interval. */
  interval: number;
}

/**
 * Timeline thumbnails. Each tile shows the keyframe at or before its time: keyframes decode on their
 * own, which on long videos is many times faster than decoding up to an exact frame.
 */
export async function generateFilmstrip(blob: Blob, durationMs: number, tileHeight = 48, maxTiles = 60): Promise<Filmstrip | null> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const tileWidth = Math.max(8, Math.round((tileHeight * track.displayWidth) / track.displayHeight));
    const count = Math.max(1, Math.min(maxTiles, Math.ceil(durationMs / 1000)));
    const interval = durationMs / count;
    const first = await track.getFirstTimestamp();
    const sink = new CanvasSink(track, { width: tileWidth, height: tileHeight, fit: 'cover' });
    const canvas = new OffscreenCanvas(tileWidth * count, tileHeight);
    const ctx = canvas.getContext('2d')!;
    const times = Array.from({ length: count }, (_, i) => first + (i * interval + interval / 2) / 1000);
    const packets = new EncodedPacketSink(track);
    const keyTimes = await Promise.all(times.map(async (t) => (await packets.getKeyPacket(t))?.timestamp ?? t));
    let i = 0;
    for await (const c of sink.canvasesAtTimestamps(keyTimes)) {
      if (c) ctx.drawImage(c.canvas, i * tileWidth, 0, tileWidth, tileHeight);
      i++;
    }
    return { sprite: await canvasToBlob(canvas, 0.7), count, tileWidth, tileHeight, interval };
  } finally {
    input.dispose();
  }
}

// ---------------------------------------------------------------------------
// Waveform peaks
// ---------------------------------------------------------------------------

export const PEAKS_PER_SECOND = 50;

/** Max absolute amplitude per 1/PEAKS_PER_SECOND bucket (mono mix), values 0..1. */
export async function generatePeaks(blob: Blob): Promise<Float32Array | null> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await canDecodeTrack(track))) return null;
    const duration = await input.computeDuration();
    const first = await track.getFirstTimestamp();
    const peaks = new Float32Array(Math.ceil(duration * PEAKS_PER_SECOND) + 1);
    // Raw samples rather than AudioBuffers, which do not exist inside a worker.
    const sink = new AudioSampleSink(track);
    for await (const sample of sink.samples()) {
      const perBucket = sample.sampleRate / PEAKS_PER_SECOND;
      const startBucket = (sample.timestamp - first) * PEAKS_PER_SECOND;
      const data = new Float32Array(sample.numberOfFrames);
      for (let ch = 0; ch < sample.numberOfChannels; ch++) {
        sample.copyTo(data, { planeIndex: ch, format: 'f32-planar' });
        for (let i = 0; i < data.length; i += 4) {
          const b = Math.floor(startBucket + i / perBucket);
          const v = Math.abs(data[i]);
          if (b >= 0 && b < peaks.length && v > peaks[b]) peaks[b] = v;
        }
      }
      sample.close();
    }
    return peaks;
  } finally {
    input.dispose();
  }
}
