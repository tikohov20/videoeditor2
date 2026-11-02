import * as cmd from '../../src/core/commands';
import { animate } from '../../src/core/animations';
import { parseCaptions } from '../../src/core/captions';
import { audioGainAt, buildAudioPlan, buildScene } from '../../src/core/scene';
import { collectSnapTargets } from '../../src/core/timeline';
import { clipVolumeAt, resolveFilter } from '../../src/core/keyframes';
import { clipEnd, createAdjustmentClip, createProject, createTextClip } from '../../src/core/project';
import type { MediaClip, Project } from '../../src/core/types';
import { projectWith } from './fixtures';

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
