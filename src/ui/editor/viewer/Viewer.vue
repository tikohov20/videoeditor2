<script setup lang="ts">
/**
 * Preview canvas + interactive overlay.
 *
 * Rendering happens outside Vue: any relevant change schedules ONE draw on the next animation
 * frame. While playing, the editor's playback loop calls `renderNow` directly each frame.
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useEditor, ASSET_DRAG_TYPE } from '../context';
import { buildScene, type SceneNode } from '../../../core/scene';
import { renderScene } from '../../../engine/render/renderer';
import {
  collectSnapLines,
  corners,
  fitViewport,
  hitTest,
  resizeFromHandle,
  rotationFromPoint,
  snapPosition,
  toWorld,
  type Guide,
  type Handle,
  type Point,
} from '../../../core/geometry';
import type { Transform } from '../../../core/types';
import Transport from './Transport.vue';
import { Upload } from '@lucide/vue';

const editor = useEditor();
const stage = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const size = ref({ w: 0, h: 0 });
const dpr = ref(window.devicePixelRatio || 1);
const guides = shallowRef<Guide[]>([]);
const dropActive = ref(false);

const settings = computed(() => editor.project.value.settings);
const view = computed(() => fitViewport(size.value.w, size.value.h, settings.value.width, settings.value.height, 16));

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

let ctx: CanvasRenderingContext2D | null = null;
let scheduled = 0;
let preparingKey = '';

function draw() {
  scheduled = 0;
  const c = canvas.value;
  if (!c || !ctx) return;
  const v = view.value;
  const p = editor.project.value;
  const t = editor.time.value;
  const W = Math.max(1, Math.round(p.settings.width * v.scale * dpr.value));
  const H = Math.max(1, Math.round(p.settings.height * v.scale * dpr.value));
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  }
  const nodes = buildScene(p, t);
  renderScene(ctx, p.settings, nodes, (n) => editor.media.frameFor(n), { scale: (v.scale * dpr.value) });
  if (!editor.playing.value) {
    // Decode exact frames for the paused playhead, then redraw once they are ready.
    const key = `${t}|${nodes.map((n) => n.clip.id + ':' + n.sourceTime).join(',')}`;
    if (key !== preparingKey) {
      preparingKey = key;
      void editor.media.prepare(nodes).then(() => {
        if (preparingKey === key) invalidate();
      });
    }
  }
}

function invalidate() {
  if (!scheduled) scheduled = requestAnimationFrame(draw);
}

watch(
  [editor.project, editor.time, editor.mediaVersion, view, dpr],
  () => {
    if (!editor.playing.value) invalidate();
  },
);
watch(editor.playing, () => {
  preparingKey = '';
  invalidate();
});

let ro: ResizeObserver | null = null;
let mq: MediaQueryList | null = null;
const onDpr = () => (dpr.value = window.devicePixelRatio || 1);
onMounted(() => {
  ctx = canvas.value!.getContext('2d', { alpha: false });
  ro = new ResizeObserver(([e]) => {
    size.value = { w: e.contentRect.width, h: e.contentRect.height };
  });
  ro.observe(stage.value!);
  mq = matchMedia(`(resolution: ${dpr.value}dppx)`);
  mq.addEventListener('change', onDpr);
  editor.renderNow = draw;
  invalidate();
});
onBeforeUnmount(() => {
  ro?.disconnect();
  mq?.removeEventListener('change', onDpr);
  if (editor.renderNow === draw) editor.renderNow = null;
  cancelAnimationFrame(scheduled);
});

// ---------------------------------------------------------------------------
// Overlay (selection, handles) — screen coordinates
// ---------------------------------------------------------------------------

const nodesNow = computed<SceneNode[]>(() => buildScene(editor.project.value, editor.slowTime.value));
/** Live transform while dragging (avoids waiting for slowTime). */
const selectedNodes = computed(() => {
  void editor.time.value;
  const sel = new Set(editor.selection.value);
  return buildScene(editor.project.value, editor.time.value).filter((n) => sel.has(n.clip.id));
});

const toScreen = (p: Point): Point => ({ x: p.x * view.value.scale, y: p.y * view.value.scale });

function outline(t: Transform) {
  return corners(t)
    .map(toScreen)
    .map((p) => `${p.x},${p.y}`)
    .join(' ');
}

const HANDLES: Exclude<Handle, 'rotate'>[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CURSORS: Record<Exclude<Handle, 'rotate'>, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };

