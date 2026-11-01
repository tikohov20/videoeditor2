<script setup lang="ts">
/**
 * Time ruler drawn on a canvas that only covers the visible part (cheap at any zoom level).
 * Click or drag anywhere on it to scrub; it also draws the playhead head.
 */
import { onMounted, ref, watch } from 'vue';
import { useEditor } from '../context';
import { formatRulerLabel, pxToTime, rulerSteps, snapToFrame, timeToPx } from '../../../core/timeline';

const props = defineProps<{ height: number; zoom: number; scrollLeft: number; width: number; contentWidth: number }>();
const editor = useEditor();
const canvas = ref<HTMLCanvasElement | null>(null);
let raf = 0;

function draw() {
  raf = 0;
  const c = canvas.value;
  if (!c) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, props.width);
  const h = props.height;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#121318';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#262a33';
  ctx.fillRect(0, h - 1, w, 1);

  const { major, minor } = rulerSteps(props.zoom);
  const t0 = pxToTime(props.scrollLeft, props.zoom);
  const t1 = pxToTime(props.scrollLeft + w, props.zoom);
  ctx.font = '10px ui-monospace, Menlo, monospace';
  ctx.textBaseline = 'top';
  for (let t = Math.floor(t0 / minor) * minor; t <= t1; t += minor) {
    const x = Math.round(timeToPx(t, props.zoom) - props.scrollLeft) + 0.5;
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
    ctx.fillStyle = isMajor ? '#5d6373' : '#353a46';
    ctx.fillRect(x, isMajor ? h - 12 : h - 6, 1, isMajor ? 11 : 5);
    if (isMajor) {
      ctx.fillStyle = '#9097a8';
      ctx.fillText(formatRulerLabel(t, major), x + 4, 5);
    }
  }
  // playhead head
  const px = timeToPx(editor.time.value, props.zoom) - props.scrollLeft;
  if (px > -10 && px < w + 10) {
    ctx.fillStyle = '#ff5a5a';
    ctx.beginPath();
    ctx.moveTo(px - 6, 0);
    ctx.lineTo(px + 6, 0);
    ctx.lineTo(px + 6, h - 10);
    ctx.lineTo(px, h - 2);
    ctx.lineTo(px - 6, h - 10);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(px - 0.5, 0, 1, h);
  }
}

function invalidate() {
  if (!raf) raf = requestAnimationFrame(draw);
}
watch(() => [props.zoom, props.scrollLeft, props.width, props.height, editor.time.value], invalidate);
onMounted(invalidate);

function onDown(e: PointerEvent) {
  if (e.button !== 0) return;
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const wasPlaying = editor.playing.value;
  if (wasPlaying) editor.pause();
  const rect = el.getBoundingClientRect();
  const seek = (ev: PointerEvent) =>
    editor.seek(snapToFrame(pxToTime(Math.max(0, ev.clientX - rect.left + props.scrollLeft), props.zoom), editor.project.value.settings.fps), true);
  seek(e);
  const up = () => {
    el.removeEventListener('pointermove', seek);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    if (wasPlaying) editor.play();
  };
  el.addEventListener('pointermove', seek);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}
</script>

<template>
  <div class="ruler-inner" :style="{ height: height + 'px', width: contentWidth + 'px' }">
    <canvas
      ref="canvas"
      class="c"
      :style="{ width: width + 'px', height: height + 'px', transform: `translateX(${scrollLeft}px)` }"
      data-testid="ruler"
      @pointerdown="onDown"
    />
  </div>
</template>

<style scoped>
.ruler-inner {
  /* positioned (sticky) by the parent; acts as containing block for the canvas */
  background: var(--bg-1);
}
.c {
  position: absolute;
  top: 0;
  left: 0;
  cursor: pointer;
  touch-action: none;
}
</style>
