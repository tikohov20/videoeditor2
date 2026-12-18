import * as cmd from '../../src/core/commands';
import { FILTER_PRESETS, SHAPE_PRESETS, isNeutralFilter, sameFilter, transitionSpan, createMediaClip, createProject, createShapeClip, createStickerClip, createTextClip, clipsOnTrack, fadeFactor, maxClipDuration, projectDuration } from '../../src/core/project';
import { buildAudioPlan, buildScene, sourceTimeFor } from '../../src/core/scene';
import type { MediaClip, Project, TextClip } from '../../src/core/types';
import { ANIMATABLE_PROPS } from '../../src/core/types';
import { FILTER_KEYS, resolveTransform } from '../../src/core/keyframes';
import { makeAsset, projectWith } from './fixtures';

const media = (p: Project, id: string) => p.clips[id] as MediaClip;

function assertNoOverlaps(project: Project) {
  for (const t of project.tracks) {
    const clips = clipsOnTrack(project, t.id);
    for (let i = 1; i < clips.length; i++) {
      expect(clips[i].start).toBeGreaterThanOrEqual(clips[i - 1].start + clips[i - 1].duration - 0.001);
    }
  }
}

describe('clip speed', () => {
  it('keeps the same source, so length changes and keyframes stretch with it', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0 }]);
    const id = clipIds[0];
    const d = project.clips[id].duration;
    const keyed = cmd.toggleKeyframe(project, id, 'opacity', 1000);
    const p = cmd.setClipSpeed(keyed, id, 2);
    expect(p.clips[id].duration).toBe(d / 2);
    expect(media(p, id).keyframes.opacity![0].time).toBe(500);
    expect(sourceTimeFor(p.clips[id], makeAsset('video'), d / 2 - 1)).toBeCloseTo(d - 2);
  });

  it('pushes later clips right when slowing down, and leaves them when speeding up', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }, { start: 5000 }]);
    const d = project.clips[clipIds[0]].duration;
    const slow = cmd.setClipSpeed(project, clipIds[0], 0.5);
    expect(slow.clips[clipIds[0]].duration).toBe(d * 2);
    expect(slow.clips[clipIds[1]].start).toBe(d * 2);
    assertNoOverlaps(slow);
    expect(cmd.setClipSpeed(project, clipIds[0], 2).clips[clipIds[1]].start).toBe(5000);
  });

  it('clamps to the supported range and refuses locked clips', () => {
    const { project, clipIds, trackId } = projectWith('video', [{ start: 0 }]);
    expect(media(cmd.setClipSpeed(project, clipIds[0], 100), clipIds[0]).speed).toBe(4);
    expect(media(cmd.setClipSpeed(project, clipIds[0], 0), clipIds[0]).speed).toBe(0.25);
    expect(cmd.setClipSpeed(project, clipIds[0], 1)).toBe(project);
    const locked = cmd.updateTrack(project, trackId, { locked: true });
    expect(cmd.setClipSpeed(locked, clipIds[0], 2)).toBe(locked);
  });

  it('split and trim count in source time', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0 }]);
    const id = clipIds[0];
    const p = cmd.setClipSpeed(project, id, 2);
    const { project: cut, newId } = cmd.splitClip(p, id, 1000);
    expect(media(cut, newId!).sourceStart).toBe(2000);
    const trimmed = cmd.trimStart(p, id, 500);
    expect(media(trimmed, id).sourceStart).toBe(1000);
    // Trimming back out stops where the source begins.
    expect(media(cmd.trimStart(trimmed, id, 0), id).sourceStart).toBe(0);
    expect(cmd.trimEnd(p, id, 1e9).clips[id].duration).toBe(p.clips[id].duration);
    expect(maxClipDuration(p, p.clips[id])).toBe(p.clips[id].duration);
  });

  it('plans audio through the speed', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0 }]);
    const withAudio = { ...project, assets: Object.fromEntries(Object.entries(project.assets).map(([k, a]) => [k, { ...a, hasAudio: true }])) };
    const p = cmd.setClipSpeed(withAudio, clipIds[0], 2);
    const [node] = buildAudioPlan(p, 1000);
    expect(node.speed).toBe(2);
    expect(node.sourceOffset).toBe(2);
  });
});

