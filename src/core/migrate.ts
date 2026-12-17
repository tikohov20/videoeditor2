/**
 * Loading/validation of stored project documents.
 *
 * When the document format changes: bump SCHEMA_VERSION in types.ts and add a step to
 * MIGRATIONS that upgrades version N to N+1. `loadProject` runs all needed steps.
 */
import { SCHEMA_VERSION, type Project } from './types';
import { DEFAULT_SETTINGS, createTrack } from './project';

type Migration = (doc: Record<string, unknown>) => Record<string, unknown>;

/** MIGRATIONS[n] upgrades a document from version n to n+1. */
export const MIGRATIONS: Record<number, Migration> = {
  // 1: (doc) => ({ ...doc, schemaVersion: 2, newField: ... }),
};

export class ProjectLoadError extends Error {}

const finiteOr = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

export function loadProject(raw: unknown): Project {
  if (!raw || typeof raw !== 'object') throw new ProjectLoadError('Project data is not an object');
  let doc = raw as Record<string, unknown>;
  let v = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 1;
  if (v > SCHEMA_VERSION) throw new ProjectLoadError(`Project was saved by a newer version (v${v})`);
  while (v < SCHEMA_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new ProjectLoadError(`No migration from schema v${v}`);
    doc = step(doc);
    v += 1;
  }
  if (typeof doc.id !== 'string') throw new ProjectLoadError('Project has no id');
  const tracks = Array.isArray(doc.tracks) && doc.tracks.length ? (doc.tracks as Project['tracks']) : [createTrack('visual', 'Track 1')];
  const trackIds = new Set(tracks.map((t) => t.id));
  const clips: Project['clips'] = {};
  for (const [id, c] of Object.entries((doc.clips as Project['clips']) ?? {})) {
    // Drop clips pointing at missing tracks rather than failing the whole load.
    if (c && trackIds.has(c.trackId)) clips[id] = c;
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    id: doc.id,
    name: typeof doc.name === 'string' ? doc.name : 'Untitled project',
    createdAt: finiteOr(doc.createdAt, Date.now()),
    updatedAt: finiteOr(doc.updatedAt, Date.now()),
    settings: { ...DEFAULT_SETTINGS, ...((doc.settings as object) ?? {}) },
    assets: (doc.assets as Project['assets']) ?? {},
    tracks,
    clips,
    // Optional parts: kept when present, so nothing the user made is lost on reload, duplicate or backup.
    ...(Array.isArray(doc.markers) ? { markers: doc.markers as Project['markers'] } : {}),
    ...(doc.transcripts && typeof doc.transcripts === 'object' ? { transcripts: doc.transcripts as Project['transcripts'] } : {}),
  };
}
