# Architecture

The editor is split into layers with one-way dependencies:

```text
        ui/  (Vue components)
         │  reads Editor state, calls Editor methods
         ▼
      editor/  Editor controller ── shortcuts registry
         │  applies core commands, owns runtime services
         ├──────────────┬────────────────┐
         ▼              ▼                ▼
      core/          engine/          storage/
  pure document   media, renderer,   IndexedDB
  logic (no DOM)  audio, exporter    repository
                        │
                        └─ uses core/ (scene, keyframes)
```

- `core/` never imports from other layers and never touches the DOM. Everything there is a pure
  function over plain data and is unit-tested.
- `engine/` and `storage/` depend on `core/` and on browser APIs, never on Vue.
- `editor/` glues them together. It uses Vue's `shallowRef` for state so UI can subscribe, but has
  no component code.
- `ui/` only renders state and calls `Editor` methods.

## 1. The project document (`core/types.ts`)

A project is a single JSON-serialisable object:

```ts
Project {
  id, name, createdAt, updatedAt, schemaVersion,
  settings: { width, height, fps, background },
  assets:  Record<assetId, Asset>,     // imported files (metadata only)
  tracks:  Track[],                    // index 0 = top track (drawn last)
  clips:   Record<clipId, Clip>,       // each clip has trackId, start, duration
}
```

Key decisions:

- **Milliseconds everywhere.** Time is converted to pixels only at the UI boundary
  (`timeToPx` / `pxToTime` in `core/timeline.ts`).
- **Normalised clips** (`Record<id, Clip>` + `trackId`) give O(1) lookups and cheap immutable updates.
- **Center-anchored transforms.** `x, y` is the clip center in project pixels; `width/height` is
  the unscaled box; `scale` is a single animatable multiplier, so aspect ratio is preserved by
  default. Rotation is in degrees around the center.
- **Per-property keyframes** (`keyframes.x`, `keyframes.opacity`, …), each a sorted array of
  `{ time (relative to clip start), value, easing }`. This matches how After Effects / Premiere
  present animation, and makes split/trim math simple.
- **No runtime objects in the document.** Blobs, decoders, bitmaps and object URLs live in the
  engine and are looked up by id. That keeps undo snapshots tiny and saving trivial.

### Invariants (enforced by `core/commands.ts`)

1. Clips on the same track never overlap.
2. `duration >= MIN_CLIP_DURATION` (100 ms).
3. A media clip never extends beyond its source (video/audio). Images and GIFs can be any length.
4. Keyframe arrays are sorted by time.
5. A project always has at least one track.
6. Visual clips go on `visual` tracks, audio-only assets on `audio` tracks.

## 2. Changing the document (`core/commands.ts`, `editor/Editor.ts`)

Every edit is a pure function `(project, …args) => project` with structural sharing. If nothing
changes it returns the **same reference**, so callers can cheaply detect no-ops.

UI code calls `Editor` methods, which use `editor.apply(label, fn)`:

```text
UI event → editor.apply('Move clip', p => moveClip(p, id, t))
             ├─ history.push(previous project)      (unless inside a transaction)
             ├─ project.value = next                 (shallowRef → Vue re-renders what depends on it)
             ├─ media.retain(...)                    (dispose decoders of deleted clips)
             └─ scheduleSave()                       (debounced autosave, 600 ms)
```

**Transactions** turn continuous gestures into one undo step:

```ts
editor.begin('Move');          // on pointerdown
editor.setTransform(id, {...}); // on every pointermove (no history entries)
editor.commit();               // on pointerup → one undo step; editor.cancel() reverts
```

Because documents are immutable, undo/redo (`core/history.ts`) just stores previous document
references. There is no deep cloning and no runtime media in history.

## 3. Rendering (`core/scene.ts`, `engine/render/renderer.ts`)

```text
buildScene(project, time) ──► SceneNode[] (paint order, keyframes applied)   [pure]
renderScene(ctx, settings, nodes, frameFor, { scale })                       [draws]
```

- `buildScene` picks clips active at `time` on visible tracks (bottom track first), resolves
  keyframes (`resolveTransform`) and computes the **source time** for each media clip
  (`sourceStart + time - start`, looping for GIFs).
