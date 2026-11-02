/**
 * Scene building: project + time -> ordered list of render nodes. Pure, no DOM.
 * The renderer (engine/render) draws these nodes; the exporter uses the exact same path.
 */
import type { Asset, Clip, Id, Project, TimeMs, Transform, TransitionType, VisualClipBase } from './types';
import { resolveTransform } from './keyframes';
import { clipEnd, clipSpeed, fadeFactor, transitionSpan } from './project';

export interface SceneNode {
  clip: Clip;
  /** Asset for media clips. */
  asset?: Asset;
  /** Transform with keyframes applied. */
  transform: Transform;
  /** Time inside the source media (ms) for media clips; time since clip start otherwise. */
  sourceTime: TimeMs;
  /** Set on the two nodes of a running transition, which are always adjacent: 'from', then 'to'. */
  blend?: { side: 'from' | 'to'; type: TransitionType; progress: number };
}

/** Time in the source media that should be shown at timeline `time`. */
export function sourceTimeFor(clip: Clip, asset: Asset | undefined, time: TimeMs): TimeMs {
  const local = time - clip.start;
  if (clip.type !== 'media' || !asset) return local;
  const t = clip.sourceStart + local * clipSpeed(clip);
  if (asset.kind === 'gif' && asset.durationMs) return ((t % asset.durationMs) + asset.durationMs) % asset.durationMs;
  // A transition can reach back before the start of the file.
  return Math.max(0, t);
}

/**
 * Visual nodes active at `time`, in paint order (bottom track first).
 * Audio-only clips and clips on hidden tracks are skipped.
 */
export function buildScene(project: Project, time: TimeMs): SceneNode[] {
  const nodes: SceneNode[] = [];
  const tracks = project.tracks;
  const byTrack = new Map<Id, Clip[]>();
  const blending = new Map<Id, Clip>();
  for (const id in project.clips) {
    const c = project.clips[id];
    // Rough check against the stored length first: this runs for every clip, many times per frame.
    if ('transition' in c && c.transition && Math.abs(time - clipEnd(c)) <= c.transition.duration / 2) {
      const span = transitionSpan(project, c);
      if (span && time >= span.start && time < span.end) blending.set(c.trackId, c);
    }
    if (time < c.start || time >= c.start + c.duration) continue;
    let arr = byTrack.get(c.trackId);
    if (!arr) byTrack.set(c.trackId, (arr = []));
    arr.push(c);
  }
  for (let i = tracks.length - 1; i >= 0; i--) {
    const track = tracks[i];
    if (track.hidden || track.kind !== 'visual') continue;
    const from = blending.get(track.id);
    if (from) {
      const span = transitionSpan(project, from)!;
      const transition = (from as VisualClipBase).transition!;
      const progress = (time - span.start) / (span.end - span.start);
      const a = nodeFor(project, from, time);
      const b = nodeFor(project, span.next, time);
      if (a && b) {
        nodes.push({ ...a, blend: { side: 'from', type: transition.type, progress } }, { ...b, blend: { side: 'to', type: transition.type, progress } });
        continue;
      }
    }
    const clips = byTrack.get(track.id);
    if (!clips) continue;
    for (const clip of clips) {
      const node = nodeFor(project, clip, time);
      if (node && node.transform.opacity > 0) nodes.push(node);
    }
  }
  return nodes;
}

/** `time` may lie just outside the clip, where a transition shows its next or previous frames. */
function nodeFor(project: Project, clip: Clip, time: TimeMs): SceneNode | null {
  const asset = clip.type === 'media' ? project.assets[clip.assetId] : undefined;
  if (clip.type === 'media' && (!asset || asset.kind === 'audio')) return null;
  const base = resolveTransform(clip, time);
  const fade = fadeFactor(clip, Math.max(0, Math.min(clip.duration, time - clip.start)));
  const transform = fade < 1 ? { ...base, opacity: base.opacity * fade } : base;
  return { clip, asset, transform, sourceTime: sourceTimeFor(clip, asset, time) };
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
  speed: number;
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
      sourceOffset: (clip.sourceStart + (timelineStart - clip.start) * clipSpeed(clip)) / 1000,
      timelineStart,
      timelineEnd: Math.min(end, to),
      volume: clip.volume,
      speed: clipSpeed(clip),
    });
  }
  return out;
}
