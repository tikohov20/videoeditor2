<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { CheckCircle2, Download } from '@lucide/vue';
import Modal from '../components/Modal.vue';
import { useEditor } from './context';
import { GIF_MAX_SIDE, chooseCodecs, exportAudio, exportGif, exportProject, downloadBlob, exportSupported, ExportCancelled, type ExportFile, type ExportQuality, type ExportResult } from '../../engine/export/exporter';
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
const savedToFile = ref(false);

const dims = computed(() => {
  const s = SIZES[sizeIndex.value];
  const short = Math.min(settings.width, settings.height);
  const k = 'target' in s && s.target ? s.target / short : 1;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(settings.width * k), height: even(settings.height * k) };
});

const duration = computed(() => bounds.value.to - bounds.value.from);
const state = ref<'idle' | 'running' | 'done' | 'error'>('idle');
const progress = ref(0);
const stage = ref('');
const error = ref('');
const result = ref<ExportResult | null>(null);
const elapsed = ref(0);
let controller: AbortController | null = null;
let started = 0;

const baseName = computed(() => editor.project.value.name.replace(/[\\/:*?"<>|]+/g, '_') || 'video');
const fileName = computed(() => `${baseName.value}.${result.value?.extension ?? 'mp4'}`);
const eta = computed(() => {
  if (progress.value < 0.03 || state.value !== 'running') return '';
  const total = elapsed.value / progress.value;
  return `${Math.max(0, Math.round((total - elapsed.value) / 1000))}s left`;
});

async function start() {
  editor.pause();
  const project = editor.project.value;
  const options = { ...dims.value, ...bounds.value, includeAudio: includeAudio.value };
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
    if ((e as Error).name === 'AbortError') return;
    error.value = (e as Error).message || String(e);
    state.value = 'error';
    return;
  }
  savedToFile.value = !!file;
  state.value = 'running';
  progress.value = 0;
  error.value = '';
  controller = new AbortController();
  started = performance.now();
  try {
    const getBlob = (id: string) => editor.media.getBlob(id);
    const shared = {
      signal: controller.signal,
      onProgress: (p: { fraction: number; frame: number; totalFrames: number; stage: string }) => {
        progress.value = p.fraction;
        stage.value = p.stage === 'video' ? (isVideo.value || format.value === 'gif' ? `Rendering frame ${p.frame} / ${p.totalFrames}` : 'Mixing audio') : 'Finalizing';
        elapsed.value = performance.now() - started;
      },
    };
    if (format.value === 'audio') result.value = await exportAudio(project, getBlob, { ...bounds.value, ...shared });
    else if (format.value === 'gif') result.value = await exportGif(project, getBlob, { ...options, fps: Math.min(fps.value, 20), quality: quality.value, ...shared });
    else result.value = await exportProject(project, getBlob, { ...options, fps: fps.value, quality: quality.value, file, codecs, ...shared });
    state.value = 'done';
    progress.value = 1;
    if (result.value.blob) downloadBlob(result.value.blob, fileName.value);
  } catch (e) {
    if (e instanceof ExportCancelled) {
      state.value = 'idle';
      return;
    }
    console.error(e);
    error.value = (e as Error).message || String(e);
    state.value = 'error';
  }
}

function cancel() {
  controller?.abort();
}
function close() {
  if (state.value === 'running') cancel();
  emit('close');
}
onBeforeUnmount(() => controller?.abort());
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
        </template>
        <template v-if="picker && isVideo">
          <label>Saving</label>
          <label class="check" title="Writes the video to disk while it renders, so long videos never have to fit in memory."><input v-model="toFile" type="checkbox" data-testid="export-to-file" :disabled="state === 'running'" /> Choose a file first and save as it renders</label>
          <span />
        </template>
      </div>
      <p class="muted">Duration {{ formatDuration(duration) }}. Rendering happens on your device; keep this tab open.</p>

      <div v-if="state === 'running' || state === 'done'" class="progress">
        <div class="bar"><div class="fill" :style="{ width: progress * 100 + '%' }" /></div>
        <div class="row muted">
          <span>{{ state === 'done' ? 'Done' : stage }}</span>
          <span>{{ state === 'done' ? `${sizeMB} MB · ${result?.summary}` : `${Math.round(progress * 100)}% ${eta}` }}</span>
        </div>
      </div>
      <p v-if="state === 'done' && savedToFile" class="ok"><CheckCircle2 :size="16" /> Your video was saved to the file you chose.</p>
      <p v-else-if="state === 'done'" class="ok"><CheckCircle2 :size="16" /> Downloaded as <b>{{ fileName }}</b>.</p>
      <p v-if="state === 'error'" class="err">Export failed: {{ error }}</p>
    </template>

    <template #footer>
      <button v-if="state === 'running'" class="btn" @click="cancel">Cancel export</button>
      <template v-else>
        <button class="btn" @click="close">Close</button>
        <button v-if="state === 'done' && result?.blob" class="btn" @click="downloadBlob(result.blob, fileName)"><Download :size="15" /> Download again</button>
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