function handlePoints(t: Transform) {
  const w = t.width * t.scale;
  const h = t.height * t.scale;
  const local: Record<string, Point> = {
    nw: { x: -w / 2, y: -h / 2 }, n: { x: 0, y: -h / 2 }, ne: { x: w / 2, y: -h / 2 }, e: { x: w / 2, y: 0 },
    se: { x: w / 2, y: h / 2 }, s: { x: 0, y: h / 2 }, sw: { x: -w / 2, y: h / 2 }, w: { x: -w / 2, y: 0 },
  };
  const out = HANDLES.map((k) => ({ key: k, ...toScreen(toWorld(t, local[k])), cursor: cursorFor(k, t.rotation) }));
  const top = toScreen(toWorld(t, { x: 0, y: -h / 2 }));
  const ang = (t.rotation * Math.PI) / 180;
  const rot = { x: top.x + Math.sin(ang) * 24, y: top.y - Math.cos(ang) * 24 };
  return { handles: out, rotate: rot, top };
}

function cursorFor(h: Exclude<Handle, 'rotate'>, rotation: number) {
  const a = (((CURSORS[h] + rotation) % 180) + 180) % 180;
  if (a < 22.5 || a >= 157.5) return 'ns-resize';
  if (a < 67.5) return 'nesw-resize';
  if (a < 112.5) return 'ew-resize';
  return 'nwse-resize';
}

// ---------------------------------------------------------------------------
// Pointer interaction
// ---------------------------------------------------------------------------

function eventToProject(e: PointerEvent | MouseEvent | DragEvent): Point {
  const r = canvas.value!.getBoundingClientRect();
  return { x: (e.clientX - r.left) / view.value.scale, y: (e.clientY - r.top) / view.value.scale };
}

function pickNode(p: Point): SceneNode | null {
  const nodes = buildScene(editor.project.value, editor.time.value);
  const locked = new Set(editor.project.value.tracks.filter((t) => t.locked).map((t) => t.id));
  // Prefer already-selected clip under the cursor, so overlapping clips stay draggable.
  const sel = new Set(editor.selection.value);
  const hits = nodes.filter((n) => !locked.has(n.clip.trackId) && hitTest(n.transform, p, 4 / view.value.scale));
  return hits.reverse().sort((a, b) => Number(sel.has(b.clip.id)) - Number(sel.has(a.clip.id)))[0] ?? null;
}

