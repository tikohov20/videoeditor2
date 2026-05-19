# MVP Rewrite Plan

## Current Baseline

The app is a working Vue/Pinia prototype with canvas rendering, media parsing, timeline UI, keyframes, and MP4 export. The first stabilization pass restored a clean TypeScript build and a passing test suite.

Validated commands:

```bash
npm run build
npm test -- --run
```

## MVP Definition

The first release should feel like a small, local-first editor rather than a technology demo:

- Users can import images, GIFs, MP4/MOV files, and text.
- Users can compose a short scene with multiple layers.
- Users can adjust position, size, rotation, opacity, visibility, and timing.
- Users can animate transforms with keyframes.
- Users can preview the timeline.
- Users can export a short MP4 from the browser.
- The app gives clear errors for unsupported files, failed decodes, and unsupported browser APIs.

## Rewrite Architecture

### 1. Project Model

Create a serializable editor document that is independent from Vue, Canvas, DOMMatrix, ImageBitmap, VideoFrame, and File objects.

Suggested modules:

- `src/core/project`: project schema, layers, tracks, keyframes, commands.
- `src/core/time`: timeline scale, time conversion, snapping.
- `src/core/history`: undo/redo as reversible commands or immutable patches.

### 2. Media Layer

Keep browser objects behind explicit adapters.

Suggested modules:

- `src/media/importers`: file detection and metadata extraction.
- `src/media/sources`: image, GIF, video, and text frame providers.
- `src/media/cache`: decoded frame and thumbnail lifecycle.

### 3. Render Engine

Rendering should be deterministic and side-effect free. A render call should not mutate layer state while drawing a frame.

Suggested modules:

- `src/render/scene`: convert project model plus timestamp into render instructions.
- `src/render/canvas2d`: draw instructions to Canvas or OffscreenCanvas.
- `src/render/preview`: editor overlays, selection boxes, handles, guides.

### 4. Export Pipeline

Make export a separate adapter over the render engine.

Suggested modules:

- `src/export/webcodecs`: MP4 export via WebCodecs and muxer.
- `src/export/capabilities`: browser feature checks and user-facing errors.
- `src/export/jobs`: progress, cancellation, and cleanup.

### 5. Vue UI

Vue components should mostly read state, dispatch commands, and render controls. They should avoid owning media decoding, render mutation, or history logic directly.

Suggested areas:

- `src/ui/workspace`
- `src/ui/timeline`
- `src/ui/layers`
- `src/ui/properties`
- `src/ui/assets`

## Release Milestones

### Milestone 1: Stabilize Existing App

- Keep `npm run build` green.
- Keep `npm test -- --run` green.
- Remove stale template/default docs.
- Add explicit environment defaults.
- Remove hard dependency on native `canvas` at app runtime.
- Fix timeline scaling defaults in tests and UI.

### Milestone 2: Extract Core Model

- Define serializable project schema.
- Move timeline math and snapping into pure functions.
- Add unit tests for time conversion, snapping, visibility, and keyframe interpolation.
- Introduce command-based history for layer transform changes.

### Milestone 3: Pure Rendering

- Stop mutating layer properties during frame rendering.
- Generate render instructions from project state at a timestamp.
- Add render tests for visibility, transform interpolation, opacity, and layer order.
- Add a small visual smoke test with deterministic fixtures.

### Milestone 4: MVP User Experience

- Redesign the workspace into clear panels: assets, canvas, properties, layers, timeline.
- Add import and export status states.
- Add empty states and actionable errors.
- Add keyboard shortcuts for undo, delete, playback, and timeline seeking.
- Add a sample project path for first-run testing.

### Milestone 5: Open Source Prep

- Add `LICENSE`.
- Add `CONTRIBUTING.md`.
- Add `CODE_OF_CONDUCT.md` if you want community contributions.
- Add issue templates for bugs and feature requests.
- Add browser support matrix.
- Audit bundled assets and dependencies.

## High-Risk Areas

- WebCodecs support varies by browser and codec.
- VideoFrame and ImageBitmap objects need explicit cleanup.
- Rendering currently mutates layer state during keyframe playback.
- Undo/redo currently stores mutable render objects, which can drift.
- Tests rely on saved Pinia state snapshots that can hide missing defaults.

## Suggested First Public Version

Version `0.1.0` should be honest: local-only, browser-only, short-form compositions, experimental export. That is enough for people to try the idea and for contributors to understand where to help.
