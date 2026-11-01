/**
 * Shared pointer-drag plumbing for the timeline and viewer.
 *
 * The pointer is captured on `captureEl`, which must outlive the drag: the element that was pressed
 * can be destroyed mid-drag (a clip changing tracks re-mounts), and that would end its capture.
 * While dragging, Escape cancels and every other shortcut is held back.
 */
export interface PointerDragHandlers {
  /** Px the pointer must travel before the drag starts (default 3). */
  threshold?: number;
  onStart?: () => void;
  onMove: (ev: PointerEvent) => void;
  /** Released without passing the threshold. */
  onClick?: () => void;
  /** The drag started and is now over. */
  onFinish?: (cancelled: boolean) => void;
}

export function pointerDrag(e: PointerEvent, captureEl: Element, h: PointerDragHandlers) {
  const threshold = h.threshold ?? 3;
  captureEl.setPointerCapture(e.pointerId);
  const sx = e.clientX;
  const sy = e.clientY;
  let started = false;
  const start = () => {
    started = true;
    h.onStart?.();
  };
  const cleanup = () => {
    captureEl.removeEventListener('pointermove', move as EventListener);
    captureEl.removeEventListener('pointerup', up as EventListener);
    captureEl.removeEventListener('pointercancel', up as EventListener);
    window.removeEventListener('keydown', key, true);
    if (captureEl.hasPointerCapture(e.pointerId)) captureEl.releasePointerCapture(e.pointerId);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!started) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < threshold) return;
      start();
    }
    h.onMove(ev);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    cleanup();
    if (started) h.onFinish?.(ev.type === 'pointercancel');
    else if (ev.type === 'pointerup') h.onClick?.();
  };
  const key = (ev: KeyboardEvent) => {
    if (!started) return;
    ev.stopPropagation();
    ev.preventDefault();
    if (ev.key === 'Escape') {
      cleanup();
      h.onFinish?.(true);
    }
  };
  captureEl.addEventListener('pointermove', move as EventListener);
  captureEl.addEventListener('pointerup', up as EventListener);
  captureEl.addEventListener('pointercancel', up as EventListener);
  window.addEventListener('keydown', key, true);
  if (threshold === 0) start();
}

/** True when a dragleave really left `e.currentTarget` (rather than moving onto one of its children). */
export function dragExited(e: DragEvent): boolean {
  return !(e.currentTarget as Element).contains(e.relatedTarget as Node | null);
}
