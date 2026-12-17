<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue';
import {
  AudioLines, Blend, Eye, EyeOff, Flag, ListStart, Lock, Magnet, Maximize2, Plus, Scissors, Trash2, Unlock, Volume2, VolumeX, ZoomIn, ZoomOut, Film,
} from '@lucide/vue';
import { ASSET_DRAG_TYPE, TRANSITION_DRAG_TYPE, useEditor } from '../context';
import { dragExited, pointerDrag } from '../pointerDrag';
import ClipView from './ClipView.vue';
import TimeRuler from './TimeRuler.vue';
import TimelineMenu from './TimelineMenu.vue';
import * as cmd from '../../../core/commands';
import { clipEnd, clipSpeed, clipsOnTrack, createMediaClip, projectDuration, transitionSpan } from '../../../core/project';
import {
  collectSnapTargets, pxToTime, snapRange, snapTime, snapToFrame, timeToPx, zoomToFit, MAX_ZOOM, MIN_ZOOM,
} from '../../../core/timeline';
import type { Clip, Id, Track, TransitionType } from '../../../core/types';
import { formatKey } from '../../../editor/shortcuts';
import { vFocus } from '../../components/vFocus';

const editor = useEditor();
const scroller = ref<HTMLElement | null>(null);
/** Narrow by the timeline's own width (a phone, or a phone on its side with the preview beside it). */
const NARROW_PX = 600;
const narrow = ref(window.innerWidth <= 820);
const coarse = window.matchMedia('(pointer: coarse)').matches;
const headerW = computed(() => (narrow.value ? (coarse ? 100 : 76) : 184));
const RULER_H = 28;
const laneHeight = (t: Track) => (t.kind === 'audio' ? 48 : 60);

const project = computed(() => editor.project.value);
const zoom = computed(() => editor.zoom.value);
const tracks = computed(() => project.value.tracks);
const selection = computed(() => new Set(editor.selection.value));

/** Clips grouped by track, recomputed only when clips change. */
const clipsByTrack = computed(() => {
  const m = new Map<Id, Clip[]>();
  for (const t of tracks.value) m.set(t.id, clipsOnTrack(project.value, t.id));
  return m;
});

const contentWidth = computed(() => {
  const end = Math.max(projectDuration(project.value), editor.time.value) + 30_000;
  return Math.max(timeToPx(end, zoom.value), viewW.value);
});

// ---------------------------------------------------------------------------
// Scroll / viewport
// ---------------------------------------------------------------------------
const scrollLeft = ref(0);
const viewW = ref(800);
watch(headerW, () => {
  if (scroller.value) viewW.value = scroller.value.clientWidth - headerW.value;
});
const BUCKET = 512;
/** Visible px range rounded to buckets so clips only re-render every BUCKET px of scroll. */
const viewRange = computed(() => ({
  left: Math.floor(scrollLeft.value / BUCKET) * BUCKET - BUCKET,
  right: Math.ceil((scrollLeft.value + viewW.value) / BUCKET) * BUCKET + BUCKET,
}));

function onScroll() {
  scrollLeft.value = scroller.value!.scrollLeft;
}

let ro: ResizeObserver | null = null;
onMounted(() => {
  ro = new ResizeObserver(() => {
    narrow.value = (scroller.value?.clientWidth ?? 800) < NARROW_PX;
    viewW.value = (scroller.value?.clientWidth ?? 800) - headerW.value;
  });
  ro.observe(scroller.value!);
  narrow.value = scroller.value!.clientWidth < NARROW_PX;
  viewW.value = scroller.value!.clientWidth - headerW.value;
  const el = scroller.value!;
  el.addEventListener('touchstart', onTouchStart, { passive: false });
  el.addEventListener('touchmove', onTouchMove, { passive: false });
  el.addEventListener('touchend', onTouchEnd);
  el.addEventListener('touchcancel', onTouchEnd);
  if (Object.keys(project.value.clips).length) fit();
  editor.zoomAnchored = zoomBy;
});
onBeforeUnmount(() => {
  ro?.disconnect();
  editor.zoomAnchored = null;
});

/** Keep the playhead visible: page-flip scrolling while playing, minimal scrolling otherwise. */
watch(editor.time, (t) => {
  const el = scroller.value;
  if (!el) return;
  const x = timeToPx(t, zoom.value);
  const left = el.scrollLeft;
  if (editor.playing.value) {
    if (x > left + viewW.value - 40 || x < left) el.scrollLeft = Math.max(0, x - 40);
  } else if (x < left) el.scrollLeft = Math.max(0, x - 16);
  else if (x > left + viewW.value) el.scrollLeft = x - viewW.value + 16;
});

function setZoomAround(z: number, anchorPx: number) {
  const el = scroller.value!;
  const t = pxToTime(el.scrollLeft + anchorPx, zoom.value);
  editor.setZoom(z);
  // After the DOM update but before paint, so the anchor never visibly jumps.
  void nextTick(() => {
    el.scrollLeft = Math.max(0, timeToPx(t, editor.zoom.value) - anchorPx);
  });
}

function onWheel(e: WheelEvent) {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    const rect = scroller.value!.getBoundingClientRect();
    const anchor = Math.max(0, e.clientX - rect.left - headerW.value);
    setZoomAround(zoom.value * Math.exp(-e.deltaY * 0.0025), anchor);
  }
}

