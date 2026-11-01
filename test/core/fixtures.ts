import type { Asset, MediaClip, Project } from '../../src/core/types';
import { createMediaClip, createProject } from '../../src/core/project';
import { addAsset, insertClip } from '../../src/core/commands';

let n = 0;
export function makeAsset(kind: Asset['kind'], extra: Partial<Asset> = {}): Asset {
  n += 1;
  return {
    id: `a${n}`,
    name: `${kind}-${n}`,
    kind,
    mimeType: kind === 'image' ? 'image/png' : kind === 'gif' ? 'image/gif' : kind === 'audio' ? 'audio/mpeg' : 'video/mp4',
    size: 100,
    width: kind === 'audio' ? undefined : 1920,
    height: kind === 'audio' ? undefined : 1080,
    durationMs: kind === 'image' ? undefined : 10_000,
    hasAudio: kind === 'video' ? true : undefined,
    createdAt: 0,
    ...extra,
  };
}

/** Project with one asset and the given clip placements on the first track. */
export function projectWith(kind: Asset['kind'], placements: { start: number; duration?: number }[] = []) {
  let project: Project = createProject('Test', {}, 0);
  const asset = makeAsset(kind);
  project = addAsset(project, asset);
  const trackId = project.tracks[0].id;
  const clipIds: string[] = [];
  for (const p of placements) {
    const clip: MediaClip = { ...createMediaClip(project, asset, trackId, p.start), ...(p.duration ? { duration: p.duration } : {}) };
    project = insertClip(project, clip, { trackId, start: p.start });
    clipIds.push(clip.id);
  }
  return { project, asset, trackId, clipIds };
}