describe('fades', () => {
  it('multiply opacity at the edges only', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const c = project.clips[clipIds[0]];
    const p = cmd.updateClip(project, c.id, { fadeIn: 1000, fadeOut: 1000 });
    const faded = p.clips[c.id];
    expect(fadeFactor(faded, 0)).toBe(0);
    expect(fadeFactor(faded, 500)).toBe(0.5);
    expect(fadeFactor(faded, 2000)).toBe(1);
    expect(fadeFactor(faded, c.duration - 250)).toBe(0.25);
    expect(buildScene(p, 500)[0].transform.opacity).toBe(0.5);
    expect(buildScene(p, 0)).toHaveLength(0);
    // The stored value is untouched, so the inspector still shows what the user set.
    expect(p.clips[c.id].transform).toBe(c.transform);
  });

  it('do not appear at a cut', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const p = cmd.updateClip(project, clipIds[0], { fadeIn: 500, fadeOut: 500 });
    const { project: cut, newId } = cmd.splitClip(p, clipIds[0], 2000);
    expect(cut.clips[clipIds[0]].fadeIn).toBe(500);
    expect(cut.clips[clipIds[0]].fadeOut).toBeUndefined();
    expect(cut.clips[newId!].fadeIn).toBeUndefined();
    expect(cut.clips[newId!].fadeOut).toBe(500);
  });
});

describe('separateAudio', () => {
  const withSound = () => {
    const made = projectWith('video', [{ start: 1000 }]);
    const project = { ...made.project, assets: Object.fromEntries(Object.entries(made.project.assets).map(([k, a]) => [k, { ...a, hasAudio: true }])) };
    return { ...made, project };
  };

  it('silences the video and adds its sound on an audio track', () => {
    const { project, clipIds } = withSound();
    const { project: p, newId } = cmd.separateAudio(project, clipIds[0]);
    const sound = media(p, newId!);
    expect(media(p, clipIds[0]).volume).toBe(0);
    expect(sound.audioOnly).toBe(true);
    expect(sound.start).toBe(1000);
    expect(p.tracks.find((t) => t.id === sound.trackId)!.kind).toBe('audio');
    // It plays as sound, not as a second picture.
    expect(buildScene(p, 1500).map((n) => n.clip.id)).toEqual([clipIds[0]]);
    expect(buildAudioPlan(p, 0).map((n) => n.clip.id)).toEqual([newId]);
  });

  it('only moves between audio tracks afterwards', () => {
    const { project, clipIds, trackId } = withSound();
    const { project: p, newId } = cmd.separateAudio(project, clipIds[0]);
    expect(cmd.moveClip(p, newId!, 0, trackId)).toBe(p);
    expect(cmd.trackKindForClip(p, p.clips[newId!])).toBe('audio');
  });

  it('does nothing without separable sound, or twice', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    expect(cmd.separateAudio(project, clipIds[0]).newId).toBeNull();
    const s = withSound();
    const once = cmd.separateAudio(s.project, s.clipIds[0]).project;
    expect(cmd.separateAudio(once, s.clipIds[0]).newId).toBeNull();
  });
});

describe('insertStill', () => {
  it('cuts the clip and moves everything after the cut right', () => {
    const { project, asset, clipIds, trackId } = projectWith('video', [{ start: 0 }]);
    const d = project.clips[clipIds[0]].duration;
    const still = { ...createMediaClip(project, asset, trackId, 0), duration: 3000 };
    const p = cmd.insertStill(project, clipIds[0], 2000, still);
    const clips = clipsOnTrack(p, trackId);
    expect(clips.map((c) => c.start)).toEqual([0, 2000, 5000]);
    expect(clips[1].id).toBe(still.id);
    expect(clips[0].duration + clips[2].duration).toBe(d);
    assertNoOverlaps(p);
  });
});

