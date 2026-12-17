<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { planFastExport } from '../../engine/export/fastExport';
import { captionCues } from '../../core/subtitles';
import { cancelExport, dismissExport, downloadResult, exportDialogOpen, exportJob, isExporting, jobFileName, startExport } from '../exportJob';
import { CheckCircle2, Download } from '@lucide/vue';
import Modal from '../components/Modal.vue';
import { useEditor } from './context';
import { AUDIO_FORMATS, GIF_MAX_SIDE, chooseCodecs, exportSupported, type AudioFormat, type ExportFile, type ExportQuality } from '../../engine/export/exporter';
import { formatDuration } from '../../core/timeline';
import { clipEnd } from '../../core/project';

const emit = defineEmits<{ close: [] }>();
const editor = useEditor();
const settings = editor.project.value.settings;

const SIZES = [
  { label: 'Project size', k: 1 },
  { label: '1080p', target: 1080 },
  { label: '720p', target: 720 },
  { label: '480p', target: 480 },
];
const sizeIndex = ref(0);
const quality = ref<ExportQuality>('high');
const fps = ref(settings.fps);
const includeAudio = ref(true);
const format = ref<'video' | 'audio' | 'gif'>('video');
const transparent = ref(false);
const hasCaptions = captionCues(editor.project.value).length > 0;
const subtitles = ref(hasCaptions);
/** This export copies the video instead of rendering it. */
const fastPlan = computed(() =>
  isVideo.value ? planFastExport(editor.project.value, { ...dims.value, fps: fps.value, ...bounds.value, includeAudio: includeAudio.value, transparent: transparent.value, subtitles: subtitles.value && hasCaptions }) : null,
);
const audioFormat = ref<AudioFormat>('m4a');
const isVideo = computed(() => format.value === 'video');

// Range
const selected = editor.selectedClips;
const range = ref<'all' | 'selection'>('all');
const bounds = computed(() =>
  range.value === 'selection' ? { from: Math.min(...selected.map((c) => c.start)), to: Math.max(...selected.map(clipEnd)) } : { from: 0, to: editor.duration },
);

// Long videos go straight to a file, so they are never held in memory.
const STREAM_AFTER_MS = 5 * 60_000;
type SaveFilePicker = (o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<{ createWritable(): Promise<ExportFile> }>;
const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
const wantsFile = ref(!!picker && editor.duration > STREAM_AFTER_MS);
const toFile = computed({ get: () => wantsFile.value && isVideo.value, set: (v) => (wantsFile.value = v) });

const dims = computed(() => {
  const s = SIZES[sizeIndex.value];
  const short = Math.min(settings.width, settings.height);
  const k = 'target' in s && s.target ? s.target / short : 1;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(settings.width * k), height: even(settings.height * k) };
});

const duration = computed(() => bounds.value.to - bounds.value.from);
const job = computed(() => exportJob.value);
const state = computed(() => job.value?.state ?? 'idle');
const progress = computed(() => job.value?.progress ?? 0);
const stage = computed(() => job.value?.stage ?? '');
const error = computed(() => pickError.value || job.value?.error || '');
const result = computed(() => job.value?.result ?? null);
const savedToFile = computed(() => !!job.value?.savedToFile);
const pickError = ref('');

// A finished or failed export from earlier does not belong to a newly opened dialog.
if (!isExporting()) dismissExport();
exportDialogOpen.value = true;
onBeforeUnmount(() => (exportDialogOpen.value = false));

