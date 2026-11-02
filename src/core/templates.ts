/**
 * Ready-made projects. Placeholder clips mark where the user's media goes: select one and add media,
 * or drop media on it, and it takes the placeholder's place, length and effects.
 */
import * as cmd from './commands';
import { createProject, createShapeClip, createSolidClip, createTextClip, SHAPE_PRESETS } from './project';
import { overlaps } from './timeline';
import type { Clip, Id, Project, ProjectSettings, TextStyle, TimeMs, TransitionType } from './types';

const PLACEHOLDER_COLOR = '#2a2f3a';

export interface Template {
  id: string;
  name: string;
  description: string;
  settings: Pick<ProjectSettings, 'width' | 'height'>;
  build(project: Project): Project;
}

function placeholder(p: Project, trackId: Id, start: TimeMs, duration: TimeMs, label: string, transition?: TransitionType): Clip {
  return {
    ...createSolidClip(p, trackId, start, PLACEHOLDER_COLOR),
    duration,
    name: label,
    placeholder: true,
    ...(transition ? { transition: { type: transition, duration: 600 } } : {}),
  };
}

function text(p: Project, trackId: Id, start: TimeMs, duration: TimeMs, value: string, y: number, style: Partial<TextStyle>, extra: object = {}): Clip {
  const base = createTextClip(p, trackId, start, value, style);
  const fontSize = base.style.fontSize;
  return {
    ...base,
    duration,
    transform: { ...base.transform, y: Math.round(p.settings.height * y), height: Math.round(fontSize * base.style.lineHeight * 1.2), width: Math.round(p.settings.width * 0.88) },
    ...extra,
  };
}

/** Bottom track holds media; a new track above it holds everything drawn on top. */
function withLayers(p: Project, clips: (lower: Id, upper: Id, doc: Project) => Clip[]): Project {
  const lower = p.tracks[0].id;
  const added = cmd.addTrack(p, 'visual', 0);
  let doc = added.project;
  for (const c of clips(lower, added.trackId, doc)) {
    // Clips that run at the same time need tracks of their own, higher up.
    let trackId = c.trackId;
    if (overlaps(doc, trackId, c.start, c.duration)) {
      const above = doc.tracks.find((t) => t.id !== lower && !overlaps(doc, t.id, c.start, c.duration));
      if (above) trackId = above.id;
      else {
        const extra = cmd.addTrack(doc, 'visual', 0);
        doc = extra.project;
        trackId = extra.trackId;
      }
    }
    doc = cmd.replaceClip(doc, { ...c, trackId });
  }
  return doc;
}

const shape = (id: string) => SHAPE_PRESETS.find((s) => s.id === id)!;

export const TEMPLATES: readonly Template[] = [
  {
    id: 'intro',
    name: 'Video intro',
    description: 'Footage with an animated title over it',
    settings: { width: 1920, height: 1080 },
    build: (p) =>
      withLayers(p, (lower, upper, doc) => [
        placeholder(doc, lower, 0, 5000, 'Your footage'),
        text(doc, upper, 500, 4000, 'Your title', 0.45, { fontSize: 140, fontWeight: 800 }, { animIn: { type: 'slideUp', duration: 600 }, animOut: { type: 'fade', duration: 400 } }),
        text(doc, upper, 1000, 3500, 'A short subtitle', 0.6, { fontSize: 56, fontWeight: 500 }, { animIn: { type: 'fade', duration: 600 }, animOut: { type: 'fade', duration: 400 } }),
      ]),
  },
  {
    id: 'short',
    name: 'Vertical short',
    description: '9:16 clip with a hook and a caption',
    settings: { width: 1080, height: 1920 },
    build: (p) =>
      withLayers(p, (lower, upper, doc) => [
        placeholder(doc, lower, 0, 8000, 'Your clip'),
        text(doc, upper, 0, 3000, 'WAIT FOR IT', 0.14, { fontSize: 110, fontWeight: 900, strokeColor: '#000000', strokeWidth: 8 }, { animIn: { type: 'pop', duration: 400 } }),
        text(doc, upper, 3000, 5000, 'Your caption goes here', 0.82, { fontSize: 64, fontWeight: 700, background: 'rgba(0,0,0,0.6)' }, { animIn: { type: 'words', duration: 900 } }),
      ]),
  },
  {
    id: 'slideshow',
    name: 'Photo slideshow',
    description: 'Four pictures with dissolves and a closing line',
    settings: { width: 1920, height: 1080 },
    build: (p) =>
      withLayers(p, (lower, upper, doc) => [
        placeholder(doc, lower, 0, 4000, 'Photo 1', 'dissolve'),
        placeholder(doc, lower, 4000, 4000, 'Photo 2', 'dissolve'),
        placeholder(doc, lower, 8000, 4000, 'Photo 3', 'dissolve'),
        placeholder(doc, lower, 12000, 4000, 'Photo 4'),
        text(doc, upper, 12500, 3500, 'Thanks for watching', 0.85, { fontSize: 72, fontWeight: 600 }, { animIn: { type: 'fade', duration: 600 } }),
      ]),
  },
  {
    id: 'quote',
    name: 'Square quote',
    description: '1:1 quote card with no media needed',
    settings: { width: 1080, height: 1080 },
    build: (p) =>
      withLayers(p, (lower, upper, doc) => [
        { ...createSolidClip(doc, lower, 0, '#1e293b'), duration: 6000 },
        text(doc, upper, 300, 5700, '“Your quote goes here, in a few well chosen words.”', 0.45, { fontSize: 72, fontWeight: 700, fontFamily: 'Georgia, "Times New Roman", serif' }, { animIn: { type: 'typewriter', duration: 2000 } }),
        text(doc, upper, 2500, 3500, 'Author name', 0.72, { fontSize: 44, fontWeight: 400, color: '#cbd5e1' }, { animIn: { type: 'fade', duration: 500 } }),
      ]),
  },
  {
    id: 'lower-third',
    name: 'Interview',
    description: 'Footage with a name banner',
    settings: { width: 1920, height: 1080 },
    build: (p) =>
      withLayers(p, (lower, upper, doc) => {
        const bar = createShapeClip(doc, upper, 800, shape('rectangle'));
        return [
          placeholder(doc, lower, 0, 10000, 'Your interview'),
          { ...bar, duration: 4000, name: 'Name banner', fill: '#2563eb', transform: { ...bar.transform, x: 420, y: 900, width: 720, height: 130 }, animIn: { type: 'slideRight', duration: 400 }, animOut: { type: 'slideLeft', duration: 400 } },
        ] as Clip[];
      }),
  },
];

export function projectFromTemplate(template: Template, name: string): Project {
  return template.build(createProject(name, template.settings));
}
