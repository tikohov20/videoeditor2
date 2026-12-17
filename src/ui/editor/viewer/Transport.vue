<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Camera, Mic, Pause, Play, Repeat, SkipBack, Square, SkipForward, StepBack, StepForward } from '@lucide/vue';
import { useEditor } from '../context';
import { formatTimecode } from '../../../core/timeline';
import { formatKey } from '../../../editor/shortcuts';

const editor = useEditor();
const fps = computed(() => editor.project.value.settings.fps);
const current = computed(() => formatTimecode(editor.time.value, fps.value));
const total = computed(() => formatTimecode(editor.duration, fps.value));
const hasSelection = computed(() => editor.selection.value.length > 0);

// Elapsed recording time, ticking while a recording runs.
const elapsed = ref(0);
let timer: ReturnType<typeof setInterval> | undefined;
watch(editor.recordingSince, (since) => {
  clearInterval(timer);
  elapsed.value = 0;
  if (since != null) timer = setInterval(() => (elapsed.value = Math.floor((performance.now() - since) / 1000)), 200);
});
onBeforeUnmount(() => clearInterval(timer));
const recordingTime = computed(() => `${Math.floor(elapsed.value / 60)}:${String(elapsed.value % 60).padStart(2, '0')}`);
const recordingLabel = computed(() => ({ voice: 'Recording', camera: 'Recording camera', screen: 'Recording screen' })[editor.recordingKind.value ?? 'voice']);
const recordTitle = computed(() => {
  if (editor.recording.value) return 'Stop recording';
  if (editor.recordCountdown.value != null) return 'Cancel recording';
  return 'Record a voiceover from the microphone. The project plays silently while you record.';
});
</script>

<template>
  <div class="transport">
    <div class="tc" data-testid="timecode">
      <span class="now">{{ current }}</span>
      <span class="muted">/ {{ total }}</span>
    </div>
    <div class="controls">
      <button class="icon-btn edge" :title="hasSelection ? 'Go to start of selection' : 'Go to start (Home)'" data-testid="go-start" @click="editor.seekToEdge('start')"><SkipBack :size="16" /></button>
      <button class="icon-btn" title="Previous frame (←)" @click="editor.stepFrames(-1)"><StepBack :size="16" /></button>
      <button class="play" :title="editor.playing.value ? 'Pause (Space)' : 'Play (Space)'" data-testid="play" @click="editor.togglePlay()">
        <Pause v-if="editor.playing.value" :size="18" />
        <Play v-else :size="18" />
      </button>
      <button class="icon-btn" title="Next frame (→)" @click="editor.stepFrames(1)"><StepForward :size="16" /></button>
      <button class="icon-btn edge" :title="hasSelection ? 'Go to end of selection' : 'Go to end (End)'" data-testid="go-end" @click="editor.seekToEdge('end')"><SkipForward :size="16" /></button>
      <button class="icon-btn" :class="{ active: editor.looping.value }" :title="`Loop ${hasSelection ? 'selection' : 'project'} (${formatKey('shift+l')})`" data-testid="loop" @click="editor.looping.value = !editor.looping.value"><Repeat :size="15" /></button>
      <button class="icon-btn" :class="{ recording: editor.recording.value }" :title="recordTitle" data-testid="record" @click="editor.toggleRecording()"><Square v-if="editor.recording.value" :size="13" fill="currentColor" /><Mic v-else :size="15" /></button>
      <button class="icon-btn" title="Save this frame as a PNG" data-testid="save-frame" @click="editor.saveFrame()"><Camera :size="15" /></button>
    </div>
    <div v-if="editor.recording.value" class="right rec" data-testid="record-status"><span class="dot" /> {{ recordingLabel }} {{ recordingTime }}</div>
    <div v-else class="right muted">{{ editor.project.value.settings.width }}×{{ editor.project.value.settings.height }} · {{ fps }} fps</div>
  </div>
</template>

<style scoped>
.transport {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  height: 44px;
  padding: 0 12px;
  border-top: 1px solid var(--line);
  background: var(--bg-1);
}
.tc {
  font: 13px var(--mono);
  font-variant-numeric: tabular-nums;
}
.now {
  color: var(--text-0);
  margin-right: 4px;
}
.controls {
  display: flex;
  align-items: center;
  gap: 4px;
}
.play {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: var(--text-0);
  color: var(--bg-0);
  margin: 0 4px;
}
.play:hover {
  background: white;
}
.recording {
  color: #ff5a5a;
  animation: pulse 1.2s ease-in-out infinite;
}
.rec {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #ff5a5a;
  font-variant-numeric: tabular-nums;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #ff5a5a;
  animation: pulse 1.2s ease-in-out infinite;
}
@keyframes pulse {
  50% {
    opacity: 0.45;
  }
}
@container viewer (max-width: 640px) {
  .transport {
    grid-template-columns: auto 1fr;
    padding: 0 6px;
  }
  .tc .muted {
    display: none;
  }
  .controls {
    justify-self: end;
    gap: 0;
  }
  .right.muted {
    display: none;
  }
  .rec {
    position: absolute;
    top: 50px;
    left: 8px;
    padding: 2px 8px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.7);
    z-index: 5;
  }
}
.right {
  justify-self: end;
  font-size: 12px;
}
/* The narrowest phones: the jumps to the ends give way to the rest. */
@container viewer (max-width: 400px) {
  .edge {
    display: none;
  }
}
</style>
