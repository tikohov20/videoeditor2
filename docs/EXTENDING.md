# Extending the editor

The editor is built around a few **registries** and **pure functions**, so most features are added
by registering something rather than editing existing code. Read [ARCHITECTURE.md](ARCHITECTURE.md)
first for the big picture.

| Extension point | Where | API |
| --- | --- | --- |
| Draw a clip type | `engine/render/renderer.ts` | `registerClipRenderer(type, fn)` |
| Inspector controls | `ui/editor/inspector/registry.ts` | `registerInspectorSection({...})` |
| Keyboard shortcuts | `editor/shortcuts.ts` | `registerShortcut({...})` |
| Document edits | `core/commands.ts` | pure `(project, …) => project` functions |
| File types | `engine/media/importer.ts`, `engine/media/sources.ts` | `detectKind`, `probeFile`, a `VisualSource` |
| Document format changes | `core/migrate.ts` | `MIGRATIONS[n]` |
| Storage format changes | `storage/db.ts` | `DB_VERSION` + upgrade block |

Ground rules:

- Keep `core/` pure: no DOM, no Vue, no `Date.now()` in commands (pass values in), and return the
  **same object** when nothing changed.
- Don't put runtime objects (Blobs, bitmaps, decoders) into the project document.
- Every document change goes through `editor.apply(label, fn)` so it's undoable and autosaved. Use
  `editor.begin()` / `commit()` around drags so they become one undo step.
- Add tests: unit tests for anything in `core/`, an e2e test for new user-visible flows.

---

## Recipe 1: a new clip type (example: shapes)

Goal: rectangles and ellipses with a fill color and corner radius.

The built-in `shape` clip was added this way, so it is a real example to follow. The snippets below are simplified; the full versions are in `core/project.ts`, `engine/render/shapes.ts` and `ui/editor/inspector/ShapeSection.vue`.

**1. Document type** (`src/core/types.ts`)

```ts
export interface ShapeClip extends VisualClipBase {
  type: 'shape';
  shape: 'rect' | 'ellipse';
  fill: string;
  radius: number;
}

export type Clip = MediaClip | TextClip | SolidClip | ShapeClip;
```

Because it extends `VisualClipBase` (transform + keyframes), moving, trimming, splitting,
duplicating, keyframing, snapping and hit-testing all work without further changes.

**2. Factory** (`src/core/project.ts`)

```ts
export function createShapeClip(project: Project, trackId: Id, start: TimeMs, shape: ShapeClip['shape'] = 'rect'): ShapeClip {
  const { width, height } = project.settings;
  return {
    id: createId('c_'), type: 'shape', trackId, name: shape === 'rect' ? 'Rectangle' : 'Ellipse',
    start, duration: DEFAULT_IMAGE_DURATION, shape, fill: '#4f8cff', radius: 0,
    transform: { x: width / 2, y: height / 2, width: 400, height: 400, scale: 1, rotation: 0, opacity: 1 },
    keyframes: {},
  };
}
```

**3. Renderer** (e.g. new file `src/engine/render/shapes.ts`, imported once from `renderer.ts` or `main.ts`)

```ts
import { registerClipRenderer } from './renderer';
import type { ShapeClip } from '../../core/types';

registerClipRenderer<ShapeClip>('shape', ({ ctx, node, w, h }) => {
  const c = node.clip;
  ctx.fillStyle = c.fill;
  ctx.beginPath();
  if (c.shape === 'ellipse') ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  else ctx.roundRect(-w / 2, -h / 2, w, h, c.radius);
  ctx.fill();
});
```

The context is already translated to the clip center, rotated and has opacity applied. Draw a
`w × h` box centered on `(0, 0)`. This one function is used by the preview, the project thumbnail
and the exporter.

**4. Inspector section** (`src/ui/editor/inspector/ShapeSection.vue`, registered in `MiscSections.ts`)

```ts
registerInspectorSection({ id: 'shape', title: 'Shape', types: ['shape'], component: ShapeSection, order: 10 });
```

The component receives `clip` as a prop and changes it with
`editor.updateClip(clip.id, { fill }, 'Shape color')`. The Transform section (with keyframes)
already applies to every clip type that has a transform (`types: ['*']`).

**5. Add-button** (e.g. in the Elements tab of `src/ui/editor/MediaPanel.vue`)

```ts
editor.apply('Add shape', (p) => cmd.insertClip(p, createShapeClip(p, p.tracks[0].id, editor.time.value)), [newId]);
```

The third argument selects the new clip after insertion. See `Editor.addSolid()` for the full pattern.

**6. Timeline color** (`src/ui/editor/timeline/ClipView.vue`): clips get the CSS class of their
type, so add `.clip.shape { background: … }`.

