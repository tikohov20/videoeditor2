# Roadmap & known limitations

## Known limitations

- **Reverse** makes a reversed copy of the file (up to 1920 px), so it takes a while on long videos and uses extra storage.
- **Crop** is set with numbers in the inspector; there are no drag handles on the preview.
- **Audio** has volume, keyframes, fades and transition cross-fades, but no audio-only effects.
- **Preview copies** take extra storage (about the size of a 720p file per large video).
- **GIFs** are fully decoded on import into memory; very large GIFs use a lot of RAM.
- **Storage** lives in the browser profile. Clearing site data deletes projects, so back up what matters
  (project menu > Back up to a file).
- **Codecs** depend on the browser: e.g. HEVC/ProRes import works only where the platform decodes
  them; Chromium builds without proprietary codecs can't do H.264.
- Masks, crop and green screen settings cannot be keyframed yet. No speed ramps. Pitch preservation favours speech and
  simple music; dense music at extreme speeds can sound smeared.

## Big features

Each of these is a project of its own. All can run on the user's device, keeping the app free of a
server, at the cost of a large one-time model download for the first three. A shared model loader with
progress and caching (Cache Storage or OPFS) should come first, along with a worker to run models in.

### Auto-captions
Turn speech into timed captions: the most-used feature of this kind for short videos.
- Run a speech model such as Whisper in a worker through WebGPU, falling back to WASM.
- Output `CaptionCue`s and reuse `addCaptions` (`core/captions.ts`), which file import already uses.
- Then: word-level timing with the `words` text animation, and caption style presets.
- Risks: a download in the hundreds of MB for good accuracy, and speed on machines without WebGPU.

### Silence and filler-word removal
Cut pauses and "um"s out of talking videos.
- Silence: can start without a model, using the waveform peaks already generated on import.
- Filler words: needs the word timing from auto-captions, so build it after that.
- Show proposed cuts for review before applying them, as one undo step.

### Background removal without a green screen
- Run a segmentation model per frame, and feed its mask into the existing compositor as a layer's alpha.
- Risks: heavy, and may not run in real time. Bake the result to a cached copy of the clip like Reverse
  does, rather than running it during playback.

### Noise reduction
Clean up poor microphone audio.
- Start from an RNNoise-style WASM model, baked to a cached copy of the audio.
- Add it as a per-clip option next to Volume.

### Auto-ducking and beat detection
- Ducking: lower music under speech by writing volume keyframes, which are already supported, so the
  result stays editable.
- Beats: detect them from decoded audio and add them as timeline markers, which clips already snap to.

### Templates
Ready-made project starting points with placeholders for the user's media.
- Mostly content to design. Needs a placeholder clip type and a gallery on the home screen.
- Backup files (`.vproj`) are a natural format to ship them in.

### Animated stickers
- Needs a licensed library of artwork, and support for animated WebP or Lottie.
- Animated GIFs already work as media, so a small built-in set could come first.

## Next steps (smaller)

1. **Crop handles on the preview**, and keyframes for crop and masks.
2. **Export progress** that survives navigating inside the app.
3. **Ripple-move mode** and dragging several clips across tracks.
4. **Mobile and touch layout.**
