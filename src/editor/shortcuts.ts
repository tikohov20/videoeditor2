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

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  if (t.isContentEditable) return true;
  if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  if (t.tagName === 'INPUT') {
    const type = (t as HTMLInputElement).type;
    return !['checkbox', 'radio', 'range', 'button', 'color'].includes(type);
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
    s.run(editor, e);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Built-in shortcuts
// ---------------------------------------------------------------------------

registerShortcut({ id: 'play', keys: ['Space', 'k'], description: 'Play / pause', group: 'Playback', run: (ed) => ed.togglePlay() });
registerShortcut({ id: 'frame-back', keys: ['ArrowLeft'], description: 'Previous frame', group: 'Playback', run: (ed) => ed.stepFrames(-1) });
registerShortcut({ id: 'frame-fwd', keys: ['ArrowRight'], description: 'Next frame', group: 'Playback', run: (ed) => ed.stepFrames(1) });
registerShortcut({ id: 'sec-back', keys: ['shift+ArrowLeft', 'j'], description: 'Back 1 second', group: 'Playback', run: (ed) => ed.seek(ed.time.value - 1000) });
registerShortcut({ id: 'sec-fwd', keys: ['shift+ArrowRight', 'l'], description: 'Forward 1 second', group: 'Playback', run: (ed) => ed.seek(ed.time.value + 1000) });
registerShortcut({ id: 'edge-prev', keys: ['ArrowUp'], description: 'Previous cut', group: 'Playback', run: (ed) => ed.jumpToEdge(-1) });
registerShortcut({ id: 'edge-next', keys: ['ArrowDown'], description: 'Next cut', group: 'Playback', run: (ed) => ed.jumpToEdge(1) });
registerShortcut({ id: 'home', keys: ['Home'], description: 'Go to start', group: 'Playback', run: (ed) => ed.seek(0) });
registerShortcut({ id: 'end', keys: ['End'], description: 'Go to end', group: 'Playback', run: (ed) => ed.seek(ed.duration) });

registerShortcut({ id: 'undo', keys: ['mod+z'], description: 'Undo', group: 'Editing', run: (ed) => ed.undo() });
registerShortcut({ id: 'redo', keys: ['mod+shift+z', 'mod+y'], description: 'Redo', group: 'Editing', run: (ed) => ed.redo() });
registerShortcut({ id: 'delete', keys: ['Delete', 'Backspace'], description: 'Delete selection', group: 'Editing', run: (ed) => ed.deleteSelection() });
registerShortcut({ id: 'ripple-delete', keys: ['shift+Delete', 'shift+Backspace'], description: 'Ripple delete (close gap)', group: 'Editing', run: (ed) => ed.deleteSelection(true) });
registerShortcut({ id: 'duplicate', keys: ['mod+d'], description: 'Duplicate', group: 'Editing', run: (ed) => ed.duplicateSelection() });
registerShortcut({ id: 'copy', keys: ['mod+c'], description: 'Copy', group: 'Editing', run: (ed) => ed.copySelection() });
registerShortcut({ id: 'cut', keys: ['mod+x'], description: 'Cut', group: 'Editing', run: (ed) => ed.cutSelection() });
registerShortcut({ id: 'paste', keys: ['mod+v'], description: 'Paste at playhead', group: 'Editing', run: (ed) => ed.paste() });
registerShortcut({ id: 'select-all', keys: ['mod+a'], description: 'Select all clips', group: 'Editing', run: (ed) => ed.selectAll() });
registerShortcut({ id: 'deselect', keys: ['Escape'], description: 'Deselect', group: 'Editing', run: (ed) => ed.select([]) });
registerShortcut({ id: 'text', keys: ['t'], description: 'Add text at playhead', group: 'Editing', run: (ed) => ed.addText() });

registerShortcut({ id: 'split', keys: ['s', 'mod+b'], description: 'Split at playhead', group: 'Timeline', run: (ed) => ed.splitAtPlayhead() });
registerShortcut({ id: 'zoom-in', keys: ['=', '+', 'mod+='], description: 'Zoom in', group: 'Timeline', run: (ed) => ed.setZoom(ed.zoom.value * 1.25) });
registerShortcut({ id: 'zoom-out', keys: ['-', 'mod+-'], description: 'Zoom out', group: 'Timeline', run: (ed) => ed.setZoom(ed.zoom.value / 1.25) });
registerShortcut({ id: 'snap', keys: ['n'], description: 'Toggle snapping', group: 'Timeline', run: (ed) => {
  ed.snapping.value = !ed.snapping.value;
  ed.toast(`Snapping ${ed.snapping.value ? 'on' : 'off'}`);
} });

registerShortcut({ id: 'save', keys: ['mod+s'], description: 'Save now', group: 'General', allowInInputs: true, run: (ed) => {
  void ed.save().then(() => ed.toast('Saved'));
} });
