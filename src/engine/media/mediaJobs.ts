/** A queue of media tasks on one worker, one at a time. Without Worker support tasks run inline. */
import type { Filmstrip } from './importer';
import { runMediaTask, type MediaTask, type MediaTaskResult } from './mediaTasks';
import type { MediaWorkerEvent } from './media.worker';

type ResultOf<T extends MediaTask> = T['kind'] extends 'filmstrip' ? Filmstrip | null : T['kind'] extends 'peaks' ? Float32Array | null : Blob | null;

export class MediaJobs {
  private worker: Worker | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private disposed = false;
  private nextId = 0;
  private pending = new Map<number, { resolve: (r: MediaTaskResult) => void; reject: (e: Error) => void; onProgress: (f: number) => void }>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./media.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<MediaWorkerEvent>) => {
      const job = this.pending.get(data.id);
      if (!job) return;
      if (data.type === 'progress') {
        job.onProgress(data.fraction);
        return;
      }
      this.pending.delete(data.id);
      if (data.type === 'done') job.resolve(data.result);
      else job.reject(new Error(data.message));
    };
    this.worker = w;
    return w;
  }

  run<T extends MediaTask>(task: T, onProgress: (fraction: number) => void = () => {}): Promise<ResultOf<T>> {
    const start = () =>
      this.disposed
        ? Promise.reject(new Error('Cancelled'))
        : typeof Worker === 'undefined'
        ? runMediaTask(task, onProgress)
        : new Promise<MediaTaskResult>((resolve, reject) => {
            const id = this.nextId++;
            this.pending.set(id, { resolve, reject, onProgress });
            this.ensureWorker().postMessage({ id, task });
          });
    const result = this.queue.then(start, start);
    this.queue = result.catch(() => {});
    return result as Promise<ResultOf<T>>;
  }

  /** Stop all work; queued tasks reject. */
  dispose() {
    this.disposed = true;
    this.worker?.terminate();
    this.worker = null;
    for (const job of this.pending.values()) job.reject(new Error('Cancelled'));
    this.pending.clear();
  }
}
