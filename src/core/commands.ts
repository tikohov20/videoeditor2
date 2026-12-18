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
  Crop,
  FilterProp,
  Keyframe,
  KeyframeMap,
  KeyframeProp,
  MaskProp,
  Easing,
  Id,
  MediaClip,
  Project,
  ProjectSettings,
  TextStyle,
  TimeMs,
  Track,
  TrackKind,
  Transform,
  VisualClipBase,
} from './types';
import {
  MAX_SPEED,
  MIN_CLIP_DURATION,
  MIN_SPEED,
  assetFitsTrack,
  clipEnd,
  clipSpeed,
  clipsOnTrack,
  createId,
  createMediaClip,
  createTextClip,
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
  groupKeyframeTimes,
  keyframeGroup,
  resolveTransform,
} from './keyframes';
import type { CaptionCue } from './captions';
import { findFreeSlot, gapAt, overlaps } from './timeline';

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
  const resized = next.width !== project.settings.width || next.height !== project.settings.height;
  return { ...project, settings: next, clips: resized ? recenter(project, next.width, next.height) : project.clips };
}

/**
 * Keep everything where it was relative to the middle of the frame when its size changes, so content
 * stays centered and is cut evenly at the sides. Clips that filled the whole frame (backgrounds,
 * adjustment layers, placeholders) are resized to fill the new one.
 */
function recenter(project: Project, width: number, height: number): Record<Id, Clip> {
  const { width: oldW, height: oldH } = project.settings;
  const dx = (width - oldW) / 2;
  const dy = (height - oldH) / 2;
  const clips: Record<Id, Clip> = {};
  for (const [id, clip] of Object.entries(project.clips)) {
    if (!('transform' in clip)) {
      clips[id] = clip;
      continue;
    }
    const t = clip.transform;
    const fillsFrame = (clip.type === 'solid' || clip.type === 'adjustment') && t.scale === 1 && t.width === oldW && t.height === oldH && t.x === oldW / 2 && t.y === oldH / 2;
    const keyframes = { ...clip.keyframes };
    if (keyframes.x) keyframes.x = keyframes.x.map((k) => ({ ...k, value: k.value + dx }));
    if (keyframes.y) keyframes.y = keyframes.y.map((k) => ({ ...k, value: k.value + dy }));
    const transform = fillsFrame ? { ...t, x: width / 2, y: height / 2, width, height } : { ...t, x: t.x + dx, y: t.y + dy };
    clips[id] = { ...clip, transform, keyframes } as Clip;
  }
  return clips;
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
  // A locked track keeps its clips, and so itself.
  if (project.tracks.find((t) => t.id === trackId)?.locked) return project;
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
  if (clip.type === 'media' && (clip.audioOnly || project.assets[clip.assetId]?.kind === 'audio')) return 'audio';
  return 'visual';
}

