<script setup lang="ts">
import { computed, ref } from 'vue';
import Modal from '../components/Modal.vue';
import { useEditor } from './context';
import { SPEECH_MODELS } from '../../engine/ai/aiJobs';
import { CAPTION_STYLES } from '../../core/transcript';

const emit = defineEmits<{ close: [] }>();
const editor = useEditor();

const LANGUAGES = [
  { id: '', label: 'Detect automatically' },
  { id: 'english', label: 'English' },
  { id: 'armenian', label: 'Armenian' },
  { id: 'russian', label: 'Russian' },
  { id: 'spanish', label: 'Spanish' },
  { id: 'french', label: 'French' },
  { id: 'german', label: 'German' },
  { id: 'italian', label: 'Italian' },
  { id: 'portuguese', label: 'Portuguese' },
  { id: 'chinese', label: 'Chinese' },
  { id: 'japanese', label: 'Japanese' },
  { id: 'arabic', label: 'Arabic' },
  { id: 'hindi', label: 'Hindi' },
];

const model = ref<string>(SPEECH_MODELS[0].id);
const language = ref('');
const style = ref(CAPTION_STYLES[0].id);
const wordByWord = ref(false);
const job = computed(() => editor.captionJob.value);
const size = computed(() => SPEECH_MODELS.find((m) => m.id === model.value)!.sizeMb);
const status = computed(() => {
  const j = job.value;
  if (!j) return '';
  const pct = `${Math.round(j.fraction * 100)}%`;
  return j.stage === 'download' ? `Downloading the speech model: ${pct}` : j.stage === 'work' ? `Listening to ${j.clipName}…` : 'Getting ready…';
});

async function start() {
  const added = await editor.autoCaption({ model: model.value, language: language.value || null, style: style.value, wordByWord: wordByWord.value });
  if (added) emit('close');
}
</script>

<template>
  <Modal title="Auto-captions" :width="420" @close="job ? undefined : emit('close')">
    <p class="muted">Turns speech on the timeline into captions you can edit. Your media stays on this device.</p>
    <div class="form">
      <label>Quality</label>
      <select v-model="model" class="input" data-testid="caption-model" :disabled="!!job">
        <option v-for="m in SPEECH_MODELS" :key="m.id" :value="m.id">{{ m.label }} (about {{ m.sizeMb }} MB)</option>
      </select>
      <label>Language</label>
      <select v-model="language" class="input" data-testid="caption-language" :disabled="!!job">
        <option v-for="l in LANGUAGES" :key="l.id" :value="l.id">{{ l.label }}</option>
      </select>
      <label>Style</label>
      <select v-model="style" class="input" data-testid="caption-style" :disabled="!!job">
        <option v-for="s in CAPTION_STYLES" :key="s.id" :value="s.id">{{ s.label }}</option>
      </select>
      <span />
      <label class="check"><input v-model="wordByWord" type="checkbox" data-testid="caption-words" :disabled="!!job" /> Show word by word, in time with the speech</label>
    </div>
    <p class="muted small">The first use downloads the model (about {{ size }} MB) from Hugging Face. After that it works from this browser's cache.</p>
    <div v-if="job" class="progress" data-testid="caption-progress">
      <div class="bar"><div class="fill" :class="{ moving: job.stage !== 'download' }" :style="{ width: job.stage === 'download' ? job.fraction * 100 + '%' : '100%' }" /></div>
      <div class="muted small">{{ status }}</div>
    </div>
    <template #footer>
      <button v-if="job" class="btn" data-testid="caption-cancel" @click="editor.cancelCaptions()">Cancel</button>
      <template v-else>
        <button class="btn" @click="emit('close')">Close</button>
        <button class="btn primary" data-testid="caption-start" @click="start">Create captions</button>
      </template>
    </template>
  </Modal>
</template>

<style scoped>
.form {
  display: grid;
  grid-template-columns: 80px 1fr;
  gap: 8px 10px;
  align-items: center;
}
.check {
  display: flex;
  align-items: center;
  gap: 6px;
}
.small {
  font-size: 12px;
}
.bar {
  height: 8px;
  margin-bottom: 6px;
  border-radius: 4px;
  background: var(--bg-0);
  overflow: hidden;
}
.fill {
  height: 100%;
  background: var(--accent);
  transition: width 0.15s linear;
}
.fill.moving {
  animation: breathe 1.4s ease-in-out infinite;
}
@keyframes breathe {
  50% {
    opacity: 0.45;
  }
}
</style>
