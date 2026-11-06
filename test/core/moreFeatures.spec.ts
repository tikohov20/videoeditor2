import * as cmd from '../../src/core/commands';
import { animate } from '../../src/core/animations';
import { parseCaptions } from '../../src/core/captions';
import { audioGainAt, buildAudioPlan, buildScene } from '../../src/core/scene';
import { collectSnapTargets } from '../../src/core/timeline';
import { clipVolumeAt, resolveFilter } from '../../src/core/keyframes';
import { clipEnd, clipsOnTrack, createAdjustmentClip, createProject, createTextClip } from '../../src/core/project';
import type { MediaClip, Project } from '../../src/core/types';
import { makeAsset, projectWith } from './fixtures';
import { TEMPLATES, projectFromTemplate } from '../../src/core/templates';
import { loadProject } from '../../src/core/migrate';

const media = (p: Project, id: string) => p.clips[id] as MediaClip;

describe('parseCaptions', () => {
  it('reads SRT, with commas, tags and several lines', () => {
    const cues = parseCaptions('﻿1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i> &amp; hi\r\nline two\r\n\r\n2\r\n00:01:00,000 --> 00:01:01,000\r\nNext\r\n');
    expect(cues).toEqual([
      { start: 1500, end: 3000, text: 'Hello & hi\nline two' },
      { start: 60000, end: 61000, text: 'Next' },
    ]);
  });

  it('reads WebVTT, with headers, short times and cue settings', () => {
    const cues = parseCaptions('WEBVTT\n\nNOTE a comment\n\n00:01.000 --> 00:02.500 align:center\nHi\n\nintro\n01:00:00.000 --> 01:00:01.000\nLate\n');
    expect(cues).toEqual([
      { start: 1000, end: 2500, text: 'Hi' },
      { start: 3600000, end: 3601000, text: 'Late' },
    ]);
  });

  it('ignores anything else', () => {
    expect(parseCaptions('just some notes\n\nmore notes')).toEqual([]);
    expect(parseCaptions('00:00:02,000 --> 00:00:01,000\nbackwards')).toEqual([]);
  });
});

describe('addCaptions', () => {
  it('puts cues on a new top track and shortens overlaps', () => {
    const project = createProject('C');
    const { project: p, ids, trackId } = cmd.addCaptions(project, [
      { start: 0, end: 2000, text: 'a' },
      { start: 1500, end: 3000, text: 'b' },
    ]);
    expect(p.tracks[0].id).toBe(trackId);
    expect(ids.map((id) => [p.clips[id].start, clipEnd(p.clips[id])])).toEqual([[0, 1500], [1500, 3000]]);
  });
});

describe('crop', () => {
  it('sizes the box to what remains, keeps it in place and can be undone exactly', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    const before = project.clips[id] as MediaClip;
    const p = cmd.setCrop(project, id, { left: 0.5, right: 0, top: 0, bottom: 0 }, 0);
    const t = media(p, id).transform;
    expect(t.width).toBeCloseTo(before.transform.width / 2);
    expect(t.height).toBe(before.transform.height);
    // The right half stays where it was: the center moved a quarter of the old width to the right.
    expect(t.x).toBeCloseTo(before.transform.x + (before.transform.width * before.transform.scale) / 4);
    const back = cmd.setCrop(p, id, undefined, 0);
    expect(media(back, id).crop).toBeUndefined();
    expect(media(back, id).transform.width).toBeCloseTo(before.transform.width);
    expect(media(back, id).transform.x).toBeCloseTo(before.transform.x);
  });

  it('refuses to crop everything away, or a locked clip', () => {
    const { project, clipIds, trackId } = projectWith('image', [{ start: 0 }]);
    expect(cmd.setCrop(project, clipIds[0], { left: 0.6, right: 0.6, top: 0, bottom: 0 }, 0)).toBe(project);
    const locked = cmd.updateTrack(project, trackId, { locked: true });
    expect(cmd.setCrop(locked, clipIds[0], { left: 0.1, right: 0, top: 0, bottom: 0 }, 0)).toBe(locked);
  });
});

