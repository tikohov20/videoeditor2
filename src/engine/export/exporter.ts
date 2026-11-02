/**
 * Export a project to a video file with WebCodecs (via mediabunny). Everything runs locally.
 *
 * Decoding and encoding are hardware-accelerated by the browser where available. The frame loop runs
 * in a worker (renderExport.ts), so the editor stays responsive; audio is mixed here and sent over,
 * because OfflineAudioContext does not exist in workers. Long exports can stream straight to a file.
 */
import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  WavOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny';
import type { Id, Project, TimeMs } from '../../core/types';
import { buildAudioPlan } from '../../core/scene';
import { projectDuration } from '../../core/project';
import { AudioMixer } from './audioMix';
import { AUDIO_SAMPLE_RATE, type ExportCodecs, type ExportQuality, type RenderJob } from './renderExport';
import type { ExportWorkerEvent, ExportWorkerRequest } from './export.worker';

export type { ExportQuality } from './renderExport';

/** Where a streamed export goes; a `FileSystemWritableFileStream` fits. */
export interface ExportFile {
  write(chunk: { type: 'write'; position: number; data: Uint8Array<ArrayBuffer> }): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface ExportOptions {
  width: number;
  height: number;
  fps: number;
  quality: ExportQuality;
  /** Range to export (default: whole project). */
  from?: TimeMs;
  to?: TimeMs;
  includeAudio?: boolean;
  /** Stream the output here instead of building it in memory. */
  file?: ExportFile;
  /** Result of `chooseCodecs`, when the caller needed it early. */
  codecs?: ExportCodecs;
  signal?: AbortSignal;
  onProgress?: (p: { fraction: number; frame: number; totalFrames: number; stage: 'video' | 'finalizing' }) => void;
}

export interface ExportResult {
  /** The file, unless it was streamed to `ExportOptions.file`. */
  blob: Blob | null;
  mimeType: string;
  extension: 'mp4' | 'webm' | 'gif' | 'm4a' | 'wav';
  /** The codecs used, for display. */
  summary: string;
  /** Bytes in the output file. */
  size: number;
}

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled');
  }
}

/** Is video export possible at all in this browser? */
export function exportSupported(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined';
}

const MIX_WINDOW_MS = 10_000;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

const exportRange = (project: Project, opts: Pick<ExportOptions, 'from' | 'to'>) => {
  const from = opts.from ?? 0;
  return { from, to: Math.max(from + 1, opts.to ?? projectDuration(project)) };
};

/** Decide container and codecs. Separate so a save dialog can offer the right file extension. */
export async function chooseCodecs(project: Project, opts: Pick<ExportOptions, 'width' | 'height' | 'from' | 'to' | 'includeAudio'>): Promise<ExportCodecs> {
  const width = even(opts.width);
  const height = even(opts.height);
  let container: 'mp4' | 'webm' = 'mp4';
  let videoCodec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height });
  if (!videoCodec) {
    videoCodec = await getFirstEncodableVideoCodec(['vp9', 'vp8', 'av1'], { width, height });
    container = 'webm';
  }
  if (!videoCodec) throw new Error(`No video encoder available for ${width}×${height} in this browser.`);
  if (videoCodec === 'vp8') container = 'webm';
  const { from, to } = exportRange(project, opts);
  const audible = opts.includeAudio !== false && buildAudioPlan(project, from, to).length > 0;
  const audioCodec = audible
    ? await getFirstEncodableAudioCodec(container === 'mp4' ? ['aac', 'opus'] : ['opus', 'vorbis'], { numberOfChannels: 2, sampleRate: AUDIO_SAMPLE_RATE })
    : null;
  return { container, videoCodec, audioCodec };
}

async function visualBlobs(project: Project, getBlob: (assetId: Id) => Promise<Blob | null>) {
  // Only visual media crosses over; blobs are passed by reference, not copied.
  const blobs: Record<Id, Blob> = {};
  for (const c of Object.values(project.clips)) {
    if (c.type !== 'media' || c.audioOnly || project.assets[c.assetId]?.kind === 'audio') continue;
    for (const id of c.matte ? [c.assetId, c.matte] : [c.assetId]) {
      if (blobs[id]) continue;
      const b = await getBlob(id);
      if (b) blobs[id] = b;
    }
  }
  return blobs;
}

interface WorkerHandlers {
  signal?: AbortSignal;
  mixer?: AudioMixer | null;
  file?: ExportFile;
  onProgress?: ExportOptions['onProgress'];
  onWrite?: (end: number) => void;
}

