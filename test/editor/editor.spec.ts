// @vitest-environment node
import 'fake-indexeddb/auto';
import { Editor } from '../../src/editor/Editor';
import { ProjectRepository } from '../../src/storage/projectRepository';
import { createProject, fitTransform, createMediaClip } from '../../src/core/project';
import * as cmd from '../../src/core/commands';
import type { MediaClip, Project } from '../../src/core/types';
import { makeAsset } from '../core/fixtures';

let n = 0;
async function setup(build?: (p: Project) => Project) {
  const repo = new ProjectRepository(`editor-db-${++n}`);
  let p = createProject('E');
  if (build) p = build(p);
  await repo.saveProject(p);
  const editor = new Editor(p, repo);
  return { editor, repo };
}

/** One image clip with empty space before it. */
async function gapEditor() {
  const a = makeAsset('image');
  const base = cmd.addAsset(createProject('E'), a);
  const trackId = base.tracks[0].id;
  const clip = createMediaClip(base, a, trackId, 2000);
  const { editor } = await setup(() => cmd.insertClip(base, clip, { trackId, start: 2000 }));
  return { editor, id: clip.id, trackId };
}

function withImage(p: Project) {
  const a = makeAsset('image');
  return cmd.addAsset(p, a);
}

describe('Editor history', () => {
  it('records undo steps and restores selection', async () => {
    const { editor } = await setup(withImage);
    const assetId = Object.keys(editor.project.value.assets)[0];
    const id = editor.addAssetToTimeline(assetId, 0)!;
    expect(editor.selection.value).toEqual([id]);
    expect(editor.canUndo.value).toBe(true);
    editor.deleteSelection();
    expect(editor.project.value.clips[id]).toBeUndefined();
    editor.undo();
    expect(editor.project.value.clips[id]).toBeDefined();
    expect(editor.selection.value).toEqual([id]);
    editor.redo();
    expect(editor.project.value.clips[id]).toBeUndefined();
  });

  it('groups a drag into a single undo step', async () => {
    const { editor } = await setup(withImage);
    const id = editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0)!;
    const x0 = (editor.project.value.clips[id] as MediaClip).transform.x;
    editor.begin('Move');
    for (let i = 1; i <= 20; i++) editor.setTransform(id, { x: x0 + i });
    editor.commit();
    expect((editor.project.value.clips[id] as MediaClip).transform.x).toBe(x0 + 20);
    editor.undo();
    expect((editor.project.value.clips[id] as MediaClip).transform.x).toBe(x0);
  });

  it('cancel() restores the state before begin()', async () => {
    const { editor } = await setup(withImage);
    const id = editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0)!;
    const before = editor.project.value;
    editor.begin('Move');
    editor.setTransform(id, { x: 1 });
    editor.cancel();
    expect(editor.project.value).toBe(before);
  });

  it('no-op changes do not create history entries', async () => {
    const { editor } = await setup();
    expect(editor.apply('noop', (p) => p)).toBe(false);
    expect(editor.canUndo.value).toBe(false);
  });
});

