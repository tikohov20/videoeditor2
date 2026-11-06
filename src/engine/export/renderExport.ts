/**
 * The export itself, written to run inside a worker: build scene -> decode exact source frames ->
 * renderScene() on an OffscreenCanvas -> encode -> mux. Sound arrives through `mix`, because
 * OfflineAudioContext only exists on the main thread.
 */
import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  QUALITY_VERY_HIGH,
  StreamTarget,
  TextSubtitleSource,
  WebMOutputFormat,
  type AudioCodec,
  type Quality,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny';
import type { Id, Project, TimeMs } from '../../core/types';
import { buildScene, clipIdOfMatte, type SceneNode } from '../../core/scene';
import { clipEnd, transitionSpan } from '../../core/project';
import { renderScene } from '../render/renderer';
import { GifEncoder } from './gifEncoder';
import { describeError, loadEncoder } from '../media/codecs';
import { GifSource, ImageSource, VideoSource, type VisualSource } from '../media/sources';

export type ExportQuality = 'low' | 'medium' | 'high' | 'max';

export const AUDIO_SAMPLE_RATE = 48000;
const WINDOW_MS = 10_000;

const QUALITIES: Record<ExportQuality, Quality> = { low: QUALITY_LOW, medium: QUALITY_MEDIUM, high: QUALITY_HIGH, max: QUALITY_VERY_HIGH };

export interface ExportCodecs {
  container: 'mp4' | 'webm';
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
  /** Encoders that come from extensions, which the worker must load as well. */
  extensions?: 'aac'[];
  /** Keep see-through areas (VP9 in WebM). */
  alpha?: boolean;
}

export interface RenderJob {
  /** A video file, an animated GIF, or one PNG of the frame at `from`. */
  kind: 'video' | 'gif' | 'frame';
  project: Project;
  /** Visual media used by the project. */
  blobs: Record<Id, Blob>;
  width: number;
  height: number;
  fps: number;
  quality: ExportQuality;
  from: TimeMs;
  to: TimeMs;
  /** Video only. */
  codecs?: ExportCodecs;
  /** Write to `RenderHooks.write` as encoding goes, instead of building the file in memory. */
  stream: boolean;
  /** WebVTT text for a subtitle track. */
  subtitles?: string;
}

export interface RenderHooks {
  mix(from: TimeMs, to: TimeMs): Promise<Float32Array[]>;
  write(chunk: StreamTargetChunk): Promise<void>;
  progress(frame: number, totalFrames: number): void;
}

type Ctx = OffscreenCanvasRenderingContext2D;

/** Draws any moment of the project at full quality. Video decoders are per clip and close as clips end. */
function frameRenderer(job: RenderJob, ctx: Ctx, background = true) {
  const { project, width } = job;
  const shared = new Map<Id, Promise<VisualSource | null>>();
  const perClip = new Map<Id, Promise<VisualSource | null>>();
  const maxDecode = Math.max(width, job.height) * 1.5;
  const sourceFor = (node: SceneNode): Promise<VisualSource | null> => {
    const a = node.asset!;
    const map = a.kind === 'video' ? perClip : shared;
    const key = a.kind === 'video' ? node.clip.id : a.id;
    let p = map.get(key);
    if (!p) {
      const b = job.blobs[a.id];
      const clipName = job.project.clips[clipIdOfMatte(node.clip.id)]?.name ?? a.name;
      p = !b
        ? Promise.reject(new Error(`The media for "${clipName}" is missing from storage.`))
        : a.kind === 'image'
          ? ImageSource.create(b, 8192)
          : a.kind === 'gif'
            ? GifSource.create(b)
            : a.kind === 'video'
              ? VideoSource.create(b, maxDecode)
              : Promise.resolve(null);
      p = p.catch((e) => {
        throw new Error(`Can't export "${clipName}". ${describeError(e)}`);
      });
      map.set(key, p);
    }
    return p;
  };
  const closeFinished = (t: TimeMs) => {
    for (const [id, p] of perClip) {
      const clip = project.clips[clipIdOfMatte(id)];
      // A transition keeps showing the clip for up to half its length after the clip ends.
      const span = transitionSpan(project, clip);
      if ((span?.end ?? clipEnd(clip)) > t) continue;
      perClip.delete(id);
      void p.then((s) => s?.dispose()).catch(() => {});
    }
  };
  const scale = width / project.settings.width;
  return {
    async render(t: TimeMs) {
      closeFinished(t);
      const nodes = buildScene(project, t);
      const frames = new Map<SceneNode, CanvasImageSource | null>();
      await Promise.all(
        nodes.flatMap((n) => (n.matte ? [n, n.matte] : [n])).map(async (n) => {
          if (!n.asset) return;
          const src = await sourceFor(n);
          if (!src) return frames.set(n, null);
          if (src instanceof VideoSource) frames.set(n, await src.exactFrame(n.sourceTime));
          else frames.set(n, src.frameAt(n.sourceTime));
        }),
      );
      if (!background) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      renderScene(ctx, project.settings, nodes, (n) => frames.get(n) ?? null, { scale, background });
    },
    dispose() {
      for (const p of [...shared.values(), ...perClip.values()]) void p.then((s) => s?.dispose()).catch(() => {});
    },
  };
}