- `renderScene` sets one transform per clip (translate to center, rotate, scale) and delegates to a
  **clip renderer** registered per clip type (`registerClipRenderer`). The preview and the exporter
  call exactly the same function, so the export matches the preview.

### Preview loop (`ui/editor/viewer/Viewer.vue`)

- Rendering is **on demand**: changes to the project, playhead, media state or viewport schedule a
  single `requestAnimationFrame` draw. Nothing is drawn while idle.
- While paused, the viewer draws immediately with the best available frames, then asks the media
  manager to decode the exact frames (`media.prepare`) and redraws when ready. Scrubbing therefore
  never blocks.
- While playing, the editor's playback loop calls `renderNow()` once per animation frame.
- The canvas backing store is `projectSize × viewScale × devicePixelRatio`, so the preview is
  crisp without rendering more pixels than are visible.

## 4. Media (`engine/media/`)

| Kind | Source | Strategy |
| --- | --- | --- |
| Image | `ImageSource` | `createImageBitmap`, shared per asset, capped at 4096 px |
| GIF | `GifSource` | `omggif` decodes all frames once (with correct disposal) into `ImageBitmap`s |
| Video | `VideoSource` | mediabunny `CanvasSink` (WebCodecs). **One per clip**, so two clips of the same file can show different frames |
| Audio | `AudioPreview` | mediabunny `AudioBufferSink`, scheduled on an `AudioContext` |

`VideoSource` has two modes:

- **Seek mode** (paused/scrubbing): `seek(t)` with request coalescing. If several seeks arrive
  while one is decoding, only the latest is decoded next.
- **Playback mode**: a sequential decode iterator (`canvases(start)`) keeps ~4 frames buffered
  ahead; `frameAt(t)` just advances through the buffer (no async work on the render path).

Preview decoding is downscaled to 1280 px on the long side (`previewMaxSize`), which makes 4K
footage cheap to preview. Export uses separate full-resolution sources.

`MediaManager` loads blobs lazily from storage, caches sources, caps live video decoders (LRU, 8 by
default) and disposes sources whose clips were deleted.

### Playback clock

`Editor.play()` uses the `AudioContext` clock as the master clock:
`time = from + (audioCtx.currentTime − ctxStart) × 1000`. Audio is scheduled at exact context
times, and the picture follows the same clock, so A/V cannot drift. Without audio support it falls
back to `performance.now()`.

## 5. Import (`engine/media/importer.ts`)

`probeFile(file)` detects the kind (MIME type, then extension), reads metadata (size, duration,
whether a video has decodable audio), checks that the browser can decode it, and makes a JPEG
thumbnail. The original `File` is stored as a Blob in IndexedDB. In the background the editor
then generates a **filmstrip** sprite (≤ 60 tiles) for video and **waveform peaks** (50/s) for
audio. Both are cached in the `derived` store and regenerated if missing.

## 6. Export (`engine/export/`)

The frame loop runs in a worker (`export.worker.ts` -> `renderExport.ts`), so the editor stays
responsive: for each output frame it builds the scene, decodes exact source frames with sequential
`VideoSource`s (closed as soon as their clip ends), draws with `renderScene` on an `OffscreenCanvas`
and encodes.

`OfflineAudioContext` and `AudioBuffer` do not exist in workers, so sound is mixed on the main thread
(`audioMix.ts`) and sent over as samples, one 10-second window at a time. Sound and picture enter the
muxer together, so it never has to hold a whole track back. `exporter.ts` is the main-thread side.

The output is built in memory and downloaded, or, when the user picks a file first
(`showSaveFilePicker`), streamed to disk while it renders. A streamed MP4 has its index at the end.

## 6a. GPU and threads

- **Decoding and encoding** use WebCodecs, which the browser runs off the main thread and on hardware
  where it can.
- **Compositing** uses Canvas 2D, which browsers already draw on the GPU, for plain clips.
- **Filters and transitions** use WebGL2 (`engine/render/effects.ts`). `renderScene` draws such a clip
  to a transparent frame-sized layer, runs it through shaders, and draws the result back. This is
  synchronous and also works in the export worker. Without WebGL2, filters are skipped and every
  transition becomes a plain cross-fade.