describe('shape clips', () => {
  it('every preset starts visible and inside the frame', () => {
    const project = createProject('S');
    for (const preset of SHAPE_PRESETS) {
      const c = createShapeClip(project, project.tracks[0].id, 0, preset);
      expect(c.fill !== '' || c.strokeWidth > 0).toBe(true);
      expect(c.transform.width).toBeLessThanOrEqual(project.settings.width);
      expect(c.transform.height).toBeGreaterThan(0);
      // Sizes are rounded to whole pixels, which moves a thin line's ratio slightly.
      expect(Math.abs(c.transform.width / c.transform.height / preset.aspect - 1)).toBeLessThan(0.05);
    }
  });

  it('are edited and cut like any clip', () => {
    const project = createProject('S');
    const trackId = project.tracks[0].id;
    const shape = createShapeClip(project, trackId, 0, SHAPE_PRESETS[0]);
    const p = cmd.insertClip(project, shape, { trackId });
    expect(buildScene(p, 100)[0].clip.id).toBe(shape.id);
    const { project: cut, newId } = cmd.splitClip(p, shape.id, 1000);
    expect(cut.clips[newId!]).toMatchObject({ type: 'shape', shape: 'rectangle', fill: shape.fill });
    expect(cmd.setClipSpeed(p, shape.id, 2)).toBe(p);
    expect(cmd.trackKindForClip(p, shape)).toBe('visual');
  });

  it('a sticker is text in a square box', () => {
    const project = createProject('S');
    const c = createStickerClip(project, project.tracks[0].id, 0, '⭐');
    expect(c.type).toBe('text');
    expect(c.transform.width).toBe(c.transform.height);
  });
});

describe('transitions', () => {
  function pair(transition = { type: 'dissolve' as const, duration: 1000 }) {
    const { project, clipIds } = projectWith('image', [{ start: 0 }, { start: 5000 }]);
    return { project: cmd.updateClip(project, clipIds[0], { transition } as never), a: clipIds[0], b: clipIds[1] };
  }

  it('gives two blending nodes only within the window around the cut', () => {
    const { project, a, b } = pair();
    expect(buildScene(project, 4400).map((n) => n.clip.id)).toEqual([a]);
    const mid = buildScene(project, 5000);
    expect(mid.map((n) => n.clip.id)).toEqual([a, b]);
    expect(mid.map((n) => n.blend?.side)).toEqual(['from', 'to']);
    expect(mid[0].blend?.progress).toBe(0.5);
    expect(buildScene(project, 4500)[0].blend?.progress).toBe(0);
    expect(buildScene(project, 5500).map((n) => n.clip.id)).toEqual([b]);
  });

  it('does nothing while no clip touches the end', () => {
    const { project, a, b } = pair();
    const apart = cmd.moveClip(project, b, 9000);
    expect(buildScene(apart, 5000).map((n) => n.clip.id)).toEqual([]);
    expect(buildScene(apart, 4900).map((n) => n.clip.id)).toEqual([a]);
  });

  it('is limited by the shorter clip', () => {
    const { project, a, b } = pair({ type: 'dissolve', duration: 3000 });
    const short = cmd.trimEnd(project, b, 5400);
    const span = transitionSpan(short, short.clips[a])!;
    expect(span.end - span.start).toBe(400);
  });

  it('shows source frames beyond the cut, but never before the file starts', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0, duration: 4000 }, { start: 4000, duration: 4000 }]);
    const p = cmd.updateClip(project, clipIds[0], { transition: { type: 'dissolve', duration: 1000 } } as never);
    const [before, onNext] = buildScene(p, 3800);
    expect(before.sourceTime).toBe(3800);
    expect(onNext.sourceTime).toBe(0);
    expect(buildScene(p, 4200)[0].sourceTime).toBe(4200);
  });

  it('stays at the far end of a clip that is split', () => {
    const { project, a } = pair();
    const { project: cut, newId } = cmd.splitClip(project, a, 2000);
    expect((cut.clips[a] as MediaClip).transition).toBeUndefined();
    expect((cut.clips[newId!] as MediaClip).transition?.type).toBe('dissolve');
  });

  it('is hidden with its track', () => {
    const { project } = pair();
    expect(buildScene(cmd.updateTrack(project, project.tracks[0].id, { hidden: true }), 5000)).toEqual([]);
  });
});

