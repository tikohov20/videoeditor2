/**
 * The running export, kept outside any screen. It works from a copy of the project and reads media from
 * storage, so it carries on while the user keeps editing or goes back to the project list.
 */
import { shallowRef } from 'vue';
import type { Id, Project } from '../core/types';
// Types only: the exporter and the media library behind it load when an export starts, not with the project list.
import type { AudioFormat, ExportOptions, ExportResult } from '../engine/export/exporter';
import { downloadBlob } from '../engine/export/download';
import { repository } from './repository';

export type ExportFormat = 'video' | 'audio' | 'gif';

export interface ExportJob {
  projectName: string;
  /** Without an extension. */
  baseName: string;
  state: 'running' | 'done' | 'error';
  progress: number;
  stage: string;
  elapsed: number;
  result: ExportResult | null;
  error: string;
  savedToFile: boolean;
}

export const exportJob = shallowRef<ExportJob | null>(null);
/** The export dialog shows progress itself; the banner only appears when it is closed. */
export const exportDialogOpen = shallowRef(false);

let controller: AbortController | null = null;

const update = (patch: Partial<ExportJob>) => {
  if (exportJob.value) exportJob.value = { ...exportJob.value, ...patch };
};

export const isExporting = () => exportJob.value?.state === 'running';

export const jobFileName = (job: ExportJob) => `${job.baseName}.${job.result?.extension ?? 'mp4'}`;

export function downloadResult() {
  const job = exportJob.value;
  if (job?.result?.blob) downloadBlob(job.result.blob, jobFileName(job));
}

export function cancelExport() {
  controller?.abort();
}

export function dismissExport() {
  if (!isExporting()) exportJob.value = null;
}

export async function startExport(format: ExportFormat, project: Project, baseName: string, options: ExportOptions & { audioFormat?: AudioFormat }) {
  if (isExporting()) return;
  const started = performance.now();
  controller = new AbortController();
  exportJob.value = { projectName: project.name, baseName, state: 'running', progress: 0, stage: '', elapsed: 0, result: null, error: '', savedToFile: !!options.file };
  const getBlob = (id: Id) => repository.getMedia(id);
  const shared = {
    signal: controller.signal,
    onProgress: (p: { fraction: number; frame: number; totalFrames: number; stage: string }) => {
      const rendering = format === 'audio' ? 'Mixing audio' : `Rendering frame ${p.frame} / ${p.totalFrames}`;
      update({ progress: p.fraction, stage: p.stage === 'video' ? rendering : 'Finalizing', elapsed: performance.now() - started });
    },
  };
  const ex = await import('../engine/export/exporter');
  try {
    let result: ExportResult;
    if (format === 'audio') result = await ex.exportAudio(project, getBlob, { from: options.from, to: options.to, format: options.audioFormat, ...shared });
    else if (format === 'gif') result = await ex.exportGif(project, getBlob, { ...options, fps: Math.min(options.fps, 20), ...shared });
    else result = await ex.exportProject(project, getBlob, { ...options, ...shared });
    update({ state: 'done', progress: 1, result });
    downloadResult();
  } catch (e) {
    if (e instanceof ex.ExportCancelled) {
      exportJob.value = null;
      return;
    }
    console.error(e);
    const { describeError } = await import('../engine/media/codecs');
    update({ state: 'error', error: describeError(e) });
  }
}