/** Two fingers spread or pinched on the timeline zoom it around the point between them. */
let pinch: { dist: number; zoom: number; anchor: number } | null = null;
const touchDist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
function onTouchStart(e: TouchEvent) {
  if (e.touches.length !== 2) return;
  e.preventDefault();
  const rect = scroller.value!.getBoundingClientRect();
  const mid = (e.touches[0].clientX + e.touches[1].clientX) / 2;
  pinch = { dist: Math.max(1, touchDist(e.touches)), zoom: zoom.value, anchor: Math.max(0, mid - rect.left - headerW.value) };
}
function onTouchMove(e: TouchEvent) {
  if (boxByTouch && e.cancelable) e.preventDefault();
  if (!pinch || e.touches.length !== 2) return;
  if (e.cancelable) e.preventDefault();
  setZoomAround((pinch.zoom * touchDist(e.touches)) / pinch.dist, pinch.anchor);
}
function onTouchEnd(e: TouchEvent) {
  if (e.touches.length < 2) pinch = null;
}

function zoomBy(f: number) {
  // Read the live scroll offset: `scrollLeft` lags until the scroll event fires, which breaks rapid zooming.
  const anchor = Math.max(0, timeToPx(editor.time.value, zoom.value) - scroller.value!.scrollLeft);
  setZoomAround(zoom.value * f, Math.min(anchor, viewW.value));
}

function fit() {
  editor.setZoom(zoomToFit(projectDuration(project.value) || 10_000, viewW.value));
  void nextTick(() => scroller.value && (scroller.value.scrollLeft = 0));
}

const zoomSlider = computed({
  get: () => Math.log(zoom.value / MIN_ZOOM) / Math.log(MAX_ZOOM / MIN_ZOOM),
  set: (v: number) => setZoomAround(MIN_ZOOM * Math.pow(MAX_ZOOM / MIN_ZOOM, v), Math.max(0, Math.min(viewW.value / 2, timeToPx(editor.time.value, zoom.value) - scroller.value!.scrollLeft))),
});

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
function xToTime(clientX: number): number {
  const rect = scroller.value!.getBoundingClientRect();
  return Math.max(0, pxToTime(clientX - rect.left - headerW.value + scroller.value!.scrollLeft, zoom.value));
}

/** Track under a client Y coordinate (or null when outside lanes). */
function trackAtY(clientY: number): Track | null {
  const rect = scroller.value!.getBoundingClientRect();
  let y = clientY - rect.top - RULER_H + scroller.value!.scrollTop;
  for (const t of tracks.value) {
    const h = laneHeight(t);
    if (y >= 0 && y < h) return t;
    y -= h;
  }
  return null;
}

/** Is a client Y below the last lane (where dropping a clip creates a new track)? */
function isBelowLanes(clientY: number): boolean {
  const rect = scroller.value!.getBoundingClientRect();
  return clientY - rect.top - RULER_H + scroller.value!.scrollTop >= totalLaneHeight.value;
}

const snapThreshold = () => pxToTime(8, zoom.value);
const snapLine = ref<number | null>(null);

// ---------------------------------------------------------------------------
// Clip interactions
// ---------------------------------------------------------------------------
const dragCursor = ref('');
/** Lane the dragged clip is over but cannot go to (wrong kind, locked or full). */
const blockedTrack = ref<Id | null>(null);
const EDGE_PX = 32;

function track(e: PointerEvent, label: string, cursor: string, onMove: (ev: PointerEvent) => void, onClick?: () => void) {
  let last: PointerEvent | null = null;
  let raf = 0;
  // Auto-scroll while the pointer rests near an edge, re-applying the move as content slides by.
  const autoScroll = () => {
    raf = requestAnimationFrame(autoScroll);
    const el = scroller.value;
    if (!el || !last) return;
    const r = el.getBoundingClientRect();
    const speed = (dist: number) => Math.ceil(((EDGE_PX - Math.max(dist, 0)) / EDGE_PX) * 18);
    const left = last.clientX - (r.left + headerW.value);
    const right = r.right - last.clientX;
    const top = last.clientY - (r.top + RULER_H);
    const bottom = r.bottom - last.clientY;
    const sx = el.scrollLeft;
    const sy = el.scrollTop;
    if (left < EDGE_PX) el.scrollLeft -= speed(left);
    else if (right < EDGE_PX) el.scrollLeft += speed(right);
    if (top < EDGE_PX) el.scrollTop -= speed(top);
    else if (bottom < EDGE_PX) el.scrollTop += speed(bottom);
    if (el.scrollLeft !== sx || el.scrollTop !== sy) onMove(last);
  };
  pointerDrag(e, scroller.value!, {
    onStart() {
      editor.begin(label);
      dragCursor.value = cursor;
      raf = requestAnimationFrame(autoScroll);
    },
    onMove(ev) {
      last = ev;
      onMove(ev);
    },
    onClick,
    onFinish(cancelled) {
      cancelAnimationFrame(raf);
      dragCursor.value = '';
      snapLine.value = null;
      blockedTrack.value = null;
      if (cancelled) editor.cancel();
      else editor.commit();
    },
  });
}

function isLocked(clip: Clip) {
  return tracks.value.find((t) => t.id === clip.trackId)?.locked ?? false;
}

