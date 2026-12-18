/**
 * Inspector sections per clip type. Register a component to add controls for a new clip type
 * (or extra controls for an existing one). Components receive the clip as the `clip` prop and
 * use `useEditor()` to make changes.
 */
import { markRaw, type Component } from 'vue';

/**
 * The inspector's tabs, in the order they are shown. `main` holds what the clip is (its text, shape or
 * picture), where it sits and how it is cropped; it is named after the clip's kind.
 */
export const INSPECTOR_TABS = ['main', 'animate', 'effects', 'audio', 'speed'] as const;
export type InspectorTab = (typeof INSPECTOR_TABS)[number];

export interface InspectorSection {
  id: string;
  title: string;
  /** Clip types this section applies to; `'*'` matches every type. */
  types: string[];
  /** Optional extra filter (e.g. only media clips that have audio). */
  when?: (clip: never, project: never) => boolean;
  /** The tab it is shown in; `main` by default. A function can pick per clip. */
  tab?: InspectorTab | ((clip: never, project: never) => InspectorTab);
  component: Component;
  order?: number;
}

export function sectionTab(s: InspectorSection, clip: unknown, project: unknown): InspectorTab {
  return typeof s.tab === 'function' ? s.tab(clip as never, project as never) : (s.tab ?? 'main');
}

const sections: InspectorSection[] = [];

export function registerInspectorSection(s: InspectorSection) {
  const i = sections.findIndex((x) => x.id === s.id);
  const entry = { ...s, component: markRaw(s.component) };
  if (i >= 0) sections[i] = entry;
  else sections.push(entry);
  sections.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function sectionsFor(type: string): readonly InspectorSection[] {
  return sections.filter((s) => s.types.includes(type) || s.types.includes('*'));
}