describe('volume keyframes', () => {
  it('change the gain over time, and keep the last value when removed', () => {
    const { project, clipIds } = projectWith('audio', [{ start: 0 }]);
    const id = clipIds[0];
    let p = cmd.toggleKeyframe(project, id, 'volume', 0);
    p = cmd.setAnimatedValue(p, id, 'volume', 1, 0);
    p = cmd.toggleKeyframe(p, id, 'volume', 1000);
    p = cmd.setAnimatedValue(p, id, 'volume', 0, 1000);
    expect(clipVolumeAt(media(p, id), 500)).toBeCloseTo(0.5);
    const [node] = buildAudioPlan(p, 0);
    expect(audioGainAt(node, 500)).toBeCloseTo(0.5);
    p = cmd.toggleKeyframe(p, id, 'volume', 0);
    p = cmd.toggleKeyframe(p, id, 'volume', 1000);
    expect(media(p, id).keyframes.volume).toBeUndefined();
    expect(media(p, id).volume).toBe(0);
  });

  it('a clip silent only at its base value is still planned', () => {
    const { project, clipIds } = projectWith('audio', [{ start: 0 }]);
    const silent = cmd.updateClip(project, clipIds[0], { volume: 0 } as never);
    expect(buildAudioPlan(silent, 0)).toHaveLength(0);
    expect(buildAudioPlan(cmd.toggleKeyframe(silent, clipIds[0], 'volume', 0), 0)).toHaveLength(1);
  });

  it('survive a split on both sides, and speed changes', () => {
    const { project, clipIds } = projectWith('audio', [{ start: 0 }]);
    const id = clipIds[0];
    const keyed = cmd.toggleKeyframe(project, id, 'volume', 2000);
    const { project: cut, newId } = cmd.splitClip(keyed, id, 1000);
    expect(media(cut, id).keyframes.volume).toBeTruthy();
    expect(media(cut, newId!).keyframes.volume).toBeTruthy();
    expect(media(cmd.setClipSpeed(keyed, id, 2), id).keyframes.volume![0].time).toBe(1000);
  });
});

describe('transition crossfade', () => {
  function pair() {
    const { project, clipIds, asset } = projectWith('video', [{ start: 0, duration: 4000 }, { start: 4000, duration: 4000 }]);
    // The second clip starts 1 s into the file, so it has sound before its in point.
    let p = cmd.updateClip(project, clipIds[1], { sourceStart: 1000 } as never);
    p = cmd.updateClip(p, clipIds[0], { transition: { type: 'dissolve', duration: 1000 } } as never);
    return { p, a: clipIds[0], b: clipIds[1], asset };
  }

  it('overlaps the two sounds across the transition, equal at the cut', () => {
    const { p, a, b } = pair();
    const plan = buildAudioPlan(p, 0);
    const from = plan.find((n) => n.clip.id === a)!;
    const to = plan.find((n) => n.clip.id === b)!;
    expect(from.timelineEnd).toBe(4500);
    expect(to.timelineStart).toBe(3500);
    expect(to.sourceOffset).toBeCloseTo(0.5);
    expect(audioGainAt(from, 3000)).toBe(1);
    expect(audioGainAt(to, 3500)).toBe(0);
    expect(audioGainAt(from, 4000)).toBeCloseTo(0.5);
    expect(audioGainAt(to, 4000)).toBeCloseTo(0.5);
    expect(audioGainAt(from, 4500)).toBe(0);
    expect(audioGainAt(to, 4500)).toBe(1);
  });

  it('starts no earlier than the file does', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0, duration: 4000 }, { start: 4000, duration: 4000 }]);
    const p = cmd.updateClip(project, clipIds[0], { transition: { type: 'dissolve', duration: 1000 } } as never);
    const to = buildAudioPlan(p, 0).find((n) => n.clip.id === clipIds[1])!;
    expect(to.timelineStart).toBe(4000);
    expect(to.sourceOffset).toBe(0);
  });
});

describe('markers', () => {
  it('toggle by position, snap, and move', () => {
    const project = createProject('M');
    const once = cmd.toggleMarker(project, 1000, 10);
    expect(once.markers).toHaveLength(1);
    expect(collectSnapTargets(once, 0)).toContain(1000);
    const moved = cmd.moveMarker(once, once.markers![0].id, 2000);
    expect(moved.markers![0].time).toBe(2000);
    expect(cmd.toggleMarker(moved, 2005, 10).markers).toHaveLength(0);
  });
});