/** Touch has no right button: holding still on a clip opens its menu. */
const LONG_PRESS_MS = 500;
function watchLongPress(e: PointerEvent, clip: Clip) {
  if (e.pointerType !== 'touch') return;
  const { clientX: x, clientY: y } = e;
  const scrollerEl = scroller.value!;
  const done = () => {
    clearTimeout(timer);
    scrollerEl.removeEventListener('pointermove', moved);
    window.removeEventListener('pointerup', done);
    window.removeEventListener('pointercancel', done);
  };
  const moved = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - x, ev.clientY - y) > 8) done();
  };
  const timer = setTimeout(() => {
    done();
    editor.cancel();
    if (!selection.value.has(clip.id)) editor.select([clip.id]);
    menu.value = { x, y, clip };
  }, LONG_PRESS_MS);
  scrollerEl.addEventListener('pointermove', moved);
  window.addEventListener('pointerup', done);
  window.addEventListener('pointercancel', done);
}

function onClipDown(e: PointerEvent, clip: Clip) {
  if (e.button !== 0) return;
  e.stopPropagation();
  watchLongPress(e, clip);
  const additive = e.shiftKey || e.metaKey || e.ctrlKey;
  if (additive) {
    editor.toggleSelect(clip.id);
    return;
  }
  // By touch, a swipe across a clip that isn't selected scrolls the timeline (ClipView lets the browser pan it):
  // a tap selects the clip, and a selected clip is what a drag moves.
  if (e.pointerType === 'touch' && !selection.value.has(clip.id)) {
    pointerDrag(e, scroller.value!, { threshold: 10, onMove() {}, onClick: () => editor.select([clip.id]) });
    return;
  }
  const wasSelected = selection.value.has(clip.id);
  if (!wasSelected) editor.select([clip.id]);
  if (isLocked(clip)) return;

  const multi = wasSelected && editor.selection.value.length > 1;
  const group = multi ? editor.selection.value.filter((id) => !cmd.isClipLocked(project.value, project.value.clips[id])) : [clip.id];
  const grabOffset = xToTime(e.clientX) - clip.start;
  const startClip = clip;
  const groupClips = group.map((id) => project.value.clips[id]);
  const targets = collectSnapTargets(project.value, editor.time.value, new Set(group));
  let createdTrack: Id | null = null;
  /** Ripple moves are worked out from the document as it was when the drag began. */
  const dragBase = project.value;

  /** Where the grabbed clip should start, snapping by whichever edge of the moved clips is closest. */
  function snappedStart(start: number): number {
    let best: { dist: number; start: number; target: number } | null = null;
    for (const c of groupClips) {
      const offset = c.start - startClip.start;
      const s = snapRange(start + offset, c.duration, targets, snapThreshold());
      const dist = Math.abs(s.time - (start + offset));
      if (s.target != null && (!best || dist < best.dist)) best = { dist, start: s.time - offset, target: s.target };
    }
    snapLine.value = best?.target ?? null;
    return best?.start ?? start;
  }

  /** How many tracks of the same kind the pointer is away from the grabbed clip's track. */
  function trackShiftFor(p: Parameters<typeof cmd.moveClip>[0], grabbed: Clip, ev: PointerEvent): number {
    const over = trackAtY(ev.clientY);
    if (!over) return 0;
    const kind = cmd.trackKindForClip(p, grabbed);
    if (over.kind !== kind) return 0;
    const sameKind = p.tracks.filter((t) => t.kind === kind);
    return sameKind.findIndex((t) => t.id === over.id) - sameKind.findIndex((t) => t.id === grabbed.trackId);
  }

  function moveSingle(p: Parameters<typeof cmd.moveClip>[0], start: number, ev: PointerEvent) {
    const kind = cmd.trackKindForClip(p, startClip);
    const over = trackAtY(ev.clientY);
    let next = p;
    let target: Id | undefined;
    if (isBelowLanes(ev.clientY)) {
      if (!createdTrack) {
        const lastVisual = p.tracks.map((t) => t.kind).lastIndexOf('visual');
        const added = cmd.addTrack(p, kind, kind === 'audio' ? p.tracks.length : lastVisual + 1);
        next = added.project;
        createdTrack = added.trackId;
      }
      target = createdTrack;
    } else if (over) target = over.id;

    // A lane that can't take the clip must not stop the horizontal move.
    const fits = !!target && next.tracks.some((t) => t.id === target && t.kind === kind && !t.locked);
    let moved = fits ? cmd.moveClip(next, startClip.id, start, target) : next;
    // Staying on its own track, the clip hops over neighbours instead of freezing against them.
    if (moved === next) moved = cmd.moveClip(next, startClip.id, start, undefined, Infinity);
    const finalTrack = moved.clips[startClip.id].trackId;
    blockedTrack.value = target && finalTrack !== target ? target : null;
    if (createdTrack && finalTrack !== createdTrack) {
      moved = cmd.removeTrack(moved, createdTrack);
      createdTrack = null;
    }
    return moved;
  }

  track(
    e,
    group.length > 1 ? 'Move clips' : 'Move clip',
    'grabbing',
    (ev) => {
      let start = Math.max(0, xToTime(ev.clientX) - grabOffset);
      if (editor.snapping.value !== ev.altKey) start = snappedStart(start);
      else snapLine.value = null;
      start = snapToFrame(start, project.value.settings.fps);
      if (group.length > 1) {
        // `start` is where the grabbed clip should be; move the group by the remaining delta.
        editor.apply('Move clips', (p) => {
          const grabbed = p.clips[startClip.id] ?? startClip;
          return cmd.moveClipsAcross(p, group, start - grabbed.start, trackShiftFor(p, grabbed, ev));
        });
      } else if (editor.rippleMode.value) {
        const over = trackAtY(ev.clientY);
        // The clip's own middle decides its place, and a blocked track falls back to its own.
        const moved = cmd.rippleMoveClip(dragBase, startClip.id, start, over?.id);
        const result = moved === dragBase ? cmd.rippleMoveClip(dragBase, startClip.id, start) : moved;
        editor.apply('Move clip', () => result);
      } else {
        editor.apply('Move clip', (p) => moveSingle(p, start, ev));
      }
    },
    () => {
      // Plain click on an already-selected clip within a multi-selection: select just it.
      if (multi) editor.select([clip.id]);
    },
  );
}

