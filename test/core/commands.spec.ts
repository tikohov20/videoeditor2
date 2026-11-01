import * as cmd from '../../src/core/commands';
import { createMediaClip, createProject, createTextClip, clipsOnTrack, projectDuration } from '../../src/core/project';
import type { MediaClip, Project, TextClip } from '../../src/core/types';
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
