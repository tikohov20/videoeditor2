import {
  bounds,
  collectSnapLines,
  corners,
  fitViewport,
  hitTest,
  resizeFromHandle,
  rotationFromPoint,
  snapPosition,
  toLocal,
  toWorld,
} from '../../src/core/geometry';
import { History } from '../../src/core/history';
import { buildAudioPlan, buildScene, sourceTimeFor } from '../../src/core/scene';
import { loadProject, ProjectLoadError } from '../../src/core/migrate';
import * as cmd from '../../src/core/commands';
import { createProject, createTextClip } from '../../src/core/project';
import type { MediaClip, Transform } from '../../src/core/types';
import { makeAsset, projectWith } from './fixtures';

const box = (o: Partial<Transform> = {}): Transform => ({ x: 100, y: 100, width: 100, height: 50, scale: 1, rotation: 0, opacity: 1, ...o });

describe('geometry', () => {
  it('local/world transforms are inverses', () => {
    const t = box({ rotation: 37, scale: 2 });
    const p = { x: 123, y: 45 };
    const back = toWorld(t, toLocal(t, p));
    expect(back.x).toBeCloseTo(p.x);
    expect(back.y).toBeCloseTo(p.y);
  });

  it('hit-tests rotated, scaled boxes', () => {
    expect(hitTest(box(), { x: 140, y: 100 })).toBe(true);
    expect(hitTest(box(), { x: 160, y: 100 })).toBe(false);
    expect(hitTest(box({ rotation: 90 }), { x: 100, y: 140 })).toBe(true);
    expect(hitTest(box({ rotation: 90 }), { x: 140, y: 100 })).toBe(false);
    expect(hitTest(box({ scale: 2 }), { x: 190, y: 100 })).toBe(true);
  });

  it('computes corners and bounds', () => {
    expect(corners(box())[0]).toEqual({ x: 50, y: 75 });
    const b = bounds(box({ rotation: 90 }));
    expect(b.left).toBeCloseTo(75);
    expect(b.top).toBeCloseTo(50);
  });

  it('corner resize scales uniformly and keeps the opposite corner fixed', () => {
    const t = box();
    const r = resizeFromHandle(t, 'se', { x: 250, y: 125 }); // drag se corner right by 100
    expect(r.scale).toBeCloseTo(2);
    expect(r.width).toBe(100);
    expect(corners(r)[0].x).toBeCloseTo(50);
    expect(corners(r)[0].y).toBeCloseTo(75);
  });

  it('edge resize stretches one axis and keeps the opposite edge fixed', () => {
    const r = resizeFromHandle(box(), 'e', { x: 200, y: 100 });
    expect(r.width).toBeCloseTo(150);
    expect(r.height).toBe(50);
    expect(bounds(r).left).toBeCloseTo(50);
  });

  it('free corner resize changes width and height independently', () => {
    const r = resizeFromHandle(box(), 'se', { x: 200, y: 200 }, { free: true });
    expect(r.width).toBeCloseTo(150);
    expect(r.height).toBeCloseTo(125);
  });

  it('resizes rotated boxes in local space', () => {
    const t = box({ rotation: 90 });
    const r = resizeFromHandle(t, 'e', toWorld(t, { x: 100, y: 0 }));
    expect(r.width).toBeCloseTo(150);
  });

  it('computes rotation from a point, with snapping', () => {
    const t = box();
    expect(rotationFromPoint(t, { x: 200, y: 100 })).toBeCloseTo(90);
    expect(rotationFromPoint(t, { x: 100, y: 0 })).toBeCloseTo(0);
    expect(rotationFromPoint(t, { x: 200, y: 90 }, 15)).toBe(90);
  });

  it('snaps positions to canvas center and edges', () => {
    const lines = collectSnapLines({ width: 1000, height: 500 }, []);
    const r = snapPosition(box({ x: 497, y: 300 }), lines, 5);
    expect(r.x).toBe(500);
    expect(r.guides).toEqual([{ axis: 'x', pos: 500 }]);
    const edge = snapPosition(box({ x: 52, y: 300 }), lines, 5);
    expect(edge.x).toBe(50); // left edge snapped to 0
  });

  it('fits a viewport', () => {
    const v = fitViewport(1000, 600, 1920, 1080, 0);
    expect(v.scale).toBeCloseTo(1000 / 1920);
    expect(v.offsetX).toBeCloseTo(0);
  });
});

