/**
 * Keyboard shortcuts. Register new ones with `registerShortcut` — they automatically show up
 * in the shortcuts dialog ("?").
 *
 * Key syntax: modifiers joined with "+", then the key: "mod+z", "shift+ArrowLeft", "Space", "s".
 * "mod" means Cmd on macOS and Ctrl elsewhere.
 */
import type { Editor } from './Editor';

export interface Shortcut {
  id: string;
  keys: string[];
  description: string;
  group: 'Playback' | 'Editing' | 'Timeline' | 'General';
  run: (editor: Editor, e: KeyboardEvent) => void;
  /** Also fire while a text field has focus (default false). */
  allowInInputs?: boolean;
  /** Keep firing while the key is held (default false: one action per press). */
  repeatable?: boolean;
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const shortcuts: Shortcut[] = [];

export function registerShortcut(s: Shortcut) {
  const i = shortcuts.findIndex((x) => x.id === s.id);
  if (i >= 0) shortcuts[i] = s;
  else shortcuts.push(s);
}

export function listShortcuts(): readonly Shortcut[] {
  return shortcuts;
}

/** Normalise a KeyboardEvent to our key syntax, e.g. "mod+shift+z". */
export function eventToKey(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (isMac ? e.metaKey : e.ctrlKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  let key = e.key === ' ' ? 'Space' : e.key;
  if (key.length === 1) key = key.toLowerCase();
  parts.push(key);
  return parts.join('+');
}

export function formatKey(key: string): string {
  return key
    .split('+')
    .map((p) => {
      if (p === 'mod') return isMac ? '⌘' : 'Ctrl';
      if (p === 'shift') return isMac ? '⇧' : 'Shift';
      if (p === 'alt') return isMac ? '⌥' : 'Alt';
      if (p === 'ArrowLeft') return '←';
      if (p === 'ArrowRight') return '→';
      if (p === 'ArrowUp') return '↑';
      if (p === 'ArrowDown') return '↓';
      if (p === 'Backspace') return '⌫';
      if (p === 'Delete') return 'Del';
      return p.length === 1 ? p.toUpperCase() : p;
    })
    .join(isMac ? '' : '+');
}

/**
 * The element last pressed with a mouse, pen or finger, until Tab moves on. (`:focus-visible` can't tell: a key
 * press makes the focused element match it.)
 */
let pressed: EventTarget | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => (pressed = e.target), true);
  document.addEventListener('keydown', (e) => e.key === 'Tab' && (pressed = null), true);
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.isContentEditable) return true;
  if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  if (t.tagName === 'INPUT') {
    const type = (t as HTMLInputElement).type;
    // A slider reached by keyboard keeps the arrow keys, so it can be set without a mouse. One left focused
    // by a mouse drag doesn't, and Home and End always go to the ends of the project.
    if (type === 'range') return /^Arrow(Left|Right|Up|Down)$/.test(e.key) && t !== pressed;
    return !['checkbox', 'radio', 'button', 'color'].includes(type);
  }
  return false;
}

