/**
 * Pure document operations: `(project, ...args) => project`.
 *
 * Rules:
 *  - Never mutate the input. Return a new object with structural sharing.
 *  - Return the SAME reference when nothing changed (the editor uses this to skip history entries).
 *  - Keep invariants: clips on one track never overlap, durations >= MIN_CLIP_DURATION,
 *    keyframe arrays sorted, at least one track exists.
 */
import type {
  AnimatableProp,
  Asset,
  Clip,
  Easing,
  Id,
  Project,
  ProjectSettings,
  TimeMs,
  Track,
  TrackKind,
  Transform,
  VisualClipBase,
} from './types';
import {
  MIN_CLIP_DURATION,
  assetFitsTrack,
  clipEnd,
  clipsOnTrack,
  createId,
  createTrack,
  maxClipDuration,
  trackIndex,
} from './project';
import {
  findKeyframeIndex,
  removeKeyframeAt,
  shiftKeyframes,
  splitKeyframes,
  upsertKeyframe,
  evaluateKeyframes,
} from './keyframes';
import { findFreeSlot, overlaps } from './timeline';

const round = (t: number) => Math.round(t * 1000) / 1000;

function setClips(project: Project, clips: Record<Id, Clip>): Project {
  return { ...project, clips };
}

/** Clips on locked tracks are read-only: every clip-editing command below refuses them. */
export function isClipLocked(project: Project, clip: Clip): boolean {
  return !!project.tracks.find((t) => t.id === clip.trackId)?.locked;
}