- **Workers:** export, filmstrips, waveform peaks and preview copies (`media.worker.ts`). The preview
  compositor stays on the main thread because the overlay, hit testing and inline text editing are
  synchronous with what it draws, and decoding is already off-thread.
- **Preview copies:** videos longer than 1280 px on a side get a 1280 px, 30 fps H.264 copy with a
  keyframe every second (`mediaTasks.ts`, stored as derived data). Preview swaps to it when playback
  next stops; export always reads the original.

## 6b. Transitions and filters

`VisualClipBase.transition` belongs to the left clip of a cut and is active only while another clip
starts exactly where it ends, so moving clips switches it off and on without losing it. It is centered
on the cut and limited by the shorter clip (`transitionSpan`). No clip overlaps another in the document:
`buildScene` emits both clips as adjacent nodes with `blend` set, evaluating each slightly outside its
own range. The outgoing clip shows the source frames after its out point (or holds the last frame), and
the incoming one the frames before its in point (or holds the first). Sound still cuts hard.

To add a transition: add it to `TransitionType` and `TRANSITION_TYPES`, and add a branch at the same
index in the `TRANSITION` shader. `VisualClipBase.filter` holds neutral-by-default values; presets are
just values (`FILTER_PRESETS`), and new adjustments go in `ClipFilter`, the `COLOR` shader and
`FilterSection.vue`.

## 6c. Other clip effects

- **Keyframes** are not only for the transform: `KeyframeProp` also covers `volume` and `filter.*`, so
  split, trim and speed changes treat them all alike. `setAnimatedValue` sets any of them at a time.
- **Animations** (`core/animations.ts`) are computed per frame in `buildScene`, on top of the stored
  transform. `SceneNode.base` keeps the transform at rest, and editing always starts from it.
- **Masks** draw into a layer in `renderer.ts`. A soft edge uses a blurred canvas shadow, because
  `ctx.filter` is missing from some browsers.
- **Adjustment layers** are clips that draw nothing: `renderScene` runs what has been drawn so far through
  the compositor.
- **Reverse** (`mediaTasks.ts`) bakes a reversed copy as a new asset linked by `reverseOf`. Everything
  downstream sees an ordinary file.
- **Backups** (`storage/backup.ts`) are a plain file: header JSON, then the media blobs.

## 6d. Models (`engine/ai/`)

`ai.worker.ts` runs models with transformers.js, one job at a time through `AiJobs`; stopping a job terminates
its worker. Models download on first use and stay in the browser's cache. Results are kept so they run once:
transcripts in `Project.transcripts`, per asset, and cut-outs as assets linked by `Asset.matteOf`.

A cut-out is a black-and-white image or 15 fps video of where the subject is. `SceneNode.matte` gives it a
decoder of its own under a separate key (`matteKey`). `renderScene` draws it with the clip's transform onto
black and the `COLOR` shader multiplies alpha by its brightness, so transforms, crop and flip all line up.

The runtime's 25.6 MiB `.wasm` loads from jsDelivr, pinned to the installed version, because it is too big for
Cloudflare Pages; a Vite plugin keeps it out of the build and fails the build if any file exceeds 25 MiB.
`public/_headers` turns on cross-origin isolation, which gives the CPU models several threads.

Tests that download models are in `e2e/models.spec.ts` and only run with `E2E_MODELS=1`.

## 6e. Audio tools and background export

`core/audioAnalysis.ts` works from the waveform peaks made at import: pauses, active ranges, beats. Pauses and
filler words are proposals (`Editor.silenceProposal`), drawn on the timeline and applied by
`removeSourceRanges` as one undo step. Ducking only writes volume keyframes, so the result stays editable.
Noise reduction (`engine/audio/denoise.ts`) bakes a cleaned file like Reverse does.

`ui/exportJob.ts` owns the running export, outside any screen, from a copy of the project and with media read
from storage. It survives navigating away from the editor.

## 6f. Codecs, errors and recording (`engine/media/codecs.ts`, `capture.ts`)

