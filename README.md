# VideoEditor

Browser-first video editor built with Vue 3, TypeScript, Pinia, Canvas, WebCodecs, and Vite.

The current project is being prepared for an open-source MVP. It can import media, arrange layers on a canvas/timeline, edit basic transforms, add keyframes, preview playback, and export an MP4 in browsers with WebCodecs support.

## MVP Scope

- Import images, GIFs, and supported video files.
- Place imported media on a 1024x576 canvas.
- Move, resize, rotate, hide, rename, and reorder layers.
- Edit layer timing on a timeline.
- Add transform keyframes.
- Preview playback in-browser.
- Export a short MP4 render.

Non-goals for the first public MVP:

- Cloud storage, accounts, collaboration, or server-side rendering.
- Multi-project persistence.
- Advanced audio editing.
- Effects/plugin marketplace.
- Cross-browser export parity where WebCodecs is unavailable.

## Development

```bash
npm install
npm run dev
```

Useful checks:

```bash
npm test -- --run
npm run build
```

## Rewrite Direction

The rewrite should preserve the product idea, not the current internal architecture. The next version should split the editor into a pure project model, a deterministic render engine, media adapters, export adapters, and Vue UI shells.

See [docs/MVP_REWRITE_PLAN.md](docs/MVP_REWRITE_PLAN.md) for the proposed release path.

## Open Source Readiness

Before the first public release:

- Choose and add a license.
- Add contribution guidelines.
- Add browser support notes for WebCodecs and MP4 export.
- Replace bundled/demo assets if their licensing is unclear.
- Add end-to-end smoke tests for import, edit, playback, and export.
