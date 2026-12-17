// @vitest-environment node
import 'fake-indexeddb/auto';
import { ProjectRepository, derivedKeys } from '../../src/storage/projectRepository';
import { createProject } from '../../src/core/project';
import type { MediaClip } from '../../src/core/types';
import { projectWith } from '../core/fixtures';

let n = 0;
const freshRepo = () => new ProjectRepository(`test-db-${++n}`);

describe('ProjectRepository', () => {
  it('saves, lists (newest first) and loads projects', async () => {
    const repo = freshRepo();
    const a = { ...createProject('A'), updatedAt: 1 };
    const b = { ...createProject('B'), updatedAt: 2 };
    await repo.saveProject(a);
    await repo.saveProject(b);
    const list = await repo.listProjects();
    expect(list.map((p) => p.name)).toEqual(['B', 'A']);
    expect(await repo.getProject(a.id)).toEqual(a);
    expect(await repo.getProject('missing')).toBeNull();
  });

  it('stores media and derived data and deletes them with the project', async () => {
    const repo = freshRepo();
    const { project, asset } = projectWith('image', [{ start: 0 }]);
    await repo.saveProject(project);
    await repo.putMedia(project.id, asset.id, new Blob(['hello']));
    await repo.putDerived(project.id, derivedKeys.assetThumb(asset.id), 'thumb');
    expect(await (await repo.getMedia(asset.id))!.text()).toBe('hello');
    expect(await repo.getDerived(derivedKeys.assetThumb(asset.id))).toBe('thumb');

    await repo.deleteProject(project.id);
    expect(await repo.getProject(project.id)).toBeNull();
    expect(await repo.getMedia(asset.id)).toBeNull();
    expect(await repo.getDerived(derivedKeys.assetThumb(asset.id))).toBeNull();
  });

  it('duplicates a project with new asset ids and copied media', async () => {
    const repo = freshRepo();
    const { project, asset, clipIds } = projectWith('image', [{ start: 0 }]);
    await repo.saveProject(project);
    await repo.putMedia(project.id, asset.id, new Blob(['data']));
    await repo.putDerived(project.id, derivedKeys.assetThumb(asset.id), 't');

    const copy = await repo.duplicateProject(project.id);
    expect(copy.id).not.toBe(project.id);
    const newAssetId = (copy.clips[clipIds[0]] as MediaClip).assetId;
    expect(newAssetId).not.toBe(asset.id);
    expect(copy.assets[newAssetId].id).toBe(newAssetId);
    expect(await (await repo.getMedia(newAssetId))!.text()).toBe('data');
    expect(await repo.getDerived(derivedKeys.assetThumb(newAssetId))).toBe('t');

    // Deleting the original keeps the copy intact.
    await repo.deleteProject(project.id);
    expect(await repo.getMedia(newAssetId)).not.toBeNull();
    expect((await repo.listProjects()).map((p) => p.id)).toEqual([copy.id]);
  });

  it('measures the space each project takes, media and cached previews included', async () => {
    const repo = freshRepo();
    const { project, asset } = projectWith('image', [{ start: 0 }]);
    const empty = createProject('Empty');
    await repo.saveProject(project);
    await repo.saveProject(empty);
    await repo.putMedia(project.id, asset.id, new Blob([new Uint8Array(1_000_000)]));
    await repo.putDerived(project.id, derivedKeys.assetThumb(asset.id), new Blob([new Uint8Array(20_000)]));
    await repo.putDerived(project.id, derivedKeys.peaks(asset.id), new Float32Array(1000));

    const sizes = await repo.projectSizes();
    const doc = JSON.stringify(project).length;
    expect(sizes[project.id]).toBeGreaterThan(1_024_000);
    expect(sizes[project.id]).toBeLessThan(1_024_000 + doc * 2);
    expect(sizes[empty.id]).toBeGreaterThan(0);
    expect(sizes[empty.id]).toBeLessThan(5_000);

    await repo.deleteProject(project.id);
    expect(Object.keys(await repo.projectSizes())).toEqual([empty.id]);
  });

  it('summarises projects', async () => {
    const repo = freshRepo();
    const { project } = projectWith('image', [{ start: 0 }, { start: 5000 }]);
    await repo.saveProject(project);
    const [s] = await repo.listProjects();
    expect(s.durationMs).toBe(10_000);
    expect(s.clipCount).toBe(2);
  });
});
