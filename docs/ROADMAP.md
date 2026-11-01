# Roadmap & known limitations

## Known limitations

- **Export runs on the main thread.** It yields between frames so the UI stays responsive, but
  heavy projects make the tab busy. Next step: move the export loop into a Worker (`core/` and the
  renderer already work with `OffscreenCanvas`).
- **Playback speed / reverse** are not supported yet (clips play at 1×).
- **Audio** is per-clip volume only: no fades, no keyframed volume, no audio-only effects.
- **GIFs** are fully decoded on import into memory; very large GIFs use a lot of RAM.
- **Storage** lives in the browser profile. Clearing site data deletes projects. There is no
  project file export/import yet.
- **Codecs** depend on the browser: e.g. HEVC/ProRes import works only where the platform decodes
  them; Chromium builds without proprietary codecs can't do H.264.
- No transitions, filters/effects, masks, or speed ramps yet.

## Next steps (suggested order)

1. **Project file export/import** (`.vproj` zip with document + media) for backup and moving
   between browsers.
2. **Transitions** (cross-fade, slide) between adjacent clips on a track. Model as a property on
   the clip edge, render by drawing both clips with eased opacity/transform.
3. **Speed control** (0.25×–4×), including the audio time-stretch for preview/export.
4. **Audio fades & volume keyframes** (reuse the keyframe system with a `volume` property on media clips).
5. **Export in a Worker** with a progress UI that survives navigating inside the app.
6. **Filters** (brightness, contrast, saturation, blur) via `ctx.filter` per clip, as animatable props.
7. **Marquee selection and multi-track drag** on the timeline; ripple-move mode.
8. **Captions**: import SRT/VTT into text clips.
9. Mobile/touch layout.
