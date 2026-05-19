# VideoEditor Rewrite Handoff

## Context

This project is a browser-based video/GIF/image editor. The goal is not to make a generic new app. The rewrite should preserve the important concepts from the existing prototype, but rebuild the architecture cleanly from scratch.

The editor needs to support:

- Uploading media files such as JPG, PNG, WebP, GIF, MP4, and MOV.
- Rendering everything on a canvas.
- Moving, resizing, rotating, hiding, renaming, and arranging media layers.
- Moving media clips on a timeline.
- Trimming/cutting clips by changing start and duration.
- Animating layer properties with keyframes.
- Previewing playback.
- Eventually exporting MP4.

The current codebase should be treated as a reference implementation, not as the architecture to keep.

## Important Instruction For The Next Chat

Do not immediately rewrite the app. First validate this handoff against the current codebase. Then propose the first small rewrite step.

The right approach is feature-by-feature:

1. Understand the existing behavior.
2. Design a clean replacement for one small slice.
3. Add tests for that slice.
4. Implement it.
5. Verify build/tests.
6. Move to the next feature.

## Current Rewrite Progress

Recent completed cleanup:

- Added `src/core/project` as the first serializable project/layer model module.
- Added `src/core/timeline` with pure, tested timeline helpers:
  - `createTimelineZoom`
  - `timeToPixels`
  - `pixelsToTime`
  - `durationToPixels`
  - `moveClip`
  - `trimClip`
- Refactored `src/store/timeStore.ts` to use the pure timeline conversion helpers.
- Refactored timeline clip move/trim flow so the component boundary converts pixels to milliseconds and `canvasUtilsStore` applies `moveClip` / `trimClip`.
- Removed active `rem` usage from `src` and `test`; timeline UI and styling now use pixels.
- Added `test/tsconfig.json` so VS Code recognizes spec files and Vitest globals.
- Excluded `legacy/**` from Vitest because legacy files are reference material, not active tests.

Validated commands after these changes:

```bash
npm test -- --run
npx vue-tsc -p test/tsconfig.json --noEmit
npm run build
```

Important current state:

- `src/store/**` is still the legacy Pinia store layer.
- `src/stores/editorStore.ts` is newer rewrite scaffolding and uses `src/core/project`.
- `src/core/**` is the preferred home for pure rewrite logic.

## Current Prototype Mental Model

The central concept is `RenderItem` in `src/lib/shared/types.ts`.

Today, a render item combines too many responsibilities:

- Serializable layer state:
  - `id`
  - `name`
  - `itemType`
  - `start`
  - `duration`
  - `x`
  - `y`
  - `width`
  - `height`
  - `rotation`
  - `opacity`
  - `keyframes`
- Runtime media:
  - `bitMap`
  - `ImageBitmap`
  - `VideoFrame` extractor
  - GIF frame arrays
- UI/editor state:
  - `isActive`
  - `isVisible`
  - `isHidden`
  - `preview`
- Render state:
  - `matrix`
  - `scaleX`
  - `scaleY`

For the rewrite, keep the concept of editable renderable layers, but split responsibilities:

- `ProjectDocument`: serializable project, layers, tracks, keyframes, canvas size.
- `MediaAsset`: uploaded file metadata and preview.
- `RuntimeMediaSource`: decoded image/GIF/video frame providers.
- `RenderInstruction`: computed per timestamp, no mutation.
- `EditorState`: selected layer, current time, zoom, drag state.

## Existing File Map

Important files to inspect:

