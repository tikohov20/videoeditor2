# Video Editor

A fast, local-first video editor that runs entirely in the browser. Import video, images, GIFs and
audio, arrange them on a multi-track timeline, animate them with keyframes, and export an MP4 —
nothing is uploaded anywhere.

**Try it: [videoeditor2.pages.dev](https://videoeditor2.pages.dev/)**

Built with Vue 3 + TypeScript, WebCodecs (via [mediabunny](https://mediabunny.dev)) and IndexedDB.

## Features

- **Projects** — create, rename, duplicate, delete. Everything autosaves to the browser (IndexedDB),
  including the imported media, so projects survive reloads and restarts.
- **Media** — MP4 / MOV / WebM / MKV video, PNG / JPG / WebP / GIF images, MP3 / WAV / M4A / OGG audio.
  Thumbnails, timeline filmstrips and audio waveforms are generated on import, in the background.
  Videos above 1280 px also get a smaller copy for smooth previewing; export always uses the original.
- **Effects** — 16 transitions on cuts, filters and colour adjustments per clip, shapes and emoji stickers.
- **More editing** — crop, masks, blend modes, green screen, adjustment layers, entrance and exit animations,
  reverse, volume and filter keyframes, markers, SRT/VTT captions and voiceover recording.
- **Smart tools** — auto-captions, background removal, removing pauses and filler words, noise reduction,
  lowering music under speech and beat markers. Models run on your device and download once, when first used.
- **Workflow** — templates, ripple mode, moving selections across tracks, crop handles on the preview,
  exports that keep running while you edit, and a layout for phones and tablets: either way up, with the
  inspector opening under the preview, finger-sized controls, swipe to scroll and pinch to zoom the timeline
  (swiping over a clip scrolls; tap it first to drag it; hold on empty space, then drag, to select several).
  The projects page shows how much space each project takes, and can delete everything the app stored.
- **Formats** — ProRes and Dolby Digital sound through optional decoders, clear messages when a file or its sound
  can't be played and why, and screen and camera recording.
- **Output** — video (copied without re-encoding when possible), transparent WebM, audio as M4A, MP3, FLAC or WAV,
  animated GIF, PNG frames, subtitle tracks and SRT/VTT files, and `.vproj` project backups.
- **Timeline** — multiple video and audio tracks, drag clips (also across tracks), trim edges,
  split (`S`; `Shift+S` cuts every track), ripple delete, duplicate, copy/paste, select from the playhead on
  (`Shift+A`), move the selection by frames (`,` and `.`; `Shift` for ten), snapping to clip edges and the playhead,
  zoom (`Ctrl/⌘ + wheel`), track hide / mute / lock.
- **Canvas** — select, move, resize (corner = uniform, edge = stretch, `Shift` free, `Alt` from center),
  rotate (`Shift` = 15° steps), alignment guides to canvas and other clips. Moving and resizing both catch on
  the frame's edges and center lines and on other clips' edges; resizing also catches at the full frame width or
  height (`Ctrl`/`Cmd` turns it off).
- **Keyframes** — animate position, size, scale, rotation and opacity with easing. The diamond on a
  section's title (or Shift+K) keys all of its values at once; once a clip is animated, any change at
  the playhead becomes a keyframe.
- **Inspector** — a clip's settings are grouped in tabs (the clip itself, Animate, Effects, Audio,
  Speed) of foldable sections, like other editors.
- **Text and color layers** with font, size, weight, alignment, outline and background box.
- **Playback** — frame-accurate preview with audio, A/V synced to the audio clock.
- **Export** — MP4 (H.264/HEVC/VP9/AV1 + AAC/Opus, whatever the browser can encode) or WebM fallback,
  at project or reduced resolution, with progress and cancel.
- **Undo / redo** for every edit, keyboard shortcuts for everything (`?` shows them).

## Browser support

Requires WebCodecs: **Chrome / Edge 94+**, **Safari 17+**, **Firefox 130+**. Chrome/Edge give the
best results (hardware decoding and the widest codec support). Which codecs can be imported or
exported depends on the browser and OS; the app reports unsupported files clearly.

## Getting started

```bash
npm install
npm run dev          # http://localhost:5173
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Type-check (`vue-tsc`) and production build into `dist/` |
| `npm run preview` | Serve the production build |
| `npm test` | Unit + editor tests in watch mode (Vitest) |
| `npm run test:run` | Run all unit tests once |
| `npm run typecheck` | Type-check only |
| `npm run e2e` | End-to-end tests in Chromium (Playwright). First time: `npx playwright install chromium` |

## Project structure

```text
src/
  core/        Pure TypeScript domain logic: document model, commands, keyframes, timeline math,
               geometry, scene building, history, migrations. No DOM, fully unit-tested.
  storage/     IndexedDB persistence for projects, media blobs and cached previews.
  engine/      Browser runtime: media decoding (video/GIF/image/audio), the canvas renderer,
               audio preview, and the exporter.
  editor/      Editor controller (state, undo transactions, autosave, playback clock) and shortcuts.
  ui/          Vue components: projects home, editor layout, media panel, viewer, inspector, timeline.
test/          Vitest tests for core, storage and the Editor.
e2e/           Playwright end-to-end tests and small media fixtures.
docs/          Architecture, extension guide, testing guide, roadmap.
```

## Deploying

The build is static files, and is set up for [Cloudflare Pages](https://pages.cloudflare.com), which also works
with a private repository. Connect the repository under **Workers & Pages**, with:

- Build command: `npm run build`
- Output directory: `dist`

`public/_headers` sets the headers that let models use several CPU threads. Auto-captions and background removal
fetch their runtime from jsDelivr and their models from Hugging Face, on first use only.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — how the pieces fit together and why.
- [Extending the editor](docs/EXTENDING.md) — recipes for new clip types, inspector sections,
  shortcuts, file types, animatable properties and export formats.
- [Testing](docs/TESTING.md) — test layers and how to run them.
- [Roadmap](docs/ROADMAP.md) — known limitations and next steps.