export function replaceClip(project: Project, clip: Clip): Project {
  if (project.clips[clip.id] === clip) return project;
  return setClips(project, { ...project.clips, [clip.id]: clip });
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

export function renameProject(project: Project, name: string): Project {
  const n = name.trim() || 'Untitled project';
  return n === project.name ? project : { ...project, name: n };
}

export function updateSettings(project: Project, patch: Partial<ProjectSettings>): Project {
  const next = { ...project.settings, ...patch };
  if (Object.keys(patch).every((k) => project.settings[k as keyof ProjectSettings] === next[k as keyof ProjectSettings])) return project;
  return { ...project, settings: next };
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export function addAsset(project: Project, asset: Asset): Project {
  return { ...project, assets: { ...project.assets, [asset.id]: asset } };
}

/** Remove an asset and every clip that uses it. */
export function removeAsset(project: Project, assetId: Id): Project {
  if (!project.assets[assetId]) return project;
  const assets = { ...project.assets };
  delete assets[assetId];
  const clips: Record<Id, Clip> = {};
  for (const id in project.clips) {
    const c = project.clips[id];
    if (!(c.type === 'media' && c.assetId === assetId)) clips[id] = c;
  }
  return { ...project, assets, clips };
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

/** Insert a new track. Default index: top for visual tracks, bottom for audio tracks. */
export function addTrack(project: Project, kind: TrackKind, index?: number): { project: Project; trackId: Id } {
  const sameKind = project.tracks.filter((t) => t.kind === kind).length;
  const track = createTrack(kind, `${kind === 'audio' ? 'Audio' : 'Track'} ${sameKind + 1}`);
  const tracks = [...project.tracks];
  const at = index ?? (kind === 'audio' ? tracks.length : 0);
  tracks.splice(Math.max(0, Math.min(at, tracks.length)), 0, track);
  return { project: { ...project, tracks }, trackId: track.id };
}

export function updateTrack(project: Project, trackId: Id, patch: Partial<Omit<Track, 'id' | 'kind'>>): Project {
  const i = trackIndex(project, trackId);
  if (i < 0) return project;
  const tracks = [...project.tracks];
  tracks[i] = { ...tracks[i], ...patch };
  return { ...project, tracks };
}

/** Remove a track and its clips. The last remaining track cannot be removed. */
export function removeTrack(project: Project, trackId: Id): Project {
  if (project.tracks.length <= 1 || trackIndex(project, trackId) < 0) return project;
  const clips: Record<Id, Clip> = {};
  for (const id in project.clips) if (project.clips[id].trackId !== trackId) clips[id] = project.clips[id];
  return { ...project, tracks: project.tracks.filter((t) => t.id !== trackId), clips };
}

export function moveTrack(project: Project, trackId: Id, toIndex: number): Project {
  const from = trackIndex(project, trackId);
  if (from < 0 || from === toIndex) return project;
  const tracks = [...project.tracks];
  const [t] = tracks.splice(from, 1);
  tracks.splice(Math.max(0, Math.min(toIndex, tracks.length)), 0, t);
  return { ...project, tracks };
}

/** Remove tracks with no clips (keeps at least one track of any kind). */
export function removeEmptyTracks(project: Project): Project {
  const used = new Set(Object.values(project.clips).map((c) => c.trackId));
  const tracks = project.tracks.filter((t) => used.has(t.id));
  if (tracks.length === project.tracks.length) return project;
  return { ...project, tracks: tracks.length ? tracks : [project.tracks[0]] };
}

// ---------------------------------------------------------------------------
// Clip placement
// ---------------------------------------------------------------------------

export function trackKindForClip(project: Project, clip: Clip): TrackKind {
  if (clip.type === 'media' && project.assets[clip.assetId]?.kind === 'audio') return 'audio';
  return 'visual';
}

function clipFitsTrack(project: Project, clip: Clip, track: Track | undefined): boolean {
  if (!track) return false;
  if (clip.type === 'media') {
    const asset = project.assets[clip.assetId];
    return asset ? assetFitsTrack(asset, track.kind) : false;
  }
  return track.kind === 'visual';
}

/**
 * Add a clip at `start`. Prefers `trackId` (if compatible and free near `start`), then any
 * compatible track that is free at exactly `start`, and otherwise creates a new track.
 */
export function insertClip(project: Project, clip: Clip, opts: { trackId?: Id; start?: TimeMs } = {}): Project {
  const start = Math.max(0, round(opts.start ?? clip.start));
  const preferred = opts.trackId ? project.tracks.find((t) => t.id === opts.trackId) : undefined;
  const tryTrack = (t: Track | undefined, exact: boolean): TimeMs | null => {
    if (!t || t.locked || !clipFitsTrack(project, clip, t)) return null;
    return findFreeSlot(project, t.id, start, clip.duration, new Set(), exact ? 0 : clip.duration / 2);
  };
  let target: { trackId: Id; start: TimeMs } | null = null;
  const s = tryTrack(preferred, false);
  if (preferred && s != null) target = { trackId: preferred.id, start: s };
  if (!target) {
    for (const t of project.tracks) {
      const slot = tryTrack(t, true);
      if (slot != null) {
        target = { trackId: t.id, start: slot };
        break;
      }
    }
  }
  let next = project;
  if (!target) {
    const kind = trackKindForClip(project, clip);
    let index: number | undefined;
    if (preferred && clipFitsTrack(project, clip, preferred)) index = trackIndex(project, preferred.id);
    const added = addTrack(project, kind, index);
    next = added.project;
    target = { trackId: added.trackId, start };
  }
  return replaceClip(next, { ...clip, trackId: target.trackId, start: target.start });
}

/**
 * Move one clip to `start` on `trackId` (defaults to its own track). If the spot is taken,
 * the clip snaps to the nearest free slot within half its duration; otherwise the move is rejected.
 */
export function moveClip(project: Project, clipId: Id, start: TimeMs, trackId?: Id): Project {
  const clip = project.clips[clipId];
  if (!clip || isClipLocked(project, clip)) return project;
  const tId = trackId ?? clip.trackId;
  const track = project.tracks.find((t) => t.id === tId);
  if (!clipFitsTrack(project, clip, track) || track!.locked) return project;
  const desired = Math.max(0, round(start));
  const slot = findFreeSlot(project, tId, desired, clip.duration, new Set([clipId]), clip.duration / 2);
  if (slot == null) return project;
  if (slot === clip.start && tId === clip.trackId) return project;
  return replaceClip(project, { ...clip, start: round(slot), trackId: tId });
}

/**
 * Move several clips by the same time delta (each stays on its own track).
 * The move is clamped so no clip goes below 0, and rejected entirely if anything would overlap.
 */
export function moveClipsBy(project: Project, ids: readonly Id[], delta: TimeMs): Project {
  const clips = ids.map((id) => project.clips[id]).filter((c) => c && !isClipLocked(project, c));
  if (!clips.length || delta === 0) return project;
  const minStart = Math.min(...clips.map((c) => c.start));
  const d = Math.max(delta, -minStart);
  if (d === 0) return project;
  const exclude = new Set(clips.map((c) => c.id));
  for (const c of clips) {
    if (overlaps(project, c.trackId, c.start + d, c.duration, exclude)) return project;
  }
  const next = { ...project.clips };
  for (const c of clips) next[c.id] = { ...c, start: round(c.start + d) };
  return setClips(project, next);
}

// ---------------------------------------------------------------------------
// Trim / split
// ---------------------------------------------------------------------------

function neighbours(project: Project, clip: Clip): { prevEnd: TimeMs; nextStart: TimeMs } {
  let prevEnd = 0;
  let nextStart = Infinity;
  for (const c of clipsOnTrack(project, clip.trackId)) {
    if (c.id === clip.id) continue;
    if (clipEnd(c) <= clip.start + 0.001) prevEnd = Math.max(prevEnd, clipEnd(c));
    else if (c.start >= clipEnd(clip) - 0.001) nextStart = Math.min(nextStart, c.start);
  }
  return { prevEnd, nextStart };
}

/** Move the IN point of a clip to `newStart` (keeps the out point fixed). */
export function trimStart(project: Project, clipId: Id, newStart: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!clip || isClipLocked(project, clip)) return project;
  const end = clipEnd(clip);
  const { prevEnd } = neighbours(project, clip);
  let min = prevEnd;
  if (clip.type === 'media') {
    const asset = project.assets[clip.assetId];
    // Video/audio cannot be extended before the beginning of the source.
    if (asset && (asset.kind === 'video' || asset.kind === 'audio')) min = Math.max(min, clip.start - clip.sourceStart);
  }
  const s = round(Math.min(Math.max(newStart, min, 0), end - MIN_CLIP_DURATION));
  if (s === clip.start) return project;
  const delta = s - clip.start;
  const next = {
    ...clip,
    start: s,
    duration: round(end - s),
    keyframes: shiftKeyframes(clip.keyframes, -delta),
  } as Clip;
  if (next.type === 'media') next.sourceStart = round(Math.max(0, (clip as typeof next).sourceStart + delta));
  return replaceClip(project, next);
}

/** Move the OUT point of a clip to `newEnd` (keeps the in point fixed). */
export function trimEnd(project: Project, clipId: Id, newEnd: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!clip || isClipLocked(project, clip)) return project;
  const { nextStart } = neighbours(project, clip);
  const maxEnd = Math.min(nextStart, clip.start + maxClipDuration(project, clip));
  const e = round(Math.max(Math.min(newEnd, maxEnd), clip.start + MIN_CLIP_DURATION));
  const duration = round(e - clip.start);
  if (duration === clip.duration) return project;
  return replaceClip(project, { ...clip, duration });
}

/** Split a clip at absolute `time`. Returns the new right-hand clip id (or null if not splittable there). */
export function splitClip(project: Project, clipId: Id, time: TimeMs): { project: Project; newId: Id | null } {
  const clip = project.clips[clipId];
  if (!clip) return { project, newId: null };
  const local = round(time - clip.start);
  if (local < MIN_CLIP_DURATION || clip.duration - local < MIN_CLIP_DURATION) return { project, newId: null };
  const [kl, kr] = splitKeyframes(clip.keyframes, local);
  const left = { ...clip, duration: local, keyframes: kl } as Clip;
  const right = { ...clip, id: createId('c_'), start: round(clip.start + local), duration: round(clip.duration - local), keyframes: kr } as Clip;
  if (right.type === 'media' && clip.type === 'media') right.sourceStart = round(clip.sourceStart + local);
  const clips = { ...project.clips, [left.id]: left, [right.id]: right };
  return { project: setClips(project, clips), newId: right.id };
}

/** Split every selected clip that crosses `time` (or every clip on unlocked tracks when ids is empty). */
export function splitAt(project: Project, time: TimeMs, ids?: readonly Id[]): { project: Project; newIds: Id[] } {
  const locked = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
  const candidates = (ids && ids.length ? ids : Object.keys(project.clips)).filter((id) => {
    const c = project.clips[id];
    return c && !locked.has(c.trackId) && time > c.start && time < clipEnd(c);
  });
  let next = project;
  const newIds: Id[] = [];
  for (const id of candidates) {
    const r = splitClip(next, id, time);
    next = r.project;
    if (r.newId) newIds.push(r.newId);
  }
  return { project: next, newIds };
}

export function deleteClips(project: Project, ids: readonly Id[]): Project {
  const present = ids.filter((id) => project.clips[id] && !isClipLocked(project, project.clips[id]));
  if (!present.length) return project;
  const clips = { ...project.clips };
  for (const id of present) delete clips[id];
  return setClips(project, clips);
}

/** Delete clips and close the gaps they leave on their tracks. */
export function rippleDelete(project: Project, ids: readonly Id[]): Project {
  let next = project;
  const removed = ids.map((id) => project.clips[id]).filter((c) => c && !isClipLocked(project, c)).sort((a, b) => b.start - a.start);
  for (const c of removed) {
    next = deleteClips(next, [c.id]);
    const later = clipsOnTrack(next, c.trackId).filter((o) => o.start >= clipEnd(c) - 0.001);
    if (later.length) {
      const clips = { ...next.clips };
      for (const o of later) clips[o.id] = { ...o, start: round(o.start - c.duration) };
      next = setClips(next, clips);
    }
  }
  return next;
}

/** Duplicate clips; each copy is placed right after its original (or on a new track). */
export function duplicateClips(project: Project, ids: readonly Id[]): { project: Project; newIds: Id[] } {
  let next = project;
  const newIds: Id[] = [];
  for (const id of ids) {
    const c = project.clips[id];
    if (!c) continue;
    const copy = { ...c, id: createId('c_') } as Clip;
    next = insertClip(next, copy, { trackId: c.trackId, start: clipEnd(c) });
    newIds.push(copy.id);
  }
  return { project: next, newIds };
}

/** Paste clip copies at `time`, preserving their relative offsets and track kinds. */
export function pasteClips(project: Project, clips: readonly Clip[], time: TimeMs): { project: Project; newIds: Id[] } {
  if (!clips.length) return { project, newIds: [] };
  const base = Math.min(...clips.map((c) => c.start));
  let next = project;
  const newIds: Id[] = [];
  for (const c of clips) {
    if (c.type === 'media' && !next.assets[c.assetId]) continue;
    const copy = { ...c, id: createId('c_') } as Clip;
    const trackId = next.tracks.some((t) => t.id === c.trackId) ? c.trackId : undefined;
    next = insertClip(next, copy, { trackId, start: time + (c.start - base) });
    newIds.push(copy.id);
  }
  return { project: next, newIds };
}

// ---------------------------------------------------------------------------
// Clip properties
// ---------------------------------------------------------------------------

/** Shallow-merge a patch into a clip. Use the specialised helpers for transform and keyframes. */
export function updateClip<C extends Clip>(project: Project, clipId: Id, patch: Partial<Omit<C, 'id' | 'type'>>): Project {
  const clip = project.clips[clipId];
  if (!clip || isClipLocked(project, clip)) return project;
  const keys = Object.keys(patch) as (keyof typeof patch)[];
  if (keys.every((k) => (clip as unknown as C)[k as keyof C] === patch[k])) return project;
  return replaceClip(project, { ...clip, ...patch } as Clip);
}

/** Merge a patch into a nested object field (e.g. `style` of a text clip). */
export function updateClipField(project: Project, clipId: Id, field: string, patch: Record<string, unknown>): Project {
  const clip = project.clips[clipId] as unknown as Record<string, unknown>;
  if (!clip || typeof clip[field] !== 'object' || isClipLocked(project, clip as unknown as Clip)) return project;
  const cur = clip[field] as Record<string, unknown>;
  if (Object.keys(patch).every((k) => cur[k] === patch[k])) return project;
  return replaceClip(project, { ...clip, [field]: { ...cur, ...patch } } as unknown as Clip);
}

function isVisual(clip: Clip | undefined): clip is Clip & VisualClipBase {
  return !!clip && 'transform' in clip;
}

function isEditableVisual(project: Project, clip: Clip | undefined): clip is Clip & VisualClipBase {
  return isVisual(clip) && !isClipLocked(project, clip);
}

/**
 * Set transform values at absolute `time`. For a property that already has keyframes,
 * a keyframe is added/updated at `time` (auto-keying); otherwise the base value changes.
 */
export function setTransform(project: Project, clipId: Id, values: Partial<Transform>, time: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip)) return project;
  const local = round(Math.min(Math.max(time - clip.start, 0), clip.duration));
  let transform = clip.transform;
  let keyframes = clip.keyframes;
  for (const [k, raw] of Object.entries(values) as [keyof Transform, number][]) {
    if (raw == null || Number.isNaN(raw)) continue;
    const v = k === 'opacity' ? Math.min(1, Math.max(0, raw)) : k === 'scale' ? Math.max(0.001, raw) : raw;
    const frames = keyframes[k as AnimatableProp];
    if (frames && frames.length) {
      keyframes = { ...keyframes, [k]: upsertKeyframe(frames, local, v) };
    } else if (transform[k] !== v) {
      transform = { ...transform, [k]: v };
    }
  }
  if (transform === clip.transform && keyframes === clip.keyframes) return project;
  return replaceClip(project, { ...clip, transform, keyframes } as Clip);
}

