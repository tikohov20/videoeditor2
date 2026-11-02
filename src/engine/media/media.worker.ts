import { runMediaTask, type MediaTask, type MediaTaskResult } from './mediaTasks';

export type MediaWorkerEvent =
  | { type: 'progress'; id: number; fraction: number }
  | { type: 'done'; id: number; result: MediaTaskResult }
  | { type: 'error'; id: number; message: string };

const scope = self as unknown as {
  postMessage(message: MediaWorkerEvent): void;
  onmessage: ((e: MessageEvent<{ id: number; task: MediaTask }>) => void) | null;
};

scope.onmessage = async ({ data: { id, task } }) => {
  try {
    const result = await runMediaTask(task, (fraction) => scope.postMessage({ type: 'progress', id, fraction }));
    scope.postMessage({ type: 'done', id, result });
  } catch (e) {
    scope.postMessage({ type: 'error', id, message: (e as Error).message || String(e) });
  }
};