describe('animations', () => {
  const settings = { width: 1000, height: 1000, fps: 30, background: '#000' };
  const clip = (extra: object) => {
    const project = createProject('A', settings);
    return { ...createTextClip(project, project.tracks[0].id, 0, 'Hi there'), ...extra };
  };

  it('start away, end at rest, and leave the middle alone', () => {
    const c = clip({ animIn: { type: 'slideUp', duration: 1000 }, animOut: { type: 'fade', duration: 1000 } });
    expect(animate(c, c.transform, 0, settings).transform.y).toBe(c.transform.y + 250);
    expect(animate(c, c.transform, 0, settings).transform.opacity).toBe(0);
    expect(animate(c, c.transform, 1500, settings).transform).toBe(c.transform);
    expect(animate(c, c.transform, c.duration, settings).transform.opacity).toBe(0);
  });

  it('text animations give a reveal amount rather than motion', () => {
    const c = clip({ animIn: { type: 'typewriter', duration: 1000 } });
    const r = animate(c, c.transform, 500, settings);
    expect(r.reveal).toEqual({ mode: 'chars', amount: 0.5 });
    expect(r.transform).toBe(c.transform);
    expect(animate(c, c.transform, 2000, settings).reveal).toBeUndefined();
  });

  it('do not reach into the document: the scene keeps the resting transform as base', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const p = cmd.updateClip(project, clipIds[0], { animIn: { type: 'slideUp', duration: 1000 } } as never);
    const [node] = buildScene(p, 100);
    expect(node.base!.y).toBe(p.clips[clipIds[0]].transform.y as number);
    expect(node.transform.y).toBeGreaterThan(node.base!.y);
  });

  it('stay at the outer edges of a split clip', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const p = cmd.updateClip(project, clipIds[0], { animIn: { type: 'pop', duration: 300 }, animOut: { type: 'pop', duration: 300 } } as never);
    const { project: cut, newId } = cmd.splitClip(p, clipIds[0], 2000);
    expect(media(cut, clipIds[0]).animOut).toBeUndefined();
    expect(media(cut, newId!).animIn).toBeUndefined();
    expect(media(cut, clipIds[0]).animIn).toBeTruthy();
    expect(media(cut, newId!).animOut).toBeTruthy();
  });
});

describe('filter keyframes', () => {
  it('resolve between keys and reach the scene', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    let p = cmd.toggleKeyframe(project, id, 'filter.brightness', 0);
    p = cmd.toggleKeyframe(p, id, 'filter.brightness', 1000);
    p = cmd.setAnimatedValue(p, id, 'filter.brightness', 1, 1000);
    expect(resolveFilter(media(p, id), 500)?.brightness).toBeCloseTo(0.5);
    expect(buildScene(p, 500)[0].filter?.brightness).toBeCloseTo(0.5);
  });
});

describe('adjustment layers', () => {
  it('appear in the scene and take no transition', () => {
    const { project, clipIds, trackId } = projectWith('image', [{ start: 0, duration: 1000 }]);
    const layer = createAdjustmentClip(project, trackId, 1000);
    let p = cmd.insertClip(project, layer, { trackId, start: 1000 });
    p = cmd.updateClip(p, clipIds[0], { transition: { type: 'dissolve', duration: 400 } } as never);
    expect(buildScene(p, 1000).map((n) => n.blend)).toEqual([undefined]);
    expect(buildScene(p, 1100)[0].clip.type).toBe('adjustment');
  });
});

describe('reverseClip', () => {
  it('keeps the same stretch of footage', () => {
    const { project, clipIds, asset } = projectWith('video', [{ start: 0, duration: 2000 }]);
    const reversed = { ...asset, id: 'rev', reverseOf: asset.id };
    const trimmed = cmd.updateClip(cmd.addAsset(project, reversed), clipIds[0], { sourceStart: 1000 } as never);
    const p = cmd.reverseClip(trimmed, clipIds[0], 'rev');
    // Source 1..3 s of a 10 s file is 7..9 s of its reversed copy.
    expect(media(p, clipIds[0]).sourceStart).toBe(7000);
    expect(media(p, clipIds[0]).assetId).toBe('rev');
  });
});

