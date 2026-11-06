/**
 * Heavy, self-contained media work. Runs in a worker (see mediaJobs.ts) so importing never makes the
 * editor stutter: timeline thumbnails, waveform peaks and low-resolution preview copies.
 */
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  canEncodeVideo,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny';
import type { Asset } from '../../core/types';
import { generateFilmstrip, generatePeaks, type Filmstrip } from './importer';
import { denoise } from '../audio/denoise';
import { canDecodeTrack } from './codecs';

/** Videos with a longer side than this get a preview copy of this size. */
export const PROXY_MAX_SIDE = 1280;
const PROXY_FPS = 30;

export const needsProxy = (asset: Asset) => asset.kind === 'video' && Math.max(asset.width ?? 0, asset.height ?? 0) > PROXY_MAX_SIDE;

export type MediaTask = { kind: 'filmstrip'; blob: Blob; durationMs: number } | { kind: 'peaks'; blob: Blob } | { kind: 'proxy'; blob: Blob } | { kind: 'reverse'; blob: Blob } | { kind: 'denoise'; blob: Blob };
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

const REVERSE_WINDOW_S = 0.5;
const REVERSE_MAX_SIDE = 1920;

/** Copy of a file playing backwards, sound included. Decodes short windows from the end, reversing each. */
async function createReversed(blob: Blob, onProgress: (fraction: number) => void): Promise<Blob | null> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const canPlayVideo = !!video && (await canDecodeTrack(video));
    const canPlayAudio = !!audio && (await canDecodeTrack(audio));
    if (!canPlayVideo && !canPlayAudio) return null;
    const duration = await input.computeDuration();

    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    let picture: { sink: CanvasSink; source: CanvasSource; ctx: OffscreenCanvasRenderingContext2D; first: number } | null = null;
    if (video && canPlayVideo) {
      const k = Math.min(1, REVERSE_MAX_SIDE / Math.max(video.displayWidth, video.displayHeight));
      const width = even(video.displayWidth * k);
      const height = even(video.displayHeight * k);
      const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'av1'], { width, height });
      if (!codec) return null;
      const canvas = new OffscreenCanvas(width, height);
      const source = new CanvasSource(canvas, { codec, bitrate: QUALITY_HIGH, keyFrameInterval: 1 });
      output.addVideoTrack(source);
      picture = { sink: new CanvasSink(video, { width, height, fit: 'fill' }), source, ctx: canvas.getContext('2d', { alpha: false })!, first: await video.getFirstTimestamp() };
    }
    let sound: { sink: AudioSampleSink; source: AudioSampleSource; first: number } | null = null;
    if (audio && canPlayAudio) {
      const codec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate });
      if (codec) {
        const source = new AudioSampleSource({ codec, bitrate: QUALITY_HIGH });
        output.addAudioTrack(source);
        sound = { sink: new AudioSampleSink(audio), source, first: await audio.getFirstTimestamp() };
      }
    }

    await output.start();
    const windows = Math.max(1, Math.ceil(duration / REVERSE_WINDOW_S));
    for (let i = windows - 1; i >= 0; i--) {
      const start = i * REVERSE_WINDOW_S;
      const end = Math.min(duration, start + REVERSE_WINDOW_S);
      if (sound) await addReversedSound(sound, start, end, duration);
      if (picture) {
        const frames: { canvas: HTMLCanvasElement | OffscreenCanvas; timestamp: number; duration: number }[] = [];
        for await (const c of picture.sink.canvases(picture.first + start, picture.first + end)) {
          if (c.timestamp >= picture.first + start - 1e-6) frames.push(c);
        }
        for (let f = frames.length - 1; f >= 0; f--) {
          picture.ctx.drawImage(frames[f].canvas, 0, 0);
          const at = duration - (frames[f].timestamp - picture.first) - frames[f].duration;
          await picture.source.add(Math.max(0, at), frames[f].duration);
        }
      }
      onProgress((windows - i) / windows);
    }
    picture?.source.close();
    sound?.source.close();
    await output.finalize();
    return new Blob([output.target.buffer!], { type: 'video/mp4' });
  } finally {
    input.dispose();
  }
}

