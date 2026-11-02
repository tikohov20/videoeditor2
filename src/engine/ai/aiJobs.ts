/** The way to run a model: one job at a time on its own worker, which stopping a job shuts down. */
import type { TranscriptWord } from '../../core/types';
import type { AiEvent, AiTask } from './ai.worker';

export interface AiProgress {
  stage: 'download' | 'work';
  fraction: number;
}

export class AiCancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

/** Speech models offered to the user, with their approximate one-time download. */
export const SPEECH_MODELS = [
  { id: 'onnx-community/whisper-tiny_timestamped', label: 'Fast', sizeMb: 41 },
  { id: 'onnx-community/whisper-base_timestamped', label: 'Better', sizeMb: 77 },
] as const;
export const MATTE_MODEL_MB = 26;

export class AiJobs {
  private worker: Worker | null = null;
  private reject: ((e: Error) => void) | null = null;
  private nextId = 0;

  private run<T>(task: AiTask, onProgress: (p: AiProgress) => void): Promise<T> {
    this.cancel();
    const worker = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
    this.worker = worker;
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.reject = reject;
      worker.onerror = (e) => reject(new Error(e.message || 'The model failed to start'));
      worker.onmessage = ({ data }: MessageEvent<AiEvent>) => {
        if (data.id !== id) return;
        if (data.type === 'progress') onProgress({ stage: data.stage, fraction: data.fraction });
        else if (data.type === 'done') resolve(data.result as T);
        else reject(new Error(data.message));
      };
      worker.postMessage({ id, task });
    }).finally(() => {
      if (this.worker === worker) {
        worker.terminate();
        this.worker = null;
        this.reject = null;
      }
    });
  }

  transcribe(blob: Blob, model: string, language: string | null, onProgress: (p: AiProgress) => void) {
    return this.run<TranscriptWord[]>({ kind: 'transcribe', blob, model, language }, onProgress);
  }

  matte(blob: Blob, isVideo: boolean, onProgress: (p: AiProgress) => void) {
    return this.run<Blob | null>({ kind: 'matte', blob, isVideo }, onProgress);
  }

  /** Stop what is running. Its promise rejects with `AiCancelled`. */
  cancel() {
    this.worker?.terminate();
    this.worker = null;
    this.reject?.(new AiCancelled());
    this.reject = null;
  }
}
