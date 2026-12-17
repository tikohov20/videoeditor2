<script setup lang="ts">
/**
 * Time ruler drawn on a canvas that only covers the visible part (cheap at any zoom level).
 * Click or drag anywhere on it to scrub; it also draws the playhead head.
 */
import { onMounted, ref, watch } from 'vue';
import { useEditor } from '../context';
import { pointerDrag } from '../pointerDrag';
import * as cmd from '../../../core/commands';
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

  // Lines start at their time's pixel and are one pixel wide, like clip edges and the playhead line below.
  const snap = (x: number) => Math.round(x * dpr) / dpr;
  const fps = editor.project.value.settings.fps;
  const { major, minor } = rulerSteps(props.zoom, fps);
  const every = Math.round(major / minor);
  const first = Math.floor(pxToTime(props.scrollLeft, props.zoom) / minor);
  const last = Math.ceil(pxToTime(props.scrollLeft + w, props.zoom) / minor);
  ctx.font = '10px ui-monospace, Menlo, monospace';
  ctx.textBaseline = 'top';
  for (let i = first; i <= last; i++) {
    // Counted in whole steps rather than summed, so the ticks don't drift off the frames.
    const t = i * minor;
    const x = snap(timeToPx(t, props.zoom) - props.scrollLeft);
    const isMajor = i % every === 0;
    ctx.fillStyle = isMajor ? '#5d6373' : '#353a46';
    ctx.fillRect(x, isMajor ? h - 12 : h - 6, 1, isMajor ? 11 : 5);
    if (isMajor) {
      ctx.fillStyle = '#9097a8';
      ctx.fillText(formatRulerLabel(t, fps), x + 4, 5);
    }
  }
  // markers
  for (const m of editor.project.value.markers ?? []) {
    const mx = Math.round(timeToPx(m.time, props.zoom) - props.scrollLeft);
    if (mx < -6 || mx > w + 6) continue;
    ctx.fillStyle = '#f5a524';
    ctx.beginPath();
    ctx.moveTo(mx - 4, h - 11);
    ctx.lineTo(mx + 4, h - 11);
    ctx.lineTo(mx + 4, h - 6);
    ctx.lineTo(mx, h - 1);
    ctx.lineTo(mx - 4, h - 6);
    ctx.closePath();
    ctx.fill();
  }
  // playhead head
  const line = snap(timeToPx(editor.time.value, props.zoom) - props.scrollLeft);
  const px = line + 0.5;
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
    ctx.fillRect(line, 0, 1, h);
  }
}

function invalidate() {
  if (!raf) raf = requestAnimationFrame(draw);
}
watch(() => [props.zoom, props.scrollLeft, props.width, props.height, editor.time.value, editor.project.value.markers, editor.project.value.settings.fps], invalidate);
onMounted(invalidate);

/** The marker within grabbing distance of a pointer position. */
function markerAt(e: MouseEvent) {
  const x = e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left + props.scrollLeft;
  return (editor.project.value.markers ?? []).find((m) => Math.abs(timeToPx(m.time, props.zoom) - x) <= 5);
}

function dragMarker(e: PointerEvent, id: string) {
  const left = (e.currentTarget as HTMLElement).getBoundingClientRect().left;
  pointerDrag(e, e.currentTarget as Element, {
    onStart: () => editor.begin('Move marker'),
    onMove(ev) {
      const t = snapToFrame(pxToTime(Math.max(0, ev.clientX - left + props.scrollLeft), props.zoom), editor.project.value.settings.fps);
      editor.apply('Move marker', (p) => cmd.moveMarker(p, id, t));
    },
    onClick: () => editor.seek(editor.project.value.markers?.find((m) => m.id === id)?.time ?? 0, true),
    onFinish: (cancelled) => (cancelled ? editor.cancel() : editor.commit()),
  });
}

function onMenu(e: MouseEvent) {
  const marker = markerAt(e);
  if (marker) editor.apply('Marker', (p) => ({ ...p, markers: p.markers?.filter((m) => m.id !== marker.id) }));
}

function onDown(e: PointerEvent) {
  if (e.button !== 0) return;
  const marker = markerAt(e);
  if (marker) {
    dragMarker(e, marker.id);
    return;
  }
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
      @contextmenu.prevent="onMenu"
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
