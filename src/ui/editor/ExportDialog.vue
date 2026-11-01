<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { CheckCircle2, Download } from '@lucide/vue';
import Modal from '../components/Modal.vue';
import { useEditor } from './context';
import { exportProject, downloadBlob, exportSupported, ExportCancelled, type ExportQuality, type ExportResult } from '../../engine/export/exporter';
import { formatDuration } from '../../core/timeline';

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

const dims = computed(() => {
  const s = SIZES[sizeIndex.value];
  const short = Math.min(settings.width, settings.height);
  const k = 'target' in s && s.target ? s.target / short : 1;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(settings.width * k), height: even(settings.height * k) };
});

const duration = editor.duration;
const state = ref<'idle' | 'running' | 'done' | 'error'>('idle');
const progress = ref(0);
const stage = ref('');
const error = ref('');
const result = ref<ExportResult | null>(null);
const elapsed = ref(0);
let controller: AbortController | null = null;
let started = 0;

const fileName = computed(() => `${editor.project.value.name.replace(/[\\/:*?"<>|]+/g, '_') || 'video'}.${result.value?.extension ?? 'mp4'}`);
const eta = computed(() => {
  if (progress.value < 0.03 || state.value !== 'running') return '';
  const total = elapsed.value / progress.value;
  return `${Math.max(0, Math.round((total - elapsed.value) / 1000))}s left`;
});

async function start() {
  editor.pause();
  state.value = 'running';
  progress.value = 0;
  error.value = '';
  controller = new AbortController();
  started = performance.now();
  try {
    result.value = await exportProject(editor.project.value, (id) => editor.media.getBlob(id), {
      ...dims.value,
      fps: fps.value,
      quality: quality.value,
      includeAudio: includeAudio.value,
      signal: controller.signal,
      onProgress: (p) => {
        progress.value = p.fraction;
        stage.value = p.stage === 'video' ? `Rendering frame ${p.frame} / ${p.totalFrames}` : p.stage === 'audio' ? 'Mixing audio' : 'Finalizing';
        elapsed.value = performance.now() - started;
      },
    });
    state.value = 'done';
    progress.value = 1;
    downloadBlob(result.value.blob, fileName.value);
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
const sizeMB = computed(() => (result.value ? (result.value.blob.size / 1e6).toFixed(1) : ''));
</script>

<template>
  <Modal title="Export video" :width="440" @close="close">
    <div v-if="!exportSupported()" class="warn">This browser cannot encode video (WebCodecs is missing). Please use a recent Chrome, Edge or Safari.</div>
    <div v-else-if="duration <= 0" class="warn">The timeline is empty — add some clips first.</div>
    <template v-else>
      <div class="form" :class="{ disabled: state === 'running' }">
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
        <label>Audio</label>
        <label class="check"><input v-model="includeAudio" type="checkbox" :disabled="state === 'running'" /> Include audio</label>
        <span />
      </div>
      <p class="muted">Duration {{ formatDuration(duration) }}. Rendering happens on your device; keep this tab open.</p>

      <div v-if="state === 'running' || state === 'done'" class="progress">
        <div class="bar"><div class="fill" :style="{ width: progress * 100 + '%' }" /></div>
        <div class="row muted">
          <span>{{ state === 'done' ? 'Done' : stage }}</span>
          <span>{{ state === 'done' ? `${sizeMB} MB · ${result?.videoCodec}${result?.audioCodec ? ' + ' + result.audioCodec : ''}` : `${Math.round(progress * 100)}% ${eta}` }}</span>
        </div>
      </div>
      <p v-if="state === 'done'" class="ok"><CheckCircle2 :size="16" /> Your video was downloaded as <b>{{ fileName }}</b>.</p>
      <p v-if="state === 'error'" class="err">Export failed: {{ error }}</p>
    </template>

    <template #footer>
      <button v-if="state === 'running'" class="btn" @click="cancel">Cancel export</button>
      <template v-else>
        <button class="btn" @click="close">Close</button>
        <button v-if="state === 'done' && result" class="btn" @click="downloadBlob(result.blob, fileName)"><Download :size="15" /> Download again</button>
        <button v-else class="btn primary" :disabled="!exportSupported() || duration <= 0" data-testid="start-export" @click="start"><Download :size="15" /> Export</button>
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