/** Find and run the shortcut for an event. Returns true when handled. */
export function handleShortcut(editor: Editor, e: KeyboardEvent): boolean {
  const key = eventToKey(e);
  const typing = isTyping(e);
  for (const s of shortcuts) {
    if (!s.keys.includes(key)) continue;
    if (typing && !s.allowInInputs) return false;
    e.preventDefault();
    if (e.repeat && !s.repeatable) return true;
    s.run(editor, e);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Built-in shortcuts
// ---------------------------------------------------------------------------

registerShortcut({ id: 'play', keys: ['Space', 'k'], description: 'Play / pause', group: 'Playback', run: (ed) => ed.togglePlay() });
registerShortcut({ id: 'frame-back', repeatable: true, keys: ['ArrowLeft'], description: 'Previous frame', group: 'Playback', run: (ed) => ed.stepFrames(-1) });
registerShortcut({ id: 'frame-fwd', repeatable: true, keys: ['ArrowRight'], description: 'Next frame', group: 'Playback', run: (ed) => ed.stepFrames(1) });
registerShortcut({ id: 'sec-back', repeatable: true, keys: ['shift+ArrowLeft', 'j'], description: 'Back 1 second', group: 'Playback', run: (ed) => ed.seek(ed.time.value - 1000) });
registerShortcut({ id: 'sec-fwd', repeatable: true, keys: ['shift+ArrowRight', 'l'], description: 'Forward 1 second', group: 'Playback', run: (ed) => ed.seek(ed.time.value + 1000) });
registerShortcut({ id: 'edge-prev', repeatable: true, keys: ['ArrowUp'], description: 'Previous cut', group: 'Playback', run: (ed) => ed.jumpToEdge(-1) });
registerShortcut({ id: 'edge-next', repeatable: true, keys: ['ArrowDown'], description: 'Next cut', group: 'Playback', run: (ed) => ed.jumpToEdge(1) });
registerShortcut({ id: 'home', keys: ['Home'], description: 'Go to start', group: 'Playback', run: (ed) => ed.seek(0) });
registerShortcut({ id: 'end', keys: ['End'], description: 'Go to end', group: 'Playback', run: (ed) => ed.seek(ed.duration) });

registerShortcut({ id: 'undo', repeatable: true, keys: ['mod+z'], description: 'Undo', group: 'Editing', run: (ed) => ed.undo() });
registerShortcut({ id: 'redo', repeatable: true, keys: ['mod+shift+z', 'mod+y'], description: 'Redo', group: 'Editing', run: (ed) => ed.redo() });
registerShortcut({ id: 'delete', keys: ['Delete', 'Backspace'], description: 'Delete selection or gap', group: 'Editing', run: (ed) => ed.deleteSelection() });
registerShortcut({ id: 'ripple-delete', keys: ['shift+Delete', 'shift+Backspace'], description: 'Ripple delete (close gap)', group: 'Editing', run: (ed) => ed.deleteSelection(true) });
registerShortcut({ id: 'duplicate', keys: ['mod+d'], description: 'Duplicate', group: 'Editing', run: (ed) => ed.duplicateSelection() });
registerShortcut({ id: 'copy', keys: ['mod+c'], description: 'Copy', group: 'Editing', run: (ed) => ed.copySelection() });
registerShortcut({ id: 'cut', keys: ['mod+x'], description: 'Cut', group: 'Editing', run: (ed) => ed.cutSelection() });
registerShortcut({ id: 'paste', keys: ['mod+v'], description: 'Paste at playhead', group: 'Editing', run: (ed) => ed.paste() });
registerShortcut({ id: 'select-all', keys: ['mod+a'], description: 'Select all clips', group: 'Editing', run: (ed) => ed.selectAll() });
registerShortcut({ id: 'deselect', keys: ['Escape'], description: 'Deselect', group: 'Editing', run: (ed) => ed.select([]) });
registerShortcut({ id: 'text', keys: ['t'], description: 'Add text at playhead', group: 'Editing', run: (ed) => ed.addText() });
registerShortcut({ id: 'keyframe', keys: ['shift+k'], description: 'Keyframe position, size, scale, rotation and opacity', group: 'Editing', run: (ed) => ed.keyframeSelection() });

registerShortcut({ id: 'nudge-left', repeatable: true, keys: ['alt+ArrowLeft', 'alt+shift+ArrowLeft'], description: 'Nudge selection left (Shift = 10px)', group: 'Editing', run: (ed, e) => ed.nudgeSelection(e.shiftKey ? -10 : -1, 0) });
registerShortcut({ id: 'nudge-right', repeatable: true, keys: ['alt+ArrowRight', 'alt+shift+ArrowRight'], description: 'Nudge selection right (Shift = 10px)', group: 'Editing', run: (ed, e) => ed.nudgeSelection(e.shiftKey ? 10 : 1, 0) });
registerShortcut({ id: 'nudge-up', repeatable: true, keys: ['alt+ArrowUp', 'alt+shift+ArrowUp'], description: 'Nudge selection up (Shift = 10px)', group: 'Editing', run: (ed, e) => ed.nudgeSelection(0, e.shiftKey ? -10 : -1) });
registerShortcut({ id: 'nudge-down', repeatable: true, keys: ['alt+ArrowDown', 'alt+shift+ArrowDown'], description: 'Nudge selection down (Shift = 10px)', group: 'Editing', run: (ed, e) => ed.nudgeSelection(0, e.shiftKey ? 10 : 1) });

registerShortcut({ id: 'loop', keys: ['shift+l'], description: 'Toggle loop', group: 'Playback', run: (ed) => (ed.looping.value = !ed.looping.value) });
registerShortcut({ id: 'marker', keys: ['m'], description: 'Add or remove a marker', group: 'Timeline', run: (ed) => ed.toggleMarker() });
registerShortcut({ id: 'ripple', keys: ['r'], description: 'Toggle ripple mode', group: 'Timeline', run: (ed) => {
  ed.rippleMode.value = !ed.rippleMode.value;
  ed.toast(`Ripple mode ${ed.rippleMode.value ? 'on' : 'off'}`);
} });
registerShortcut({ id: 'split', keys: ['s', 'mod+b'], description: 'Split at playhead', group: 'Timeline', run: (ed) => ed.splitAtPlayhead() });
registerShortcut({ id: 'split-all', keys: ['shift+s'], description: 'Split all tracks at playhead', group: 'Timeline', run: (ed) => ed.splitAllAtPlayhead() });
registerShortcut({ id: 'select-forward', keys: ['shift+a'], description: 'Select clips from the playhead on', group: 'Timeline', run: (ed) => ed.selectFromPlayhead() });
// Shift+comma is "<" on most keyboards, so both spellings are listed.
registerShortcut({ id: 'move-earlier', repeatable: true, keys: [',', 'shift+<', 'shift+,'], description: 'Move selection 1 frame earlier (Shift = 10)', group: 'Timeline', run: (ed, e) => ed.nudgeInTime(e.shiftKey ? -10 : -1) });
registerShortcut({ id: 'move-later', repeatable: true, keys: ['.', 'shift+>', 'shift+.'], description: 'Move selection 1 frame later (Shift = 10)', group: 'Timeline', run: (ed, e) => ed.nudgeInTime(e.shiftKey ? 10 : 1) });
registerShortcut({ id: 'zoom-in', repeatable: true, keys: ['=', '+', 'mod+='], description: 'Zoom in', group: 'Timeline', run: (ed) => ed.zoomBy(1.25) });
registerShortcut({ id: 'zoom-out', repeatable: true, keys: ['-', 'mod+-'], description: 'Zoom out', group: 'Timeline', run: (ed) => ed.zoomBy(1 / 1.25) });
registerShortcut({ id: 'snap', keys: ['n'], description: 'Toggle snapping', group: 'Timeline', run: (ed) => {
  ed.snapping.value = !ed.snapping.value;
  ed.toast(`Snapping ${ed.snapping.value ? 'on' : 'off'}`);
} });

registerShortcut({ id: 'save', keys: ['mod+s'], description: 'Save now', group: 'General', allowInInputs: true, run: (ed) => {
  void ed.save().then(() => ed.toast('Saved'));
} });