- `src/App.vue`: wires the prototype together.
- `src/lib/shared/types.ts`: main data types and constants.
- `src/store/canvasItemsStore.ts`: layer/render item state and updates.
- `src/store/filesStore.ts`: uploaded file list and media parsing.
- `src/store/timeStore.ts`: current timestamp and timeline scaling.
- `src/store/canvas/canvasUtilsStore.ts`: canvas hit testing, dragging, resizing, timeline move/trim.
- `src/store/canvas/canvasContextStore.ts`: canvas setup and render watchers.
- `src/lib/parsers/index.ts`: file-type parser dispatch.
- `src/lib/parsers/image.ts`: image decoding.
- `src/lib/parsers/gif.ts`: GIF decoding.
- `src/lib/parsers/video.ts`: video render item creation.
- `src/lib/parsers/mp4/index.ts`: MP4 parsing and WebCodecs frame extraction.
- `src/lib/renderer/index.ts`: canvas render loop.
- `src/lib/keyframes/index.ts`: keyframe interpolation.
- `src/lib/export/index.ts`: MP4 export.
- `src/components/TimeLine.vue`: timeline shell.
- `src/components/MediaTracks/MediaTrack.vue`: timeline clip UI.
- `src/views/Canvas/Canvas.vue`: canvas DOM and mouse events.
- `src/views/Layers/Actions/Transform/Transform.vue`: transform controls and keyframe button.

## Brief Current Project Structure

```text
src/
  App.vue                         Prototype app shell and top-level wiring.
  core/
    project/                      New pure project/layer model.
    timeline/                     New pure timeline conversion and clip timing helpers.
  store/                          Legacy Pinia stores used by the current prototype.
  stores/                         Newer rewrite-oriented Pinia store scaffolding.
  lib/
    parsers/                      Legacy file parsing and media decoding entry points.
    renderer/                     Legacy canvas renderer.
    keyframes/                    Legacy keyframe interpolation.
    export/                       Legacy MP4 export pipeline.
    shared/                       Legacy shared types/helpers, including RenderItem.
  components/                     Timeline, upload, ruler, indicator, draggable UI.
  views/                          Canvas, files, layer controls, layout containers.
test/
  core/                           Pure rewrite module tests.
  store/                          Legacy store behavior tests.
  stores/                         Newer rewrite store tests.
  components/                     Vue component smoke tests.
legacy/                           Reference copy of the earlier prototype.
```

## Media Parsing Behavior To Preserve

Media parsing begins in `src/lib/parsers/index.ts`.

Supported file types:

- `image/png`
- `image/jpeg`
- `image/webp`
- `image/gif`
- `video/mp4`
- `video/quicktime`

Image parser:

- Uses an `HTMLImageElement`.
- Creates an object URL.
- Creates an `ImageBitmap`.
- Scales media to fit canvas height when needed.
- Produces a preview from the image source.

GIF parser:

- Uses `omggif`.
- Reads file as `ArrayBuffer`.
- Decodes frames into `ImageBitmap[]`.
- Duration is based on frame delay and frame count.
- Current frame is selected by timestamp modulo GIF duration.

Video parser:

- Uses `mp4box` to parse MP4 metadata and samples.
- Uses `VideoDecoder` to decode chunks.
- Builds a frame extractor function.
- Current frame is fetched by timestamp.
- Preview is currently a placeholder URL and should be replaced in the rewrite.

Text parser:

- Exists but is very rough.
- Text should probably be a later feature after media basics.

## Rendering Behavior To Preserve

Rendering happens in `src/lib/renderer/index.ts`.

Core behavior:

- Render the frame for a given timestamp.
- Ask each render item for its media frame at that timestamp.
- Skip items outside their `start`/`duration`.
- Skip hidden items.
- Apply opacity.
- Apply transform matrix.
- Draw the media frame to the canvas.
- Draw selection/edit handles for active items.
- Render text directly with canvas text APIs.

Important rewrite note:

The current renderer mutates layer state during keyframe playback:

- `x`
- `y`
- `width`
- `height`
- `opacity`
- `rotation`

This should not happen in the rewrite. Rendering should compute an effective layer state for the requested timestamp and draw it without changing the project/layer.

Recommended direction:

```ts
const instruction = getRenderInstruction(layer, mediaSource, timeMs);
drawInstruction(ctx, instruction);
```

## Export Behavior To Preserve

Export happens in `src/lib/export/index.ts`.

Current flow:

1. Create an `OffscreenCanvas` with export dimensions.
2. Render each frame using `renderTimestamp`.
3. Create a `VideoFrame` from the canvas.
4. Encode via `VideoEncoder`.
5. Mux with `mp4-muxer`.
6. Download the resulting MP4 blob.

Preserve this approach later, but make export a separate pipeline over the same pure renderer used for preview.

## Canvas Interaction Behavior To Preserve