describe('filters', () => {
  it('recognises neutral and matching filters', () => {
    expect(isNeutralFilter(undefined)).toBe(true);
    expect(isNeutralFilter({ blur: 0 })).toBe(true);
    expect(isNeutralFilter({ blur: 1 })).toBe(false);
    expect(sameFilter({ saturation: -1, blur: 0 }, { saturation: -1 })).toBe(true);
    expect(sameFilter({}, { saturation: -1 })).toBe(false);
    expect(FILTER_PRESETS[0].filter).toEqual({});
  });

  it('survive a cut on both halves', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const p = cmd.updateClip(project, clipIds[0], { filter: { sepia: 1 } } as never);
    const { project: cut, newId } = cmd.splitClip(p, clipIds[0], 2000);
    expect(media(cut, clipIds[0]).filter).toEqual({ sepia: 1 });
    expect(media(cut, newId!).filter).toEqual({ sepia: 1 });
  });
});

describe('closeGap', () => {
  it('slides later clips on the track left and leaves earlier ones alone', () => {
    const { project, clipIds, trackId } = projectWith('image', [{ start: 0 }, { start: 8000 }, { start: 20000 }]);
    const d = project.clips[clipIds[0]].duration;
    const p = cmd.closeGap(project, trackId, d + 1);
    expect(p.clips[clipIds[0]].start).toBe(0);
    expect(p.clips[clipIds[1]].start).toBe(d);
    expect(p.clips[clipIds[2]].start).toBe(20000 - (8000 - d));
    assertNoOverlaps(p);
  });

  it('closes the space before the first clip', () => {
    const { project, clipIds, trackId } = projectWith('image', [{ start: 3000 }]);
    expect(cmd.closeGap(project, trackId, 100).clips[clipIds[0]].start).toBe(0);
  });

  it('does nothing over a clip, past the last clip or on a locked track', () => {
    const { project, trackId } = projectWith('image', [{ start: 3000 }]);
    expect(cmd.closeGap(project, trackId, 3100)).toBe(project);
    expect(cmd.closeGap(project, trackId, 1e7)).toBe(project);
    const locked = cmd.updateTrack(project, trackId, { locked: true });
    expect(cmd.closeGap(locked, trackId, 100)).toBe(locked);
  });
});

describe('moveClipsNearest', () => {
  it('moves by the delta when free, and to the closest fit when blocked', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }, { start: 50000 }]);
    const d = project.clips[clipIds[0]].duration;
    expect(cmd.moveClipsNearest(project, [clipIds[0]], 1000).clips[clipIds[0]].start).toBe(1000);
    const p = cmd.moveClipsNearest(project, [clipIds[0]], 50000 - d + d / 4);
    expect(p.clips[clipIds[0]].start).toBe(50000 - d);
    const past = cmd.moveClipsNearest(project, [clipIds[0]], 50000 + d / 4);
    expect(past.clips[clipIds[0]].start).toBe(50000 + d);
    assertNoOverlaps(past);
  });
});

describe('immutability', () => {
  it('returns the same reference for no-op commands', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    expect(cmd.moveClip(project, clipIds[0], 0)).toBe(project);
    expect(cmd.updateClip(project, clipIds[0], { name: project.clips[clipIds[0]].name })).toBe(project);
    expect(cmd.deleteClips(project, ['missing'])).toBe(project);
    expect(cmd.renameProject(project, 'Test')).toBe(project);
  });

  it('never mutates the input', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0 }]);
    const frozen = JSON.stringify(project);
    cmd.moveClip(project, clipIds[0], 3000);
    cmd.trimStart(project, clipIds[0], 2000);
    cmd.splitClip(project, clipIds[0], 4000);
    cmd.setTransform(project, clipIds[0], { x: 1 }, 0);
    expect(JSON.stringify(project)).toBe(frozen);
  });
});

