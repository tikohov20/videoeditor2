/**
 * Removing everything the app keeps in this browser, for a clean start: projects and their media, cached
 * previews, the AI models it downloaded, and its settings. Backup files saved elsewhere are untouched.
 */
import { DB_NAME, deletion } from './db';

export interface DeleteAllOptions {
  /**
   * Something still holds the database open, so the deletion waits: most likely a tab running an older version
   * of the app, which doesn't let go when asked. It goes ahead once that tab is closed or reloaded.
   */
  onBlocked?: () => void;
  factory?: IDBFactory;
}

export async function deleteAllData(closeDatabase: () => Promise<void>, { onBlocked, factory = indexedDB }: DeleteAllOptions = {}): Promise<void> {
  deletion.running = true;
  try {
    await closeDatabase();
    // Other tabs of the app let go of the database when asked (see openDatabase), and reload.
    await new Promise<void>((resolve, reject) => {
      const req = factory.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('The stored projects could not be deleted.'));
      req.onblocked = () => onBlocked?.();
    });
  } finally {
    deletion.running = false;
  }
  // Downloaded AI models (transformers.js keeps them in Cache Storage).
  if (typeof caches !== 'undefined') {
    for (const name of await caches.keys()) await caches.delete(name);
  }
  // Nothing of ours lives in the private file system today, but a library might put something there.
  try {
    const root = await navigator.storage?.getDirectory?.();
    if (root) {
      const names: string[] = [];
      for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
      for (const name of names) await root.removeEntry(name, { recursive: true });
    }
  } catch {
    /* not supported here */
  }
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* storage blocked */
  }
}
