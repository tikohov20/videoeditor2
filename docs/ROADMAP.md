# Roadmap & known limitations

## Known limitations

- **Reverse** makes a reversed copy of the file (up to 1920 px), so it takes a while on long videos and uses extra storage.
- **Audio** has volume, keyframes, fades and transition cross-fades, but no audio-only effects.
- **Preview copies** take extra storage (about the size of a 720p file per large video).
- **GIFs** are fully decoded on import into memory; very large GIFs use a lot of RAM.
- **Storage** lives in the browser profile. Clearing site data deletes projects, so back up what matters
  (project menu > Back up to a file).
- **Codecs** depend on the browser: e.g. HEVC/ProRes import works only where the platform decodes
  them; Chromium builds without proprietary codecs can't do H.264.
- Crop and green screen settings cannot be keyframed yet (an animated rectangle mask gives a moving crop). No speed ramps. Pitch preservation favours speech and
  simple music; dense music at extreme speeds can sound smeared.

## What the model-backed features are limited by

- **Auto-captions:** accuracy is that of Whisper tiny or base, and it gives no progress while listening. The
  first use downloads 41 MB or 77 MB from Hugging Face; after that it works from the browser's cache, and
  media never leaves the device.
- **Filler words** depend on the transcript, and Whisper tends to leave "um" and "uh" out of it, so many will
  not be found. Removing pauses does not have this limit.
- **Background removal** uses a 26 MB portrait model on the CPU, because it gave badly wrong masks on WebGPU.
  It suits people, and video is slow: about 8 seconds of work per second of footage on the Mac it was measured on, or 20 without cross-origin isolation (Safari, for example). The cut-out is
  512 px and 15 fps, so fast movement can lag at the edges.
- **Noise reduction** is spectral gating, not a model: good on steady hiss, hum or fans, not on traffic or voices.
- **Beat detection** finds a steady pulse from waveform peaks at 50 per second, so it suits music with clear
  percussion, and markers can be up to 20 ms off.
- **Animated stickers** are emoji with looping motion. A library of drawn stickers would need licensed artwork.

## Next steps

1. **Faster models:** WebGPU for background removal needs the wrong-mask problem found and fixed first.
2. **Better captions:** split and merge captions on the timeline, a transcript view to edit from, and more
   styles, including highlighting the current word.
3. **Better noise reduction:** an RNNoise-style model for speech over non-steady noise.
4. **Beat sync:** cut clips to the beat markers automatically.
5. **Template gallery with previews**, and saving your own projects as templates.
6. **Crop and green screen keyframes**, and smooth speed ramps.
7. **Touch gestures:** pinch to zoom the preview (the timeline pinches already), and a bar of clip actions
   at the bottom on phones. The phone layout is only tested in an emulated phone browser so far.
