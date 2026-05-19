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

The app mixes milliseconds, pixels, and rems in several places. The rewrite should use milliseconds internally and convert to pixels only at the UI boundary.

Recommended core helpers:

```ts
timeToPixels(timeMs, zoom)
pixelsToTime(px, zoom)
durationToPixels(durationMs, zoom)
```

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

## Core Rewrite Rules

- The canvas is the primary rendering surface.
- Project/layer/keyframe/timeline logic should be pure and tested.
- Rendering should be stateless.
- Decoded media should live in runtime registries, not in project state.
- UI state should not be mixed into layer state.
- Export should use the same renderer as preview.
- Time should be milliseconds internally.
- Pixel/rem conversion should happen only in UI.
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