describe('removeSourceRanges', () => {
  it('cuts by source time, closes the gaps and moves later clips', () => {
    const { project, clipIds } = projectWith('video', [{ start: 0, duration: 8000 }, { start: 8000, duration: 1000 }]);
    const { project: p, ids } = cmd.removeSourceRanges(project, clipIds[0], [{ start: 2000, end: 3000 }, { start: 5000, end: 6000 }]);
    expect(ids).toHaveLength(3);
    const parts = ids.map((id) => media(p, id));
    expect(parts.map((c) => [c.start, c.duration, c.sourceStart])).toEqual([[0, 2000, 0], [2000, 2000, 3000], [4000, 2000, 6000]]);
    expect(p.clips[clipIds[1]].start).toBe(6000);
  });

  it('counts speed, and handles cuts at both ends', () => {
    const { project, clipIds } = projectWith('video', [{ start: 1000, duration: 8000 }]);
    const fast = cmd.setClipSpeed(project, clipIds[0], 2);
    const { project: p, ids } = cmd.removeSourceRanges(fast, clipIds[0], [{ start: 0, end: 1000 }, { start: 7000, end: 8000 }]);
    expect(ids).toHaveLength(1);
    const c = media(p, ids[0]);
    expect([c.start, c.duration, c.sourceStart]).toEqual([1000, 3000, 1000]);
  });

  it('leaves locked clips alone', () => {
    const { project, clipIds, trackId } = projectWith('video', [{ start: 0 }]);
    const locked = cmd.updateTrack(project, trackId, { locked: true });
    expect(cmd.removeSourceRanges(locked, clipIds[0], [{ start: 0, end: 1000 }]).project).toBe(locked);
  });
});

describe('addMarkers', () => {
  it('skips times already marked', () => {
    const p = cmd.addMarkers(cmd.toggleMarker(createProject('M'), 1000, 1), [1005, 2000, 2000], 10);
    expect(p.markers!.map((m) => m.time)).toEqual([1000, 2000]);
  });
});

describe('loops', () => {
  const settings = { width: 1000, height: 1000, fps: 30, background: '#000' };
  const base = { x: 500, y: 500, width: 100, height: 100, scale: 1, rotation: 0, opacity: 1 };
  const withLoop = (type: 'pulse' | 'spin' | 'blink' | 'float', period = 1000) => {
    const project = createProject('L', settings);
    return { ...createTextClip(project, project.tracks[0].id, 0, 'x'), loop: { type, period } };
  };

  it('start at rest and repeat', () => {
    for (const type of ['pulse', 'spin', 'float'] as const) {
      expect(animate(withLoop(type), base, 0, settings).transform).toMatchObject(base);
      expect(animate(withLoop(type), base, 2000, settings).transform.scale).toBeCloseTo(base.scale);
    }
  });

  it('move while running', () => {
    expect(animate(withLoop('spin'), base, 500, settings).transform.rotation).toBeCloseTo(180);
    expect(animate(withLoop('pulse'), base, 500, settings).transform.scale).toBeCloseTo(1.1);
    expect(animate(withLoop('blink'), base, 900, settings).transform.opacity).toBeLessThan(0.5);
  });
});

describe('mask keyframes', () => {
  it('animate in the scene, and need a mask to apply', () => {
    const { project, clipIds } = projectWith('image', [{ start: 0 }]);
    const id = clipIds[0];
    let p = cmd.updateClip(project, id, { mask: { shape: 'circle', x: 0.5, y: 0.5, width: 0.2, height: 0.2, feather: 0 } } as never);
    p = cmd.toggleKeyframe(p, id, 'mask.width', 0);
    p = cmd.toggleKeyframe(p, id, 'mask.width', 1000);
    p = cmd.setAnimatedValue(p, id, 'mask.width', 1, 1000);
    expect(buildScene(p, 500)[0].mask?.width).toBeCloseTo(0.6);
    const { project: cut, newId } = cmd.splitClip(p, id, 500);
    expect(media(cut, newId!).keyframes['mask.width']).toBeTruthy();
  });
});

