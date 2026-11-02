/** Small built-in inspector sections, registered on import. */
import { defineComponent, h } from 'vue';
import { useEditor } from '../context';
import { registerInspectorSection } from './registry';
import TransformSection from './TransformSection.vue';
import TextSection from './TextSection.vue';
import SpeedSection from './SpeedSection.vue';
import FadeSection from './FadeSection.vue';
import ArrangeSection from './ArrangeSection.vue';
import ShapeSection from './ShapeSection.vue';
import FilterSection from './FilterSection.vue';
import TransitionSection from './TransitionSection.vue';
import { clipAfter } from '../../../core/project';
import type { MediaClip, Project, SolidClip } from '../../../core/types';

const SolidSection = defineComponent({
  props: { clip: { type: Object as () => SolidClip, required: true } },
  setup(props) {
    const editor = useEditor();
    return () =>
      h('div', { class: 'insp-section' }, [
        h('span', { class: 'section-title' }, 'Color'),
        h('label', { class: 'insp-inline' }, [
          h('input', {
            type: 'color',
            class: 'swatch',
            value: props.clip.color,
            onInput: (e: Event) => {
              if (!editor.inTransaction) editor.begin('Color');
              editor.updateClip(props.clip.id, { color: (e.target as HTMLInputElement).value }, 'Color');
            },
            onChange: () => editor.commit(),
          }),
          props.clip.color,
        ]),
      ]);
  },
});

const AudioSection = defineComponent({
  props: { clip: { type: Object as () => MediaClip, required: true } },
  setup(props) {
    const editor = useEditor();
    let dragging = false;
    return () =>
      h('div', { class: 'insp-section' }, [
        h('span', { class: 'section-title' }, 'Audio'),
        h('label', { class: 'insp-inline' }, [
          'Volume',
          h('input', {
            type: 'range',
            min: 0,
            max: 2,
            step: 0.01,
            value: props.clip.volume,
            style: 'flex:1',
            'data-testid': 'volume',
            onPointerdown: () => {
              dragging = true;
              editor.begin('Volume');
            },
            onPointerup: () => {
              if (dragging) editor.commit();
              dragging = false;
            },
            onInput: (e: Event) => editor.updateClip(props.clip.id, { volume: Number((e.target as HTMLInputElement).value) }, 'Volume'),
          }),
          h('span', { style: 'width:40px;text-align:right', class: 'muted' }, `${Math.round(props.clip.volume * 100)}%`),
        ]),
      ]);
  },
});

/** Any clip with a transform, except audio-only media. */
const hasVisual = (clip: MediaClip, project: { assets: Record<string, { kind: string }> }) =>
  'transform' in clip && (clip.type !== 'media' || (!clip.audioOnly && project.assets[clip.assetId]?.kind !== 'audio'));
const hasAudio = (clip: MediaClip, project: { assets: Record<string, { kind: string; hasAudio?: boolean }> }) => {
  const a = project.assets[clip.assetId];
  return !!a && (a.kind === 'audio' || !!a.hasAudio);
};

/** Anything that plays over time: everything except still images. */
const hasSpeed = (clip: MediaClip, project: { assets: Record<string, { kind: string }> }) => {
  const kind = project.assets[clip.assetId]?.kind;
  return !!kind && kind !== 'image';
};

registerInspectorSection({ id: 'text', title: 'Text', types: ['text'], component: TextSection, order: 10 });
registerInspectorSection({ id: 'shape', title: 'Shape', types: ['shape'], component: ShapeSection, order: 10 });
registerInspectorSection({ id: 'solid', title: 'Color', types: ['solid'], component: SolidSection, order: 10 });
registerInspectorSection({ id: 'transform', title: 'Transform', types: ['*'], component: TransformSection, order: 20, when: hasVisual as never });
registerInspectorSection({ id: 'arrange', title: 'Arrange', types: ['*'], component: ArrangeSection, order: 21, when: hasVisual as never });
registerInspectorSection({ id: 'speed', title: 'Speed', types: ['media'], component: SpeedSection, order: 25, when: hasSpeed as never });
registerInspectorSection({ id: 'audio', title: 'Audio', types: ['media'], component: AudioSection, order: 30, when: hasAudio as never });
registerInspectorSection({ id: 'filter', title: 'Filter', types: ['*'], component: FilterSection, order: 35, when: hasVisual as never });
registerInspectorSection({ id: 'transition', title: 'Transition', types: ['*'], component: TransitionSection, order: 45, when: ((clip: MediaClip, project: Project) => hasVisual(clip, project) && !!clipAfter(project, clip)) as never });
registerInspectorSection({ id: 'fade', title: 'Fade', types: ['*'], component: FadeSection, order: 40 });