/**
 * Toggle a keyframe for `prop` at absolute `time`.
 * Adding the first keyframe captures the current base value.
 */
export function toggleKeyframe(project: Project, clipId: Id, prop: AnimatableProp, time: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip)) return project;
  const local = round(Math.min(Math.max(time - clip.start, 0), clip.duration));
  const frames = clip.keyframes[prop];
  let nextFrames;
  if (findKeyframeIndex(frames, local) >= 0) {
    nextFrames = removeKeyframeAt(frames, local);
  } else {
    const value = frames && frames.length ? evaluateKeyframes(frames, local) : clip.transform[prop];
    nextFrames = upsertKeyframe(frames, local, value);
  }
  const keyframes = { ...clip.keyframes };
  let transform = clip.transform;
  if (nextFrames.length) keyframes[prop] = nextFrames;
  else {
    delete keyframes[prop];
    // Keep the last animated value as the new base value so removing the last key does not jump.
    transform = { ...transform, [prop]: frames![0].value };
  }
  return replaceClip(project, { ...clip, transform, keyframes } as Clip);
}

export function setKeyframeEasing(project: Project, clipId: Id, prop: AnimatableProp, localTime: TimeMs, easing: Easing): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip)) return project;
  const frames = clip.keyframes[prop];
  const i = findKeyframeIndex(frames, localTime);
  if (!frames || i < 0 || frames[i].easing === easing) return project;
  const nf = [...frames];
  nf[i] = { ...nf[i], easing };
  return replaceClip(project, { ...clip, keyframes: { ...clip.keyframes, [prop]: nf } } as Clip);
}

/** Move one keyframe (all props at that time) to a new relative time. */
export function moveKeyframes(project: Project, clipId: Id, fromLocal: TimeMs, toLocal: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip)) return project;
  const to = round(Math.min(Math.max(toLocal, 0), clip.duration));
  if (Math.abs(to - fromLocal) < 0.5) return project;
  const keyframes = { ...clip.keyframes };
  let changed = false;
  for (const p of Object.keys(keyframes) as AnimatableProp[]) {
    const frames = keyframes[p]!;
    const i = findKeyframeIndex(frames, fromLocal);
    if (i < 0) continue;
    const k = frames[i];
    const rest = frames.filter((_, j) => j !== i);
    keyframes[p] = upsertKeyframe(rest, to, k.value, k.easing);
    changed = true;
  }
  return changed ? replaceClip(project, { ...clip, keyframes } as Clip) : project;
}

export function clearKeyframes(project: Project, clipId: Id, prop?: AnimatableProp): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip)) return project;
  if (prop ? !clip.keyframes[prop] : !Object.keys(clip.keyframes).length) return project;
  const keyframes = { ...clip.keyframes };
  if (prop) delete keyframes[prop];
  return replaceClip(project, { ...clip, keyframes: prop ? keyframes : {} } as Clip);
}