const totalFrames = (job: RenderJob) => Math.max(1, Math.round(((job.to - job.from) / 1000) * job.fps));

async function renderFrame(job: RenderJob): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(job.width, job.height);
  const renderer = frameRenderer(job, canvas.getContext('2d', { alpha: false })!);
  try {
    await renderer.render(job.from);
    return await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
  } finally {
    renderer.dispose();
  }
}

async function renderGif(job: RenderJob, hooks: RenderHooks): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(job.width, job.height);
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!;
  const renderer = frameRenderer(job, ctx);
  const total = totalFrames(job);
  const encoder = new GifEncoder(job.width, job.height, Math.max(2, Math.round(100 / job.fps)));
  try {
    for (let frame = 0; frame < total; frame++) {
      await renderer.render(job.from + (frame * 1000) / job.fps);
      encoder.addFrame(ctx.getImageData(0, 0, job.width, job.height).data);
      hooks.progress(frame + 1, total);
    }
    return encoder.finish();
  } finally {
    renderer.dispose();
  }
}

export async function renderExport(job: RenderJob, hooks: RenderHooks): Promise<ArrayBuffer | null> {
  if (job.kind === 'frame') return renderFrame(job);
  if (job.kind === 'gif') return renderGif(job, hooks);
  const { width, height, fps, from, to } = job;
  const codecs = job.codecs!;
  const total = totalFrames(job);
  const target = job.stream ? new StreamTarget(new WritableStream({ write: (c) => hooks.write(c) }), { chunked: true }) : new BufferTarget();
  for (const codec of codecs.extensions ?? []) await loadEncoder(codec);
  const output = new Output({
    // The index goes at the start either way, so the file starts playing at once, even when streamed from
    // the web. Streamed straight to disk, space for it is set aside from the number of packets expected.
    format: codecs.container === 'mp4' ? new Mp4OutputFormat({ fastStart: job.stream ? 'reserve' : 'in-memory' }) : new WebMOutputFormat(),
    target,
  });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: !!codecs.alpha })!;
  const videoSource = new CanvasSource(canvas, { codec: codecs.videoCodec, bitrate: QUALITIES[job.quality], keyFrameInterval: 2, alpha: codecs.alpha ? 'keep' : 'discard' });
  output.addVideoTrack(videoSource, { frameRate: fps, maximumPacketCount: total + 16 });
  const subtitleSource = job.subtitles ? new TextSubtitleSource('webvtt') : null;
  if (subtitleSource) output.addSubtitleTrack(subtitleSource, { name: 'Captions' });
  const audioSource = codecs.audioCodec ? new AudioSampleSource({ codec: codecs.audioCodec, bitrate: QUALITY_HIGH }) : null;
  // Opus packets are the shortest of the codecs used, at 960 samples.
  if (audioSource) output.addAudioTrack(audioSource, { maximumPacketCount: Math.ceil(((to - from) / 1000) * (AUDIO_SAMPLE_RATE / 960)) + 64 });
  const renderer = frameRenderer(job, ctx, !codecs.alpha);

  try {
    // The title and a cover picture, which players and file browsers show.
    await renderer.render(from);
    const cover = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer());
    try {
      output.setMetadataTags({ title: job.project.name, comment: 'Made with VideoEditor', date: new Date(), images: [{ data: cover, mimeType: 'image/jpeg', kind: 'coverFront' }] });
    } catch (e) {
      console.warn('[export] metadata not written', e);
    }
    await output.start();
    if (subtitleSource) {
      await subtitleSource.add(job.subtitles!);
      subtitleSource.close();
    }
    let frame = 0;
    // Sound and picture go in together, window by window, so the muxer never has to hold a whole track back.
    for (let w = from; w < to; w += WINDOW_MS) {
      const wEnd = Math.min(to, w + WINDOW_MS);
      if (audioSource) {
        const channels = await hooks.mix(w, wEnd);
        const data = new Float32Array(channels.length * channels[0].length);
        channels.forEach((c, i) => data.set(c, i * c.length));
        const sample = new AudioSample({
          data,
          format: 'f32-planar',
          numberOfChannels: channels.length,
          sampleRate: AUDIO_SAMPLE_RATE,
          timestamp: (w - from) / 1000,
        });
        await audioSource.add(sample);
        sample.close();
      }
      for (; frame < total; frame++) {
        const t = from + (frame * 1000) / fps;
        if (t >= wEnd && wEnd < to) break;
        await renderer.render(t);
        await videoSource.add(frame / fps, 1 / fps);
        hooks.progress(frame + 1, total);
      }
    }
    videoSource.close();
    audioSource?.close();
    await output.finalize();
    return target instanceof BufferTarget ? target.buffer : null;
  } catch (e) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    throw e;
  } finally {
    renderer.dispose();
  }
}