describe('insertClip', () => {
  it('places a clip on the preferred track when free', () => {
    const { project, asset, trackId } = projectWith('image');
    const c = createMediaClip(project, asset, trackId, 1000);
    const p = cmd.insertClip(project, c, { trackId, start: 1000 });
    expect(p.clips[c.id].start).toBe(1000);
    expect(p.clips[c.id].trackId).toBe(trackId);
  });

  it('creates a new track when the spot is taken', () => {
    const { project, asset, trackId } = projectWith('image', [{ start: 0 }]);
    const c = createMediaClip(project, asset, trackId, 1000);
    const p = cmd.insertClip(project, c, { trackId, start: 1000 });
    expect(p.tracks.length).toBe(2);
    expect(p.clips[c.id].start).toBe(1000);
    expect(p.clips[c.id].trackId).not.toBe(trackId);
    assertNoOverlaps(p);
  });

  it('puts audio assets on an audio track', () => {
    let project = createProject();
    const a = makeAsset('audio');
    project = cmd.addAsset(project, a);
    const c = createMediaClip(project, a, project.tracks[0].id, 0);
    const p = cmd.insertClip(project, c, { trackId: project.tracks[0].id });
    const track = p.tracks.find((t) => t.id === p.clips[c.id].trackId)!;
    expect(track.kind).toBe('audio');
    expect(p.tracks.at(-1)!.id).toBe(track.id); // audio tracks go to the bottom
  });

  it('clamps negative starts to 0', () => {
    const { project, asset, trackId } = projectWith('image');
    const c = createMediaClip(project, asset, trackId, 0);
    expect(cmd.insertClip(project, c, { start: -500 }).clips[c.id].start).toBe(0);
  });
});

describe('moving clips', () => {
  it('moves a clip and snaps out of collisions', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }, { start: 6000 }]);
    // Try to drop clip 2 onto clip 1 at 1000 -> nearest free slot within half duration fails -> rejected
    expect(cmd.moveClip(project, clipIds[1], 1000)).toBe(project);
    // Drop slightly overlapping -> pushed to touch the previous clip
    const p = cmd.moveClip(project, clipIds[1], 4000);
    expect(p.clips[clipIds[1]].start).toBe(5000);
    assertNoOverlaps(p);
  });

  it('moves to another compatible track', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const { project: p2, trackId: t2 } = cmd.addTrack(project, 'visual');
    const p3 = cmd.moveClip(p2, clipIds[0], 2000, t2);
    expect(p3.clips[clipIds[0]].trackId).toBe(t2);
  });

  it('refuses to move visual clips onto audio tracks and onto locked tracks', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const { project: p2, trackId: audio } = cmd.addTrack(project, 'audio');
    expect(cmd.moveClip(p2, clipIds[0], 0, audio)).toBe(p2);
    const { project: p3, trackId: t3 } = cmd.addTrack(project, 'visual');
    const locked = cmd.updateTrack(p3, t3, { locked: true });
    expect(cmd.moveClip(locked, clipIds[0], 0, t3)).toBe(locked);
  });

  it('moves multiple clips by a delta and clamps at 0', () => {
    const { project, clipIds } = projectWith('image', [{ start: 1000 }, { start: 7000 }]);
    const p = cmd.moveClipsBy(project, clipIds, -5000);
    expect(p.clips[clipIds[0]].start).toBe(0);
    expect(p.clips[clipIds[1]].start).toBe(6000);
  });
});

describe('trimming', () => {
  it('trims the start of a video and advances sourceStart', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0 }]);
    const p = cmd.trimStart(project, clipIds[0], 2000);
    const c = media(p, clipIds[0]);
    expect(c.start).toBe(2000);
    expect(c.duration).toBe(8000);
    expect(c.sourceStart).toBe(2000);
  });

  it('cannot extend a video before its source start', () => {
    const { project, clipIds } = projectWith('video', [{ start: 3000 }]);
    const p = cmd.trimStart(project, clipIds[0], 0);
    expect(p).toBe(project);
  });

  it('cannot extend a video past its source end', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0 }]);
    const shorter = cmd.trimEnd(project, clipIds[0], 4000);
    expect(shorter.clips[clipIds[0]].duration).toBe(4000);
    const p = cmd.trimEnd(shorter, clipIds[0], 50_000);
    expect(p.clips[clipIds[0]].duration).toBe(10_000);
  });

  it('images can be extended freely but not into neighbours', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }, { start: 8000 }]);
    const p = cmd.trimEnd(project, clipIds[0], 20_000);
    expect(p.clips[clipIds[0]].duration).toBe(8000);
    const p2 = cmd.trimStart(project, clipIds[1], 1000);
    expect(p2.clips[clipIds[1]].start).toBe(5000);
  });

  it('enforces a minimum duration', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const p = cmd.trimEnd(project, clipIds[0], -100);
    expect(p.clips[clipIds[0]].duration).toBe(100);
  });

  it('keeps keyframes anchored in time when trimming the start', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    let p = cmd.toggleKeyframe(project, clipIds[0], 'x', 3000);
    p = cmd.trimStart(p, clipIds[0], 1000);
    expect(media(p, clipIds[0]).keyframes.x![0].time).toBe(2000);
  });
});

