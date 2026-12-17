<script setup lang="ts">
/**
 * Preview canvas + interactive overlay.
 *
 * Rendering happens outside Vue: any relevant change schedules ONE draw on the next animation
 * frame. While playing, the editor's playback loop calls `renderNow` directly each frame.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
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
  snapResize,
  toWorld,
  type Guide,
  type Handle,
  type Point,
} from '../../../core/geometry';
import type { Transform } from '../../../core/types';
import * as cmd from '../../../core/commands';
import { dragExited, pointerDrag } from '../pointerDrag';
import Transport from './Transport.vue';
import { Minus, Plus, Upload } from '@lucide/vue';

const editor = useEditor();
const stage = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const size = ref({ w: 0, h: 0 });
const dpr = ref(window.devicePixelRatio || 1);
const guides = shallowRef<Guide[]>([]);
const dropActive = ref(false);

const settings = computed(() => editor.project.value.settings);
const overlay = ref<SVGSVGElement | null>(null);

// View zoom/pan, relative to fit-to-stage. Zooming out reaches handles of clips larger than the frame.
const viewZoom = ref(1);
const pan = ref({ x: 0, y: 0 });
const view = computed(() => {
  const fit = fitViewport(size.value.w, size.value.h, settings.value.width, settings.value.height, 16);
  const scale = fit.scale * viewZoom.value;
  return {
    scale,
    offsetX: (size.value.w - settings.value.width * scale) / 2 + pan.value.x,
    offsetY: (size.value.h - settings.value.height * scale) / 2 + pan.value.y,
  };
});
function setViewZoom(z: number, anchor = { x: size.value.w / 2, y: size.value.h / 2 }) {
  const next = Math.min(4, Math.max(0.25, z));
  const k = next / viewZoom.value;
  const cx = size.value.w / 2;
  const cy = size.value.h / 2;
  pan.value = next === 1 ? { x: 0, y: 0 } : { x: (pan.value.x + cx - anchor.x) * k - cx + anchor.x, y: (pan.value.y + cy - anchor.y) * k - cy + anchor.y };
  viewZoom.value = next;
}
function onStageWheel(e: WheelEvent) {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    const r = stage.value!.getBoundingClientRect();
    setViewZoom(viewZoom.value * Math.exp(-e.deltaY * 0.0025), { x: e.clientX - r.left, y: e.clientY - r.top });
  } else if (viewZoom.value !== 1) {
    e.preventDefault();
    pan.value = { x: pan.value.x - e.deltaX, y: pan.value.y - e.deltaY };
  }
}

/** The very end of the timeline is past every clip: hold the last frame rather than going black. */
function sceneTime(t: number): number {
  const dur = editor.duration;
  return dur > 0 && Math.abs(t - dur) < 0.5 ? Math.max(0, dur - editor.frameMs / 2) : t;
}
const editingTextId = ref<string | null>(null);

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
  // Backing store is capped so high view zoom doesn't allocate huge canvases.
  const renderScale = Math.min(v.scale * dpr.value, 2);
  const W = Math.max(1, Math.round(p.settings.width * renderScale));
  const H = Math.max(1, Math.round(p.settings.height * renderScale));
  if (c.width !== W || c.height !== H) {
    c.width = W;
    c.height = H;
  }
  const nodes = buildScene(p, sceneTime(t));
  const visible = editingTextId.value ? nodes.filter((n) => n.clip.id !== editingTextId.value) : nodes;
  renderScene(ctx, p.settings, visible, (n) => editor.media.frameFor(n), { scale: renderScale });
  if (!editor.playing.value) {
    // Decode exact frames for the paused playhead, then redraw once they are ready.
    const key = `${editor.media.generation}|${t}|${nodes.map((n) => n.clip.id + ':' + n.sourceTime).join(',')}`;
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
  [editor.project, editor.time, editor.mediaVersion, view, dpr, editingTextId],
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

const nodesNow = computed<SceneNode[]>(() => buildScene(editor.project.value, sceneTime(editor.slowTime.value)));
/** Live transform while dragging (avoids waiting for slowTime). */
const NO_NODES: SceneNode[] = [];
const selectedNodes = computed(() => {
  // Nothing selected: no scene to build, and no re-render of the overlay on every frame of playback.
  if (!editor.selection.value.length) return NO_NODES;
  void editor.time.value;
  const sel = new Set(editor.selection.value);
  // The outline shows where the clip rests, so handles stay usable while an entrance has it elsewhere or tiny.
  return buildScene(editor.project.value, sceneTime(editor.time.value), true)
    .filter((n) => sel.has(n.clip.id) && n.clip.type !== 'adjustment')
    .map((n) => ({ ...n, transform: n.base ?? n.transform }));
});

const isLockedNode = (n: SceneNode) => cmd.isClipLocked(editor.project.value, n.clip);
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

/** Unlocked clips under a point, topmost first. */
function nodesAt(p: Point): SceneNode[] {
  // Fully faded clips can still be picked: at the start of a fade-in the clip is invisible but there.
  const nodes = buildScene(editor.project.value, sceneTime(editor.time.value), true);
  const locked = new Set(editor.project.value.tracks.filter((t) => t.locked).map((t) => t.id));
  return nodes.filter((n) => n.clip.type !== 'adjustment' && !locked.has(n.clip.trackId) && hitTest(n.base ?? n.transform, p, 4 / view.value.scale)).reverse();
}

function pickNode(p: Point): SceneNode | null {
  // Prefer already-selected clip under the cursor, so overlapping clips stay draggable.
  const sel = new Set(editor.selection.value);
  return nodesAt(p).sort((a, b) => Number(sel.has(b.clip.id)) - Number(sel.has(a.clip.id)))[0] ?? null;
}

/** Presses since a press last selected something new, so a double-click can tell who selected the clip. */
let pressesOnSelected = 0;

function drag(e: PointerEvent, label: string, onMove: (ev: PointerEvent) => void, threshold = 0, onClick?: () => void) {
  pointerDrag(e, overlay.value!, {
    threshold,
    onStart: () => editor.begin(label),
    onMove,
    onClick,
    onFinish(cancelled) {
      guides.value = [];
      if (cancelled) editor.cancel();
      else editor.commit();
    },
  });
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  if (editor.playing.value) editor.pause();
  const p = eventToProject(e);
  const node = pickNode(p);
  if (!node) {
    pressesOnSelected = 0;
    editor.select([]);
    return;
  }
  const id = node.clip.id;
  pressesOnSelected = editor.selection.value.includes(id) ? pressesOnSelected + 1 : 0;
  if (e.shiftKey || e.metaKey || e.ctrlKey) {
    editor.toggleSelect(id);
    return;
  }
  const inMulti = editor.selection.value.length > 1 && editor.selection.value.includes(id);
  if (!editor.selection.value.includes(id)) editor.select([id]);
  // Editing starts from the clip at rest, not from where an entrance animation has it right now.
  const start = node.base ?? node.transform;
  const scene = buildScene(editor.project.value, sceneTime(editor.time.value), true);
  const sel = new Set(editor.selection.value);
  // Everything selected and visible moves together, keeping relative positions.
  const moving = scene.filter((n) => sel.has(n.clip.id) && !isLockedNode(n));
  const lines = collectSnapLines(settings.value, scene.filter((n) => !sel.has(n.clip.id)).map((n) => n.transform));
  drag(
    e,
    'Move',
    (ev) => {
      const q = eventToProject(ev);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      let x = start.x + dx;
      let y = start.y + dy;
      // Alt, or Ctrl (Cmd on a Mac) as when resizing, turns snapping off.
      if (!ev.altKey && !ev.ctrlKey && !ev.metaKey) {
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
      for (const n of moving) {
        editor.setTransform(n.clip.id, {
          x: Math.round(((n.base ?? n.transform).x + x - start.x) * 10) / 10,
          y: Math.round(((n.base ?? n.transform).y + y - start.y) * 10) / 10,
        });
      }
    },
    3,
    () => {
      // Plain click on a clip within a multi-selection: select just it.
      if (inMulti) editor.select([id]);
    },
  );
}

function onHandleDown(e: PointerEvent, node: SceneNode, handle: Handle) {
  if (e.button !== 0) return;
  e.stopPropagation();
  if (editor.playing.value) editor.pause();
  const id = node.clip.id;
  const start = node.base ?? node.transform;
  if (handle === 'rotate') {
    drag(e, 'Rotate', (ev) => {
      editor.setTransform(id, { rotation: rotationFromPoint(start, eventToProject(ev), ev.shiftKey ? 15 : 0) });
    });
    return;
  }
  // Snaps like moving does, to everything but the clip itself. Alt resizes from the center here, so
  // Ctrl (Cmd on a Mac) is what turns snapping off.
  const others = buildScene(editor.project.value, sceneTime(editor.time.value)).filter((n) => n.clip.id !== id && n.clip.type !== 'adjustment');
  const lines = collectSnapLines(settings.value, others.map((n) => n.transform));
  drag(e, 'Resize', (ev) => {
    const opts = { free: ev.shiftKey, fromCenter: ev.altKey };
    let r = resizeFromHandle(start, handle, eventToProject(ev), opts);
    if (ev.ctrlKey || ev.metaKey) guides.value = [];
    else {
      const snapped = snapResize(start, r, handle, lines, settings.value, 6 / view.value.scale, opts);
      r = snapped.transform;
      guides.value = snapped.guides;
    }
    const round = (v: number) => Math.round(v * 100) / 100;
    editor.setTransform(id, { x: round(r.x), y: round(r.y), width: round(r.width), height: round(r.height), scale: Math.round(r.scale * 10000) / 10000 });
  });
}

/**
 * On a clip that was already selected, a double-click selects the one below it, wrapping to the top.
 * On a clip this double-click just selected, or with nothing below, it edits text in place.
 */
// ---- cropping with handles ----
const croppingNode = computed(() => selectedNodes.value.find((n) => n.clip.id === editor.cropping.value) ?? null);

/** Drag a crop handle: its edges move through the source, and the box follows. */
function onCropHandleDown(e: PointerEvent, node: SceneNode, handle: Exclude<Handle, 'rotate'>) {
  if (e.button !== 0 || node.clip.type !== 'media') return;
  e.stopPropagation();
  if (editor.playing.value) editor.pause();
  const id = node.clip.id;
  const flipX = node.clip.flipX ? -1 : 1;
  const flipY = node.clip.flipY ? -1 : 1;
  const start = node.base ?? node.transform;
  const c0 = node.clip.crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const from = eventToProject(e);
  // One share of the source in project pixels.
  const fullW = (start.width * start.scale) / (1 - c0.left - c0.right);
  const fullH = (start.height * start.scale) / (1 - c0.top - c0.bottom);
  const rad = (start.rotation * Math.PI) / 180;
  const MIN_LEFT = 0.05;
  drag(e, 'Crop', (ev) => {
    const q = eventToProject(ev);
    const wx = q.x - from.x;
    const wy = q.y - from.y;
    const dx = ((wx * Math.cos(rad) + wy * Math.sin(rad)) / fullW) * flipX;
    const dy = ((-wx * Math.sin(rad) + wy * Math.cos(rad)) / fullH) * flipY;
    const crop = { ...c0 };
    const mirrored = (edge: string) => (flipX < 0 && (edge === 'w' || edge === 'e') ? (edge === 'w' ? 'e' : 'w') : flipY < 0 && (edge === 'n' || edge === 's') ? (edge === 'n' ? 's' : 'n') : edge);
    for (const raw of handle) {
      const edge = mirrored(raw);
      if (edge === 'w') crop.left = Math.max(0, Math.min(1 - crop.right - MIN_LEFT, c0.left + dx));
      if (edge === 'e') crop.right = Math.max(0, Math.min(1 - crop.left - MIN_LEFT, c0.right - dx));
      if (edge === 'n') crop.top = Math.max(0, Math.min(1 - crop.bottom - MIN_LEFT, c0.top + dy));
      if (edge === 's') crop.bottom = Math.max(0, Math.min(1 - crop.top - MIN_LEFT, c0.bottom - dy));
    }
    editor.setCrop(id, crop);
  });
}

function onDblClick(e: MouseEvent) {
  const hits = nodesAt(eventToProject(e));
  const i = hits.findIndex((n) => editor.selection.value.includes(n.clip.id));
  if (i >= 0 && hits.length > 1 && pressesOnSelected > 1) {
    editor.select([hits[(i + 1) % hits.length].clip.id]);
    return;
  }
  const node = hits[Math.max(i, 0)];
  if (node?.clip.type === 'text') {
    editor.select([node.clip.id]);
    startTextEdit(node.clip.id);
  }
}

// ---- inline text editing ----
const textEditor = ref<HTMLTextAreaElement | null>(null);
const editingClip = computed(() => {
  const c = editingTextId.value ? editor.project.value.clips[editingTextId.value] : null;
  return c?.type === 'text' ? c : null;
});
const textEditorStyle = computed(() => {
  const c = editingClip.value;
  if (!c) return {};
  const t = buildScene(editor.project.value, sceneTime(editor.time.value)).find((n) => n.clip.id === c.id)?.transform ?? c.transform;
  const s = c.style;
  const k = view.value.scale;
  return {
    left: t.x * k + 'px',
    top: t.y * k + 'px',
    width: t.width * k + 'px',
    transform: `translate(-50%, -50%) rotate(${t.rotation}deg) scale(${t.scale})`,
    font: `${s.italic ? 'italic ' : ''}${s.fontWeight} ${s.fontSize * k}px/${s.lineHeight} ${s.fontFamily}`,
    color: s.color,
    textAlign: s.align,
  };
});
function fitTextEditor() {
  const a = textEditor.value;
  if (!a) return;
  a.style.height = 'auto';
  a.style.height = a.scrollHeight + 'px';
}
function startTextEdit(id: string) {
  editor.begin('Edit text');
  editingTextId.value = id;
  void nextTick(() => {
    textEditor.value?.focus();
    textEditor.value?.select();
    fitTextEditor();
  });
}
function onTextEditorInput(e: Event) {
  const v = (e.target as HTMLTextAreaElement).value;
  editor.updateClip(editingTextId.value!, { text: v, name: v.split('\n')[0].slice(0, 32) || 'Text' });
  fitTextEditor();
}
function endTextEdit(cancelled: boolean) {
  if (!editingTextId.value) return;
  editingTextId.value = null;
  if (cancelled) editor.cancel();
  else editor.commit();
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

// A cancelled or outside drop fires no `drop` here, only the source's dragend.
watch(editor.draggedAsset, (id) => {
  if (!id) dropActive.value = false;
});

/** A template's placeholder on screen: say what to do with it. Drawn here, so it never reaches the export. */
const placeholderHint = computed(() => {
  void editor.slowTime.value;
  const p = nodesNow.value.find((n) => n.clip.type === 'solid' && n.clip.placeholder);
  return p ? `${p.clip.name}: select it and add media from the Media tab, or drop media on it` : '';
});
/** Why a clip on screen shows nothing. */
const mediaProblem = computed(() => {
  void editor.mediaVersion.value;
  for (const n of nodesNow.value) {
    const reason = n.asset && editor.media.errors.get(n.asset.id);
    if (reason) return `Can't show "${n.clip.name}". ${reason}`;
  }
  return '';
});
const isEmpty = computed(() => Object.keys(editor.project.value.clips).length === 0);
const handleSize = 9;
</script>

<template>
  <section class="viewer-wrap">
    <div ref="stage" class="stage" :class="{ drop: dropActive }" @wheel="onStageWheel" @pointerdown.self="editor.select([])" @dragover="onDragOver" @dragleave="dragExited($event) && (dropActive = false)" @drop.prevent="onDrop">
      <div
        class="frame"
        :style="{ left: view.offsetX + 'px', top: view.offsetY + 'px', width: settings.width * view.scale + 'px', height: settings.height * view.scale + 'px' }"
      >
        <canvas ref="canvas" class="canvas" role="img" aria-label="Video preview" data-testid="viewer-canvas" />
        <svg ref="overlay" class="overlay" :width="settings.width * view.scale" :height="settings.height * view.scale" @pointerdown="onPointerDown" @dblclick="onDblClick">
          <rect class="hit" x="0" y="0" width="100%" height="100%" />
          <template v-for="g in guides" :key="g.axis + g.pos">
            <line v-if="g.axis === 'x'" class="guide" :x1="g.pos * view.scale" :x2="g.pos * view.scale" y1="0" y2="100%" />
            <line v-else class="guide" :y1="g.pos * view.scale" :y2="g.pos * view.scale" x1="0" x2="100%" />
          </template>
          <template v-for="n in selectedNodes" :key="n.clip.id">
            <polygon class="sel" :points="outline(n.transform)" />
            <template v-if="croppingNode && croppingNode.clip.id === n.clip.id">
              <rect
                v-for="h in handlePoints(n.transform).handles"
                :key="h.key"
                class="handle crop"
                :data-crop="h.key"
                :x="h.x - 6"
                :y="h.y - 6"
                width="12"
                height="12"
                :style="{ cursor: h.cursor }"
                @pointerdown="onCropHandleDown($event, n, h.key)"
              />
            </template>
            <template v-else-if="selectedNodes.length === 1 && !isLockedNode(n) && !editingTextId">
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
            <polygon v-for="n in nodesNow.filter((x) => x.clip.type !== 'adjustment' && !editor.selection.value.includes(x.clip.id))" :key="'o' + n.clip.id" class="ghost" :points="outline(n.transform)" />
          </template>
        </svg>
        <textarea
          v-if="editingClip"
          ref="textEditor"
          class="text-editor"
          data-testid="inline-text"
          rows="1"
          :style="textEditorStyle"
          :value="editingClip.text"
          @input="onTextEditorInput"
          @blur="endTextEdit(false)"
          @keydown.esc.stop.prevent="endTextEdit(true)"
          @keydown.enter.meta.prevent="endTextEdit(false)"
          @keydown.enter.ctrl.prevent="endTextEdit(false)"
        />
      </div>
      <div class="view-zoom" data-testid="view-zoom">
        <button class="icon-btn sm" title="Zoom preview out" @click="setViewZoom(viewZoom / 1.25)"><Minus :size="13" /></button>
        <button class="pct" title="Fit preview" data-testid="view-fit" @click="setViewZoom(1)">{{ viewZoom === 1 ? 'Fit' : Math.round(viewZoom * 100) + '%' }}</button>
        <button class="icon-btn sm" title="Zoom preview in" @click="setViewZoom(viewZoom * 1.25)"><Plus :size="13" /></button>
      </div>
      <div v-if="editor.recordCountdown.value != null" class="countdown" data-testid="record-countdown">
        <b>{{ editor.recordCountdown.value }}</b>
        <span>Recording starts soon. Click the microphone to cancel.</span>
      </div>
      <div v-if="mediaProblem" class="media-problem" role="alert" data-testid="media-problem">{{ mediaProblem }}</div>
      <div v-if="placeholderHint" class="placeholder-hint" data-testid="placeholder-hint">{{ placeholderHint }}</div>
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
  /* The transport lays itself out by the width it gets, not the window's. */
  container: viewer / inline-size;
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
.handle.crop {
  fill: var(--accent);
  stroke: white;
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
.text-editor {
  position: absolute;
  padding: 0;
  border: none;
  outline: 1px solid var(--accent);
  background: rgba(0, 0, 0, 0.25);
  resize: none;
  overflow: hidden;
  z-index: 2;
}
.view-zoom {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 6px;
  background: rgba(10, 11, 14, 0.8);
  z-index: 3;
}
/* On a phone the picture needs the room more than the zoom buttons do. */
@container viewer (max-width: 480px) {
  .view-zoom {
    display: none;
  }
}
.view-zoom .pct {
  min-width: 40px;
  border: none;
  background: transparent;
  color: var(--text-1);
  font-size: 11px;
}
.media-problem {
  position: absolute;
  left: 50%;
  top: 12px;
  transform: translateX(-50%);
  z-index: 4;
  width: min(560px, calc(100% - 32px));
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--danger);
  background: rgba(20, 10, 12, 0.9);
  color: white;
  font-size: 12px;
  line-height: 1.4;
  pointer-events: none;
}
.placeholder-hint {
  position: absolute;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  max-width: 80%;
  padding: 4px 10px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.7);
  color: white;
  font-size: 12px;
  text-align: center;
  pointer-events: none;
}
.countdown {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 8px;
  color: white;
  background: rgba(0, 0, 0, 0.55);
  pointer-events: none;
}
.countdown b {
  font-size: 72px;
  line-height: 1;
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
