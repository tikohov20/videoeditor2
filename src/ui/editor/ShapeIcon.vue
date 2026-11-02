<script setup lang="ts">
/** A shape preset's picture, drawn by the same code as the renderer. */
import { onMounted, ref } from 'vue';
import { traceShape } from '../../engine/render/shapes';
import type { ShapePreset } from '../../core/project';

const props = defineProps<{ preset: ShapePreset }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const SIZE = 36;

onMounted(() => {
  const dpr = window.devicePixelRatio || 1;
  const c = canvas.value!;
  c.width = c.height = SIZE * dpr;
  const ctx = c.getContext('2d')!;
  const { aspect, shape, outline } = props.preset;
  const w = (aspect >= 1 ? SIZE - 6 : (SIZE - 6) * aspect) * dpr;
  const h = (aspect >= 1 ? (SIZE - 6) / aspect : SIZE - 6) * dpr;
  ctx.translate(c.width / 2, c.height / 2);
  traceShape(ctx, shape, w, h, Math.min(w, h) * 0.2);
  ctx.fillStyle = ctx.strokeStyle = '#cfd4dc';
  ctx.lineWidth = 2 * dpr;
  if (outline) ctx.stroke();
  else ctx.fill();
});
</script>

<template>
  <canvas ref="canvas" :style="{ width: SIZE + 'px', height: SIZE + 'px' }" />
</template>