describe('split', () => {
  it('splits a video into two continuous clips', () => {
    const { project, clipIds } = projectWith('video', [{ start: 1000 }]);
    const { project: p, newId } = cmd.splitClip(project, clipIds[0], 4000);
    const a = media(p, clipIds[0]);
    const b = media(p, newId!);
    expect([a.start, a.duration, a.sourceStart]).toEqual([1000, 3000, 0]);
    expect([b.start, b.duration, b.sourceStart]).toEqual([4000, 7000, 3000]);
    expect(projectDuration(p)).toBe(11_000);
  });

  it('does not split at the edges', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0 }]);
    expect(cmd.splitClip(project, clipIds[0], 0).newId).toBeNull();
    expect(cmd.splitClip(project, clipIds[0], 10_000).newId).toBeNull();
  });

  it('splitAt splits every clip under the playhead on unlocked tracks', () => {
    const { project, asset, trackId } = projectWith('image', [{ start: 0 }]);
    const c2 = createMediaClip(project, asset, trackId, 0);
    const p = cmd.insertClip(project, c2, { trackId, start: 0 }); // goes to new track
    const { project: out, newIds } = cmd.splitAt(p, 2500);
    expect(newIds.length).toBe(2);
    expect(Object.keys(out.clips).length).toBe(4);
  });
});

describe('delete / duplicate / paste', () => {
  it('ripple delete closes the gap', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }, { start: 5000 }, { start: 10_000 }]);
    const p = cmd.rippleDelete(project, [clipIds[1]]);
    expect(p.clips[clipIds[2]].start).toBe(5000);
  });

  it('duplicates right after the original', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const { project: p, newIds } = cmd.duplicateClips(project, clipIds);
    expect(p.clips[newIds[0]].start).toBe(5000);
    assertNoOverlaps(p);
  });

  it('pastes preserving relative offsets', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }, { start: 6000 }]);
    const copies = clipIds.map((id) => project.clips[id]);
    const { project: p, newIds } = cmd.pasteClips(project, copies, 20_000);
    expect(newIds.map((id) => p.clips[id].start)).toEqual([20_000, 26_000]);
  });

  it('removing an asset removes its clips', () => {
    const { project, asset } = projectWith('image', [{ start: 0 }]);
    const p = cmd.removeAsset(project, asset.id);
    expect(Object.keys(p.clips)).toHaveLength(0);
    expect(p.assets[asset.id]).toBeUndefined();
  });
});

describe('tracks', () => {
  it('cannot remove the last track', () => {
    const p = createProject();
    expect(cmd.removeTrack(p, p.tracks[0].id)).toBe(p);
  });
  it('reorders tracks', () => {
    const { project } = cmd.addTrack(createProject(), 'visual');
    const [a, b] = project.tracks;
    const p = cmd.moveTrack(project, a.id, 1);
    expect(p.tracks.map((t) => t.id)).toEqual([b.id, a.id]);
  });
  it('removes empty tracks', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const { project: p } = cmd.addTrack(project, 'visual');
    const out = cmd.removeEmptyTracks(p);
    expect(out.tracks).toHaveLength(1);
    expect(out.tracks[0].id).toBe(project.clips[clipIds[0]].trackId);
  });
});

