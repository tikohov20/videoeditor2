# Roadmap & known limitations

## Known limitations

- **Reverse playback** is not supported yet.
- **Audio** has per-clip volume and fades, but no keyframed volume and no audio-only effects.
- **Preview copies** take extra storage (about the size of a 720p file per large video).
- **GIFs** are fully decoded on import into memory; very large GIFs use a lot of RAM.
- **Storage** lives in the browser profile. Clearing site data deletes projects. There is no
  project file export/import yet.
- **Codecs** depend on the browser: e.g. HEVC/ProRes import works only where the platform decodes
  them; Chromium builds without proprietary codecs can't do H.264.
- No masks, keyframed filters, adjustment layers or speed ramps yet. Transitions only blend picture;
  sound cuts hard at the cut. Pitch preservation favours speech and
  simple music; dense music at extreme speeds can sound smeared.

## Next steps (suggested order)

1. **Project file export/import** (`.vproj` zip with document + media) for backup and moving
   between browsers.
2. **Volume keyframes** (reuse the keyframe system with a `volume` property on media clips).
3. **Export progress UI** that survives navigating inside the app.
4. **Marquee selection and multi-track drag** on the timeline; ripple-move mode.
5. **Captions**: import SRT/VTT into text clips.
6. Mobile/touch layout.
