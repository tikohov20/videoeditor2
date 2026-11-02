<script setup lang="ts">
/** A filter or transition shown on a small sample picture, drawn by the real compositor. */
import { onMounted, ref } from 'vue';
import { getCompositor } from '../../engine/render/effects';
import type { ClipFilter, TransitionType } from '../../core/types';

const props = defineProps<{ filter?: ClipFilter; transition?: TransitionType }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const W = 96;
const H = 54;

function sample(colors: [string, string], accent: string): OffscreenCanvas {
  const c = new OffscreenCanvas(W, H);
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, colors[0]);
  g.addColorStop(1, colors[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(W * 0.68, H * 0.38, H * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(20, 40, 30, 0.75)';
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(W * 0.35, H * 0.4);
  ctx.lineTo(W * 0.65, H);
  ctx.fill();
  return c;
}

onMounted(() => {
  const c = canvas.value!;
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const a = sample(['#3a7bd5', '#a8e0ff'], '#ffd76a');
  const compositor = getCompositor();
  if (!compositor) {
    ctx.drawImage(a, 0, 0);
    return;
  }
  const result = props.transition
    ? compositor.render(W, H, 1, { source: a }, { source: sample(['#f7797d', '#fbd786'], '#ffffff') }, { type: props.transition, progress: 0.5 })
    : compositor.render(W, H, W / 1920, { source: a, filter: props.filter });
  ctx.drawImage(result, 0, 0);
});
</script>

<template>
  <canvas ref="canvas" class="thumb-canvas" />
</template>

<style scoped>
.thumb-canvas {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  border-radius: 4px;
}
</style>