const baseName = computed(() => editor.project.value.name.replace(/[\\/:*?"<>|]+/g, '_') || 'video');
const fileName = computed(() => (job.value ? jobFileName(job.value) : `${baseName.value}.mp4`));
const eta = computed(() => {
  const elapsed = job.value?.elapsed ?? 0;
  if (progress.value < 0.03 || state.value !== 'running') return '';
  const total = elapsed / progress.value;
  return `${Math.max(0, Math.round((total - elapsed) / 1000))}s left`;
});

async function start() {
  editor.pause();
  dismissExport();
  pickError.value = '';
  const project = editor.project.value;
  const options = { ...dims.value, ...bounds.value, includeAudio: includeAudio.value, fps: fps.value, quality: quality.value, transparent: transparent.value, subtitles: subtitles.value && hasCaptions };
  // Everything must be on disk: the export reads media and the document as they are now.
  await editor.save();
  let file: ExportFile | undefined;
  let codecs;
  try {
    if (isVideo.value) codecs = await chooseCodecs(project, options);
    if (toFile.value && picker && codecs) {
      const handle = await picker({
        suggestedName: `${baseName.value}.${codecs.container}`,
        types: [{ description: 'Video', accept: { [`video/${codecs.container}`]: [`.${codecs.container}`] } }],
      });
      file = await handle.createWritable();
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') pickError.value = (e as Error).message || String(e);
    return;
  }
  void startExport(format.value, project, baseName.value, { ...options, file, codecs, audioFormat: audioFormat.value });
}

const cancel = cancelExport;
const close = () => emit('close');
const sizeMB = computed(() => (result.value ? (result.value.size / 1e6).toFixed(1) : ''));
</script>

<template>
  <Modal title="Export video" :width="440" @close="close">
    <div v-if="!exportSupported()" class="warn">This browser cannot encode video (WebCodecs is missing). Please use a recent Chrome, Edge or Safari.</div>
    <div v-else-if="editor.duration <= 0" class="warn">The timeline is empty — add some clips first.</div>
    <template v-else>
      <div class="form" :class="{ disabled: state === 'running' }">
        <label>Format</label>
        <select v-model="format" class="input" data-testid="export-format" :disabled="state === 'running'">
          <option value="video">Video</option>
          <option value="audio">Audio only</option>
          <option value="gif">Animated GIF</option>
        </select>
        <span class="muted dim">{{ format === 'gif' ? `up to ${GIF_MAX_SIDE}px` : '' }}</span>
        <template v-if="format === 'audio'">
          <label>Type</label>
          <select v-model="audioFormat" class="input" data-testid="audio-format" :disabled="state === 'running'">
            <option v-for="f in AUDIO_FORMATS" :key="f.id" :value="f.id">{{ f.label }}</option>
          </select>
          <span />
        </template>
        <template v-if="isVideo">
          <label>Resolution</label>
          <select v-model.number="sizeIndex" class="input" :disabled="state === 'running'">
            <option v-for="(s, i) in SIZES" :key="s.label" :value="i">{{ s.label }}</option>
          </select>
          <span class="muted dim">{{ dims.width }}×{{ dims.height }}</span>
          <label>Frame rate</label>
          <select v-model.number="fps" class="input" :disabled="state === 'running'">
            <option v-for="f in [24, 25, 30, 50, 60]" :key="f" :value="f">{{ f }} fps</option>
          </select>
          <span />
          <label>Quality</label>
          <select v-model="quality" class="input" :disabled="state === 'running'">
            <option value="low">Low (small file)</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="max">Maximum</option>
          </select>
          <span />
        </template>
        <label>Range</label>
        <select v-model="range" class="input" data-testid="export-range" :disabled="state === 'running' || !selected.length">
          <option value="all">Whole project</option>
          <option value="selection">Selected clips</option>
        </select>
        <span />
        <template v-if="isVideo">
          <label>Audio</label>
          <label class="check"><input v-model="includeAudio" type="checkbox" :disabled="state === 'running'" /> Include audio</label>
          <span />
          <label>Background</label>
          <label class="check" title="A WebM file whose empty areas are see-through, to put over other video in another editor"><input v-model="transparent" type="checkbox" data-testid="export-transparent" :disabled="state === 'running'" /> Transparent (WebM)</label>
          <span />
          <template v-if="hasCaptions">
            <label>Captions</label>
            <label class="check" title="Viewers can switch them on and off. They are still drawn into the picture as well."><input v-model="subtitles" type="checkbox" data-testid="export-subtitles" :disabled="state === 'running'" /> Also as a subtitle track</label>
            <span />
          </template>
        </template>
        <template v-if="picker && isVideo">
          <label>Saving</label>
          <label class="check" title="Writes the video to disk while it renders, so long videos never have to fit in memory."><input v-model="toFile" type="checkbox" data-testid="export-to-file" :disabled="state === 'running'" /> Choose a file first and save as it renders</label>
          <span />
        </template>
      </div>
      <p v-if="fastPlan" class="fast" data-testid="fast-export">Fast export: this is one video with no edits to its picture, so it can be copied without re-encoding, in seconds and with no quality lost.</p>
      <p class="muted">Duration {{ formatDuration(duration) }}. Rendering happens on your device; keep this tab open. You can keep editing meanwhile.</p>

      <div v-if="state === 'running' || state === 'done'" class="progress">
        <div class="bar"><div class="fill" :style="{ width: progress * 100 + '%' }" /></div>
        <div class="row muted">
          <span>{{ state === 'done' ? 'Done' : stage }}</span>
          <span>{{ state === 'done' ? `${sizeMB} MB · ${result?.summary}` : `${Math.round(progress * 100)}% ${eta}` }}</span>
        </div>
      </div>
      <p v-if="state === 'done' && savedToFile" class="ok"><CheckCircle2 :size="16" /> Your video was saved to the file you chose.</p>
      <p v-else-if="state === 'done'" class="ok"><CheckCircle2 :size="16" /> Downloaded as <b>{{ fileName }}</b>.</p>
      <p v-if="error" class="err selectable">Export failed: {{ error }}</p>
    </template>

    <template #footer>
      <template v-if="state === 'running'">
        <button class="btn" @click="cancel">Cancel export</button>
        <button class="btn" data-testid="export-background" title="The export keeps running while you edit or go back to your projects" @click="close">Continue in background</button>
      </template>
      <template v-else>
        <button class="btn" @click="close">Close</button>
        <button v-if="state === 'done' && result?.blob" class="btn" @click="downloadResult"><Download :size="15" /> Download again</button>
        <button v-else-if="state !== 'done'" class="btn primary" :disabled="!exportSupported() || duration <= 0" data-testid="start-export" @click="start"><Download :size="15" /> Export</button>
      </template>
    </template>
  </Modal>
</template>

<style scoped>
.form {
  display: grid;
  grid-template-columns: 90px 1fr 80px;
  gap: 8px 10px;
  align-items: center;
}
.form.disabled {
  opacity: 0.6;
}
.dim {
  font-size: 12px;
}
.check {
  display: flex;
  align-items: center;
  gap: 6px;
}
.progress {
  margin-top: 8px;
}
.bar {
  height: 8px;
  border-radius: 4px;
  background: var(--bg-0);
  overflow: hidden;
}
.fill {
  height: 100%;
  background: var(--accent);
  transition: width 0.15s linear;
}
.row {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 12px;
}
.fast {
  color: var(--ok);
  font-size: 12px;
}
.warn,
.err {
  color: var(--warn);
}
.err {
  color: var(--danger);
}
.ok {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ok);
}
</style>
