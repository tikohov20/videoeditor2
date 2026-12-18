/**
 * Local persistence for projects and their media (IndexedDB).
 *
 * Project documents are small JSON; media files are stored once as Blobs and referenced by
 * asset id. Derived data (thumbnails, filmstrips, audio peaks) is cached per project and can
 * always be regenerated, so it is safe to drop.
 */
import type { Id, Project } from '../core/types';
import { loadProject } from '../core/migrate';
import { createId, projectDuration } from '../core/project';
import { openDatabase, promisify, txDone } from './db';

export interface ProjectSummary {
  id: Id;
  name: string;
  createdAt: number;
  updatedAt: number;
  width: number;
  height: number;
  durationMs: number;
  clipCount: number;
}

interface MediaRecord {
  id: Id;
  projectId: Id;
  blob: Blob;
}

interface DerivedRecord {
  key: string;
  projectId: Id;
  data: unknown;
}

/** Fired on window with the project id when its picture in the projects list is new. */
export const PROJECT_THUMB_EVENT = 've:project-thumbnail';

export const derivedKeys = {
  projectThumb: (projectId: Id) => `project-thumb:${projectId}`,
  assetThumb: (assetId: Id) => `asset-thumb:${assetId}`,
  filmstrip: (assetId: Id) => `filmstrip:${assetId}`,
  peaks: (assetId: Id) => `peaks:${assetId}`,
  proxy: (assetId: Id) => `proxy:${assetId}`,
};

/** Roughly how many bytes a stored value takes: blobs and typed arrays exactly, plain data approximately. */
export function storedBytes(value: unknown, depth = 0): number {
  if (value == null) return 0;
  if (value instanceof Blob) return value.size;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value.byteLength;
  if (typeof value === 'string') return value.length;
  if (typeof value !== 'object') return 8;
  if (depth > 8) return 0;
  let n = 0;
  for (const v of Array.isArray(value) ? value : Object.values(value)) n += storedBytes(v, depth + 1);
  return n;
}

export function summarize(p: Project): ProjectSummary {
  return {
    id: p.id,
    name: p.name,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    width: p.settings.width,
    height: p.settings.height,
    durationMs: projectDuration(p),
    clipCount: Object.keys(p.clips).length,
  };
}

