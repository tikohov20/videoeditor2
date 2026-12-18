/** Small built-in inspector sections, registered on import. */
import { defineComponent, h } from 'vue';
import { useEditor } from '../context';
import { registerInspectorSection } from './registry';
import TransformSection from './TransformSection.vue';
import TextSection from './TextSection.vue';
import SpeedSection from './SpeedSection.vue';
import FadeSection from './FadeSection.vue';
import ShapeSection from './ShapeSection.vue';
import FilterSection from './FilterSection.vue';
import TransitionSection from './TransitionSection.vue';
import KeySection from './KeySection.vue';
import AudioToolsSection from './AudioToolsSection.vue';
import BackgroundSection from './BackgroundSection.vue';
import CropSection from './CropSection.vue';
import MaskSection from './MaskSection.vue';
import AnimationSection from './AnimationSection.vue';
import KeyframeButton from './KeyframeButton.vue';
import InspectorPanel from './InspectorPanel.vue';
import TimingSection from './TimingSection.vue';
import { clipVolumeAt } from '../../../core/keyframes';
import { clipAfter } from '../../../core/project';
import type { MediaClip, Project, SolidClip } from '../../../core/types';

const SolidSection = defineComponent({
  props: { clip: { type: Object as () => SolidClip, required: true } },
  setup(props) {
    const editor = useEditor();
    return () =>
      h(InspectorPanel, { id: 'color', title: 'Color' }, () => [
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
    const volume = () => clipVolumeAt(props.clip, editor.slowTime.value - props.clip.start);
    return () =>
      h(InspectorPanel, { id: 'audio', title: 'Volume' }, () => [
        h('label', { class: 'insp-inline' }, [
          'Volume',
          h('input', {
            type: 'range',
            min: 0,
            max: 2,
            step: 0.01,
            value: volume(),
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
            onInput: (e: Event) => editor.setAnimated(props.clip.id, 'volume', Number((e.target as HTMLInputElement).value), 'Volume'),
          }),
          h('span', { style: 'width:40px;text-align:right', class: 'muted', 'data-testid': 'volume-value' }, `${Math.round(volume() * 100)}%`),
          h(KeyframeButton, { clip: props.clip, prop: 'volume', nav: true }),
        ]),
        editor.audioProblems.value[props.clip.assetId] &&
          h('p', { class: 'warn-note', 'data-testid': 'audio-problem', style: 'margin:0;font-size:12px;color:var(--warn)' }, `This sound can't play. ${editor.audioProblems.value[props.clip.assetId]}`),
      ]);
  },
});

/** Any clip with a transform, except audio-only media. */
const hasVisual = (clip: MediaClip, project: { assets: Record<string, { kind: string }> }) =>
  'transform' in clip && (clip.type as string) !== 'adjustment' && (clip.type !== 'media' || (!clip.audioOnly && project.assets[clip.assetId]?.kind !== 'audio'));
/** Clips with a filter section: everything visual, and adjustment layers, which are nothing else. */
const hasFilter = (clip: MediaClip, project: Project) => (clip.type as string) === 'adjustment' || hasVisual(clip, project);
/** Crop needs pixels to cut: pictures and video. */
const hasPixels = (clip: MediaClip, project: Project) => hasVisual(clip, project) && clip.type === 'media';
const hasAudio = (clip: MediaClip, project: { assets: Record<string, { kind: string; hasAudio?: boolean }> }) => {
  const a = project.assets[clip.assetId];
  return !!a && (a.kind === 'audio' || !!a.hasAudio);
};

/** Anything that plays over time: everything except still images. */
const hasSpeed = (clip: MediaClip, project: { assets: Record<string, { kind: string }> }) => {
  const kind = project.assets[clip.assetId]?.kind;
  return !!kind && kind !== 'image';
};

/** Audio settings get their own tab, except on a sound clip, where they are what the clip is. */
const audioTab = (clip: MediaClip, project: Project) => (hasVisual(clip, project) ? 'audio' : 'main');
/** Fades sit with the animations, or with the sound when there is nothing to see. */
const fadeTab = (clip: MediaClip, project: Project) => (hasVisual(clip, project) ? 'animate' : 'main');
/** An adjustment layer is nothing but its filter. */
const filterTab = (clip: MediaClip) => ((clip.type as string) === 'adjustment' ? 'main' : 'effects');

registerInspectorSection({ id: 'text', title: 'Text', types: ['text'], component: TextSection, order: 10 });
registerInspectorSection({ id: 'shape', title: 'Shape', types: ['shape'], component: ShapeSection, order: 10 });
registerInspectorSection({ id: 'solid', title: 'Color', types: ['solid'], component: SolidSection, order: 10 });
registerInspectorSection({ id: 'transform', title: 'Transform', types: ['*'], component: TransformSection, order: 20, when: hasVisual as never });
registerInspectorSection({ id: 'crop', title: 'Crop', types: ['media'], component: CropSection, order: 22, when: hasPixels as never });
registerInspectorSection({ id: 'audio', title: 'Volume', types: ['media'], component: AudioSection, order: 30, when: hasAudio as never, tab: audioTab as never });
registerInspectorSection({ id: 'audio-tools', title: 'Audio tools', types: ['media'], component: AudioToolsSection, order: 31, when: hasAudio as never, tab: audioTab as never });
registerInspectorSection({ id: 'fade', title: 'Fade', types: ['*'], component: FadeSection, order: 40, tab: fadeTab as never });
registerInspectorSection({ id: 'timing', title: 'Timing', types: ['*'], component: TimingSection, order: 90 });
registerInspectorSection({ id: 'animation', title: 'Animation', types: ['*'], component: AnimationSection, order: 10, when: hasVisual as never, tab: 'animate' });
registerInspectorSection({ id: 'transition', title: 'Transition', types: ['*'], component: TransitionSection, order: 45, tab: 'animate', when: ((clip: MediaClip, project: Project) => hasVisual(clip, project) && !!clipAfter(project, clip)) as never });
registerInspectorSection({ id: 'filter', title: 'Filter', types: ['*'], component: FilterSection, order: 35, when: hasFilter as never, tab: filterTab as never });
registerInspectorSection({ id: 'mask', title: 'Mask', types: ['*'], component: MaskSection, order: 37, when: hasVisual as never, tab: 'effects' });
registerInspectorSection({ id: 'key', title: 'Green screen', types: ['media'], component: KeySection, order: 38, when: hasPixels as never, tab: 'effects' });
registerInspectorSection({ id: 'background', title: 'Background', types: ['media'], component: BackgroundSection, order: 39, when: hasPixels as never, tab: 'effects' });
registerInspectorSection({ id: 'speed', title: 'Speed', types: ['media'], component: SpeedSection, order: 25, when: hasSpeed as never, tab: 'speed' });
