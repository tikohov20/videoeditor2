import { describe, expect, it } from 'vitest';
import { loadProject } from '../../src/core/migrate';
import { createProject } from '../../src/core/project';

describe('loadProject', () => {
  it('keeps every part of a saved project, markers and transcripts included', () => {
    const p = {
      ...createProject('Kept'),
      markers: [{ id: 'm1', time: 1500 }],
      transcripts: { a1: { model: 'whisper', language: 'en', words: [{ text: 'hi', start: 0, end: 200 }] } },
    };
    const loaded = loadProject(JSON.parse(JSON.stringify(p)));
    expect(loaded).toEqual(p);
  });

  it('leaves out optional parts that are missing or malformed', () => {
    const loaded = loadProject({ ...createProject('Bare'), markers: 'nope', transcripts: null });
    expect('markers' in loaded).toBe(false);
    expect('transcripts' in loaded).toBe(false);
  });
});
