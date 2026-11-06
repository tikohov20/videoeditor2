/** Runs an export off the main thread. See exporter.ts for the other side of this conversation. */
import type { TimeMs } from '../../core/types';
import type { StreamTargetChunk } from 'mediabunny';
import { renderExport, type RenderJob } from './renderExport';
import { describeError } from '../media/codecs';

export type ExportWorkerRequest =
  | { type: 'start'; job: RenderJob }
  | { type: 'mixed'; id: number; channels: Float32Array[] }
  | { type: 'written'; id: number };

export type ExportWorkerEvent =
  | { type: 'progress'; frame: number; totalFrames: number }
  | { type: 'mix'; id: number; from: TimeMs; to: TimeMs }
  | { type: 'write'; id: number; chunk: StreamTargetChunk }
  | { type: 'done'; buffer: ArrayBuffer | null }
  | { type: 'error'; message: string };

const scope = self as unknown as {
  postMessage(message: ExportWorkerEvent, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<ExportWorkerRequest>) => void) | null;
};

let nextId = 0;
const waiting = new Map<number, (value: Float32Array[]) => void>();
function ask(send: (id: number) => void): Promise<Float32Array[]> {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    send(id);
  });
}

scope.onmessage = async ({ data }) => {
  if (data.type !== 'start') {
    waiting.get(data.id)?.(data.type === 'mixed' ? data.channels : []);
    waiting.delete(data.id);
    return;
  }
  try {
    const buffer = await renderExport(data.job, {
      mix: (from, to) => ask((id) => scope.postMessage({ type: 'mix', id, from, to })),
      write: async (chunk) => {
        await ask((id) => scope.postMessage({ type: 'write', id, chunk }, [chunk.data.buffer]));
      },
      progress: (frame, totalFrames) => scope.postMessage({ type: 'progress', frame, totalFrames }),
    });
    scope.postMessage({ type: 'done', buffer }, buffer ? [buffer] : []);
  } catch (e) {
    scope.postMessage({ type: 'error', message: describeError(e) });
  }
};