async function addReversedSound(sound: { sink: AudioSampleSink; source: AudioSampleSource; first: number }, start: number, end: number, duration: number) {
  let channels: number[][] = [];
  let rate = 0;
  for await (const sample of sound.sink.samples(sound.first + start, sound.first + end)) {
    rate = sample.sampleRate;
    // A decoded block can begin before the window or end after it; keep only what belongs here.
    const skip = Math.max(0, Math.round((sound.first + start - sample.timestamp) * rate));
    const stop = Math.min(sample.numberOfFrames, Math.round((sound.first + end - sample.timestamp) * rate));
    if (!channels.length) channels = Array.from({ length: sample.numberOfChannels }, () => []);
    const data = new Float32Array(sample.numberOfFrames);
    channels.forEach((out, c) => {
      sample.copyTo(data, { planeIndex: c, format: 'f32-planar' });
      for (let i = skip; i < stop; i++) out.push(data[i]);
    });
    sample.close();
  }
  if (!channels.length || !channels[0].length) return;
  const length = channels[0].length;
  const data = new Float32Array(length * channels.length);
  channels.forEach((c, n) => {
    for (let i = 0; i < length; i++) data[n * length + i] = c[length - 1 - i];
  });
  const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: channels.length, sampleRate: rate, timestamp: Math.max(0, duration - end) });
  await sound.source.add(sample);
  sample.close();
}

/** A copy of a file's sound with noise reduced, starting at the same moment as the original's sound. */
async function createDenoised(blob: Blob, onProgress: (fraction: number) => void): Promise<Blob | null> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await canDecodeTrack(track))) return null;
    const parts: Float32Array[][] = [];
    let rate = track.sampleRate;
    for await (const sample of new AudioSampleSink(track).samples()) {
      rate = sample.sampleRate;
      const channels = Array.from({ length: sample.numberOfChannels }, (_, c) => {
        const data = new Float32Array(sample.numberOfFrames);
        sample.copyTo(data, { planeIndex: c, format: 'f32-planar' });
        return data;
      });
      parts.push(channels);
      sample.close();
    }
    if (!parts.length) return null;
    const count = parts[0].length;
    const length = parts.reduce((sum, p) => sum + p[0].length, 0);
    const channels = Array.from({ length: count }, (_, c) => {
      const all = new Float32Array(length);
      let at = 0;
      for (const p of parts) {
        all.set(p[c], at);
        at += p[c].length;
      }
      return all;
    });
    const clean = denoise(channels, (f) => onProgress(f * 0.9));

    const codec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: count, sampleRate: rate });
    if (!codec) return null;
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const source = new AudioSampleSource({ codec, bitrate: QUALITY_HIGH });
    output.addAudioTrack(source);
    await output.start();
    const chunk = rate;
    for (let at = 0; at < length; at += chunk) {
      const size = Math.min(chunk, length - at);
      const data = new Float32Array(size * count);
      clean.forEach((c, n) => data.set(c.subarray(at, at + size), n * size));
      const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: count, sampleRate: rate, timestamp: at / rate });
      await source.add(sample);
      sample.close();
    }
    source.close();
    await output.finalize();
    return new Blob([output.target.buffer!], { type: 'audio/mp4' });
  } finally {
    input.dispose();
  }
}

export function runMediaTask(task: MediaTask, onProgress: (fraction: number) => void): Promise<MediaTaskResult> {
  if (task.kind === 'denoise') return createDenoised(task.blob, onProgress);
  if (task.kind === 'reverse') return createReversed(task.blob, onProgress);
  if (task.kind === 'filmstrip') return generateFilmstrip(task.blob, task.durationMs);
  if (task.kind === 'peaks') return generatePeaks(task.blob);
  return createProxy(task.blob, onProgress);
}