describe('transform & keyframes', () => {
  it('changes base values when the property is not animated', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const p = cmd.setTransform(project, clipIds[0], { x: 42, opacity: 3 }, 1000);
    expect(media(p, clipIds[0]).transform.x).toBe(42);
    expect(media(p, clipIds[0]).transform.opacity).toBe(1); // clamped
  });

  it('auto-keys animated properties at the current time', () => {
    const { project, clipIds } = projectWith('image', [{ start: 1000 }]);
    let p = cmd.toggleKeyframe(project, clipIds[0], 'x', 1000); // key at local 0
    p = cmd.setTransform(p, clipIds[0], { x: 500 }, 3000); // key at local 2000
    const c = media(p, clipIds[0]);
    expect(c.keyframes.x!.map((k) => k.time)).toEqual([0, 2000]);
    expect(c.keyframes.x![1].value).toBe(500);
    expect(c.transform.x).toBe(media(project, clipIds[0]).transform.x); // base value untouched
  });

  it('toggling an existing keyframe removes it and removes empty tracks of keys', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    let p = cmd.toggleKeyframe(project, clipIds[0], 'opacity', 500);
    p = cmd.toggleKeyframe(p, clipIds[0], 'opacity', 500);
    expect(media(p, clipIds[0]).keyframes.opacity).toBeUndefined();
  });

  it('sets easing and moves keyframes', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    let p = cmd.toggleKeyframe(project, clipIds[0], 'x', 1000);
    p = cmd.toggleKeyframe(p, clipIds[0], 'y', 1000);
    p = cmd.setKeyframeEasing(p, clipIds[0], 'x', 1000, 'easeOut');
    expect(media(p, clipIds[0]).keyframes.x![0].easing).toBe('easeOut');
    p = cmd.moveKeyframes(p, clipIds[0], 1000, 2000);
    expect(media(p, clipIds[0]).keyframes.x![0].time).toBe(2000);
    expect(media(p, clipIds[0]).keyframes.y![0].time).toBe(2000);
  });

  it('keys the whole transform at once, and a second press removes those keys', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    let p = cmd.setTransform(project, id, { width: 300, height: 200 }, 0);
    p = cmd.toggleKeyframes(p, id, ANIMATABLE_PROPS, 1000);
    const c = media(p, id);
    for (const prop of ANIMATABLE_PROPS) expect(c.keyframes[prop]!.map((k) => [k.time, k.value])).toEqual([[1000, c.transform[prop]]]);
    // Already keyed there: removed again, and the values stay where they were.
    p = cmd.toggleKeyframes(p, id, ANIMATABLE_PROPS, 1000);
    expect(media(p, id).keyframes).toEqual({});
    expect(media(p, id).transform).toEqual(c.transform);
  });

  it('fills in only the values not keyed yet when some already are', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    let p = cmd.toggleKeyframe(project, id, 'x', 500);
    p = cmd.setTransform(p, id, { x: 10 }, 500);
    p = cmd.toggleKeyframes(p, id, ANIMATABLE_PROPS, 500);
    const c = media(p, id);
    expect(c.keyframes.x).toEqual([{ time: 500, value: 10, easing: 'linear' }]);
    expect(c.keyframes.opacity).toEqual([{ time: 500, value: 1, easing: 'linear' }]);
  });

  it('animates width and height like the other values', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    let p = cmd.toggleKeyframes(project, id, ANIMATABLE_PROPS, 0);
    p = cmd.setTransform(p, id, { width: 100, height: 50 }, 2000);
    const c = media(p, id);
    const w0 = media(project, id).transform.width;
    expect(resolveTransform(c, 0).width).toBe(w0);
    expect(resolveTransform(c, 2000)).toMatchObject({ width: 100, height: 50 });
    expect(resolveTransform(c, 1000).width).toBeCloseTo((w0 + 100) / 2);
    expect(cmd.setTransform(p, id, { width: -5 }, 2000).clips[id]).toMatchObject({ keyframes: { width: [{}, { value: 1 }] } });
  });

  it('once anything in the transform is animated, changing another value animates it from that point', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    const y0 = media(project, id).transform.y;
    let p = cmd.toggleKeyframe(project, id, 'opacity', 0);
    p = cmd.toggleKeyframe(p, id, 'opacity', 2000);
    p = cmd.setKeyframeEasing(p, id, 'opacity', 0, 'easeIn');
    // Y was not animated: it keeps its old value at the existing keyframes and moves to the new one at the playhead.
    p = cmd.setTransform(p, id, { y: y0 + 100 }, 1000);
    const c = media(p, id);
    expect(c.transform.y).toBe(y0);
    expect(c.keyframes.y).toEqual([
      { time: 0, value: y0, easing: 'easeIn' },
      { time: 1000, value: y0 + 100, easing: 'linear' },
      { time: 2000, value: y0, easing: 'linear' },
    ]);
  });

  it('a still clip without keyframes still changes everywhere', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const p = cmd.setTransform(project, clipIds[0], { y: 7 }, 1000);
    expect(media(p, clipIds[0]).keyframes).toEqual({});
    expect(media(p, clipIds[0]).transform.y).toBe(7);
  });

  it('filter and mask values follow their own group, not the transform', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    let p = cmd.toggleKeyframe(project, id, 'x', 0);
    p = cmd.setAnimatedValue(p, id, 'filter.brightness', 0.5, 1000);
    expect(media(p, id).keyframes['filter.brightness']).toBeUndefined();
    expect(media(p, id).filter?.brightness).toBe(0.5);
    p = cmd.toggleKeyframes(p, id, FILTER_KEYS, 0);
    p = cmd.setAnimatedValue(p, id, 'filter.contrast', 0.3, 1000);
    expect(media(p, id).keyframes['filter.contrast']!.map((k) => k.value)).toEqual([0, 0.3]);
  });

  it('updates nested text style', () => {
    const project = createProject();
    const t = createTextClip(project, project.tracks[0].id, 0, 'Hi');
    let p = cmd.insertClip(project, t);
    p = cmd.updateClipField(p, t.id, 'style', { color: '#ff0000' });
    expect((p.clips[t.id] as TextClip).style.color).toBe('#ff0000');
    expect(cmd.updateClipField(p, t.id, 'style', { color: '#ff0000' })).toBe(p);
  });
});

