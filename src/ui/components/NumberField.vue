<script setup lang="ts">
/**
 * Numeric input that can also be scrubbed by dragging its label (like Premiere / After Effects).
 * Emits `input` continuously while scrubbing (wrap in an editor transaction) and `change` once.
 * Arrow keys step by `step` (Shift = ×10).
 */
import { computed, ref, watch } from 'vue';

const props = withDefaults(
  defineProps<{
    modelValue: number;
    label?: string;
    step?: number;
    min?: number;
    max?: number;
    precision?: number;
    suffix?: string;
    /** Display multiplier (e.g. 100 to show 0..1 as percent). */
    factor?: number;
  }>(),
  { step: 1, precision: 0, factor: 1, min: -Infinity, max: Infinity, suffix: '', label: '' },
);
const emit = defineEmits<{
  'update:modelValue': [v: number];
  scrubstart: [];
  scrubend: [];
}>();

const editing = ref(false);
const text = ref('');
const display = computed(() => (props.modelValue * props.factor).toFixed(props.precision));
watch(display, (d) => {
  if (!editing.value) text.value = d;
}, { immediate: true });

const invalid = ref(false);
function flashInvalid() {
  invalid.value = true;
  setTimeout(() => (invalid.value = false), 700);
}

const clampV = (v: number) => Math.min(props.max, Math.max(props.min, v));

function commitText() {
  editing.value = false;
  const v = parseFloat(text.value);
  if (!Number.isNaN(v)) emit('update:modelValue', clampV(v / props.factor));
  else if (text.value.trim() !== display.value) flashInvalid();
  text.value = display.value;
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
  else if (e.key === 'Escape') {
    text.value = display.value;
    (e.target as HTMLInputElement).blur();
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault();
    const d = (e.key === 'ArrowUp' ? 1 : -1) * props.step * (e.shiftKey ? 10 : 1);
    emit('update:modelValue', clampV(props.modelValue + d / props.factor));
  }
}

function startScrub(e: PointerEvent) {
  if (e.button !== 0) return;
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const startX = e.clientX;
  const start = props.modelValue;
  let moved = false;
  const move = (ev: PointerEvent) => {
    const dx = ev.clientX - startX;
    if (!moved && Math.abs(dx) < 2) return;
    if (!moved) emit('scrubstart');
    moved = true;
    const mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
    emit('update:modelValue', clampV(start + (dx * props.step * mult) / props.factor));
  };
  const up = () => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    if (moved) emit('scrubend');
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}
</script>

<template>
  <label class="nf" :class="{ editing, invalid }">
    <span v-if="label" class="lbl" title="Drag to adjust" @pointerdown="startScrub">{{ label }}</span>
    <input
      v-model="text"
      class="val"
      inputmode="decimal"
      @focus="editing = true; ($event.target as HTMLInputElement).select()"
      @blur="commitText"
      @keydown="onKey"
    />
    <span v-if="suffix" class="suffix">{{ suffix }}</span>
  </label>
</template>

<style scoped>
.nf {
  display: flex;
  align-items: center;
  height: 28px;
  border: 1px solid var(--line);
  background: var(--bg-1);
  border-radius: var(--radius-sm);
  min-width: 0;
  overflow: hidden;
}
.nf.editing,
.nf:focus-within {
  border-color: var(--accent);
}
.nf.invalid {
  border-color: var(--danger);
}
.lbl {
  /* Sideways drags scrub the value; up and down still scroll the panel. */
  touch-action: pan-y;
  padding: 0 4px 0 8px;
  color: var(--text-2);
  font-size: 11px;
  font-weight: 600;
  cursor: ew-resize;
  user-select: none;
}
.lbl:hover {
  color: var(--accent);
}
.val {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  padding: 0 6px 0 2px;
  font-variant-numeric: tabular-nums;
  outline: none;
}
.suffix {
  padding-right: 8px;
  color: var(--text-2);
  font-size: 11px;
}
</style>