function runWorker(job: RenderJob, h: WorkerHandlers): Promise<ArrayBuffer | null> {
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
  const post = (m: ExportWorkerRequest, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
  return new Promise<ArrayBuffer | null>((resolve, reject) => {
    h.signal?.addEventListener('abort', () => reject(new ExportCancelled()), { once: true });
    worker.onerror = (e) => reject(new Error(e.message || 'The export worker failed to start'));
    worker.onmessage = async ({ data }: MessageEvent<ExportWorkerEvent>) => {
      try {
        if (data.type === 'progress') {
          h.onProgress?.({ fraction: (data.frame / data.totalFrames) * 0.97, frame: data.frame, totalFrames: data.totalFrames, stage: data.frame === data.totalFrames ? 'finalizing' : 'video' });
        } else if (data.type === 'mix') {
          const channels = await h.mixer!.mix(data.from, data.to);
          post({ type: 'mixed', id: data.id, channels }, channels.map((c) => c.buffer));
        } else if (data.type === 'write') {
          await h.file!.write({ type: 'write', position: data.chunk.position, data: data.chunk.data });
          h.onWrite?.(data.chunk.position + data.chunk.data.byteLength);
          post({ type: 'written', id: data.id });
        } else if (data.type === 'done') resolve(data.buffer);
        else if (data.type === 'error') reject(new Error(data.message));
      } catch (e) {
        reject(e as Error);
      }
    };
    post({ type: 'start', job });
  }).finally(() => worker.terminate());
}

export async function exportProject(project: Project, getBlob: (assetId: Id) => Promise<Blob | null>, opts: ExportOptions): Promise<ExportResult> {
  if (!exportSupported()) throw new Error('This browser does not support video encoding (WebCodecs). Try Chrome, Edge or Safari 17+.');
  if (opts.signal?.aborted) throw new ExportCancelled();
  const width = even(opts.width);
  const height = even(opts.height);
  const { from, to } = exportRange(project, opts);
  const codecs = opts.codecs ?? (await chooseCodecs(project, opts));
  const blobs = await visualBlobs(project, getBlob);
  const mixer = codecs.audioCodec ? new AudioMixer(project, getBlob, from, to) : null;
  let size = 0;

  try {
    const buffer = await runWorker(
      { kind: 'video', project, blobs, width, height, fps: opts.fps, quality: opts.quality, from, to, codecs, stream: !!opts.file },
      { signal: opts.signal, mixer, file: opts.file, onProgress: opts.onProgress, onWrite: (end) => (size = Math.max(size, end)) },
    );
    await opts.file?.close();
    const mimeType = codecs.container === 'mp4' ? 'video/mp4' : 'video/webm';
    return {
      blob: buffer ? new Blob([buffer], { type: mimeType }) : null,
      mimeType,
      extension: codecs.container,
      summary: codecs.audioCodec ? `${codecs.videoCodec} + ${codecs.audioCodec}` : codecs.videoCodec,
      size: buffer ? buffer.byteLength : size,
    };
  } catch (e) {
    await opts.file?.abort().catch(() => {});
    throw e;
  } finally {
    mixer?.dispose();
  }
}

/** Longest side of an exported GIF: they get very large very quickly. */
export const GIF_MAX_SIDE = 640;

export async function exportGif(project: Project, getBlob: (assetId: Id) => Promise<Blob | null>, opts: ExportOptions): Promise<ExportResult> {
  const { from, to } = exportRange(project, opts);
  const k = Math.min(1, GIF_MAX_SIDE / Math.max(opts.width, opts.height));
  const buffer = await runWorker(
    { kind: 'gif', project, blobs: await visualBlobs(project, getBlob), width: even(opts.width * k), height: even(opts.height * k), fps: opts.fps, quality: opts.quality, from, to, stream: false },
    { signal: opts.signal, onProgress: opts.onProgress },
  );
  return { blob: new Blob([buffer!], { type: 'image/gif' }), mimeType: 'image/gif', extension: 'gif', summary: 'gif', size: buffer!.byteLength };
}

/** The sound of the project alone. M4A where the browser can encode AAC, otherwise WAV. */
export async function exportAudio(project: Project, getBlob: (assetId: Id) => Promise<Blob | null>, opts: Pick<ExportOptions, 'from' | 'to' | 'signal' | 'onProgress'>): Promise<ExportResult> {
  const { from, to } = exportRange(project, opts);
  if (!buildAudioPlan(project, from, to).length) throw new Error('There is no audio to export in this range.');
  const aac = await getFirstEncodableAudioCodec(['aac'], { numberOfChannels: 2, sampleRate: AUDIO_SAMPLE_RATE });
  const output = new Output({ format: aac ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WavOutputFormat(), target: new BufferTarget() });
  const source = new AudioSampleSource({ codec: aac ?? 'pcm-s16', bitrate: QUALITY_HIGH });
  output.addAudioTrack(source);
  const mixer = new AudioMixer(project, getBlob, from, to);
  try {
    await output.start();
    const windows = Math.ceil((to - from) / MIX_WINDOW_MS);
    for (let i = 0; i < windows; i++) {
      if (opts.signal?.aborted) throw new ExportCancelled();
      const w = from + i * MIX_WINDOW_MS;
      const channels = await mixer.mix(w, Math.min(to, w + MIX_WINDOW_MS));
      const data = new Float32Array(channels.length * channels[0].length);
      channels.forEach((c, n) => data.set(c, n * c.length));
      const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: channels.length, sampleRate: AUDIO_SAMPLE_RATE, timestamp: (w - from) / 1000 });
      await source.add(sample);
      sample.close();
      opts.onProgress?.({ fraction: ((i + 1) / windows) * 0.97, frame: i + 1, totalFrames: windows, stage: 'video' });
    }
    source.close();
    await output.finalize();
    const buffer = output.target.buffer!;
    const mimeType = aac ? 'audio/mp4' : 'audio/wav';
    return { blob: new Blob([buffer], { type: mimeType }), mimeType, extension: aac ? 'm4a' : 'wav', summary: aac ?? 'wav', size: buffer.byteLength };
  } catch (e) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    throw e;
  } finally {
    mixer.dispose();
  }
}

/** One frame at full project resolution, as a PNG. */
export async function exportFrame(project: Project, getBlob: (assetId: Id) => Promise<Blob | null>, time: TimeMs): Promise<Blob> {
  const { width, height, fps } = project.settings;
  const buffer = await runWorker({ kind: 'frame', project, blobs: await visualBlobs(project, getBlob), width: even(width), height: even(height), fps, quality: 'high', from: time, to: time + 1, stream: false }, {});
  return new Blob([buffer!], { type: 'image/png' });
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