Canvas interaction is mostly in `src/store/canvas/canvasUtilsStore.ts`.

Current behavior:

- Converts mouse coordinates through `canvasRatio`.
- Hit-tests from top layer to bottom layer.
- Uses inverse matrix math for rotated/scaled items.
- Selects item under cursor.
- Detects resize handles at corners.
- Dragging moves `x`/`y`.
- Resizing changes `x`/`y`/`width`/`height`.
- If keyframes exist and the current timestamp has a keyframe, dragging/resizing edits that keyframe instead of the base layer.
- Optional magnet/snapping exists via `stickCanvasItemToImportantPositions`.

Rewrite recommendation:

- Keep hit testing and drag/resize behavior.
- Move geometry and snapping into pure tested modules.
- Keep drag session state outside project/layer state.
- Store selected layer ID in editor state, not on the layer as `isActive`.

## Timeline Behavior To Preserve

Timeline-related files:

- `src/store/timeStore.ts`
- `src/components/TimeLine.vue`
- `src/components/Ruler.vue`
- `src/components/Indicator.vue`
- `src/components/MediaTracks/MediaTracks.vue`
- `src/components/MediaTracks/MediaTrack.vue`

Current behavior:

- `timeStamp` is the current playback time.
- `timelineScaling` controls zoom.
- Playhead position is derived from timestamp.
- Clicking ruler sets timestamp.
- Dragging indicator changes timestamp.
- Timeline clip drag changes layer `start`.
- Timeline clip resize changes layer `start` and `duration`.

Current problem:

The app previously mixed milliseconds, pixels, and rems in several places. Active code has now been moved away from rem units, but the rewrite rule remains: use milliseconds internally and convert to pixels only at the UI boundary.

Current timeline integration:

- `src/store/timeStore.ts` uses `src/core/timeline` for playhead pixel/time conversion.
- `src/components/MediaTracks/MediaTrack.vue` converts drag pixel deltas into milliseconds before emitting events.
- `src/store/canvas/canvasUtilsStore.ts` uses `moveClip` and `trimClip` for timeline clip updates.

## Keyframe Behavior To Preserve

Keyframes are currently handled by `src/lib/keyframes/index.ts`.

Animated fields:

- `width`
- `height`
- `x`
- `y`
- `opacity`
- `rotation`

Current behavior:

- Keyframes are stored by timestamp.
- Values are linearly interpolated between the previous and next keyframe.
- If no upper keyframe exists, the latest keyframe value is returned.

Rewrite recommendation:

- Use an array instead of object map for easier serialization/order:

```ts
Keyframe {
  timeMs: number;
  values: Partial<{
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    opacity: number;
  }>;
}
```

- Implement pure `interpolateKeyframes(keyframes, timeMs)`.
- Add focused tests before integrating into canvas rendering.

## Suggested Clean Architecture

Recommended folder structure:

```text
src/core/project
src/core/timeline
src/core/keyframes
src/core/geometry
src/media/assets
src/media/decoders
src/render
src/export
src/editor/store
src/ui
```

Recommended serializable model:

```ts
interface Project {
  id: string;
  name: string;
  canvas: {
    width: number;
    height: number;
    background: string;
  };
  assets: Asset[];
  layers: Layer[];
}

interface Asset {
  id: string;
  name: string;
  type: "image" | "gif" | "video";
  fileType: string;
  objectUrl: string;
  durationMs?: number;
  width?: number;
  height?: number;
  previewUrl?: string;
}

interface Layer {
  id: string;
  assetId: string;
  name: string;
  type: "image" | "gif" | "video" | "text";
  startMs: number;
  durationMs: number;
  transform: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
  };
  opacity: number;
  visible: boolean;
  keyframes: Keyframe[];
}
```

Runtime-only media registry:

```ts
interface RuntimeMediaRegistry {
  [assetId: string]: ImageSource | GifSource | VideoSource;
}
```

Do not store `ImageBitmap`, `VideoFrame`, `File`, or decoder instances in the serializable project document.

## Store Review And Cleanup Plan

Current active stores:

- `src/store/canvasItemsStore.ts`
  - Owns the mutable `RenderItem[]`.
  - Mixes serializable layer data with runtime objects such as `bitMap`, preview data, `DOMMatrix`, scale values, UI flags, and keyframes.
  - Performs hydration by fetching bundled assets and reparsing files.
  - Recomputes transform matrices inside store actions.
- `src/store/canvas/canvasUtilsStore.ts`
  - Owns canvas selection, hit testing, drag sessions, resize sessions, timeline move/trim, snapping, and direct keyframe mutation.
  - Imports other stores and triggers rendering through `canvasContextStore`.
  - Already partially improved for timeline move/trim by delegating to `src/core/timeline`.
- `src/store/canvas/canvasContextStore.ts`
  - Owns canvas refs, offscreen canvas, render watchers, and calls `renderTimestamp`.
  - Imports the native `canvas` package as a fallback, which creates brittle test/runtime coupling.
- `src/store/filesStore.ts`
  - Parses uploaded files directly and stores `File` objects.
  - Duplicates parse work with add-to-canvas flow in `App.vue`.
  - Hydration reparses assets and recreates previews.
- `src/store/timeStore.ts`
  - Owns current time and timeline zoom.
  - Now delegates conversion math to `src/core/timeline`.
  - Still needs clamp/range behavior for negative time and optional timeline duration bounds.
- `src/store/actionHistoryStore.ts`
  - Stores history as cloned full `CanvasItem` objects.
  - Clones runtime media and render state risks, and add/remove semantics are unclear.
  - Should be replaced with command-based or patch-based history over serializable project state.
- `src/store/canvas/canvasItems/keyFramesStore.ts` and `src/store/keyFrameStore.ts`
  - Duplicate keyframe ownership.
  - One mirrors keyframes that already live on canvas items, the other is mostly detached.
  - These should collapse into one project/keyframe command path.
- `src/store/layout/layoutStore.ts`
  - Stores canvas dimensions and per-layer track heights.
  - Track height defaults can be undefined and should be explicit.
  - Canvas dimensions should eventually live in the project document; measured UI layout should be editor/UI state.
- `src/store/settingsStore.ts`
  - Stores magnet snapping and canvas container sizing.
  - `canvasWidth` and `canvasHeight` refs are currently not returned, so `canvasRatio` can only use initial internal values.
  - Split persistent editor settings from measured viewport/container state.
- `src/stores/editorStore.ts`
  - Newer rewrite scaffold over `src/core/project`.
  - Good direction: store serializable project state and selection by ID.
  - Needs to grow by dispatching pure project commands, not by copying legacy store behavior.

Potential removals:

- Remove `isActive` from layers/render items; selection belongs in editor state as selected layer ID.
- Remove duplicated `isVisible` / `isHidden`; use one `visible` boolean in the serializable layer model.
- Remove `matrix`, `scaleX`, and `scaleY` from stored layer state; compute render transforms/instructions when needed.
- Remove runtime media (`bitMap`, GIF frame arrays, video frame extractor functions, `File`) from serializable stores.
- Remove `preview` from layer state; preview belongs to asset metadata or a runtime thumbnail cache.
- Remove duplicate keyframe stores after keyframes move into the project model.
- Remove the native `canvas` dependency from app/test store imports; keep browser canvas concerns behind adapters.
- Remove direct `Math.random()` IDs from store updates; use deterministic ID helpers where possible and avoid preview ID churn as a re-render trigger.

Store decoupling priorities:

1. Move layer mutation into pure project commands:
   - rename layer
   - set visibility
   - set transform
   - move layer timing
   - trim layer timing
   - add/remove/update keyframe
2. Split media import into:
   - serializable `Asset` metadata
   - runtime media registry/cache
   - preview/thumbnail generation
3. Move canvas hit testing, resize math, drag math, and snapping into `src/core/geometry` pure helpers.
4. Replace render watchers with an explicit render scheduler/service outside project stores.
5. Replace undo/redo snapshots with command history or immutable patches over serializable project state.
6. Keep Pinia stores thin: state plus dispatching tested core commands.

Store tests to add before deeper rewrites:

- `canvasItemsStore`
  - adding/removing items preserves order and selection expectations.
  - hide/show uses a single visibility concept.
  - rename ignores missing IDs and updates existing IDs.
  - transform update recomputes expected transform behavior or delegates to a pure helper.
  - moving/resizing with keyframes edits the intended keyframe only.
- `canvasUtilsStore`
  - click selection chooses the topmost visible item.
  - hidden/invisible items are skipped during hit testing.
  - rotated/scaled hit testing works at center, edge, and outside points.
  - drag session state resets after mouse up.
  - snapping calls pure snapping helpers only when magnet is enabled.
  - timeline move/trim remains millisecond-based and clamps invalid values.
- `canvasContextStore`
  - setup stores canvas/context refs.
  - render is skipped when rendering is disabled or context is missing.
  - watchers call render on time/project changes without importing native canvas in unit tests.
- `filesStore`
  - supported file types produce asset metadata and preview.
  - unsupported file types produce a typed error.
  - parse failures do not leave partial store entries.
  - object URLs are revoked when assets are removed.
- `timeStore`
  - pixel/time conversions preserve round trips for multiple zooms.
  - zoom in/out clamps to min/max values.
  - timestamp setting clamps at zero and optional project duration.
- `actionHistoryStore`
  - undo after add removes the added layer.
  - undo after transform restores only serializable layer fields.
  - redo behavior should be defined before implementing.
  - runtime media objects are never cloned into history.
- keyframe stores / future keyframe commands
  - add first keyframe creates baseline at time 0 when needed.
  - remove keyframe cleans up empty keyframe arrays.
  - editing transform at an existing keyframe updates keyframe values, not base layer.
  - interpolation is covered in pure `src/core/keyframes` tests.
- `layoutStore` / `settingsStore`
  - default canvas/container dimensions are explicit.
  - canvas ratio updates when container or project canvas size changes.
  - track height lookup has a safe default for missing layer IDs.

## Core Rewrite Rules

- The canvas is the primary rendering surface.
- Project/layer/keyframe/timeline logic should be pure and tested.
- Rendering should be stateless.
- Decoded media should live in runtime registries, not in project state.
- UI state should not be mixed into layer state.
- Export should use the same renderer as preview.
- Time should be milliseconds internally.
- Pixel conversion should happen only in UI boundaries.
- Do not reintroduce rem-based timeline math.
- Start small and verify after every feature.

## Suggested MVP Feature Order

1. Project model and layer model tests.
2. Asset upload model for image files.
3. Image decoding and preview generation.
4. Add image layer to canvas.
5. Pure canvas renderer for one image layer.
6. Canvas selection and drag move.
7. Timeline playhead and time conversion tests.
8. Timeline move layer.
9. Timeline trim layer.
10. GIF decoding and render by timestamp.
11. MP4 decoding and render by timestamp.
12. Transform controls: x, y, width, height, rotation, opacity.
13. Keyframes and interpolation tests.
14. Playback loop.
15. MP4 export.

## High-Risk Areas

- WebCodecs support varies by browser and codec.
- `VideoFrame` objects need explicit cleanup.
- GIF decoding can be memory-heavy if every frame is decoded eagerly.
- The existing render loop mutates state during keyframe playback.
- Timeline math currently mixes rems, pixels, and milliseconds.
- Undo/redo currently clones mutable runtime objects and should be redesigned.
- Existing tests are sparse and partly tied to Pinia snapshots.

## Existing Tests

Current tests cover:

- Time store increment behavior.
- Some snapping behavior.
- Basic media track rendering.
- Project model creation and selection.
- Pure timeline conversion and clip move/trim behavior.
- Store-level timeline move/trim integration.
- Newer editor store selection behavior.

They are useful as behavioral clues, but should not be the final test strategy.

New tests should focus on pure functions first:

- Project/layer creation.
- Timeline conversions.
- Clip move/trim.
- Geometry/hit testing.
- Snapping.
- Keyframe interpolation.
- Render instruction generation.

## Final Note

The rewrite should preserve the old prototype's domain logic and product intent:

- Upload media.
- Decode media.
- Render everything on canvas.
- Move and resize on canvas.
- Move and trim on timeline.
- Animate with keyframes.
- Export video.

But it should not preserve the old coupling between stores, renderer, decoded media, and UI state.