- `canDecodeTrack` checks a track and, when the browser cannot decode it, loads an official mediabunny
  extension if one exists (ProRes, AC-3 and E-AC-3) and checks again. Encoders likewise (AAC, MP3,
  FLAC), with `loadEncoder`. Each extension is WebAssembly loaded only the first time a file needs it.
- `decodeAdvice` and `describeError` turn codecs and browser errors into plain explanations. Import shows
  them as errors or warnings, the preview over the picture, sound problems once per file and in the Audio
  section, and exports in their dialog.
- Recording encodes live tracks with `MediaStreamVideoTrackSource` and `MediaStreamAudioTrackSource`, so
  recordings are MP4/M4A files with a known length.

## 6g. Export paths

- **Fast export** (`fastExport.ts`): one untouched video that fills the frame at its own size and frame
  rate is copied with `Conversion`, without re-encoding. Copying starts on a keyframe; when the start is
  not near one, mediabunny re-encodes that track instead, which is slower but still exact.
- **Streamed exports** reserve room for the MP4 index at the start (`fastStart: 'reserve'`), from the number
  of packets expected, so files play at once even when streamed from the web.
- Exports carry a title, comment and cover picture, captions as a WebVTT subtitle track, and optionally a
  see-through background (VP9 in WebM).

Measured and left out: the decoder hints `optimizeForLatency` and `hardwareAcceleration`, the encoder's
`hardwareAcceleration`, and drawing `VideoSample`s instead of canvases made no difference in Chrome on a Mac
once warm-up was accounted for. Thumbnails from keyframes only were about 33 times faster on a 150 s video.

## 6h. Speed (`engine/audio/`)

`MediaClip.speed` is source seconds per timeline second. Everything converting between the two goes
through `clipSpeed` (`sourceTimeFor`, `buildAudioPlan`, split, trim, `maxClipDuration`, the filmstrip
and the waveform). `clipAudioChunks` is the one path from a clip to scheduled audio, shared by preview
and export. With `keepPitch` (the default) it runs `TimeStretcher` (WSOLA); otherwise it raises
`playbackRate`, which also changes pitch.

## 7. Storage (`storage/`)

IndexedDB database `video-editor` (version 1):

| Store | Key | Value |
| --- | --- | --- |
| `projects` | `id` | `Project` document |
| `media` | asset id | `{ id, projectId, blob }` (index `projectId`) |
| `derived` | string key | `{ key, projectId, data }`: thumbnails, filmstrips, peaks (index `projectId`) |

- Autosave is debounced (600 ms) and flushed on `pagehide`, `visibilitychange`, navigation and
  `Ctrl/⌘+S`.
- Deleting a project deletes its media and derived data. Duplicating copies them with new asset ids.
- `navigator.storage.persist()` is requested so the browser does not evict projects.
- Loading goes through `core/migrate.ts` (`loadProject`), which validates and upgrades old schema
  versions.

## 8. UI (`ui/`)

```text
App.vue ── hash router ──┬─ home/ProjectsHome.vue
                         └─ editor/EditorView.vue (lazy-loaded: mediabunny is only fetched here)
                               └─ EditorLayout.vue
                                    ├─ TopBar          name, save status, undo/redo, export
                                    ├─ MediaPanel      import, asset bin, text presets, colors
                                    ├─ viewer/Viewer   canvas + SVG overlay (handles, guides) + Transport
                                    ├─ inspector/      registry-driven sections per clip type
                                    └─ timeline/       Timeline (interactions), ClipView, TimeRuler
```

Performance techniques in the UI:

- State is held in `shallowRef`s: no deep reactive proxies over the document.
- `ClipView` props never include the playhead, so playback doesn't re-render clips. Only the
  playhead line, ruler canvas, timecode and overlay react to time.
- `editor.slowTime` (~10 Hz while playing) drives heavier UI such as the inspector.
- Timeline thumbnails and waveforms are virtualised to the visible range (bucketed to 512 px, so
  scrolling doesn't re-render every clip on every pixel).
- The ruler is a canvas that only covers the visible area.

Measured in headless Chromium with software decoding: 1080p playback at a steady 60 fps
(p95 frame 16.8 ms), a 400-clip project opens in ~190 ms and plays/drags at 60 fps.