function onTrim(e: PointerEvent, clip: Clip, edge: 'start' | 'end') {
  // By touch, the edges of a clip that isn't selected act like the rest of it: swipe to scroll, tap to select.
  if (e.pointerType === 'touch' && !selection.value.has(clip.id)) return onClipDown(e, clip);
  if (e.button !== 0 || isLocked(clip)) return;
  editor.select([clip.id]);
  const targets = collectSnapTargets(project.value, editor.time.value, new Set([clip.id]));
  // Keep the distance between the pointer and the edge, so grabbing a handle never moves the edge.
  const grabOffset = xToTime(e.clientX) - (edge === 'start' ? clip.start : clip.start + clip.duration);
  track(e, 'Trim clip', 'ew-resize', (ev) => {
    let t = xToTime(ev.clientX) - grabOffset;
    if (editor.snapping.value !== ev.altKey) {
      const s = snapTime(t, targets, snapThreshold());
      t = s.time;
      snapLine.value = s.target;
    }
    t = snapToFrame(t, project.value.settings.fps);
    editor.apply('Trim clip', (p) => (edge === 'start' ? cmd.trimStart(p, clip.id, t) : cmd.trimEnd(p, clip.id, t)));
  });
}

/** The box being dragged over the lanes, in lane coordinates. */
const marquee = ref<{ x: number; y: number; w: number; h: number } | null>(null);

function laneY(clientY: number) {
  const rect = scroller.value!.getBoundingClientRect();
  return clientY - rect.top - RULER_H + scroller.value!.scrollTop;
}

/** Draws the selection box from where the press began to `ev`, and selects the clips it touches. */
function boxSelect(ev: PointerEvent, startTime: number, startY: number, before: Id[]) {
  const a = Math.min(startTime, xToTime(ev.clientX));
  const b = Math.max(startTime, xToTime(ev.clientX));
  const top = Math.min(startY, laneY(ev.clientY));
  const bottom = Math.max(startY, laneY(ev.clientY));
  marquee.value = { x: timeToPx(a, zoom.value), y: top, w: timeToPx(b - a, zoom.value), h: bottom - top };
  const hit: Id[] = [];
  let y = 0;
  for (const t of tracks.value) {
    const h = laneHeight(t);
    if (y < bottom && y + h > top) for (const c of clipsByTrack.value.get(t.id) ?? []) if (c.start < b && clipEnd(c) > a) hit.push(c.id);
    y += h;
  }
  editor.select([...new Set([...before, ...hit])]);
}

/** A click on empty space moves the playhead there and selects the gap (like most editors). */
function clickLane(clientY: number, time: number, additive: boolean) {
  if (!additive) {
    editor.select([]);
    const t = trackAtY(clientY);
    if (t) editor.selectGap(t.id, time);
  }
  editor.seek(snapToFrame(time, project.value.settings.fps), true);
}

/** A click on empty space seeks and selects a gap; a drag selects the clips the box touches. */
function onLaneDown(e: PointerEvent) {
  if (e.button !== 0) return;
  if (e.pointerType === 'touch') return onLaneTouch(e);
  const additive = e.shiftKey || e.metaKey || e.ctrlKey;
  const before = additive ? [...editor.selection.value] : [];
  const startTime = xToTime(e.clientX);
  const startY = laneY(e.clientY);
  pointerDrag(e, scroller.value!, {
    threshold: 4,
    onMove: (ev) => boxSelect(ev, startTime, startY, before),
    onClick: () => clickLane(e.clientY, startTime, additive),
    onFinish() {
      marquee.value = null;
    },
  });
}

/** True from a held touch on empty space until the finger lifts: the timeline doesn't scroll meanwhile. */
let boxByTouch = false;
/** A finger is down on empty space (so the browser's own long-press menu is ignored). */
let laneTouch = false;

/**
 * By touch, a swipe on empty space scrolls and a tap moves the playhead. Holding still first marks the spot:
 * dragging from there draws the selection box, and letting go without moving opens the menu.
 */
function onLaneTouch(e: PointerEvent) {
  const startTime = xToTime(e.clientX);
  const startY = laneY(e.clientY);
  let held = false;
  laneTouch = true;
  const timer = setTimeout(() => {
    held = boxByTouch = true;
    navigator.vibrate?.(10);
  }, LONG_PRESS_MS);
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    clearTimeout(timer);
    boxByTouch = laneTouch = false;
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
  };
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  pointerDrag(e, scroller.value!, {
    threshold: 10,
    onMove(ev) {
      if (held) boxSelect(ev, startTime, startY, []);
      else clearTimeout(timer);
    },
    onClick() {
      clickLane(e.clientY, startTime, false);
      if (held) menu.value = { x: e.clientX, y: e.clientY };
    },
    onFinish() {
      marquee.value = null;
    },
  });
}

