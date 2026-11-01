/**
 * Export a project to a video file with WebCodecs (via mediabunny).
 *
 * Pipeline: for each output frame -> build scene -> decode exact source frames ->
 * renderScene() on an OffscreenCanvas -> encode. Audio is mixed in windows with an
 * OfflineAudioContext and encoded alongside. Everything runs locally in the browser.
 */
import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  QUALITY_VERY_HIGH,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type Quality,
  type VideoCodec,
} from 'mediabunny';
import type { Id, Project, TimeMs } from '../../core/types';
import { buildAudioPlan, buildScene, type SceneNode } from '../../core/scene';
import { projectDuration } from '../../core/project';
import { renderScene } from '../render/renderer';
import { GifSource, ImageSource, VideoSource, type VisualSource } from '../media/sources';

export type ExportQuality = 'low' | 'medium' | 'high' | 'max';

export interface ExportOptions {
  width: number;
  height: number;
  fps: number;
  quality: ExportQuality;
  /** Range to export (default: whole project). */
  from?: TimeMs;
  to?: TimeMs;
  includeAudio?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: { fraction: number; frame: number; totalFrames: number; stage: 'video' | 'audio' | 'finalizing' }) => void;
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
}

const QUALITIES: Record<ExportQuality, Quality> = { low: QUALITY_LOW, medium: QUALITY_MEDIUM, high: QUALITY_HIGH, max: QUALITY_VERY_HIGH };

export class ExportCancelled extends Error {
  constructor() {
    super('Export cancelled');
  }
}

/** Is video export possible at all in this browser? */
export function exportSupported(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

export async function exportProject(
  project: Project,
  getBlob: (assetId: Id) => Promise<Blob | null>,
  opts: ExportOptions,
): Promise<ExportResult> {
  if (!exportSupported()) throw new Error('This browser does not support video encoding (WebCodecs). Try Chrome, Edge or Safari 17+.');
  const width = even(opts.width);
  const height = even(opts.height);
  const from = opts.from ?? 0;
  const to = Math.max(from + 1, opts.to ?? projectDuration(project));
  const fps = opts.fps;
  const totalFrames = Math.max(1, Math.round(((to - from) / 1000) * fps));
  const check = () => {
    if (opts.signal?.aborted) throw new ExportCancelled();
  };

  // ---- codecs & container --------------------------------------------------
  let container: 'mp4' | 'webm' = 'mp4';
  let videoCodec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height });
  if (!videoCodec) {
    videoCodec = await getFirstEncodableVideoCodec(['vp9', 'vp8', 'av1'], { width, height });
    container = 'webm';
  }
  if (!videoCodec) throw new Error(`No video encoder available for ${width}×${height} in this browser.`);
  if (videoCodec === 'vp8') container = 'webm';

  const audioPlan = opts.includeAudio === false ? [] : buildAudioPlan(project, from, to);
  const audioCodec = audioPlan.length
    ? await getFirstEncodableAudioCodec(container === 'mp4' ? ['aac', 'opus'] : ['opus', 'vorbis'], { numberOfChannels: 2, sampleRate: 48000 })
    : null;

  const output = new Output({
    format: container === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const videoSource = new CanvasSource(canvas, { codec: videoCodec, bitrate: QUALITIES[opts.quality], keyFrameInterval: 2 });
  output.addVideoTrack(videoSource, { frameRate: fps });
  let audioSource: AudioBufferSource | null = null;
  if (audioCodec) {
    audioSource = new AudioBufferSource({ codec: audioCodec, bitrate: QUALITY_HIGH });
    output.addAudioTrack(audioSource);
  }

  // ---- sources ---------------------------------------------------------------
  // Export uses its own full-resolution sources. Video sources decode sequentially per clip.
  const shared = new Map<Id, Promise<VisualSource | null>>();
  const perClip = new Map<Id, Promise<VisualSource | null>>();
  const maxDecode = Math.max(width, height) * 1.5;
  const sourceFor = (node: SceneNode): Promise<VisualSource | null> => {
    const a = node.asset!;
    const map = a.kind === 'video' ? perClip : shared;
    const key = a.kind === 'video' ? node.clip.id : a.id;
    let p = map.get(key);
    if (!p) {
      p = getBlob(a.id).then((b): Promise<VisualSource> | null => {
        if (!b) return null;
        if (a.kind === 'image') return ImageSource.create(b, 8192);
        if (a.kind === 'gif') return GifSource.create(b);
        if (a.kind === 'video') return VideoSource.create(b, maxDecode);
        return null;
      });
      map.set(key, p);
    }
    return p;
  };

  const scale = width / project.settings.width;
  const scaleY = height / project.settings.height;
  try {
    await output.start();

    for (let i = 0; i < totalFrames; i++) {
      check();
      const t = from + (i * 1000) / fps;
      const nodes = buildScene(project, t);
      const frames = new Map<SceneNode, CanvasImageSource | null>();
      await Promise.all(
        nodes.map(async (n) => {
          if (!n.asset) return;
          const src = await sourceFor(n);
          if (!src) return frames.set(n, null);
          if (src instanceof VideoSource) frames.set(n, await src.exactFrame(n.sourceTime));
          else frames.set(n, src.frameAt(n.sourceTime));
        }),
      );
      // Non-uniform output scaling (different aspect) is handled by scaling Y separately.
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (Math.abs(scale - scaleY) > 1e-6) ctx.scale(1, scaleY / scale);
      renderScene(ctx, project.settings, nodes, (n) => frames.get(n) ?? null, { scale });
      await videoSource.add(i / fps, 1 / fps);
      opts.onProgress?.({ fraction: ((i + 1) / totalFrames) * (audioSource ? 0.9 : 0.97), frame: i + 1, totalFrames, stage: 'video' });
    }
    videoSource.close();

    if (audioSource) {
      opts.onProgress?.({ fraction: 0.9, frame: totalFrames, totalFrames, stage: 'audio' });
      await mixAudio(project, getBlob, from, to, audioSource, check);
      audioSource.close();
    }

    opts.onProgress?.({ fraction: 0.98, frame: totalFrames, totalFrames, stage: 'finalizing' });
    await output.finalize();
    const mimeType = container === 'mp4' ? 'video/mp4' : 'video/webm';
    return {
      blob: new Blob([output.target.buffer!], { type: mimeType }),
      mimeType,
      extension: container,
      videoCodec,
      audioCodec,
    };
  } catch (e) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    throw e;
  } finally {
    for (const p of [...shared.values(), ...perClip.values()]) void p.then((s) => s?.dispose()).catch(() => {});
  }
}

