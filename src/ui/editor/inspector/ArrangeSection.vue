<script setup lang="ts">
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  Maximize, Minimize, TrianglesCenterlineDashedHorizontal, TrianglesCenterlineDashedVertical,
} from '@lucide/vue';
import { useEditor } from '../context';
import { resolveTransform } from '../../../core/keyframes';
import type { Transform, VisualClipBase } from '../../../core/types';

const props = defineProps<{ clip: VisualClipBase }>();
const editor = useEditor();

const current = () => resolveTransform(props.clip, editor.time.value);
const frame = () => editor.project.value.settings;

function place(label: string, values: (t: Transform) => Partial<Transform>) {
  editor.setTransform(props.clip.id, values(current()), label);
}
const halfW = (t: Transform) => (t.width * t.scale) / 2;
const halfH = (t: Transform) => (t.height * t.scale) / 2;
function scaleToFrame(label: string, pick: (a: number, b: number) => number) {
  place(label, (t) => ({ x: frame().width / 2, y: frame().height / 2, scale: pick(frame().width / t.width, frame().height / t.height) }));
}
</script>

<template>
  <!-- Alignment, fit and flip: a toolbar at the top of the Transform section. -->
  <div class="arrange" role="toolbar" aria-label="Arrange">
    <div class="buttons">
      <button class="icon-btn sm" title="Align left" data-testid="align-left" @click="place('Align', (t) => ({ x: halfW(t) }))"><AlignStartVertical :size="14" /></button>
      <button class="icon-btn sm" title="Center horizontally" data-testid="align-center-x" @click="place('Align', () => ({ x: frame().width / 2 }))"><AlignCenterVertical :size="14" /></button>
      <button class="icon-btn sm" title="Align right" data-testid="align-right" @click="place('Align', (t) => ({ x: frame().width - halfW(t) }))"><AlignEndVertical :size="14" /></button>
      <button class="icon-btn sm" title="Align top" data-testid="align-top" @click="place('Align', (t) => ({ y: halfH(t) }))"><AlignStartHorizontal :size="14" /></button>
      <button class="icon-btn sm" title="Center vertically" data-testid="align-center-y" @click="place('Align', () => ({ y: frame().height / 2 }))"><AlignCenterHorizontal :size="14" /></button>
      <button class="icon-btn sm" title="Align bottom" data-testid="align-bottom" @click="place('Align', (t) => ({ y: frame().height - halfH(t) }))"><AlignEndHorizontal :size="14" /></button>
    </div>
    <span class="sep" aria-hidden="true" />
    <div class="buttons">
      <button class="icon-btn sm" title="Fit inside the frame" data-testid="fit" @click="scaleToFrame('Fit', Math.min)"><Minimize :size="14" /></button>
      <button class="icon-btn sm" title="Fill the frame" data-testid="fill" @click="scaleToFrame('Fill', Math.max)"><Maximize :size="14" /></button>
      <button class="icon-btn sm" :class="{ active: clip.flipX }" title="Flip horizontally" data-testid="flip-x" @click="editor.updateClip(clip.id, { flipX: !clip.flipX }, 'Flip')"><TrianglesCenterlineDashedVertical :size="14" /></button>
      <button class="icon-btn sm" :class="{ active: clip.flipY }" title="Flip vertically" data-testid="flip-y" @click="editor.updateClip(clip.id, { flipY: !clip.flipY }, 'Flip')"><TrianglesCenterlineDashedHorizontal :size="14" /></button>
    </div>
  </div>
</template>

<style scoped>
.arrange {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 2px;
  margin-bottom: 2px;
}
.buttons {
  display: flex;
  gap: 1px;
}
.buttons .icon-btn {
  width: 24px;
  height: 24px;
}
.sep {
  width: 1px;
  height: 16px;
  background: var(--line);
}
</style>
