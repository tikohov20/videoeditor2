/**
 * Runs machine-learning models off the main thread, on the GPU where the browser allows. Models download
 * once, from Hugging Face, when the user first asks for a feature, and stay in the browser's cache.
 * The user's media never leaves the device.
 */
import { ALL_FORMATS, AudioSampleSink, BlobSource, BufferTarget, CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output, QUALITY_MEDIUM, canEncodeVideo } from 'mediabunny';
import { RawImage, env, pipeline, type ProgressInfo } from '@huggingface/transformers';
import type { TranscriptWord } from '../../core/types';
import { canDecodeTrack, decodeAdvice } from '../media/codecs';

export type AiTask =
  | { kind: 'transcribe'; blob: Blob; model: string; language: string | null }
  | { kind: 'matte'; blob: Blob; isVideo: boolean };

export type AiEvent =
  | { type: 'progress'; id: number; stage: 'download' | 'work'; fraction: number }
  | { type: 'done'; id: number; result: unknown }
  | { type: 'error'; id: number; message: string };

declare const __ORT_VERSION__: string;

// The runtime's .wasm is too big to host with the app. The version is pinned to the installed library.
env.backends.onnx.wasm!.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${__ORT_VERSION__}/dist/`;

const scope = self as unknown as {
  postMessage(message: AiEvent): void;
  onmessage: ((e: MessageEvent<{ id: number; task: AiTask }>) => void) | null;
};

type Report = (stage: 'download' | 'work', fraction: number) => void;

/** Per-model download progress across its files, in bytes. */
function downloadProgress(report: Report) {
  const files = new Map<string, { loaded: number; total: number }>();
  return (info: ProgressInfo) => {
    if (info.status !== 'progress' || !('file' in info)) return;
    files.set(info.file, { loaded: info.loaded, total: info.total });
    let loaded = 0;
    let total = 0;
    for (const f of files.values()) {
      loaded += f.loaded;
      total += f.total;
    }
    if (total > 0) report('download', loaded / total);
  };
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  return !!gpu && !!(await gpu.requestAdapter().catch(() => null));
}

const SPEECH_RATE = 16000;

/** The file's sound as mono at the rate speech models expect, with time 0 at the start of the sound. */
async function speechSamples(blob: Blob): Promise<Float32Array> {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('This file has no sound');
    if (!(await canDecodeTrack(track))) throw new Error(decodeAdvice('audio', track.codec));
    const out: number[] = [];
    let acc = 0;
    let count = 0;
    let position = 0;
    for await (const sample of new AudioSampleSink(track).samples()) {
      const step = sample.sampleRate / SPEECH_RATE;
      const channels = Array.from({ length: sample.numberOfChannels }, (_, c) => {
        const d = new Float32Array(sample.numberOfFrames);
        sample.copyTo(d, { planeIndex: c, format: 'f32-planar' });
        return d;
      });
      for (let i = 0; i < sample.numberOfFrames; i++) {
        let v = 0;
        for (const c of channels) v += c[i];
        acc += v / channels.length;
        count++;
        position++;
        // Averaging into each output sample doubles as a simple low-pass filter.
        if (position >= step) {
          position -= step;
          out.push(acc / count);
          acc = 0;
          count = 0;
        }
      }
      sample.close();
    }
    return Float32Array.from(out);
  } finally {
    input.dispose();
  }
}

async function transcribe(task: Extract<AiTask, { kind: 'transcribe' }>, report: Report): Promise<TranscriptWord[]> {
  const audio = await speechSamples(task.blob);
  const webgpu = await hasWebGpu();
  const recognizer = await pipeline('automatic-speech-recognition', task.model, {
    device: webgpu ? 'webgpu' : 'wasm',
    dtype: webgpu ? { encoder_model: 'fp32', decoder_model_merged: 'q8' } : { encoder_model: 'q8', decoder_model_merged: 'q8' },
    progress_callback: downloadProgress(report),
  });
  report('work', 0);
  const result = (await recognizer(audio, {
    return_timestamps: 'word',
    chunk_length_s: 30,
    stride_length_s: 5,
    ...(task.language ? { language: task.language, task: 'transcribe' } : {}),
  } as never)) as unknown as { chunks?: { text: string; timestamp: [number, number | null] }[] };
  await recognizer.dispose();
  return (result.chunks ?? [])
    .map((c) => ({ text: c.text.trim(), start: c.timestamp[0] * 1000, end: (c.timestamp[1] ?? c.timestamp[0] + 0.3) * 1000 }))
    .filter((w) => w.text);
}

const MATTE_MAX_SIDE = 512;
const MATTE_FPS = 15;

/** The subject's mask for one picture, as luminance on `ctx`. */
async function drawMatte(remover: (image: RawImage) => Promise<unknown>, source: OffscreenCanvas, ctx: OffscreenCanvasRenderingContext2D) {
  // Models take three channels: a canvas's alpha would otherwise be read as colour.
  const frame = RawImage.fromCanvas(source as never).rgb();
  const outcome = (await remover(frame)) as RawImage[] | RawImage;
  const cutout = Array.isArray(outcome) ? outcome[0] : outcome;
  const { width, height, data } = cutout;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const channels = data.length / (width * height);
  for (let i = 0; i < width * height; i++) {
    const a = channels === 4 ? data[i * 4 + 3] : data[i * channels];
    pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = a;
    pixels[i * 4 + 3] = 255;
  }
  const bitmap = await createImageBitmap(new ImageData(pixels, width, height));
  ctx.drawImage(bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height);
  bitmap.close();
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** A black-and-white file of where the subject is: a PNG for a picture, a video for a video. */
async function makeMatte(task: Extract<AiTask, { kind: 'matte' }>, report: Report): Promise<Blob | null> {
  // On the CPU: on WebGPU this model gave badly wrong masks (dark hair lost, background kept).
  const remover = (await pipeline('background-removal', 'Xenova/modnet', {
    device: 'wasm',
    // Full precision: the smaller quantized version leaves patches at the edges of shoulders.
    dtype: 'fp32',
    progress_callback: downloadProgress(report),
  })) as unknown as (image: RawImage) => Promise<unknown>;
  report('work', 0);

  if (!task.isVideo) {
    const bitmap = await createImageBitmap(task.blob);
    const k = Math.min(1, MATTE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const source = new OffscreenCanvas(even(bitmap.width * k), even(bitmap.height * k));
    source.getContext('2d')!.drawImage(bitmap, 0, 0, source.width, source.height);
    bitmap.close();
    const out = new OffscreenCanvas(source.width, source.height);
    await drawMatte(remover, source, out.getContext('2d')!);
    report('work', 1);
    return out.convertToBlob({ type: 'image/png' });
  }

  const input = new Input({ source: new BlobSource(task.blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const k = Math.min(1, MATTE_MAX_SIDE / Math.max(track.displayWidth, track.displayHeight));
    const width = even(track.displayWidth * k);
    const height = even(track.displayHeight * k);
    if (!(await canEncodeVideo('avc', { width, height }))) throw new Error('This browser cannot encode H.264');
    const first = await track.getFirstTimestamp();
    const duration = (await input.computeDuration()) - first;
    const sink = new CanvasSink(track, { width, height, fit: 'fill', poolSize: 2 });
    const out = new OffscreenCanvas(width, height);
    const ctx = out.getContext('2d', { alpha: false })!;
    const source = new OffscreenCanvas(width, height);
    const sourceCtx = source.getContext('2d')!;
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const video = new CanvasSource(out, { codec: 'avc', bitrate: QUALITY_MEDIUM, keyFrameInterval: 1 });
    output.addVideoTrack(video, { frameRate: MATTE_FPS });
    await output.start();
    const total = Math.max(1, Math.ceil(duration * MATTE_FPS));
    const times = Array.from({ length: total }, (_, i) => first + i / MATTE_FPS);
    let i = 0;
    for await (const frame of sink.canvasesAtTimestamps(times)) {
      if (frame) {
        sourceCtx.drawImage(frame.canvas, 0, 0, width, height);
        await drawMatte(remover, source, ctx);
      }
      await video.add(i / MATTE_FPS, 1 / MATTE_FPS);
      i++;
      report('work', i / total);
    }
    video.close();
    await output.finalize();
    return new Blob([output.target.buffer!], { type: 'video/mp4' });
  } finally {
    input.dispose();
  }
}

scope.onmessage = async ({ data: { id, task } }) => {
  const report: Report = (stage, fraction) => scope.postMessage({ type: 'progress', id, stage, fraction });
  try {
    const result = task.kind === 'transcribe' ? await transcribe(task, report) : await makeMatte(task, report);
    scope.postMessage({ type: 'done', id, result });
  } catch (e) {
    scope.postMessage({ type: 'error', id, message: (e as Error).message || String(e) });
  }
};
