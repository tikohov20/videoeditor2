/**
 * Project backup files (.vproj): the whole project in one file, to keep safe or move to another browser.
 *
 * Layout: magic, header length (4 bytes, little endian), JSON header, then the media files one after
 * another. Everything stays a Blob, so large projects are never read into memory. Previews are left out
 * and regenerate when the project opens.
 */
import { createId } from '../core/project';
import { loadProject } from '../core/migrate';
import type { Id, Project } from '../core/types';
import type { ProjectRepository } from './projectRepository';

const MAGIC = 'VPROJ1\n';
export const BACKUP_EXTENSION = '.vproj';

interface Header {
  project: Project;
  media: { id: Id; size: number; type: string }[];
}

export class BackupError extends Error {}

export async function createBackup(repo: ProjectRepository, projectId: Id): Promise<Blob> {
  const project = await repo.getProject(projectId);
  if (!project) throw new BackupError('Project not found');
  const parts: Blob[] = [];
  const media: Header['media'] = [];
  for (const id of Object.keys(project.assets)) {
    const blob = await repo.getMedia(id);
    if (!blob) continue;
    parts.push(blob);
    media.push({ id, size: blob.size, type: blob.type });
  }
  const header = new TextEncoder().encode(JSON.stringify({ project, media } satisfies Header));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, header.length, true);
  return new Blob([MAGIC, length, header, ...parts], { type: 'application/octet-stream' });
}

/** Add the backup to this browser as a new project. Ids are new, so restoring twice gives two projects. */
export async function restoreBackup(repo: ProjectRepository, file: Blob): Promise<Project> {
  const bad = () => new BackupError('This is not a valid project backup file.');
  const magicLength = MAGIC.length;
  if ((await file.slice(0, magicLength).text()) !== MAGIC) throw bad();
  const lengthBytes = await file.slice(magicLength, magicLength + 4).arrayBuffer();
  if (lengthBytes.byteLength < 4) throw bad();
  const headerLength = new DataView(lengthBytes).getUint32(0, true);
  const headerStart = magicLength + 4;
  let header: Header;
  try {
    header = JSON.parse(await file.slice(headerStart, headerStart + headerLength).text());
  } catch {
    throw bad();
  }
  if (!header.project || !Array.isArray(header.media)) throw bad();
  const total = headerStart + headerLength + header.media.reduce((sum, m) => sum + m.size, 0);
  if (file.size < total) throw new BackupError('This backup file is incomplete.');

  const source = loadProject(header.project);
  const ids = new Map(Object.keys(source.assets).map((id) => [id, createId('a_')]));
  const now = Date.now();
  const project: Project = {
    ...source,
    id: createId('p_'),
    createdAt: now,
    updatedAt: now,
    assets: Object.fromEntries(
      Object.values(source.assets).map((a) => {
        const id = ids.get(a.id)!;
        return [id, { ...a, id, reverseOf: a.reverseOf && ids.get(a.reverseOf), denoiseOf: a.denoiseOf && ids.get(a.denoiseOf), matteOf: a.matteOf && ids.get(a.matteOf) }];
      }),
    ),
    clips: Object.fromEntries(Object.values(source.clips).map((c) => [c.id, c.type === 'media' ? { ...c, assetId: ids.get(c.assetId) ?? c.assetId, matte: c.matte && ids.get(c.matte) } : c])),
    transcripts: source.transcripts && Object.fromEntries(Object.entries(source.transcripts).map(([id, t]) => [ids.get(id) ?? id, t])),
  };
  // The media first and the project last, so the project only shows up once it is complete. If anything fails
  // (storage full, say), what was written so far is removed again.
  try {
    let at = headerStart + headerLength;
    for (const m of header.media) {
      const id = ids.get(m.id);
      if (id) await repo.putMedia(project.id, id, file.slice(at, at + m.size, m.type));
      at += m.size;
    }
    await repo.saveProject(project);
  } catch (e) {
    await repo.deleteProject(project.id).catch(() => {});
    throw e;
  }
  return project;
}