function drag(e: PointerEvent, label: string, onMove: (ev: PointerEvent) => void) {
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  editor.begin(label);
  const move = (ev: PointerEvent) => onMove(ev);
  const end = (ev: PointerEvent) => {
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', end);
    el.removeEventListener('pointercancel', end);
    guides.value = [];
    if (ev.type === 'pointercancel') editor.cancel();
    else editor.commit();
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  if (editor.playing.value) editor.pause();
  const p = eventToProject(e);
  const node = pickNode(p);
  if (!node) {
    editor.select([]);
    return;
  }
  const id = node.clip.id;
  if (e.shiftKey || e.metaKey || e.ctrlKey) {
    editor.toggleSelect(id);
    return;
  }
  if (!editor.selection.value.includes(id)) editor.select([id]);
  const start = node.transform;
  const others = buildScene(editor.project.value, editor.time.value)
    .filter((n) => n.clip.id !== id)
    .map((n) => n.transform);
  const lines = collectSnapLines(settings.value, others);
  let moved = false;
  drag(e, 'Move', (ev) => {
    const q = eventToProject(ev);
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    if (!moved && Math.hypot(dx * view.value.scale, dy * view.value.scale) < 3) return;
    moved = true;
    let x = start.x + dx;
    let y = start.y + dy;
    if (!ev.altKey) {
      const s = snapPosition({ ...start, x, y }, lines, 6 / view.value.scale);
      x = s.x;
      y = s.y;
      guides.value = s.guides;
    } else guides.value = [];
    if (ev.shiftKey) {
      // Constrain to the dominant axis.
      if (Math.abs(dx) > Math.abs(dy)) y = start.y;
      else x = start.x;
    }
    editor.setTransform(id, { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  });
}

function onHandleDown(e: PointerEvent, node: SceneNode, handle: Handle) {
  if (e.button !== 0) return;
  e.stopPropagation();
  if (editor.playing.value) editor.pause();
  const id = node.clip.id;
  const start = node.transform;
  if (handle === 'rotate') {
    drag(e, 'Rotate', (ev) => {
      editor.setTransform(id, { rotation: rotationFromPoint(start, eventToProject(ev), ev.shiftKey ? 15 : 0) });
    });
    return;
  }
  drag(e, 'Resize', (ev) => {
    const r = resizeFromHandle(start, handle, eventToProject(ev), { free: ev.shiftKey, fromCenter: ev.altKey });
    const round = (v: number) => Math.round(v * 100) / 100;
    editor.setTransform(id, { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height), scale: Math.round(r.scale * 10000) / 10000 });
  });
}

function onDblClick(e: MouseEvent) {
  const node = pickNode(eventToProject(e));
  if (node?.clip.type === 'text') {
    editor.select([node.clip.id]);
    window.dispatchEvent(new CustomEvent('ve:edit-text'));
  }
}

// Drop assets from the media panel onto the canvas.
function onDragOver(e: DragEvent) {
  if (e.dataTransfer?.types.includes(ASSET_DRAG_TYPE) || e.dataTransfer?.types.includes('Files')) {
    e.preventDefault();
    dropActive.value = true;
  }
}
async function onDrop(e: DragEvent) {
  dropActive.value = false;
  const assetId = e.dataTransfer?.getData(ASSET_DRAG_TYPE);
  if (assetId) {
    editor.addAssetToTimeline(assetId);
    return;
  }
  const files = e.dataTransfer?.files;
  if (files?.length) {
    const assets = await editor.importFiles(files);
    for (const a of assets) editor.addAssetToTimeline(a.id);
  }
}

const isEmpty = computed(() => Object.keys(editor.project.value.clips).length === 0);
const handleSize = 9;
</script>

<template>
  <section class="viewer-wrap">
    <div ref="stage" class="stage" :class="{ drop: dropActive }" @dragover="onDragOver" @dragleave.self="dropActive = false" @drop.prevent="onDrop">
      <div
        class="frame"
        :style="{ left: view.offsetX + 'px', top: view.offsetY + 'px', width: settings.width * view.scale + 'px', height: settings.height * view.scale + 'px' }"
      >
        <canvas ref="canvas" class="canvas" data-testid="viewer-canvas" />
        <svg class="overlay" :width="settings.width * view.scale" :height="settings.height * view.scale" @pointerdown="onPointerDown" @dblclick="onDblClick">
          <rect class="hit" x="0" y="0" width="100%" height="100%" />
          <template v-for="g in guides" :key="g.axis + g.pos">
            <line v-if="g.axis === 'x'" class="guide" :x1="g.pos * view.scale" :x2="g.pos * view.scale" y1="0" y2="100%" />
            <line v-else class="guide" :y1="g.pos * view.scale" :y2="g.pos * view.scale" x1="0" x2="100%" />
          </template>
          <template v-for="n in selectedNodes" :key="n.clip.id">
            <polygon class="sel" :points="outline(n.transform)" />
            <template v-if="selectedNodes.length === 1">
              <line class="rot-line" :x1="handlePoints(n.transform).top.x" :y1="handlePoints(n.transform).top.y" :x2="handlePoints(n.transform).rotate.x" :y2="handlePoints(n.transform).rotate.y" />
              <circle
                class="handle rot"
                :cx="handlePoints(n.transform).rotate.x"
                :cy="handlePoints(n.transform).rotate.y"
                r="6"
                data-testid="rotate-handle"
                @pointerdown="onHandleDown($event, n, 'rotate')"
              />
              <rect
                v-for="h in handlePoints(n.transform).handles"
                :key="h.key"
                class="handle"
                :data-handle="h.key"
                :x="h.x - handleSize / 2"
                :y="h.y - handleSize / 2"
                :width="handleSize"
                :height="handleSize"
                :style="{ cursor: h.cursor }"
                @pointerdown="onHandleDown($event, n, h.key)"
              />
            </template>
          </template>
          <!-- faint outlines of other visible clips help find things -->
          <template v-if="!editor.playing.value">
            <polygon v-for="n in nodesNow.filter((x) => !editor.selection.value.includes(x.clip.id))" :key="'o' + n.clip.id" class="ghost" :points="outline(n.transform)" />
          </template>
        </svg>
      </div>
      <div v-if="isEmpty" class="empty">
        <Upload :size="26" />
        <div>Import media and drag it here or onto the timeline</div>
      </div>
    </div>
    <Transport />
  </section>
</template>

<style scoped>
.viewer-wrap {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--bg-0);
}
.stage {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background: radial-gradient(circle at 50% 40%, #15171d, var(--bg-0) 70%);
}
.stage.drop {
  outline: 2px dashed var(--accent);
  outline-offset: -8px;
}
.frame {
  position: absolute;
  box-shadow: 0 0 0 1px var(--line), 0 12px 40px rgba(0, 0, 0, 0.5);
}
.canvas {
  display: block;
  width: 100%;
  height: 100%;
}
.overlay {
  position: absolute;
  inset: 0;
  overflow: visible;
  touch-action: none;
}
.hit {
  fill: transparent;
}
.sel {
  fill: none;
  stroke: var(--accent);
  stroke-width: 1.5;
  pointer-events: none;
}
.ghost {
  fill: none;
  stroke: rgba(255, 255, 255, 0.12);
  stroke-dasharray: 3 3;
  pointer-events: none;
}
.handle {
  fill: white;
  stroke: var(--accent);
  stroke-width: 1.5;
}
.handle.rot {
  cursor: grab;
}
.rot-line {
  stroke: var(--accent);
  stroke-width: 1;
  pointer-events: none;
}
.guide {
  stroke: #ff4fd8;
  stroke-width: 1;
  pointer-events: none;
}
.empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  color: var(--text-2);
  pointer-events: none;
}
</style>
