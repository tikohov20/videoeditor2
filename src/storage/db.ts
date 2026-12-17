/**
 * Minimal promise wrapper around IndexedDB. No dependencies.
 *
 * Stores:
 *  - projects: Project documents (keyPath "id")
 *  - media:    { id: assetId, projectId, blob }        (index "projectId")
 *  - derived:  { key, projectId, data } cached derived data such as thumbnails,
 *              filmstrips and audio peaks                (index "projectId")
 */
export const DB_NAME = 'video-editor';
export const DB_VERSION = 1;

export type StoreName = 'projects' | 'media' | 'derived';

/** Set while this tab deletes everything: its own stray connections then close without reloading the page. */
export const deletion = { running: false };

export function openDatabase(name = DB_NAME, factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // Upgrades are additive: add new `if (oldVersion < N)` blocks when bumping DB_VERSION.
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('media')) {
        db.createObjectStore('media', { keyPath: 'id' }).createIndex('projectId', 'projectId');
      }
      if (!db.objectStoreNames.contains('derived')) {
        db.createObjectStore('derived', { keyPath: 'key' }).createIndex('projectId', 'projectId');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab is deleting everything (or upgrading the database): let go, and start again from what's left.
      // The connection stays closed until then, so nothing here writes the old data back.
      db.onversionchange = () => {
        db.close();
        if (!deletion.running && typeof location !== 'undefined') location.reload();
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database upgrade blocked by another open tab'));
  });
}

export function promisify<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}