describe('templates', () => {
  it('each builds a valid project that renders and has no overlaps', () => {
    for (const t of TEMPLATES) {
      const p = projectFromTemplate(t, 'T');
      expect(loadProject(JSON.parse(JSON.stringify(p))).id).toBe(p.id);
      expect(Object.keys(p.clips).length).toBeGreaterThan(1);
      expect(buildScene(p, 1000).length).toBeGreaterThan(0);
      for (const track of p.tracks) {
        const clips = clipsOnTrack(p, track.id);
        for (let i = 1; i < clips.length; i++) expect(clips[i].start).toBeGreaterThanOrEqual(clipEnd(clips[i - 1]) - 0.001);
      }
      for (const c of Object.values(p.clips)) expect(c.trackId && p.tracks.some((tr) => tr.id === c.trackId)).toBe(true);
    }
  });

  it('a placeholder gives media its place and effects, and fills the frame', () => {
    const t = TEMPLATES.find((x) => x.id === 'slideshow')!;
    const p = projectFromTemplate(t, 'S');
    const slot = Object.values(p.clips).find((c) => c.name === 'Photo 1')!;
    const asset = makeAsset('image', { width: 100, height: 100 });
    const withAsset = cmd.addAsset(p, asset);
    const filled = cmd.fillPlaceholder(withAsset, slot.id, asset);
    expect(filled.clips[slot.id]).toBeUndefined();
    const media2 = Object.values(filled.clips).find((c) => c.type === 'media')! as MediaClip;
    expect(media2.start).toBe(0);
    expect(media2.duration).toBe(4000);
    expect(media2.transition?.type).toBe('dissolve');
    expect(media2.transform.width * media2.transform.scale).toBeGreaterThanOrEqual(1920);
    expect(media2.transform.height * media2.transform.scale).toBeGreaterThanOrEqual(1080);
  });

  it('refuses sound, and ordinary clips', () => {
    const t = TEMPLATES[0];
    const p = projectFromTemplate(t, 'S');
    const slot = Object.values(p.clips).find((c) => c.type === 'solid')!;
    const tone = makeAsset('audio');
    expect(cmd.fillPlaceholder(p, slot.id, tone)).toBe(p);
    const text = Object.values(p.clips).find((c) => c.type === 'text')!;
    expect(cmd.fillPlaceholder(p, text.id, makeAsset('image'))).toBe(p);
  });
});

describe('ripple move', () => {
  const three = () => projectWith('image', [{ start: 0, duration: 1000 }, { start: 1000, duration: 2000 }, { start: 3000, duration: 1000 }]);

  it('swaps once the middle passes a neighbour, and not before', () => {
    const { project, clipIds: [a, b, c], trackId } = three();
    // b's middle is at 2 s, so a (1 s long) passes it when it starts after 1.5 s.
    expect(clipsOnTrack(cmd.rippleMoveClip(project, a, 1400), trackId).map((x) => x.id)).toEqual([a, b, c]);
    expect(clipsOnTrack(cmd.rippleMoveClip(project, a, 1600), trackId).map((x) => [x.id, x.start])).toEqual([[b, 0], [a, 2000], [c, 3000]]);
  });

  it('a small drag changes nothing, however long the clip is', () => {
    const { project, clipIds: [a, b], trackId } = projectWith('image', [{ start: 0, duration: 5000 }, { start: 5000, duration: 1000 }]);
    expect(clipsOnTrack(cmd.rippleMoveClip(project, a, 300), trackId).map((x) => [x.id, x.start])).toEqual([[a, 0], [b, 5000]]);
  });

  it('moves to the end, and to the start', () => {
    const { project, clipIds: [a, b, c], trackId } = three();
    expect(clipsOnTrack(cmd.rippleMoveClip(project, a, 99999), trackId).map((x) => [x.id, x.start])).toEqual([[b, 0], [c, 2000], [a, 3000]]);
    expect(clipsOnTrack(cmd.rippleMoveClip(project, c, 0), trackId).map((x) => [x.id, x.start])).toEqual([[c, 0], [a, 1000], [b, 2000]]);
  });

  it('crosses tracks, closing behind, and lands where dropped on an empty track', () => {
    const { project, clipIds: [a, b, c], trackId } = three();
    const added = cmd.addTrack(project, 'visual', 0);
    const onOther = cmd.rippleMoveClip(added.project, b, 700, added.trackId);
    expect(clipsOnTrack(onOther, added.trackId).map((x) => [x.id, x.start])).toEqual([[b, 700]]);
    expect(clipsOnTrack(onOther, trackId).map((x) => [x.id, x.start])).toEqual([[a, 0], [c, 1000]]);
  });

  it('a clip alone on its track stays where it is dragged to', () => {
    const { project, clipIds: [a], trackId } = projectWith('image', [{ start: 2000, duration: 1000 }]);
    expect(clipsOnTrack(cmd.rippleMoveClip(project, a, 2100), trackId)[0].start).toBe(2100);
  });

  it('refuses locked tracks and the wrong kind', () => {
    const { project, clipIds: [a], trackId } = three();
    const audio = cmd.addTrack(project, 'audio');
    expect(cmd.rippleMoveClip(audio.project, a, 0, audio.trackId)).toBe(audio.project);
    const locked = cmd.updateTrack(project, trackId, { locked: true });
    expect(cmd.rippleMoveClip(locked, a, 0)).toBe(locked);
  });
});