describe('Editor timeline actions', () => {
  it('splits the selected clip at the playhead and selects the right half', async () => {
    const { editor } = await setup(withImage);
    const id = editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0)!;
    editor.seek(2000);
    editor.splitAtPlayhead();
    const clips = Object.values(editor.project.value.clips).sort((a, b) => a.start - b.start);
    expect(clips).toHaveLength(2);
    expect(clips[0].id).toBe(id);
    expect(editor.selection.value).toEqual([clips[1].id]);
  });

  it('copies and pastes at the playhead', async () => {
    const { editor } = await setup(withImage);
    editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0);
    editor.copySelection();
    editor.seek(5000);
    editor.paste();
    const starts = Object.values(editor.project.value.clips).map((c) => c.start).sort((a, b) => a - b);
    expect(starts).toEqual([0, 5000]);
  });

  it('seek clamps to the project duration and steps frames', async () => {
    const { editor } = await setup(withImage);
    editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0);
    editor.seek(99_999);
    expect(editor.time.value).toBe(5000);
    editor.seek(0);
    editor.stepFrames(3);
    expect(editor.time.value).toBeCloseTo(100);
  });

  it('seeks past the end only when asked, and pulls back when content is removed', async () => {
    const { editor } = await setup(withImage);
    const id = editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0)!;
    editor.seek(9000, true);
    expect(editor.time.value).toBe(9000);
    editor.seek(5000);
    editor.select([id]);
    editor.deleteSelection();
    expect(editor.time.value).toBe(0);
  });

  it('does not delete clips on a locked track', async () => {
    const { editor } = await setup(withImage);
    const id = editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0)!;
    const trackId = editor.project.value.clips[id].trackId;
    editor.apply('Lock', (p) => cmd.updateTrack(p, trackId, { locked: true }));
    editor.deleteSelection();
    expect(editor.project.value.clips[id]).toBeDefined();
  });

  it('nudges selected clips in one undo step per press', async () => {
    const { editor } = await setup(withImage);
    const id = editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0)!;
    const x0 = (editor.project.value.clips[id] as MediaClip).transform.x;
    editor.nudgeSelection(10, 0);
    expect((editor.project.value.clips[id] as MediaClip).transform.x).toBe(x0 + 10);
    editor.undo();
    expect((editor.project.value.clips[id] as MediaClip).transform.x).toBe(x0);
  });

  it('seeks to the selected clip edges, or the project edges without a selection', async () => {
    const { editor, id } = await gapEditor();
    const c = editor.project.value.clips[id];
    editor.select([id]);
    editor.seekToEdge('end');
    expect(editor.time.value).toBe(c.start + c.duration);
    editor.seekToEdge('start');
    expect(editor.time.value).toBe(c.start);
    editor.select([]);
    editor.seekToEdge('end');
    expect(editor.time.value).toBe(editor.duration);
    editor.seekToEdge('start');
    expect(editor.time.value).toBe(0);
  });

  it('deletes a selected gap in one undo step; selecting a clip clears the gap', async () => {
    const { editor, id, trackId } = await gapEditor();
    const start = editor.project.value.clips[id].start;
    editor.selectGap(trackId, 1);
    expect(editor.selectedGap.value).toEqual({ trackId, start: 0, end: start });
    editor.select([id]);
    expect(editor.selectedGap.value).toBeNull();
    editor.selectGap(trackId, 1);
    editor.deleteSelection();
    expect(editor.project.value.clips[id].start).toBe(0);
    expect(editor.selectedGap.value).toBeNull();
    editor.undo();
    expect(editor.project.value.clips[id].start).toBe(start);
  });

  it('jumps between cut points', async () => {
    const { editor } = await setup(withImage);
    const a = Object.keys(editor.project.value.assets)[0];
    editor.addAssetToTimeline(a, 0);
    editor.addAssetToTimeline(a, 5000);
    editor.seek(0);
    editor.jumpToEdge(1);
    expect(editor.time.value).toBe(5000);
    editor.jumpToEdge(1);
    expect(editor.time.value).toBe(10_000);
    editor.jumpToEdge(-1);
    expect(editor.time.value).toBe(5000);
  });

  it('adds text with a style in one undo step', async () => {
    const { editor } = await setup();
    editor.addText('Hi', 0, { color: '#ff0000' });
    editor.undo();
    expect(Object.keys(editor.project.value.clips)).toHaveLength(0);
    expect(editor.canUndo.value).toBe(false);
  });
});

describe('Editor persistence', () => {
  it('autosaves changes to the repository', async () => {
    const { editor, repo } = await setup(withImage);
    editor.addAssetToTimeline(Object.keys(editor.project.value.assets)[0], 0);
    expect(editor.saveStatus.value).toBe('dirty');
    await editor.save();
    expect(editor.saveStatus.value).toBe('saved');
    const stored = await repo.getProject(editor.project.value.id);
    expect(Object.keys(stored!.clips)).toHaveLength(1);
  });
});

describe('fitTransform', () => {
  it('scales media up or down to fit the canvas', () => {
    const s = { width: 1920, height: 1080, fps: 30, background: '#000' };
    expect(fitTransform(s, 1280, 720).scale).toBeCloseTo(1.5);
    expect(fitTransform(s, 3840, 2160).scale).toBeCloseTo(0.5);
    expect(fitTransform(s, 1080, 1920).scale).toBeCloseTo(0.5625);
  });

  it('new media clips are centered', () => {
    const p = withImage(createProject());
    const c = createMediaClip(p, Object.values(p.assets)[0], p.tracks[0].id, 0);
    expect([c.transform.x, c.transform.y]).toEqual([960, 540]);
  });
});