describe('locked tracks', () => {
  function locked() {
    const { project, clipIds, trackId } = projectWith('image', [{ start: 0 }]);
    return { p: cmd.updateTrack(project, trackId, { locked: true }), id: clipIds[0] };
  }

  it('refuses every edit to a clip on a locked track', () => {
    const { p, id } = locked();
    expect(cmd.deleteClips(p, [id])).toBe(p);
    expect(cmd.rippleDelete(p, [id])).toBe(p);
    expect(cmd.moveClip(p, id, 1000)).toBe(p);
    expect(cmd.moveClipsBy(p, [id], 1000)).toBe(p);
    expect(cmd.trimStart(p, id, 1000)).toBe(p);
    expect(cmd.trimEnd(p, id, 1000)).toBe(p);
    expect(cmd.setTransform(p, id, { x: 1 }, 0)).toBe(p);
    expect(cmd.toggleKeyframe(p, id, 'x', 0)).toBe(p);
    expect(cmd.updateClip(p, id, { name: 'x' })).toBe(p);
  });

  it('a group move leaves locked clips where they are', () => {
    const { project, clipIds, trackId } = projectWith('image', [{ start: 0 }]);
    const added = cmd.addTrack(project, 'visual');
    const other = { ...project.clips[clipIds[0]], id: 'other', trackId: added.trackId };
    const p = cmd.updateTrack(cmd.replaceClip(added.project, other), trackId, { locked: true });
    const next = cmd.moveClipsBy(p, [clipIds[0], 'other'], 1000);
    expect(next.clips[clipIds[0]].start).toBe(0);
    expect(next.clips.other.start).toBe(1000);
  });
});

describe('removing the last keyframe', () => {
  it('keeps the keyed value as the new base value', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    let p = cmd.toggleKeyframe(project, id, 'opacity', 0);
    p = cmd.setTransform(p, id, { opacity: 0.4 }, 0);
    p = cmd.toggleKeyframe(p, id, 'opacity', 0);
    const clip = p.clips[id] as MediaClip;
    expect(clip.keyframes.opacity).toBeUndefined();
    expect(clip.transform.opacity).toBe(0.4);
  });
});
