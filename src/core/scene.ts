/**
 * Scene building: project + time -> ordered list of render nodes. Pure, no DOM.
 * The renderer (engine/render) draws these nodes; the exporter uses the exact same path.
 */
import type { Asset, Clip, Id, Project, TimeMs, Transform } from './types';
import { resolveTransform } from './keyframes';

export interface SceneNode {
  clip: Clip;
  /** Asset for media clips. */
  asset?: Asset;
  /** Transform with keyframes applied. */
  transform: Transform;
  /** Time inside the source media (ms) for media clips; time since clip start otherwise. */
  sourceTime: TimeMs;
}

/** Time in the source media that should be shown at timeline `time`. */
export function sourceTimeFor(clip: Clip, asset: Asset | undefined, time: TimeMs): TimeMs {
  const local = time - clip.start;
  if (clip.type !== 'media' || !asset) return local;
  const t = clip.sourceStart + local;
  if (asset.kind === 'gif' && asset.durationMs) return ((t % asset.durationMs) + asset.durationMs) % asset.durationMs;
  return t;
}

/**
 * Visual nodes active at `time`, in paint order (bottom track first).
 * Audio-only clips and clips on hidden tracks are skipped.
 */
export function buildScene(project: Project, time: TimeMs): SceneNode[] {
  const nodes: SceneNode[] = [];
  const tracks = project.tracks;
  const byTrack = new Map<Id, Clip[]>();
  for (const id in project.clips) {
    const c = project.clips[id];
    if (time < c.start || time >= c.start + c.duration) continue;
    let arr = byTrack.get(c.trackId);
    if (!arr) byTrack.set(c.trackId, (arr = []));
    arr.push(c);
  }
  for (let i = tracks.length - 1; i >= 0; i--) {
    const track = tracks[i];
    if (track.hidden || track.kind !== 'visual') continue;
    const clips = byTrack.get(track.id);
    if (!clips) continue;
    for (const clip of clips) {
      const asset = clip.type === 'media' ? project.assets[clip.assetId] : undefined;
      if (clip.type === 'media' && (!asset || asset.kind === 'audio')) continue;
      const transform = resolveTransform(clip, time);
      if (transform.opacity <= 0) continue;
      nodes.push({ clip, asset, transform, sourceTime: sourceTimeFor(clip, asset, time) });
    }
  }
  return nodes;
}

export interface AudioNode {
  clip: Clip & { type: 'media' };
  asset: Asset;
  /** Seconds into the source where playback should begin at timeline `from`. */
  sourceOffset: number;
  /** Timeline start of audible portion (ms), >= from. */
  timelineStart: TimeMs;
  /** Timeline end (ms). */
  timelineEnd: TimeMs;
  volume: number;
}

/** Audible clips intersecting [from, to). */
export function buildAudioPlan(project: Project, from: TimeMs, to = Infinity): AudioNode[] {
  const out: AudioNode[] = [];
  const muted = new Set(project.tracks.filter((t) => t.muted).map((t) => t.id));
  for (const id in project.clips) {
    const clip = project.clips[id];
    if (clip.type !== 'media' || muted.has(clip.trackId) || clip.volume <= 0) continue;
    const asset = project.assets[clip.assetId];
    if (!asset || !(asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio))) continue;
    const end = clip.start + clip.duration;
    if (end <= from || clip.start >= to) continue;
    const timelineStart = Math.max(from, clip.start);
    out.push({
      clip,
      asset,
      sourceOffset: (clip.sourceStart + (timelineStart - clip.start)) / 1000,
      timelineStart,
      timelineEnd: Math.min(end, to),
      volume: clip.volume,
    });
  }
  return out;
}