**7. Tests**: add a renderer-agnostic test in `test/core/` (e.g. split a shape clip keeps its
fields) and extend `e2e/editor.spec.ts` if there is new UI.

---

## Recipe 2: an inspector section for an existing type

```ts
// src/ui/editor/inspector/MiscSections.ts
registerInspectorSection({
  id: 'video-info',
  title: 'Source',
  types: ['media'],
  when: (clip, project) => project.assets[clip.assetId]?.kind === 'video',
  component: VideoInfoSection,
  tab: 'main', // 'main' (named after the clip's kind), 'animate', 'effects', 'audio' or 'speed'; may be a function of (clip, project)
  order: 40, // lower = higher up within its tab
});
```

The component wraps its controls in `<InspectorPanel id="video-info" title="Source">`, which gives it the
foldable title row; put a reset button or a group `<KeyframeButton :group="[...]">` in its `#actions` slot.
Registering with an existing `id` replaces that section (useful to customise built-ins).

---

## Recipe 3: a keyboard shortcut

```ts
// src/editor/shortcuts.ts (or any module imported at startup)
registerShortcut({
  id: 'add-marker',
  keys: ['m'],                        // modifiers: 'mod' (Cmd/Ctrl), 'shift', 'alt' — e.g. 'mod+shift+m'
  description: 'Add marker',
  group: 'Timeline',
  run: (editor) => editor.toast('Marker added'),
});
```

It appears automatically in the shortcuts dialog (`?`). Shortcuts are ignored while typing in a
text field unless `allowInInputs: true`.

---

## Recipe 4: a new animatable property (example: blur)

1. `core/types.ts`: add `'blur'` to `AnimatableProp` and `ANIMATABLE_PROPS`, and `blur: number` to `Transform`.
2. Factories in `core/project.ts`: default `blur: 0`.
3. `core/migrate.ts`: bump `SCHEMA_VERSION` and add a migration that sets `transform.blur = 0`
   on existing clips (see Recipe 7).
4. `engine/render/renderer.ts`: in `renderScene`, set `ctx.filter = t.blur ? \`blur(${t.blur * scale}px)\` : 'none'`
   before calling the clip renderer, and reset it afterwards.
5. `ui/editor/inspector/TransformSection.vue`: add a row `{ prop: 'blur', label: 'Blur', step: 0.5, suffix: 'px', min: 0 }`.
   The keyframe button comes for free.
6. Tests: interpolation is generic; add a command test that `setTransform({ blur })` auto-keys.

---

## Recipe 5: a new file type

- If the browser and mediabunny can already decode it, add the extension to `EXT_KIND` in
  `engine/media/importer.ts` and to `ACCEPTED_FILE_TYPES`. Done.
- Otherwise implement `VisualSource` (`engine/media/sources.ts`): `frameAt(time)` must be
  synchronous and return the best available frame; `seek(time)` decodes the exact one. Then add a
  branch in `probeFile` (metadata + thumbnail), in `MediaManager.entryFor` (preview) and in
  `exportProject`'s `sourceFor` (export). If it needs a new `AssetKind`, also update
  `assetFitsTrack` in `core/project.ts`.

---

## Recipe 6: export options

`exportProject(project, getBlob, options)` is UI-independent. To add, say, a GIF export or an
"export selection range" option:

- Range: pass `from` / `to` (ms). The function already supports it; only the dialog needs inputs.
- Another container/codec: mediabunny supports MP4, MOV, WebM, MKV, MP3, WAV, Ogg… Add an option
  that selects `new MovOutputFormat()` etc. where `output` is created.
- Heavy self-contained work belongs in a worker: add a task to `engine/media/mediaTasks.ts`. Workers
  have `OffscreenCanvas` and WebCodecs, but not `AudioBuffer` or `OfflineAudioContext`.

---

## Recipe 7: changing the document schema

1. Bump `SCHEMA_VERSION` in `core/types.ts`.
2. Add a migration in `core/migrate.ts`:

```ts
export const MIGRATIONS: Record<number, Migration> = {
  1: (doc) => ({
    ...doc,
    schemaVersion: 2,
    clips: Object.fromEntries(Object.entries(doc.clips as object).map(([id, c]: [string, any]) =>
      [id, 'transform' in c ? { ...c, transform: { blur: 0, ...c.transform } } : c])),
  }),
};
```

3. Add a test in `test/core/` that loads a v1 document and checks the upgrade.

Projects saved by a newer version are refused with a clear error rather than corrupted.

## Recipe 8: changing IndexedDB stores

Bump `DB_VERSION` in `storage/db.ts` and add an `if (oldVersion < N)` block in
`onupgradeneeded`. Keep upgrades additive. Derived data (thumbnails, filmstrips, peaks) can always
be dropped because the editor regenerates missing previews.
