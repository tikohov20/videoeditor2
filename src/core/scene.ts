/**
 * Scene building: project + time -> ordered list of render nodes. Pure, no DOM.
 * The renderer (engine/render) draws these nodes; the exporter uses the exact same path.
 */
import type { Asset, Clip, ClipFilter, ClipMask, Id, Project, TimeMs, Transform, TransitionType, VisualClipBase } from './types';
import { clipVolumeAt, resolveFilter, resolveMask, resolveTransform } from './keyframes';
import { animate, type TextReveal } from './animations';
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
  /** Transform before entrance/exit animations and fades: what editing should start from. */
  base?: Transform;
  /** The cut-out's picture for this moment, when the background is removed. */
  matte?: SceneNode;
  /** Mask at this moment, with animated values applied. */
  mask?: ClipMask;
  /** Filter at this moment, with animated values applied. */
  filter?: ClipFilter;
  /** Text clips: how much of the text shows. */
  reveal?: TextReveal;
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
export function buildScene(project: Project, time: TimeMs, includeInvisible = false): SceneNode[] {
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
      if (node && (includeInvisible || node.transform.opacity > 0)) nodes.push(node);
    }
  }
  return nodes;
}

/** Media key of a clip's cut-out. */
export const matteKey = (clipId: Id) => `${clipId}:matte`;
export const clipIdOfMatte = (key: Id) => (key.endsWith(':matte') ? key.slice(0, -6) : key);

/** `time` may lie just outside the clip, where a transition shows its next or previous frames. */
function nodeFor(project: Project, clip: Clip, time: TimeMs): SceneNode | null {
  const asset = clip.type === 'media' ? project.assets[clip.assetId] : undefined;
  if (clip.type === 'media' && (!asset || asset.kind === 'audio')) return null;
  const base = resolveTransform(clip, time);
  const local = Math.max(0, Math.min(clip.duration, time - clip.start));
  const fade = fadeFactor(clip, local);
  const animated = animate(clip, base, local, project.settings);
  const transform = fade < 1 ? { ...animated.transform, opacity: animated.transform.opacity * fade } : animated.transform;
  const node: SceneNode = { clip, asset, base, transform, reveal: animated.reveal, filter: resolveFilter(clip, time), mask: resolveMask(clip, time), sourceTime: sourceTimeFor(clip, asset, time) };
  const matteAsset = clip.type === 'media' && clip.matte ? project.assets[clip.matte] : undefined;
  // A decoder of its own, under a separate key: it runs alongside the clip's.
  if (matteAsset) node.matte = { clip: { ...clip, id: matteKey(clip.id) }, asset: matteAsset, transform, sourceTime: node.sourceTime };
  return node;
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
  /** Transition this clip fades in through, and the one it fades out through. */
  crossIn?: Span;
  crossOut?: Span;
}

interface Span {
  start: TimeMs;
  end: TimeMs;
}

/** Audible clips intersecting [from, to). A clip with a transition keeps sounding into it, cross-faded. */
export function buildAudioPlan(project: Project, from: TimeMs, to = Infinity): AudioNode[] {
  const out: AudioNode[] = [];
  const muted = new Set(project.tracks.filter((t) => t.muted).map((t) => t.id));
  const incoming = new Map<Id, Span>();
  const outgoing = new Map<Id, Span>();
  for (const id in project.clips) {
    const span = transitionSpan(project, project.clips[id]);
    if (!span) continue;
    outgoing.set(id, span);
    incoming.set(span.next.id, span);
  }
  for (const id in project.clips) {
    const clip = project.clips[id];
    if (clip.type !== 'media' || muted.has(clip.trackId) || (clip.volume <= 0 && !clip.keyframes.volume?.length)) continue;
    const asset = project.assets[clip.assetId];
    if (!asset || !(asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio))) continue;
    const speed = clipSpeed(clip);
    const crossIn = incoming.get(id);
    const crossOut = outgoing.get(id);
    // Into a transition only as far as the file has sound.
    const start = crossIn ? Math.max(crossIn.start, clip.start - clip.sourceStart / speed) : clip.start;
    const fileEnd = asset.durationMs == null ? Infinity : clip.start + (asset.durationMs - clip.sourceStart) / speed;
    const end = crossOut ? Math.max(clip.start + clip.duration, Math.min(crossOut.end, fileEnd)) : clip.start + clip.duration;
    if (end <= from || start >= to) continue;
    const timelineStart = Math.max(from, start);
    out.push({
      clip,
      asset,
      sourceOffset: (clip.sourceStart + (timelineStart - clip.start) * speed) / 1000,
      timelineStart,
      timelineEnd: Math.min(end, to),
      volume: clip.volume,
      speed,
      crossIn,
      crossOut,
    });
  }
  return out;
}

/** Does this node's gain change over time? */
export const hasGainAutomation = (n: AudioNode) => !!(n.crossIn || n.crossOut || n.clip.fadeIn || n.clip.fadeOut || n.clip.keyframes.volume?.length);

/** Linear gain of an audio node at timeline time `t`: volume keyframes, fades and transition cross-fades. */
export function audioGainAt(node: AudioNode, t: TimeMs): number {
  const { clip, crossIn, crossOut } = node;
  const local = Math.max(0, Math.min(clip.duration, t - clip.start));
  let gain = clipVolumeAt(clip, local) * fadeFactor(clip, local);
  const ramp = (s: Span) => Math.max(0, Math.min(1, (t - s.start) / (s.end - s.start)));
  if (crossIn) gain *= ramp(crossIn);
  if (crossOut) gain *= 1 - ramp(crossOut);
  return gain;
}