// ---------------------------------------------------------------------------
// Transitions: a marker on every cut between two touching clips
// ---------------------------------------------------------------------------
const cuts = computed(() => {
  const out = new Map<Id, { clip: Clip; at: number; band: { start: number; end: number } | null }[]>();
  for (const t of tracks.value) {
    if (t.kind !== 'visual' || t.locked) continue;
    // The track's clips are sorted, so the clip a cut leads to is the next one: no search of the whole project.
    const list = clipsByTrack.value.get(t.id) ?? [];
    const here: { clip: Clip; at: number; band: { start: number; end: number } | null }[] = [];
    for (let i = 0; i + 1 < list.length; i++) {
      const clip = list[i];
      if (Math.abs(list[i + 1].start - clipEnd(clip)) >= 1) continue;
      here.push({ clip, at: clipEnd(clip), band: 'transition' in clip && clip.transition ? transitionSpan(project.value, clip) : null });
    }
    out.set(t.id, here);
  }
  return out;
});
/** A first click adds a dissolve; on an existing transition it selects the clip so the inspector can edit it. */
function onCutClick(clip: Clip) {
  if ('transition' in clip && clip.transition) editor.select([clip.id]);
  else editor.setTransition('dissolve', clip.id);
}

/** Pauses proposed for removal on a clip, in lane px. */
const silenceBands = computed(() => {
  const proposal = editor.silenceProposal.value;
  const clip = proposal && project.value.clips[proposal.clipId];
  if (!proposal || clip?.type !== 'media') return null;
  const speed = clipSpeed(clip);
  return {
    trackId: clip.trackId,
    bands: proposal.ranges.map((r) => ({
      x: timeToPx(clip.start + (r.start - clip.sourceStart) / speed, zoom.value),
      w: timeToPx((r.end - r.start) / speed, zoom.value),
    })),
  };
});

// A right-click selects what it lands on, so the menu's actions apply to it.
const menu = ref<{ x: number; y: number; clip?: Clip } | null>(null);
function onClipMenu(e: MouseEvent, clip: Clip) {
  if (!selection.value.has(clip.id)) editor.select([clip.id]);
  menu.value = { x: e.clientX, y: e.clientY, clip };
}
function onLaneMenu(e: MouseEvent) {
  // By touch, holding on empty space is handled in onLaneTouch.
  if (laneTouch) return;
  editor.select([]);
  const t = trackAtY(e.clientY);
  if (t) editor.selectGap(t.id, xToTime(e.clientX));
  menu.value = { x: e.clientX, y: e.clientY };
}

// ---------------------------------------------------------------------------
// Drag & drop assets / files from outside
// ---------------------------------------------------------------------------
const dropPreview = ref<{ trackId: Id | null; time: number; duration: number | null } | null>(null);
/** Cut a dragged transition would land on. */
const dropCut = ref<Id | null>(null);
const draggingTransition = ref(false);
const DROP_CUT_PX = 60;

function cutNear(e: DragEvent): Clip | null {
  const t = trackAtY(e.clientY);
  const list = t ? cuts.value.get(t.id) ?? [] : [];
  const x = xToTime(e.clientX);
  const reach = pxToTime(DROP_CUT_PX, zoom.value);
  let best: Clip | null = null;
  let bestDistance = reach;
  for (const cut of list) {
    const d = Math.abs(cut.at - x);
    if (d <= bestDistance) {
      best = cut.clip;
      bestDistance = d;
    }
  }
  return best;
}

function onDragOver(e: DragEvent) {
  const types = e.dataTransfer?.types ?? [];
  if (types.includes(TRANSITION_DRAG_TYPE)) {
    draggingTransition.value = true;
    const cut = cutNear(e);
    dropCut.value = cut?.id ?? null;
    if (cut) e.preventDefault();
    return;
  }
  if (!types.includes(ASSET_DRAG_TYPE) && !types.includes('Files')) return;
  e.preventDefault();
  const t = trackAtY(e.clientY);
  const asset = editor.draggedAsset.value ? project.value.assets[editor.draggedAsset.value] : undefined;
  const duration = asset ? createMediaClip(project.value, asset, project.value.tracks[0].id, 0).duration : null;
  let time = xToTime(e.clientX);
  if (editor.snapping.value) {
    const targets = collectSnapTargets(project.value, editor.time.value);
    time = duration != null ? snapRange(time, duration, targets, snapThreshold()).time : snapTime(time, targets, snapThreshold()).time;
  }
  const fits = !!t && (!asset || (asset.kind === 'audio') === (t.kind === 'audio'));
  dropPreview.value = { trackId: t?.id ?? null, time, duration: fits ? duration : null };
}
// A cancelled or outside drop fires no `drop` here, only the source's dragend.
watch(editor.draggedAsset, (id) => {
  if (!id) dropPreview.value = null;
});
const dropGhost = computed(() => {
  const d = dropPreview.value;
  if (!d || d.duration == null || !d.trackId) return null;
  let top = 0;
  for (const t of tracks.value) {
    if (t.id === d.trackId) return { x: timeToPx(d.time, zoom.value), w: timeToPx(d.duration, zoom.value), top, h: laneHeight(t) - 4 };
    top += laneHeight(t);
  }
  return null;
});
function endTransitionDrag() {
  draggingTransition.value = false;
  dropCut.value = null;
}