describe('changing the frame size', () => {
  it('keeps content centered, cutting evenly at the sides', () => {
    const { project, clipIds: [id] } = projectWith('image', [{ start: 0 }]);
    const placed = cmd.updateClip(project, id, { transform: { ...project.clips[id].transform, width: 1080, height: 1080, scale: 1, x: 960, y: 540 } } as never);
    const t = (cmd.updateSettings(placed, { width: 1080, height: 1080 }).clips[id] as MediaClip).transform;
    expect([t.x, t.y, t.width * t.scale]).toEqual([540, 540, 1080]);
  });

  it('moves keyframed positions too, and keeps full-frame layers full-frame', () => {
    const project = createProject('F');
    const trackId = project.tracks[0].id;
    const bg = createAdjustmentClip(project, trackId, 0);
    const text = { ...createTextClip(project, trackId, 6000, 'x'), keyframes: { x: [{ time: 0, value: 100, easing: 'linear' as const }] } };
    let p = cmd.insertClip(cmd.insertClip(project, bg, { trackId }), text, { trackId, start: 6000 });
    p = cmd.updateSettings(p, { width: 1080, height: 1920 });
    expect(p.clips[bg.id]).toMatchObject({ transform: { x: 540, y: 960, width: 1080, height: 1920 } });
    expect((p.clips[text.id] as typeof text).keyframes.x[0].value).toBe(100 - 420);
    expect((p.clips[text.id] as typeof text).transform.y).toBe(540 + 420);
  });

  it('changes nothing else', () => {
    const project = createProject('F');
    expect(cmd.updateSettings(project, { fps: 25 }).clips).toBe(project.clips);
  });
});

describe('moveClipsAcross', () => {
  it('moves a group up a track, keeping offsets', () => {
    const { project, clipIds: [a, b], trackId } = projectWith('image', [{ start: 0, duration: 1000 }, { start: 1000, duration: 1000 }]);
    const added = cmd.addTrack(project, 'visual', 0);
    const p = cmd.moveClipsAcross(added.project, [a, b], 500, -1);
    expect([p.clips[a].trackId, p.clips[b].trackId]).toEqual([added.trackId, added.trackId]);
    expect([p.clips[a].start, p.clips[b].start]).toEqual([500, 1500]);
    expect(p.clips[a].trackId).not.toBe(trackId);
  });

  it('stays on the tracks when the shift has nowhere to go', () => {
    const { project, clipIds: [a], trackId } = projectWith('image', [{ start: 0, duration: 1000 }]);
    const p = cmd.moveClipsAcross(project, [a], 100, 1);
    expect(p.clips[a].trackId).toBe(trackId);
    expect(p.clips[a].start).toBe(100);
  });
});