function clipFitsTrack(project: Project, clip: Clip, track: Track | undefined): boolean {
  if (!track) return false;
  if (clip.type === 'media') {
    const asset = project.assets[clip.assetId];
    if (clip.audioOnly) return !!asset && track.kind === 'audio';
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
 * the clip snaps to the nearest free slot within `maxShift` (default half its duration);
 * otherwise the move is rejected.
 */
export function moveClip(project: Project, clipId: Id, start: TimeMs, trackId?: Id, maxShift?: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!clip || isClipLocked(project, clip)) return project;
  const tId = trackId ?? clip.trackId;
  const track = project.tracks.find((t) => t.id === tId);
  if (!clipFitsTrack(project, clip, track) || track!.locked) return project;
  const desired = Math.max(0, round(start));
  const slot = findFreeSlot(project, tId, desired, clip.duration, new Set([clipId]), maxShift ?? clip.duration / 2);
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

/** Like `moveClipsBy`, but when the spot is taken the clips go to the closest delta that fits. */
export function moveClipsNearest(project: Project, ids: readonly Id[], delta: TimeMs): Project {
  const clips = ids.map((id) => project.clips[id]).filter((c) => c && !isClipLocked(project, c));
  if (!clips.length) return project;
  const exclude = new Set(clips.map((c) => c.id));
  const minDelta = -Math.min(...clips.map((c) => c.start));
  const desired = Math.max(delta, minDelta);
  // Runs on every pointer move of a drag: each track's other clips are gathered once, and the candidates are
  // tried nearest first, so the search stops at the first that fits.
  const others = new Map<Id, Clip[]>();
  for (const c of clips) if (!others.has(c.trackId)) others.set(c.trackId, clipsOnTrack(project, c.trackId).filter((o) => !exclude.has(o.id)));
  const candidates = [desired, 0];
  for (const c of clips) {
    for (const o of others.get(c.trackId)!) candidates.push(o.start - clipEnd(c), clipEnd(o) - c.start);
  }
  const free = (c: Clip, d: TimeMs) => {
    const start = c.start + d;
    const end = start + c.duration;
    return others.get(c.trackId)!.every((o) => !(start < clipEnd(o) - 0.001 && end > o.start + 0.001));
  };
  const fits = (d: TimeMs) => d >= minDelta && clips.every((c) => free(c, d));
  candidates.sort((a, b) => Math.abs(a - desired) - Math.abs(b - desired));
  const best = candidates.find(fits) ?? 0;
  return moveClipsBy(project, ids, best);
}

/**
 * Move a clip by inserting it: everything after its old place closes up, and whatever is at the new
 * place moves over to make room. It lands at a clip boundary of the target track.
 */
export function rippleMoveClip(project: Project, clipId: Id, start: TimeMs, trackId?: Id): Project {
  const clip = project.clips[clipId];
  if (!clip || isClipLocked(project, clip)) return project;
  const target = project.tracks.find((t) => t.id === (trackId ?? clip.trackId));
  if (!target || target.locked || !clipFitsTrack(project, clip, target)) return project;
  // The clip goes before the first clip whose middle its own middle has not passed. That is judged where
  // clips are now: on the closed-up track they would sit further left, and a small drag would already
  // jump past a neighbour.
  const middle = start + clip.duration / 2;
  const before = clipsOnTrack(project, target.id).find((c) => c.id !== clipId && middle <= c.start + c.duration / 2);
  const clips = { ...project.clips };
  for (const c of clipsOnTrack(project, clip.trackId)) {
    if (c.id !== clip.id && c.start >= clipEnd(clip) - 0.001) clips[c.id] = { ...c, start: round(c.start - clip.duration) };
  }
  const closed = setClips(project, clips);
  const others = clipsOnTrack(closed, target.id).filter((c) => c.id !== clipId);
  const next = before && closed.clips[before.id];
  const at = next ? next.start : others.length ? clipEnd(others[others.length - 1]) : Math.max(0, round(start));
  const shifted = { ...closed.clips };
  for (const c of others) if (c.start >= at - 0.001) shifted[c.id] = { ...c, start: round(c.start + clip.duration) };
  shifted[clipId] = { ...clip, trackId: target.id, start: at };
  return setClips(closed, shifted);
}

/**
 * Move clips in time and across tracks together. Each keeps its distance to the others in track order
 * among tracks of its kind; when that does not fit, the clips stay on their tracks.
 */
export function moveClipsAcross(project: Project, ids: readonly Id[], delta: TimeMs, trackShift: number): Project {
  if (!trackShift) return moveClipsNearest(project, ids, delta);
  const clips = ids.map((id) => project.clips[id]).filter((c) => c && !isClipLocked(project, c));
  const exclude = new Set(clips.map((c) => c.id));
  const moved = { ...project.clips };
  for (const c of clips) {
    const kind = trackKindForClip(project, c);
    const sameKind = project.tracks.filter((t) => t.kind === kind);
    const target = sameKind[sameKind.findIndex((t) => t.id === c.trackId) + trackShift];
    if (!target || target.locked || overlaps(project, target.id, c.start, c.duration, exclude)) return moveClipsNearest(project, ids, delta);
    moved[c.id] = { ...c, trackId: target.id };
  }
  return moveClipsNearest(setClips(project, moved), ids, delta);
}

/** Remove the empty space at `time` on a track: later clips on that track slide left to close it. */
export function closeGap(project: Project, trackId: Id, time: TimeMs): Project {
  const track = project.tracks.find((t) => t.id === trackId);
  const gap = gapAt(project, trackId, time);
  if (!track || track.locked || !gap) return project;
  const clips = { ...project.clips };
  for (const c of clipsOnTrack(project, trackId)) {
    if (c.start >= gap.end - 0.001) clips[c.id] = { ...c, start: round(c.start - (gap.end - gap.start)) };
  }
  return setClips(project, clips);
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
    if (asset && (asset.kind === 'video' || asset.kind === 'audio')) min = Math.max(min, clip.start - clip.sourceStart / clipSpeed(clip));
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
  if (next.type === 'media') next.sourceStart = round(Math.max(0, (clip as typeof next).sourceStart + delta * clipSpeed(clip)));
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
  if (!clip || isClipLocked(project, clip)) return { project, newId: null };
  const local = round(time - clip.start);
  if (local < MIN_CLIP_DURATION || clip.duration - local < MIN_CLIP_DURATION) return { project, newId: null };
  const [kl, kr] = splitKeyframes(clip.keyframes, local);
  // A fade belongs to the outer edge of the clip, so the cut itself stays hard.
  // Likewise a transition stays at the far end, on the right part.
  const left = { ...clip, duration: local, keyframes: kl, fadeOut: undefined, animOut: undefined, transition: undefined } as Clip;
  const right = { ...clip, id: createId('c_'), start: round(clip.start + local), duration: round(clip.duration - local), keyframes: kr, fadeIn: undefined, animIn: undefined } as Clip;
  if (right.type === 'media' && clip.type === 'media') right.sourceStart = round(clip.sourceStart + local * clipSpeed(clip));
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

function shiftClipsFrom(project: Project, trackId: Id, from: TimeMs, by: TimeMs): Project {
  const clips = { ...project.clips };
  for (const c of clipsOnTrack(project, trackId)) if (c.start >= from - 0.001) clips[c.id] = { ...c, start: round(c.start + by) };
  return setClips(project, clips);
}

/**
 * Change how fast a media clip plays. The same stretch of source is kept, so the clip gets shorter or
 * longer; keyframes stretch with it, and when it grows, later clips on the track move out of the way.
 */
export function setClipSpeed(project: Project, clipId: Id, speed: number): Project {
  const clip = project.clips[clipId];
  if (clip?.type !== 'media' || isClipLocked(project, clip) || !Number.isFinite(speed)) return project;
  const next = Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
  const prev = clipSpeed(clip);
  if (next === prev) return project;
  const changed = withSpeed(clip, next);
  const later = clipsOnTrack(project, clip.trackId).find((c) => c.start >= clipEnd(clip) - 0.001);
  const overflow = later ? clip.start + changed.duration - later.start : 0;
  const room = overflow > 0 ? shiftClipsFrom(project, clip.trackId, later!.start, overflow) : project;
  return replaceClip(room, changed);
}

/** The clip at another speed: same stretch of source, so the length changes and keyframes stretch with it. */
function withSpeed(clip: MediaClip, speed: number): MediaClip {
  const k = clipSpeed(clip) / speed;
  const keyframes = { ...clip.keyframes };
  for (const p of Object.keys(keyframes) as KeyframeProp[]) keyframes[p] = keyframes[p]!.map((f) => ({ ...f, time: round(f.time * k) }));
  return { ...clip, speed, duration: round(Math.max(MIN_CLIP_DURATION, clip.duration * k)), keyframes };
}

/**
 * Cut stretches of source (ms) out of a clip and close the gaps, along with later clips on its track.
 * Returns the parts that remain.
 */
export function removeSourceRanges(project: Project, clipId: Id, ranges: readonly { start: TimeMs; end: TimeMs }[]): { project: Project; ids: Id[] } {
  const clip = project.clips[clipId];
  if (clip?.type !== 'media' || isClipLocked(project, clip)) return { project, ids: [] };
  const speed = clipSpeed(clip);
  const toTimeline = (source: TimeMs) => clip.start + (source - clip.sourceStart) / speed;
  const end = clipEnd(clip);
  let next = project;
  const ids = [clipId];
  // From the last to the first, so earlier times stay valid and `clipId` stays the first part.
  for (const r of [...ranges].sort((a, b) => b.start - a.start)) {
    let from = Math.max(clip.start, toTimeline(r.start));
    let to = Math.min(end, toTimeline(r.end));
    // A part too short to exist goes with the cut.
    if (from - clip.start < MIN_CLIP_DURATION) from = clip.start;
    if (end - to < MIN_CLIP_DURATION) to = end;
    if (to - from < MIN_CLIP_DURATION) continue;
    const current = next.clips[clipId];
    if (to < clipEnd(current)) {
      const cut = splitClip(next, clipId, to);
      next = cut.project;
      if (cut.newId) ids.splice(1, 0, cut.newId);
    }
    let middle = clipId;
    if (from > clip.start) {
      const cut = splitClip(next, clipId, from);
      next = cut.project;
      middle = cut.newId ?? clipId;
    }
    next = rippleDelete(next, [middle]);
    if (middle === clipId) ids.shift();
  }
  return { project: next, ids: ids.filter((id) => next.clips[id]) };
}

/** Add markers, leaving out any within `tolerance` of one already there. */
export function addMarkers(project: Project, times: readonly TimeMs[], tolerance: TimeMs): Project {
  const markers = [...(project.markers ?? [])];
  for (const time of times) {
    if (!markers.some((m) => Math.abs(m.time - time) <= tolerance)) markers.push({ id: createId('m_'), time: round(time) });
  }
  return { ...project, markers };
}

/** Use a cleaned copy of a clip's sound: an audio clip switches file, a video clip hands its sound to a new audio clip. */
export function useCleanAudio(project: Project, clipId: Id, cleanAssetId: Id): { project: Project; id: Id | null } {
  const clip = project.clips[clipId];
  const clean = project.assets[cleanAssetId];
  if (clip?.type !== 'media' || !clean || isClipLocked(project, clip)) return { project, id: null };
  if (project.assets[clip.assetId]?.kind !== 'video') return { project: replaceClip(project, { ...clip, assetId: cleanAssetId }), id: clipId };
  const sound: MediaClip = { ...clip, id: createId('c_'), assetId: cleanAssetId, name: `${clip.name} (clean audio)`, audioOnly: false, keyframes: {} };
  const silenced = replaceClip(project, { ...clip, volume: 0, keyframes: { ...clip.keyframes, volume: undefined } });
  return { project: insertClip(silenced, sound, { start: clip.start }), id: sound.id };
}

/** Put media where a template's placeholder is, taking its place, length and effects, and filling the frame. */
export function fillPlaceholder(project: Project, clipId: Id, asset: Asset): Project {
  const clip = project.clips[clipId];
  if (clip?.type !== 'solid' || !clip.placeholder || isClipLocked(project, clip) || asset.kind === 'audio') return project;
  const media = createMediaClip(project, asset, clip.trackId, clip.start);
  const { width, height } = project.settings;
  const scale = Math.max(width / media.transform.width, height / media.transform.height);
  const filled: MediaClip = {
    ...media,
    duration: asset.kind === 'video' || asset.kind === 'gif' ? Math.min(clip.duration, media.duration) : clip.duration,
    transform: { ...media.transform, scale, x: width / 2, y: height / 2 },
    transition: clip.transition,
    animIn: clip.animIn,
    animOut: clip.animOut,
    fadeIn: clip.fadeIn,
    fadeOut: clip.fadeOut,
    filter: clip.filter,
  };
  const without = { ...project.clips };
  delete without[clipId];
  return { ...project, clips: { ...without, [filled.id]: filled } };
}

/** Switch a clip to the reversed copy of its file, so the same part of the footage plays backwards. */
export function reverseClip(project: Project, clipId: Id, reversedAssetId: Id): Project {
  const clip = project.clips[clipId];
  const asset = project.assets[reversedAssetId];
  if (clip?.type !== 'media' || isClipLocked(project, clip) || !asset?.durationMs) return project;
  const used = clip.duration * clipSpeed(clip);
  const sourceStart = round(Math.max(0, asset.durationMs - clip.sourceStart - used));
  // The cut-out belongs to the forward file, so it does not carry over.
  return replaceClip(project, { ...clip, assetId: reversedAssetId, sourceStart, matte: undefined });
}

/**
 * Crop a media clip. The box grows or shrinks with the visible part, and moves so that what
 * stays visible stays where it was on screen.
 */
export function setCrop(project: Project, clipId: Id, crop: Crop | undefined, time: TimeMs): Project {
  const clip = project.clips[clipId];
  if (clip?.type !== 'media' || isClipLocked(project, clip)) return project;
  const before = clip.crop ?? NO_CROP;
  const after = crop ?? NO_CROP;
  const width = (c: Crop) => 1 - c.left - c.right;
  const height = (c: Crop) => 1 - c.top - c.bottom;
  if (width(after) < 0.02 || height(after) < 0.02) return project;
  const t = resolveTransform(clip, time);
  const fullW = t.width / width(before);
  const fullH = t.height / height(before);
  // How far the center of the visible part moved, in the clip's own (flipped, rotated) axes.
  const center = (near: number, far: number) => (1 + near - far) / 2;
  const dx = (center(after.left, after.right) - center(before.left, before.right)) * fullW * t.scale * (clip.flipX ? -1 : 1);
  const dy = (center(after.top, after.bottom) - center(before.top, before.bottom)) * fullH * t.scale * (clip.flipY ? -1 : 1);
  const rad = (t.rotation * Math.PI) / 180;
  const next = setTransform(
    project,
    clipId,
    { x: t.x + dx * Math.cos(rad) - dy * Math.sin(rad), y: t.y + dx * Math.sin(rad) + dy * Math.cos(rad), width: fullW * width(after), height: fullH * height(after) },
    time,
  );
  const isNone = after.left === 0 && after.right === 0 && after.top === 0 && after.bottom === 0;
  return replaceClip(next, { ...(next.clips[clipId] as MediaClip), crop: isNone ? undefined : after });
}

const NO_CROP: Crop = { left: 0, top: 0, right: 0, bottom: 0 };

/** Add a marker at `time`, or remove one that is within `tolerance` ms of it. */
export function toggleMarker(project: Project, time: TimeMs, tolerance: TimeMs): Project {
  const markers = project.markers ?? [];
  const near = markers.find((m) => Math.abs(m.time - time) <= tolerance);
  if (near) return { ...project, markers: markers.filter((m) => m !== near) };
  return { ...project, markers: [...markers, { id: createId('m_'), time: round(time) }] };
}

export function moveMarker(project: Project, id: Id, time: TimeMs): Project {
  return { ...project, markers: (project.markers ?? []).map((m) => (m.id === id ? { ...m, time: round(Math.max(0, time)) } : m)) };
}

/** Add one text clip per cue on a new top track. Cues that overlap are shortened so clips never do. */
export function addCaptions(project: Project, cues: readonly CaptionCue[], options: { style?: Partial<TextStyle>; wordByWord?: boolean } = {}): { project: Project; ids: Id[]; trackId: Id } {
  const added = addTrack(project, 'visual', 0);
  const { width, height } = project.settings;
  const fontSize = Math.round(height * 0.05);
  const clips = { ...added.project.clips };
  const ids: Id[] = [];
  cues.forEach((cue, i) => {
    const end = Math.min(cue.end, cues[i + 1]?.start ?? Infinity);
    if (end - cue.start < MIN_CLIP_DURATION) return;
    const base = createTextClip(project, added.trackId, cue.start, cue.text, { fontSize, ...(options.style ?? { fontWeight: 600, background: 'rgba(0,0,0,0.6)' }) });
    const timing = options.wordByWord && cue.words ? { wordStarts: cue.words.map((w) => round(w.start - cue.start)), animIn: { type: 'words' as const, duration: round(end - cue.start) } } : {};
    const lines = cue.text.split('\n').length;
    const clip = {
      ...base,
      caption: true,
      name: cue.text.split('\n').join(' '),
      duration: round(end - cue.start),
      transform: { ...base.transform, width: Math.round(width * 0.9), height: Math.round(fontSize * 1.2 * lines), y: Math.round(height * 0.88) },
      ...timing,
    };
    clips[clip.id] = clip;
    ids.push(clip.id);
  });
  return { project: setClips(added.project, clips), ids, trackId: added.trackId };
}

/**
 * Give a video clip's sound its own clip on an audio track and silence the original.
 * Returns the new clip id, or null when the clip has no separable sound.
 */
export function separateAudio(project: Project, clipId: Id): { project: Project; newId: Id | null } {
  const clip = project.clips[clipId];
  if (clip?.type !== 'media' || clip.audioOnly || isClipLocked(project, clip) || clip.volume <= 0) return { project, newId: null };
  const asset = project.assets[clip.assetId];
  if (asset?.kind !== 'video' || !asset.hasAudio) return { project, newId: null };
  const sound: MediaClip = { ...clip, id: createId('c_'), name: `${clip.name} (audio)`, audioOnly: true, keyframes: {} };
  const silenced = replaceClip(project, { ...clip, volume: 0 });
  return { project: insertClip(silenced, sound, { start: clip.start }), newId: sound.id };
}

/**
 * Open a hole at `time` on `clip`'s track and put `still` in it. Used by freeze frame:
 * the clip is cut at `time` and everything after the cut moves right by the still's length.
 */
export function insertStill(project: Project, clipId: Id, time: TimeMs, still: Clip): Project {
  const clip = project.clips[clipId];
  if (!clip || isClipLocked(project, clip)) return project;
  const { project: cut } = splitClip(project, clipId, time);
  const room = shiftClipsFrom(cut, clip.trackId, time, still.duration);
  return replaceClip(room, { ...still, trackId: clip.trackId, start: round(time) });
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
 * Frames for a value that was not animated yet while others of its group are: it keeps `before` at
 * each of their keyframes (with their easing) and gets `value` at `local`, so it changes from here on
 * like the rest of the group instead of jumping everywhere.
 */
function keyAlongGroup(keyframes: KeyframeMap, prop: KeyframeProp, before: number, local: TimeMs, value: number) {
  const group = keyframeGroup(prop);
  let frames: Keyframe[] = [];
  for (const t of groupKeyframeTimes(keyframes, group)) {
    const easing = group.map((p) => keyframes[p]?.find((k) => Math.abs(k.time - t) <= 1)?.easing).find(Boolean);
    frames = upsertKeyframe(frames, t, before, easing);
  }
  return upsertKeyframe(frames, local, value);
}

/** Whether any value of `prop`'s group is animated. */
function groupAnimated(keyframes: KeyframeMap, prop: KeyframeProp) {
  return keyframeGroup(prop).some((p) => (keyframes[p]?.length ?? 0) > 0);
}

function clampTransformValue(k: keyof Transform, v: number) {
  if (k === 'opacity') return Math.min(1, Math.max(0, v));
  if (k === 'scale') return Math.max(0.001, v);
  if (k === 'width' || k === 'height') return Math.max(1, v);
  return v;
}

/**
 * Set transform values at absolute `time`. While the clip's transform is animated (any of its values has
 * keyframes), every change is keyed at `time`; otherwise the value changes for the whole clip.
 */
export function setTransform(project: Project, clipId: Id, values: Partial<Transform>, time: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip)) return project;
  const local = round(Math.min(Math.max(time - clip.start, 0), clip.duration));
  let transform = clip.transform;
  let keyframes = clip.keyframes;
  for (const [k, raw] of Object.entries(values) as [keyof Transform, number][]) {
    if (raw == null || Number.isNaN(raw)) continue;
    const v = clampTransformValue(k, raw);
    const frames = keyframes[k as AnimatableProp];
    if (frames && frames.length) {
      keyframes = { ...keyframes, [k]: upsertKeyframe(frames, local, v) };
    } else if (transform[k] === v) {
      continue;
    } else if (groupAnimated(clip.keyframes, k)) {
      keyframes = { ...keyframes, [k]: keyAlongGroup(clip.keyframes, k, transform[k], local, v) };
    } else {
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
export function toggleKeyframe(project: Project, clipId: Id, prop: KeyframeProp, time: TimeMs): Project {
  return toggleKeyframes(project, clipId, [prop], time);
}

/**
 * Key several values at once at absolute `time` (a section's diamond): adds a keyframe holding the
 * current value for each one not keyed there yet, or, when all of them are, removes them all.
 */
export function toggleKeyframes(project: Project, clipId: Id, props: readonly KeyframeProp[], time: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip) || !props.length) return project;
  const local = round(Math.min(Math.max(time - clip.start, 0), clip.duration));
  const remove = props.every((p) => findKeyframeIndex(clip.keyframes[p], local) >= 0);
  let out = clip as Clip & VisualClipBase;
  for (const prop of props) {
    const frames = out.keyframes[prop];
    const keyed = findKeyframeIndex(frames, local) >= 0;
    if (keyed !== remove) continue;
    const nextFrames = remove
      ? removeKeyframeAt(frames, local)
      : upsertKeyframe(frames, local, frames && frames.length ? evaluateKeyframes(frames, local) : baseValue(out, prop));
    const keyframes = { ...out.keyframes };
    if (nextFrames.length) {
      keyframes[prop] = nextFrames;
      out = { ...out, keyframes };
    } else {
      delete keyframes[prop];
      // Keep the last animated value as the new base value so removing the last key does not jump.
      out = withBaseValue({ ...out, keyframes }, prop, frames![0].value) as Clip & VisualClipBase;
    }
  }
  return out === clip ? project : replaceClip(project, out);
}

function baseValue(clip: Clip & VisualClipBase, prop: KeyframeProp): number {
  if (prop === 'volume') return clip.type === 'media' ? clip.volume : 0;
  if (prop.startsWith('filter.')) return clip.filter?.[prop.slice(7) as FilterProp] ?? 0;
  if (prop.startsWith('mask.')) return clip.mask?.[prop.slice(5) as MaskProp] ?? 0;
  return clip.transform[prop as AnimatableProp];
}

function withBaseValue(clip: Clip & VisualClipBase, prop: KeyframeProp, value: number): Clip {
  if (prop === 'volume') return { ...clip, volume: value } as Clip;
  if (prop.startsWith('filter.')) return { ...clip, filter: { ...clip.filter, [prop.slice(7)]: value } } as Clip;
  if (prop.startsWith('mask.')) return (clip.mask ? { ...clip, mask: { ...clip.mask, [prop.slice(5)]: value } } : clip) as Clip;
  return { ...clip, transform: { ...clip.transform, [prop]: value } } as Clip;
}

/** Set a volume or filter value at absolute `time`: keys it if it is animated, otherwise changes the base value. */
export function setAnimatedValue(project: Project, clipId: Id, prop: KeyframeProp, value: number, time: TimeMs): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip)) return project;
  const frames = clip.keyframes[prop];
  const local = round(Math.min(Math.max(time - clip.start, 0), clip.duration));
  if (frames?.length) {
    return replaceClip(project, { ...clip, keyframes: { ...clip.keyframes, [prop]: upsertKeyframe(frames, local, value) } } as Clip);
  }
  const before = baseValue(clip, prop);
  if (before === value) return project;
  if (groupAnimated(clip.keyframes, prop)) {
    return replaceClip(project, { ...clip, keyframes: { ...clip.keyframes, [prop]: keyAlongGroup(clip.keyframes, prop, before, local, value) } } as Clip);
  }
  return replaceClip(project, withBaseValue(clip, prop, value));
}

export function setKeyframeEasing(project: Project, clipId: Id, prop: KeyframeProp, localTime: TimeMs, easing: Easing): Project {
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
  for (const p of Object.keys(keyframes) as KeyframeProp[]) {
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

export function clearKeyframes(project: Project, clipId: Id, prop?: KeyframeProp): Project {
  const clip = project.clips[clipId];
  if (!isEditableVisual(project, clip)) return project;
  if (prop ? !clip.keyframes[prop] : !Object.keys(clip.keyframes).length) return project;
  const keyframes = { ...clip.keyframes };
  if (prop) delete keyframes[prop];
  return replaceClip(project, { ...clip, keyframes: prop ? keyframes : {} } as Clip);
}
