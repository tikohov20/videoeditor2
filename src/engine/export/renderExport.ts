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
  WebMOutputFormat,
  type AudioCodec,
  type Quality,
  type StreamTargetChunk,
  type VideoCodec,
} from 'mediabunny';
import type { Id, Project, TimeMs } from '../../core/types';
import { buildScene, type SceneNode } from '../../core/scene';
import { clipEnd, transitionSpan } from '../../core/project';
import { renderScene } from '../render/renderer';
import { GifSource, ImageSource, VideoSource, type VisualSource } from '../media/sources';

export type ExportQuality = 'low' | 'medium' | 'high' | 'max';

export const AUDIO_SAMPLE_RATE = 48000;
const WINDOW_MS = 10_000;

const QUALITIES: Record<ExportQuality, Quality> = { low: QUALITY_LOW, medium: QUALITY_MEDIUM, high: QUALITY_HIGH, max: QUALITY_VERY_HIGH };

export interface ExportCodecs {
  container: 'mp4' | 'webm';
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
}

export interface RenderJob {
  project: Project;
  /** Visual media used by the project. */
  blobs: Record<Id, Blob>;
  width: number;
  height: number;
  fps: number;
  quality: ExportQuality;
  from: TimeMs;
  to: TimeMs;
  codecs: ExportCodecs;
  /** Write to `RenderHooks.write` as encoding goes, instead of building the file in memory. */
  stream: boolean;
}

export interface RenderHooks {
  mix(from: TimeMs, to: TimeMs): Promise<Float32Array[]>;
  write(chunk: StreamTargetChunk): Promise<void>;
  progress(frame: number, totalFrames: number): void;
}

export async function renderExport(job: RenderJob, hooks: RenderHooks): Promise<ArrayBuffer | null> {
  const { project, width, height, fps, from, to, codecs } = job;
  const totalFrames = Math.max(1, Math.round(((to - from) / 1000) * fps));
  const target = job.stream ? new StreamTarget(new WritableStream({ write: (c) => hooks.write(c) }), { chunked: true }) : new BufferTarget();
  const output = new Output({
    // Streaming writes the index at the end; a file built in memory can have it up front for fast start.
    format: codecs.container === 'mp4' ? new Mp4OutputFormat({ fastStart: job.stream ? false : 'in-memory' }) : new WebMOutputFormat(),
    target,
  });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const videoSource = new CanvasSource(canvas, { codec: codecs.videoCodec, bitrate: QUALITIES[job.quality], keyFrameInterval: 2 });
  output.addVideoTrack(videoSource, { frameRate: fps });
  const audioSource = codecs.audioCodec ? new AudioSampleSource({ codec: codecs.audioCodec, bitrate: QUALITY_HIGH }) : null;
  if (audioSource) output.addAudioTrack(audioSource);

  // Full-resolution sources. Video decoders are per clip and closed as soon as the clip is over.
  const shared = new Map<Id, Promise<VisualSource | null>>();
  const perClip = new Map<Id, Promise<VisualSource | null>>();
  const maxDecode = Math.max(width, height) * 1.5;
  const sourceFor = (node: SceneNode): Promise<VisualSource | null> => {
    const a = node.asset!;
    const map = a.kind === 'video' ? perClip : shared;
    const key = a.kind === 'video' ? node.clip.id : a.id;
    let p = map.get(key);
    if (!p) {
      const b = job.blobs[a.id];
      p = !b
        ? Promise.resolve(null)
        : a.kind === 'image'
          ? ImageSource.create(b, 8192)
          : a.kind === 'gif'
            ? GifSource.create(b)
            : a.kind === 'video'
              ? VideoSource.create(b, maxDecode)
              : Promise.resolve(null);
      map.set(key, p);
    }
    return p;
  };
  const closeFinished = (t: TimeMs) => {
    for (const [id, p] of perClip) {
      const clip = project.clips[id];
      // A transition keeps showing the clip for up to half its length after the clip ends.
      const span = transitionSpan(project, clip);
      if ((span?.end ?? clipEnd(clip)) > t) continue;
      perClip.delete(id);
      void p.then((s) => s?.dispose()).catch(() => {});
    }
  };

  const scale = width / project.settings.width;
  try {
    await output.start();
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
      for (; frame < totalFrames; frame++) {
        const t = from + (frame * 1000) / fps;
        if (t >= wEnd && wEnd < to) break;
        closeFinished(t);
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
        renderScene(ctx, project.settings, nodes, (n) => frames.get(n) ?? null, { scale });
        await videoSource.add(frame / fps, 1 / fps);
        hooks.progress(frame + 1, totalFrames);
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
    for (const p of [...shared.values(), ...perClip.values()]) void p.then((s) => s?.dispose()).catch(() => {});
  }
}
