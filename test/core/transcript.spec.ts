import { CAPTION_STYLES, fillerRanges, wordsToCues } from '../../src/core/transcript';
import * as cmd from '../../src/core/commands';
import { animate } from '../../src/core/animations';
import { createProject, createTextClip } from '../../src/core/project';

const w = (text: string, start: number, end = start + 200) => ({ text, start, end });

describe('wordsToCues', () => {
  it('breaks at sentence ends', () => {
    const cues = wordsToCues([w('Hello', 0), w('there.', 250), w('Next', 500), w('one', 750)]);
    expect(cues.map((c) => c.text)).toEqual(['Hello there.', 'Next one']);
  });

  it('breaks at long pauses, and keeps every word once, in order', () => {
    const words = [w('a', 0), w('b', 250), w('c', 3000), w('d', 3250)];
    const cues = wordsToCues(words);
    expect(cues.map((c) => c.text)).toEqual(['a b', 'c d']);
    expect(cues[1].start).toBe(3000);
    expect(cues.flatMap((c) => c.words)).toEqual(words);
  });

  it('keeps captions to a readable length', () => {
    const words = Array.from({ length: 40 }, (_, i) => w(`word${i}`, i * 250));
    const cues = wordsToCues(words);
    expect(cues.length).toBeGreaterThan(3);
    for (const c of cues) expect(c.text.length).toBeLessThanOrEqual(50);
  });

  it('holds very short captions long enough to read, without overlapping', () => {
    const cues = wordsToCues([w('Yes.', 0, 100), w('No.', 300, 400)]);
    expect(cues[0].end).toBe(300);
    expect(cues[1].end).toBe(1100);
  });

  it('copes with nothing', () => {
    expect(wordsToCues([])).toEqual([]);
  });
});

describe('fillerRanges', () => {
  it('finds filler sounds, with punctuation, but not real words', () => {
    const r = fillerRanges([w('So', 0), w('um,', 500, 700), w('like', 800), w('Uhh...', 1200, 1400), w('umbrella', 2000)], 30);
    expect(r).toEqual([{ start: 470, end: 730 }, { start: 1170, end: 1430 }]);
  });
});

describe('captions from speech', () => {
  it('can time words to the speech, and apply a style', () => {
    const project = createProject('C');
    const yellow = CAPTION_STYLES.find((s) => s.id === 'yellow')!.style;
    const { project: p, ids } = cmd.addCaptions(project, [{ start: 1000, end: 3000, text: 'one two', words: [{ start: 1000 }, { start: 2500 }] }], { style: yellow, wordByWord: true });
    const clip = p.clips[ids[0]] as ReturnType<typeof createTextClip>;
    expect(clip.style.color).toBe('#ffe14d');
    expect(clip.wordStarts).toEqual([0, 1500]);
    expect(animate(clip, clip.transform, 100, p.settings).reveal?.amount).toBeCloseTo(0.5);
    expect(animate(clip, clip.transform, 1600, p.settings).reveal).toBeTruthy();
    expect(animate(clip, clip.transform, 1600, p.settings).reveal?.amount).toBeGreaterThan(0.99);
  });
});