async function onDrop(e: DragEvent) {
  e.preventDefault();
  const transition = e.dataTransfer?.getData(TRANSITION_DRAG_TYPE);
  if (transition) {
    const cut = cutNear(e);
    endTransitionDrag();
    if (cut) editor.setTransition(transition as TransitionType, cut.id);
    return;
  }
  const at = dropPreview.value;
  dropPreview.value = null;
  const snapped = at?.time ?? xToTime(e.clientX);
  const assetId = e.dataTransfer?.getData(ASSET_DRAG_TYPE);
  if (assetId) {
    editor.addAssetToTimeline(assetId, snapped, at?.trackId ?? undefined);
    return;
  }
  const files = e.dataTransfer?.files;
  if (files?.length) {
    let t = snapped;
    for (const a of await editor.importFiles(files)) {
      const id = editor.addAssetToTimeline(a.id, t, at?.trackId ?? undefined);
      if (id) t = editor.project.value.clips[id].start + editor.project.value.clips[id].duration;
    }
  }
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------
const renamingTrack = ref<Id | null>(null);
function toggleTrack(t: Track, key: 'hidden' | 'muted' | 'locked') {
  editor.apply(key === 'hidden' ? 'Toggle visibility' : key === 'muted' ? 'Toggle mute' : 'Toggle lock', (p) => cmd.updateTrack(p, t.id, { [key]: !t[key] }));
}
function renameTrack(t: Track, name: string) {
  renamingTrack.value = null;
  if (name.trim() && name !== t.name) editor.apply('Rename track', (p) => cmd.updateTrack(p, t.id, { name: name.trim() }));
}
function removeTrack(t: Track) {
  editor.apply('Delete track', (p) => cmd.removeTrack(p, t.id));
}
function addTrack(kind: 'visual' | 'audio') {
  editor.apply('Add track', (p) => cmd.addTrack(p, kind).project);
}

/** The playhead moves every frame while playing: it is positioned directly, so the timeline doesn't re-render. */
const playheadEl = ref<HTMLElement | null>(null);
watchEffect(() => {
  // On a whole device pixel, the same one the ruler draws its line and ticks on.
  const dpr = window.devicePixelRatio || 1;
  const x = Math.round((headerW.value + timeToPx(editor.time.value, zoom.value) - scrollLeft.value) * dpr) / dpr + scrollLeft.value;
  if (playheadEl.value) playheadEl.value.style.transform = `translateX(${x}px)`;
});
const totalLaneHeight = computed(() => tracks.value.reduce((s, t) => s + laneHeight(t), 0));
</script>

<template>
  <section class="timeline" :class="{ narrow }">
    <div class="toolbar">
      <button class="icon-btn" :title="`Split at playhead (${formatKey('s')})`" data-testid="split" @click="editor.splitAtPlayhead()"><Scissors :size="16" /></button>
      <button class="icon-btn" :disabled="!editor.selection.value.length && !editor.selectedGap.value" :title="`Delete (${formatKey('Delete')})`" @click="editor.deleteSelection()"><Trash2 :size="16" /></button>
      <button class="icon-btn" :class="{ active: editor.rippleMode.value }" :title="`Ripple mode: moving inserts and deleting closes the gap (${formatKey('r')})`" data-testid="ripple-mode" @click="editor.rippleMode.value = !editor.rippleMode.value"><ListStart :size="15" /></button>
      <button class="icon-btn" :title="`Add or remove a marker (${formatKey('m')})`" data-testid="add-marker" @click="editor.toggleMarker()"><Flag :size="15" /></button>
      <div class="sep" />
      <button class="icon-btn" :class="{ active: editor.snapping.value }" :title="`Snapping ${editor.snapping.value ? 'on' : 'off'} (N, hold Alt to invert)`" @click="editor.snapping.value = !editor.snapping.value">
        <Magnet :size="16" />
      </button>
      <div class="spacer" />
      <button class="icon-btn zoom-step" title="Zoom out (-)" aria-label="Zoom out" @click="zoomBy(1 / 1.4)"><ZoomOut :size="16" /></button>
      <input v-model.number="zoomSlider" class="zoom" type="range" min="0" max="1" step="0.001" aria-label="Timeline zoom" />
      <button class="icon-btn zoom-step" title="Zoom in (+)" aria-label="Zoom in" @click="zoomBy(1.4)"><ZoomIn :size="16" /></button>
      <button class="icon-btn" title="Fit timeline" @click="fit"><Maximize2 :size="15" /></button>
    </div>

    <div ref="scroller" class="scroller" :style="{ cursor: dragCursor }" @scroll="onScroll" @wheel="onWheel" @dragover="onDragOver" @dragleave="dragExited($event) && ((dropPreview = null), endTransitionDrag())" @drop="onDrop">
      <div class="grid" :style="{ width: contentWidth + headerW + 'px', gridTemplateColumns: `${headerW}px ${contentWidth}px` }">
        <!-- corner -->
        <div class="corner" :style="{ height: RULER_H + 'px' }" />
        <!-- ruler -->
        <TimeRuler class="ruler" :height="RULER_H" :zoom="zoom" :scroll-left="scrollLeft" :width="viewW" :content-width="contentWidth" />

        <!-- track headers -->
        <div class="headers">
          <div v-for="t in tracks" :key="t.id" class="th" :class="t.kind" :style="{ height: laneHeight(t) + 'px' }">
            <component :is="t.kind === 'audio' ? AudioLines : Film" :size="13" class="muted" />
            <input
              v-if="renamingTrack === t.id"
              class="input tname-input"
              :value="t.name"
              v-focus
              @blur="renameTrack(t, ($event.target as HTMLInputElement).value)"
              @keydown.enter="($event.target as HTMLInputElement).blur()"
            />
            <span v-else class="tname" title="Double-click to rename" @dblclick="renamingTrack = t.id">{{ t.name }}</span>
            <div class="tbtns">
              <button v-if="t.kind === 'visual'" class="icon-btn sm" :class="{ off: t.hidden }" :title="t.hidden ? 'Show track' : 'Hide track'" @click="toggleTrack(t, 'hidden')">
                <EyeOff v-if="t.hidden" :size="13" /><Eye v-else :size="13" />
              </button>
              <button class="icon-btn sm" :class="{ off: t.muted }" :title="t.muted ? 'Unmute' : 'Mute'" @click="toggleTrack(t, 'muted')">
                <VolumeX v-if="t.muted" :size="13" /><Volume2 v-else :size="13" />
              </button>
              <button class="icon-btn sm" :class="{ on: t.locked }" :title="t.locked ? 'Unlock' : 'Lock'" @click="toggleTrack(t, 'locked')">
                <Lock v-if="t.locked" :size="13" /><Unlock v-else :size="13" />
              </button>
              <button v-if="tracks.length > 1 && !t.locked" class="icon-btn sm del" title="Delete track" aria-label="Delete track" @click="removeTrack(t)"><Trash2 :size="13" /></button>
            </div>
          </div>
          <div class="add-tracks">
            <button class="btn ghost" @click="addTrack('visual')"><Plus :size="13" /> Track</button>
            <button class="btn ghost" @click="addTrack('audio')"><Plus :size="13" /> Audio</button>
          </div>
        </div>

        <!-- lanes -->
        <div class="lanes" @pointerdown="onLaneDown" @contextmenu.prevent="onLaneMenu">
          <div
            v-for="t in tracks"
            :key="t.id"
            class="lane"
            :class="[t.kind, { hidden: t.hidden, locked: t.locked, drop: dropPreview?.trackId === t.id, blocked: blockedTrack === t.id }]"
            :style="{ height: laneHeight(t) + 'px' }"
            :data-track-id="t.id"
          >
            <template v-if="silenceBands?.trackId === t.id">
              <div v-for="b in silenceBands.bands" :key="b.x" class="silence-band" data-testid="silence-band" :style="{ transform: `translateX(${b.x}px)`, width: b.w + 'px' }" />
            </template>
            <template v-for="cut in cuts.get(t.id)" :key="cut.clip.id">
              <div
                v-if="cut.band"
                class="transition-band"
                data-testid="transition-band"
                :style="{ transform: `translateX(${timeToPx(cut.band.start, zoom)}px)`, width: timeToPx(cut.band.end - cut.band.start, zoom) + 'px' }"
              />
              <button
                class="cut"
                :class="{ on: cut.band, drop: dropCut === cut.clip.id, shown: draggingTransition }"
                :style="{ transform: `translate(${timeToPx(cut.at, zoom) - 8}px, -50%)` }"
                :title="cut.band ? 'Edit transition' : 'Add transition'"
                data-testid="cut"
                @pointerdown.stop
                @click="onCutClick(cut.clip)"
              ><Blend :size="10" /></button>
            </template>
            <div
              v-if="editor.selectedGap.value?.trackId === t.id"
              class="gap"
              data-testid="gap"
              :style="{ transform: `translateX(${timeToPx(editor.selectedGap.value.start, zoom)}px)`, width: timeToPx(editor.selectedGap.value.end - editor.selectedGap.value.start, zoom) + 'px' }"
            >
              <button class="icon-btn sm" :title="`Delete gap (${formatKey('Delete')})`" data-testid="delete-gap" @pointerdown.stop @click="editor.deleteSelection()"><Trash2 :size="13" /></button>
            </div>
            <ClipView
              v-for="c in clipsByTrack.get(t.id)"
              :key="c.id"
              :clip="c"
              :asset="c.type === 'media' ? project.assets[c.assetId] : undefined"
              :preview="c.type === 'media' ? editor.previews.value[c.assetId] : undefined"
              :zoom="zoom"
              :selected="selection.has(c.id)"
              :height="laneHeight(t)"
              :view-left="viewRange.left"
              :view-right="viewRange.right"
              @body="onClipDown($event, c)"
              @trim="(ev, edge) => onTrim(ev, c, edge)"
              @menu="onClipMenu($event, c)"
            />
          </div>
          <div v-if="!Object.keys(project.clips).length" class="lane-empty">Drag media here</div>
          <div v-if="marquee" class="marquee" data-testid="marquee" :style="{ transform: `translate(${marquee.x}px, ${marquee.y}px)`, width: marquee.w + 'px', height: marquee.h + 'px' }" />
          <div v-if="snapLine != null" class="snap-line" :style="{ transform: `translateX(${timeToPx(snapLine, zoom)}px)`, height: totalLaneHeight + 'px' }" />
          <div v-if="dropGhost" class="drop-ghost" data-testid="drop-ghost" :style="{ transform: `translate(${dropGhost.x}px, ${dropGhost.top + 2}px)`, width: dropGhost.w + 'px', height: dropGhost.h + 'px' }" />
          <div v-if="dropPreview" class="drop-line" :style="{ transform: `translateX(${timeToPx(dropPreview.time, zoom)}px)`, height: totalLaneHeight + 'px' }" />
        </div>
        <!-- playhead line (the draggable head is drawn by the ruler) -->
        <div ref="playheadEl" class="playhead" data-testid="playhead" />
      </div>
    </div>
    <TimelineMenu v-if="menu" :x="menu.x" :y="menu.y" :clip="menu.clip && project.clips[menu.clip.id]" :gap="!!editor.selectedGap.value" @close="menu = null" />
  </section>
</template>

<style scoped>
.timeline {
  display: flex;
  flex-direction: column;
  background: var(--bg-1);
  min-height: 0;
  /* Dragging clips must not select their labels. */
  user-select: none;
  -webkit-user-select: none;
}
.tname-input {
  user-select: text;
  -webkit-user-select: text;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  height: 38px;
  padding: 0 8px;
  border-bottom: 1px solid var(--line);
  flex: none;
}
.sep {
  width: 1px;
  height: 18px;
  background: var(--line);
  margin: 0 6px;
}
.spacer {
  flex: 1;
}
.zoom {
  width: 140px;
}
.scroller {
  position: relative;
  flex: 1;
  overflow: auto;
  min-height: 0;
  overscroll-behavior: contain;
  /* Fingers scroll it; two of them zoom it (see onTouchStart) rather than zooming the page. */
  touch-action: pan-x pan-y;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}
.grid {
  position: relative;
  display: grid;
  grid-template-rows: auto 1fr;
  min-height: 100%;
}
.corner {
  position: sticky;
  left: 0;
  top: 0;
  z-index: 6;
  background: var(--bg-1);
  border-bottom: 1px solid var(--line);
  border-right: 1px solid var(--line);
}
.ruler {
  position: sticky;
  top: 0;
  z-index: 5;
}
.headers {
  position: sticky;
  left: 0;
  z-index: 4;
  background: var(--bg-1);
  border-right: 1px solid var(--line);
}
.th {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 4px 0 10px;
  border-bottom: 1px solid var(--line);
}
.tname {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-1);
  cursor: default;
}
.tname-input {
  flex: 1;
  height: 22px;
}
.tbtns {
  display: flex;
}
.tbtns .icon-btn {
  width: 22px;
  height: 22px;
}
.tbtns .off {
  color: var(--warn);
}
.tbtns .on {
  color: var(--accent);
}
.tbtns .del {
  display: none;
}
.th:hover .del {
  display: grid;
}
.add-tracks {
  display: flex;
  gap: 4px;
  padding: 6px;
}
.add-tracks .btn {
  height: 24px;
  padding: 0 8px;
  font-size: 12px;
  color: var(--text-2);
}
.lanes {
  position: relative;
}
.lane {
  position: relative;
  border-bottom: 1px solid var(--line);
  background: var(--bg-0);
}
.lane.audio {
  background: #0d100f;
}
.lane.hidden :deep(.clip) {
  opacity: 0.4;
}
.lane.locked {
  background-image: repeating-linear-gradient(135deg, transparent, transparent 8px, rgba(255, 255, 255, 0.025) 8px, rgba(255, 255, 255, 0.025) 16px);
}
.lane.locked :deep(.clip) {
  cursor: not-allowed;
}
.lane.drop {
  background: var(--accent-soft);
}
.lane.blocked {
  background: rgba(240, 82, 82, 0.12);
}
.narrow .th {
  padding: 0 2px;
}
.narrow .tname,
.narrow .tname-input,
.narrow .th > svg {
  display: none;
}
.narrow .add-tracks {
  flex-direction: column;
  padding: 2px;
}
.narrow .add-tracks .btn {
  padding: 0 2px;
  font-size: 10px;
}
.narrow .zoom {
  width: 70px;
}
/* Pinching zooms a narrow timeline; the slider stays for a finer touch. */
.narrow .zoom-step {
  display: none;
}
@media (pointer: coarse) {
  .cut {
    display: grid;
    width: 24px;
    height: 24px;
    margin-left: -4px;
  }
}
.silence-band {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 0;
  z-index: 3;
  border-radius: 3px;
  background: rgba(240, 82, 82, 0.45);
  border: 1px solid #f05252;
  pointer-events: none;
}
.transition-band {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 0;
  z-index: 3;
  border-radius: 4px;
  border: 1px solid rgba(255, 255, 255, 0.7);
  background: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.28), rgba(255, 255, 255, 0.28) 4px, rgba(255, 255, 255, 0.1) 4px, rgba(255, 255, 255, 0.1) 8px);
  pointer-events: none;
}
.cut {
  position: absolute;
  top: 50%;
  left: 0;
  z-index: 4;
  display: none;
  place-items: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 1px solid var(--line-strong);
  border-radius: 50%;
  background: var(--bg-1);
  color: var(--text-1);
}
.lane:hover .cut,
.cut.on,
.cut.shown {
  display: grid;
}
.cut.drop {
  transform-origin: center;
  background: var(--accent);
  border-color: white;
  color: white;
  box-shadow: 0 0 0 3px var(--accent-soft);
}
.marquee {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 5;
  border: 1px solid var(--accent);
  background: var(--accent-soft);
  pointer-events: none;
}
.cut:hover {
  background: var(--accent);
  color: white;
}
.cut.on {
  color: var(--accent);
}
.cut.on:hover {
  color: white;
}
.gap {
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 6px;
  border: 1px solid var(--accent);
  background: var(--accent-soft);
}
.drop-ghost {
  position: absolute;
  top: 0;
  left: 0;
  border-radius: 6px;
  border: 1px dashed var(--accent);
  background: var(--accent-soft);
  pointer-events: none;
  z-index: 2;
}
.lane-empty {
  position: absolute;
  left: 16px;
  top: 18px;
  color: var(--text-2);
  pointer-events: none;
}
.snap-line,
.drop-line {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  background: #ff4fd8;
  pointer-events: none;
  z-index: 3;
}
.drop-line {
  background: var(--accent);
  width: 2px;
}
.playhead {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 100%;
  background: #ff5a5a;
  pointer-events: none;
  z-index: 3;
  will-change: transform;
}
</style>
