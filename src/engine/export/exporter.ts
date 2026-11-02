/**
 * Export a project to a video file with WebCodecs (via mediabunny). Everything runs locally.
 *
 * Decoding and encoding are hardware-accelerated by the browser where available. The frame loop runs
 * in a worker (renderExport.ts), so the editor stays responsive; audio is mixed here and sent over,
 * because OfflineAudioContext does not exist in workers. Long exports can stream straight to a file.
 */
import { getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, type AudioCodec, type VideoCodec } from 'mediabunny';
import type { Id, Project, TimeMs } from '../../core/types';
import { buildAudioPlan } from '../../core/scene';
import { projectDuration } from '../../core/project';
import { AudioMixer } from './audioMix';
import { AUDIO_SAMPLE_RATE, type ExportCodecs, type ExportQuality } from './renderExport';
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
  extension: 'mp4' | 'webm';
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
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

export async function exportProject(project: Project, getBlob: (assetId: Id) => Promise<Blob | null>, opts: ExportOptions): Promise<ExportResult> {
  if (!exportSupported()) throw new Error('This browser does not support video encoding (WebCodecs). Try Chrome, Edge or Safari 17+.');
  if (opts.signal?.aborted) throw new ExportCancelled();
  const width = even(opts.width);
  const height = even(opts.height);
  const { from, to } = exportRange(project, opts);
  const codecs = opts.codecs ?? (await chooseCodecs(project, opts));

  // Only visual media crosses over; blobs are passed by reference, not copied.
  const blobs: Record<Id, Blob> = {};
  for (const c of Object.values(project.clips)) {
    if (c.type !== 'media' || c.audioOnly || blobs[c.assetId] || project.assets[c.assetId]?.kind === 'audio') continue;
    const b = await getBlob(c.assetId);
    if (b) blobs[c.assetId] = b;
  }

  const mixer = codecs.audioCodec ? new AudioMixer(project, getBlob, from, to) : null;
  const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' });
  const post = (m: ExportWorkerRequest, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
  let size = 0;

  try {
    const buffer = await new Promise<ArrayBuffer | null>((resolve, reject) => {
      opts.signal?.addEventListener('abort', () => reject(new ExportCancelled()), { once: true });
      worker.onerror = (e) => reject(new Error(e.message || 'The export worker failed to start'));
      worker.onmessage = async ({ data }: MessageEvent<ExportWorkerEvent>) => {
        try {
          if (data.type === 'progress') {
            opts.onProgress?.({ fraction: (data.frame / data.totalFrames) * 0.97, frame: data.frame, totalFrames: data.totalFrames, stage: data.frame === data.totalFrames ? 'finalizing' : 'video' });
          } else if (data.type === 'mix') {
            const channels = await mixer!.mix(data.from, data.to);
            post({ type: 'mixed', id: data.id, channels }, channels.map((c) => c.buffer));
          } else if (data.type === 'write') {
            await opts.file!.write({ type: 'write', position: data.chunk.position, data: data.chunk.data });
            size = Math.max(size, data.chunk.position + data.chunk.data.byteLength);
            post({ type: 'written', id: data.id });
          } else if (data.type === 'done') resolve(data.buffer);
          else if (data.type === 'error') reject(new Error(data.message));
        } catch (e) {
          reject(e as Error);
        }
      };
      post({ type: 'start', job: { project, blobs, width, height, fps: opts.fps, quality: opts.quality, from, to, codecs, stream: !!opts.file } });
    });
    await opts.file?.close();
    const mimeType = codecs.container === 'mp4' ? 'video/mp4' : 'video/webm';
    return {
      blob: buffer ? new Blob([buffer], { type: mimeType }) : null,
      mimeType,
      extension: codecs.container,
      videoCodec: codecs.videoCodec,
      audioCodec: codecs.audioCodec,
      size: buffer ? buffer.byteLength : size,
    };
  } catch (e) {
    await opts.file?.abort().catch(() => {});
    throw e;
  } finally {
    worker.terminate();
    mixer?.dispose();
  }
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
