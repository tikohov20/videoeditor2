/**
 * Exports that can skip rendering. When the export is one untouched video filling the frame, its
 * compressed frames are copied straight into the new file: seconds instead of minutes, with no quality
 * lost. Anything else goes through the normal render.
 */
import { ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp4OutputFormat, Output, StreamTarget } from 'mediabunny';
import { clipEnd, clipSpeed, isNeutralFilter } from '../../core/project';
import type { Id, MediaClip, Project, TimeMs } from '../../core/types';
import type { ExportFile, ExportResult } from './exporter';

/** How far a frame rate may differ and still count as the same. */
const FPS_TOLERANCE = 0.03;
/** Copying must start on a keyframe; within this many seconds of one it may start there instead. */
const KEYFRAME_TOLERANCE = 0.05;

export interface FastExportPlan {
  clip: MediaClip;
  /** Where in the source file the export starts and ends, in seconds. */
  sourceFrom: number;
  sourceTo: number;
  withAudio: boolean;
}

/** The plan when this export can copy instead of render, or null. */
export function planFastExport(project: Project, opts: { width: number; height: number; fps: number; from: TimeMs; to: TimeMs; includeAudio: boolean; transparent?: boolean; subtitles?: boolean }): FastExportPlan | null {
  if (opts.transparent || opts.subtitles) return null;
  const { settings } = project;
  if (opts.width !== settings.width || opts.height !== settings.height) return null;
  const inRange = Object.values(project.clips).filter((c) => clipEnd(c) > opts.from && c.start < opts.to);
  if (inRange.length !== 1 || inRange[0].type !== 'media') return null;
  const clip = inRange[0];
  const asset = project.assets[clip.assetId];
  const track = project.tracks.find((t) => t.id === clip.trackId);
  if (asset?.kind !== 'video' || !track || track.hidden || clip.audioOnly) return null;
  // Copying keeps the file's own size, so it must already be the size being exported.
  if (asset.width !== settings.width || asset.height !== settings.height) return null;
  if (clip.start > opts.from || clipEnd(clip) < opts.to) return null;
  if (!asset.frameRate || Math.abs(asset.frameRate - opts.fps) / opts.fps > FPS_TOLERANCE) return null;
  const t = clip.transform;
  const fillsFrame = t.rotation === 0 && t.opacity === 1 && t.x === settings.width / 2 && t.y === settings.height / 2 && Math.abs(t.width * t.scale - settings.width) < 0.5 && Math.abs(t.height * t.scale - settings.height) < 0.5;
  const untouched =
    clipSpeed(clip) === 1 &&
    !Object.keys(clip.keyframes).length &&
    isNeutralFilter(clip.filter) &&
    !clip.mask && !clip.crop && !clip.flipX && !clip.flipY && !clip.blendMode && !clip.matte &&
    !clip.fadeIn && !clip.fadeOut && !clip.animIn && !clip.animOut && !clip.loop && !clip.transition;
  if (!fillsFrame || !untouched) return null;
  const withAudio = opts.includeAudio && !!asset.hasAudio && !track.muted && clip.volume === 1;
  if (opts.includeAudio && asset.hasAudio && !track.muted && clip.volume !== 1) return null;
  return { clip, sourceFrom: (clip.sourceStart + opts.from - clip.start) / 1000, sourceTo: (clip.sourceStart + opts.to - clip.start) / 1000, withAudio };
}

export async function runFastExport(
  project: Project,
  plan: FastExportPlan,
  getBlob: (assetId: Id) => Promise<Blob | null>,
  opts: { file?: ExportFile; signal?: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<ExportResult> {
  const blob = await getBlob(plan.clip.assetId);
  if (!blob) throw new Error('The video is missing from storage.');
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  let size = 0;
  const target = opts.file
    ? new StreamTarget(
        new WritableStream({
          write: async (c) => {
            await opts.file!.write({ type: 'write', position: c.position, data: c.data });
            size = Math.max(size, c.position + c.data.byteLength);
          },
        }),
        { chunked: true },
      )
    : new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: opts.file ? false : 'in-memory' }), target });
  try {
    const first = (await (await input.getPrimaryVideoTrack())?.getFirstTimestamp()) ?? 0;
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      audio: plan.withAudio ? undefined : { discard: true },
      trim: { start: first + plan.sourceFrom, end: first + plan.sourceTo },
      // Copies when the cut points fall on keyframes; otherwise re-encodes, which is still exact.
      copy: { mode: 'preferred', boundaryPolicy: 'expand', boundaryTolerance: KEYFRAME_TOLERANCE },
      tags: { title: project.name, comment: 'Made with VideoEditor', date: new Date() },
    });
    if (!conversion.isValid) throw new Error('This video cannot be copied into an MP4 file.');
    conversion.onProgress = (p) => opts.onProgress?.(p);
    opts.signal?.addEventListener('abort', () => void conversion.cancel(), { once: true });
    await conversion.execute();
    await opts.file?.close();
    const buffer = target instanceof BufferTarget ? target.buffer : null;
    return {
      blob: buffer ? new Blob([buffer], { type: 'video/mp4' }) : null,
      mimeType: 'video/mp4',
      extension: 'mp4',
      summary: 'copied without re-encoding',
      size: buffer ? buffer.byteLength : size,
    };
  } catch (e) {
    await opts.file?.abort().catch(() => {});
    throw e;
  } finally {
    input.dispose();
  }
}