export class ProjectRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(
    private readonly dbName?: string,
    private readonly factory?: IDBFactory,
  ) {}

  private db(): Promise<IDBDatabase> {
    this.dbPromise ??= openDatabase(this.dbName, this.factory ?? indexedDB);
    return this.dbPromise;
  }

  /** Close the connection; it opens again on next use. */
  async close(): Promise<void> {
    const pending = this.dbPromise;
    this.dbPromise = null;
    await pending?.then((db) => db.close()).catch(() => {});
  }

  // ---- projects -----------------------------------------------------------

  async listProjects(): Promise<ProjectSummary[]> {
    const db = await this.db();
    const all = await promisify(db.transaction('projects').objectStore('projects').getAll());
    const out: ProjectSummary[] = [];
    for (const raw of all) {
      try {
        out.push(summarize(loadProject(raw)));
      } catch {
        /* skip unreadable documents */
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /**
   * The space each project takes in this browser: its document, its media files (including ones removed from
   * the project, which are still stored) and its cached previews. Media blobs aren't read, only measured.
   */
  async projectSizes(): Promise<Record<Id, number>> {
    const db = await this.db();
    const tx = db.transaction(['projects', 'media', 'derived']);
    const [docs, media, derived] = await Promise.all([
      promisify(tx.objectStore('projects').getAll()) as Promise<{ id: Id }[]>,
      promisify(tx.objectStore('media').getAll()) as Promise<MediaRecord[]>,
      promisify(tx.objectStore('derived').getAll()) as Promise<DerivedRecord[]>,
    ]);
    const sizes: Record<Id, number> = {};
    for (const d of docs) sizes[d.id] = storedBytes(d);
    for (const m of media) if (m.projectId in sizes) sizes[m.projectId] += m.blob?.size ?? 0;
    for (const d of derived) if (d.projectId in sizes) sizes[d.projectId] += storedBytes(d.data);
    return sizes;
  }

  async getProject(id: Id): Promise<Project | null> {
    const db = await this.db();
    const raw = await promisify(db.transaction('projects').objectStore('projects').get(id));
    return raw ? loadProject(raw) : null;
  }

  async saveProject(project: Project): Promise<void> {
    const db = await this.db();
    const tx = db.transaction('projects', 'readwrite');
    tx.objectStore('projects').put(project);
    await txDone(tx);
  }

  /** Delete a project and all of its media and derived data. */
  async deleteProject(id: Id): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(['projects', 'media', 'derived'], 'readwrite');
    tx.objectStore('projects').delete(id);
    for (const store of ['media', 'derived'] as const) {
      const index = tx.objectStore(store).index('projectId');
      const keys = await promisify(index.getAllKeys(IDBKeyRange.only(id)));
      for (const k of keys) tx.objectStore(store).delete(k);
    }
    await txDone(tx);
  }

  /** Copy a project including its media. Asset ids are re-generated. */
  async duplicateProject(id: Id, name?: string): Promise<Project> {
    const src = await this.getProject(id);
    if (!src) throw new Error('Project not found');
    const db = await this.db();
    const newId = createId('p_');
    const assetMap = new Map<Id, Id>();
    for (const assetId of Object.keys(src.assets)) assetMap.set(assetId, createId('a_'));

    const now = Date.now();
    const copy: Project = {
      ...src,
      id: newId,
      name: name ?? `${src.name} (copy)`,
      createdAt: now,
      updatedAt: now,
      assets: Object.fromEntries(Object.values(src.assets).map((a) => [assetMap.get(a.id)!, { ...a, id: assetMap.get(a.id)!, reverseOf: a.reverseOf && assetMap.get(a.reverseOf), denoiseOf: a.denoiseOf && assetMap.get(a.denoiseOf), matteOf: a.matteOf && assetMap.get(a.matteOf) }])),
      clips: Object.fromEntries(
        Object.values(src.clips).map((c) => [c.id, c.type === 'media' ? { ...c, assetId: assetMap.get(c.assetId) ?? c.assetId, matte: c.matte && assetMap.get(c.matte) } : c]),
      ),
      transcripts: src.transcripts && Object.fromEntries(Object.entries(src.transcripts).map(([k, t]) => [assetMap.get(k) ?? k, t])),
    };

    const readTx = db.transaction(['media', 'derived']);
    const media = (await promisify(readTx.objectStore('media').index('projectId').getAll(IDBKeyRange.only(id)))) as MediaRecord[];
    const derived = (await promisify(readTx.objectStore('derived').index('projectId').getAll(IDBKeyRange.only(id)))) as DerivedRecord[];

    const tx = db.transaction(['projects', 'media', 'derived'], 'readwrite');
    tx.objectStore('projects').put(copy);
    for (const m of media) {
      const nid = assetMap.get(m.id);
      if (nid) tx.objectStore('media').put({ id: nid, projectId: newId, blob: m.blob } satisfies MediaRecord);
    }
    for (const d of derived) {
      let key = d.key;
      for (const [from, to] of assetMap) key = key.replace(from, to);
      if (d.key === derivedKeys.projectThumb(id)) key = derivedKeys.projectThumb(newId);
      tx.objectStore('derived').put({ key, projectId: newId, data: d.data } satisfies DerivedRecord);
    }
    await txDone(tx);
    return copy;
  }

  // ---- media --------------------------------------------------------------

  async putMedia(projectId: Id, assetId: Id, blob: Blob): Promise<void> {
    const db = await this.db();
    const tx = db.transaction('media', 'readwrite');
    tx.objectStore('media').put({ id: assetId, projectId, blob } satisfies MediaRecord);
    await txDone(tx);
  }

  async getMedia(assetId: Id): Promise<Blob | null> {
    const db = await this.db();
    const rec = (await promisify(db.transaction('media').objectStore('media').get(assetId))) as MediaRecord | undefined;
    return rec?.blob ?? null;
  }

  async deleteMedia(assetId: Id): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(['media', 'derived'], 'readwrite');
    tx.objectStore('media').delete(assetId);
    for (const k of [derivedKeys.assetThumb(assetId), derivedKeys.filmstrip(assetId), derivedKeys.peaks(assetId), derivedKeys.proxy(assetId)]) {
      tx.objectStore('derived').delete(k);
    }
    await txDone(tx);
  }

  // ---- derived cache ------------------------------------------------------

  async putDerived(projectId: Id, key: string, data: unknown): Promise<void> {
    const db = await this.db();
    const tx = db.transaction('derived', 'readwrite');
    tx.objectStore('derived').put({ key, projectId, data } satisfies DerivedRecord);
    await txDone(tx);
  }

  async getDerived<T>(key: string): Promise<T | null> {
    const db = await this.db();
    const rec = (await promisify(db.transaction('derived').objectStore('derived').get(key))) as DerivedRecord | undefined;
    return (rec?.data as T) ?? null;
  }
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e ? { usage: e.usage ?? 0, quota: e.quota ?? 0 } : null;
  } catch {
    return null;
  }
}