describe('History', () => {
  it('undoes and redoes', () => {
    const h = new History<number>();
    h.push(1, 'a');
    h.push(2, 'b');
    expect(h.undo(3)!.state).toBe(2);
    expect(h.undo(2)!.state).toBe(1);
    expect(h.canUndo).toBe(false);
    expect(h.redo(1)!.state).toBe(2);
    expect(h.redoLabel).toBe('b');
  });

  it('clears redo on push and respects the limit', () => {
    const h = new History<number>(2);
    h.push(1, 'a');
    h.undo(2);
    h.push(5, 'c');
    expect(h.canRedo).toBe(false);
    h.push(6, 'd');
    h.push(7, 'e');
    expect(h.undo(8)!.state).toBe(7);
    expect(h.undo(7)!.state).toBe(6);
    expect(h.undo(6)).toBeNull();
  });
});

describe('scene', () => {
  it('orders nodes bottom track first and skips inactive clips', () => {
    const { project, asset, trackId } = projectWith('image', [{ start: 0 }]);
    const t = createTextClip(project, trackId, 0, 'top');
    const p = cmd.insertClip(project, t, { trackId, start: 0 }); // new track on top
    const scene = buildScene(p, 1000);
    expect(scene.map((n) => n.clip.type)).toEqual(['media', 'text']);
    expect(scene[0].asset).toBe(asset);
    expect(buildScene(p, 99_000)).toHaveLength(0);
  });

  it('skips hidden tracks and transparent clips', () => {
    const { project, trackId, clipIds } = projectWith('image', [{ start: 0 }]);
    expect(buildScene(cmd.updateTrack(project, trackId, { hidden: true }), 0)).toHaveLength(0);
    expect(buildScene(cmd.setTransform(project, clipIds[0], { opacity: 0 }, 0), 0)).toHaveLength(0);
  });

  it('computes source time with trim and gif looping', () => {
    const { project, clipIds, asset } = projectWith('video', [{ start: 1000 }]);
    const p = cmd.trimStart(project, clipIds[0], 2000);
    expect(sourceTimeFor(p.clips[clipIds[0]], asset, 2500)).toBe(1500);
    const gif = makeAsset('gif', { durationMs: 1000 });
    expect(sourceTimeFor({ ...p.clips[clipIds[0]], start: 0, sourceStart: 0 } as never, gif, 2300)).toBe(300);
  });

  it('builds an audio plan honouring mute and offsets', () => {
    const { project, trackId, clipIds } = projectWith('video', [{ start: 1000 }]);
    const plan = buildAudioPlan(project, 3000);
    expect(plan).toHaveLength(1);
    expect(plan[0].sourceOffset).toBe(2);
    expect(plan[0].clip.id).toBe(clipIds[0]);
    expect(buildAudioPlan(cmd.updateTrack(project, trackId, { muted: true }), 0)).toHaveLength(0);
    const assetId = (project.clips[clipIds[0]] as MediaClip).assetId;
    const silent = { ...project, assets: { [assetId]: { ...project.assets[assetId], hasAudio: false } } };
    expect(buildAudioPlan(silent, 0)).toHaveLength(0);
  });
});

describe('loadProject', () => {
  it('round-trips a project through JSON', () => {
    const { project } = projectWith('image', [{ start: 0 }]);
    const json = JSON.parse(JSON.stringify(project));
    expect(loadProject(json)).toEqual(json);
  });

  it('fills defaults and drops orphan clips', () => {
    const p = createProject();
    const raw = { id: 'x', clips: { c: { id: 'c', trackId: 'nope' } } };
    const loaded = loadProject(raw);
    expect(loaded.tracks).toHaveLength(1);
    expect(loaded.clips).toEqual({});
    expect(loaded.settings).toEqual(p.settings);
  });

  it('rejects garbage and future versions', () => {
    expect(() => loadProject(null)).toThrow(ProjectLoadError);
    expect(() => loadProject({ id: 'x', schemaVersion: 999 })).toThrow(/newer/);
  });
});
