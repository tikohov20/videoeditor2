import { captionCues, toSrt, toWebVtt } from '../../src/core/subtitles';
import * as cmd from '../../src/core/commands';
import { createProject, createTextClip } from '../../src/core/project';
import { planFastExport } from '../../src/engine/export/fastExport';
import { codecName, decodeAdvice, describeError } from '../../src/engine/media/codecs';
import { projectWith } from './fixtures';

describe('subtitle files', () => {
  const cues = [
    { start: 500, end: 1500, text: 'Hello' },
    { start: 3661001, end: 3662000, text: 'Two\nlines' },
  ];

  it('writes SRT with commas and numbering', () => {
    expect(toSrt(cues)).toBe('1\n00:00:00,500 --> 00:00:01,500\nHello\n\n2\n01:01:01,001 --> 01:01:02,000\nTwo\nlines\n');
  });

  it('writes WebVTT with a header and dots', () => {
    expect(toWebVtt(cues)).toBe('WEBVTT\n\n00:00:00.500 --> 00:00:01.500\nHello\n\n01:01:01.001 --> 01:01:02.000\nTwo\nlines\n');
  });

  it('takes only caption clips, relative to the export range', () => {
    const project = createProject('S');
    const { project: p } = cmd.addCaptions(project, [{ start: 1000, end: 2000, text: 'a' }, { start: 5000, end: 6000, text: 'b' }]);
    const other = createTextClip(p, p.tracks[1].id, 0, 'not a caption');
    const withText = cmd.insertClip(p, other, { trackId: p.tracks[1].id });
    expect(captionCues(withText).map((c) => c.text)).toEqual(['a', 'b']);
    expect(captionCues(withText, 1500, 5500)).toEqual([{ start: 0, end: 500, text: 'a' }, { start: 3500, end: 4000, text: 'b' }]);
  });
});

describe('planFastExport', () => {
  function fullFrameVideo() {
    const made = projectWith('video', [{ start: 0 }]);
    const asset = { ...Object.values(made.project.assets)[0], frameRate: 30, width: 1920, height: 1080 };
    const project = { ...made.project, assets: { [asset.id]: asset } };
    return { project, id: made.clipIds[0] };
  }
  const opts = { width: 1920, height: 1080, fps: 30, from: 0, to: 10_000, includeAudio: true };

  it('copies one untouched video that fills the frame', () => {
    const { project } = fullFrameVideo();
    expect(planFastExport(project, opts)).toMatchObject({ sourceFrom: 0, sourceTo: 10 });
    expect(planFastExport(project, { ...opts, from: 2000, to: 5000 })).toMatchObject({ sourceFrom: 2, sourceTo: 5 });
  });

  it('renders as soon as anything changes the picture or sound', () => {
    const { project, id } = fullFrameVideo();
    const changes = [
      cmd.updateClip(project, id, { filter: { sepia: 1 } } as never),
      cmd.setClipSpeed(project, id, 2),
      cmd.updateClip(project, id, { fadeIn: 500 } as never),
      cmd.updateClip(project, id, { volume: 0.5 } as never),
      cmd.setTransform(project, id, { x: 100 }, 0),
      cmd.insertClip(project, createTextClip(project, project.tracks[0].id, 0), { start: 0 }),
    ];
    for (const p of changes) expect(planFastExport(p, opts)).toBeNull();
    expect(planFastExport(project, { ...opts, width: 1280, height: 720 })).toBeNull();
    expect(planFastExport(project, { ...opts, fps: 60 })).toBeNull();
    expect(planFastExport(project, { ...opts, transparent: true })).toBeNull();
    // A smaller video scaled up to fill the frame still needs rendering at the larger size.
    const small = { ...project, assets: Object.fromEntries(Object.entries(project.assets).map(([k, a]) => [k, { ...a, width: 640, height: 360 }])) };
    expect(planFastExport(small, opts)).toBeNull();
  });
});

describe('error explanations', () => {
  it('name codecs in everyday terms', () => {
    expect(codecName('hevc')).toBe('HEVC (H.265)');
    expect(codecName('pcm-s16')).toBe('uncompressed PCM');
    expect(codecName(null)).toBe('an unknown format');
  });

  it('say what to do', () => {
    expect(decodeAdvice('video', 'hevc')).toMatch(/hardware.*Firefox does not.*H.264/s);
    expect(decodeAdvice('audio', 'dts')).toMatch(/not supported in browsers/);
  });

  it('translate browser errors', () => {
    expect(describeError(new DOMException('x', 'QuotaExceededError'))).toMatch(/not enough space/);
    expect(describeError(new DOMException('x', 'NotReadableError'))).toMatch(/could not be read/);
    expect(describeError(new Error('plain'))).toBe('plain');
  });
});