const SAMPLE_RATE = 48000;
const WINDOW_S = 10;

/** Mix all audible clips in windows of WINDOW_S seconds and feed them to the encoder. */
async function mixAudio(
  project: Project,
  getBlob: (assetId: Id) => Promise<Blob | null>,
  from: TimeMs,
  to: TimeMs,
  target: AudioBufferSource,
  check: () => void,
) {
  const inputs = new Map<Id, Promise<{ input: Input; sink: AudioBufferSink; first: number } | null>>();
  const open = (assetId: Id) => {
    let p = inputs.get(assetId);
    if (!p) {
      p = (async () => {
        const blob = await getBlob(assetId);
        if (!blob) return null;
        const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
        const track = await input.getPrimaryAudioTrack();
        if (!track || !(await track.canDecode())) return null;
        return { input, sink: new AudioBufferSink(track), first: await track.getFirstTimestamp() };
      })();
      inputs.set(assetId, p);
    }
    return p;
  };

  try {
    for (let w = from; w < to; w += WINDOW_S * 1000) {
      check();
      const wEnd = Math.min(to, w + WINDOW_S * 1000);
      const length = Math.max(1, Math.round(((wEnd - w) / 1000) * SAMPLE_RATE));
      const offline = new OfflineAudioContext(2, length, SAMPLE_RATE);
      for (const node of buildAudioPlan(project, w, wEnd)) {
        const e = await open(node.asset.id);
        if (!e) continue;
        const gain = offline.createGain();
        gain.gain.value = node.volume;
        gain.connect(offline.destination);
        const srcStart = node.sourceOffset;
        const srcEnd = srcStart + (node.timelineEnd - node.timelineStart) / 1000;
        const base = (node.timelineStart - w) / 1000;
        for await (const { buffer, timestamp } of e.sink.buffers(e.first + srcStart, e.first + srcEnd)) {
          const rel = timestamp - e.first - srcStart;
          const when = Math.max(0, base + rel);
          const offset = rel < 0 ? -rel : 0;
          const dur = Math.min(buffer.duration - offset, srcEnd - Math.max(srcStart, timestamp - e.first));
          if (dur <= 0) continue;
          const s = offline.createBufferSource();
          s.buffer = buffer;
          s.connect(gain);
          s.start(when, offset, dur);
        }
      }
      const rendered = await offline.startRendering();
      await target.add(rendered);
    }
  } finally {
    for (const p of inputs.values()) void p.then((e) => e?.input.dispose()).catch(() => {});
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
