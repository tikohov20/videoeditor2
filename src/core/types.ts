/**
 * Serializable project document.
 *
 * Everything in here must be plain JSON: no Blobs, DOM objects, decoders or class
 * instances. Runtime-only data (decoded frames, object URLs, audio buffers) lives in
 * the engine layer and is looked up by id.
 *
 * Time is always expressed in integer-ish milliseconds (`TimeMs`).
 * Positions are in project pixels (the export resolution), with (0,0) at the top-left.
 */

export type Id = string;
export type TimeMs = number;

export const SCHEMA_VERSION = 1;

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
  background: string;
}

export interface Project {
  schemaVersion: number;
  id: Id;
  name: string;
  createdAt: number;
  updatedAt: number;
  settings: ProjectSettings;
  /** Imported media, keyed by id. The binary data is stored separately (see storage/). */
  assets: Record<Id, Asset>;
  /** Track order: index 0 is the TOP track (drawn last / on top). */
  tracks: Track[];
  /** Points in time the user marked on the ruler. */
  markers?: Marker[];
  /** Words recognised in each asset's sound, kept so they are only worked out once. */
  transcripts?: Record<Id, { model: string; language: string | null; words: TranscriptWord[] }>;
  /** All clips, keyed by id. A clip references its track via `trackId`. */
  clips: Record<Id, Clip>;
}

/** One recognised word. Times are in the source file. */
export interface TranscriptWord {
  text: string;
  start: TimeMs;
  end: TimeMs;
}

export interface Marker {
  id: Id;
  time: TimeMs;
}

export type AssetKind = 'image' | 'gif' | 'video' | 'audio';

export interface Asset {
  id: Id;
  name: string;
  kind: AssetKind;
  mimeType: string;
  size: number;
  /** Natural pixel size (visual assets only). */
  width?: number;
  height?: number;
  /** Intrinsic duration for time-based media (video, audio, gif loop). */
  durationMs?: number;
  /** True when a video file also has an audio track. */
  hasAudio?: boolean;
  /** This file is another asset played backwards. */
  reverseOf?: Id;
  /** High dynamic range video, which the editor shows in standard range. */
  hdr?: boolean;
  /** Frames per second of a video, as measured on import. */
  frameRate?: number;
  /** This file is another asset's sound with noise reduced. */
  denoiseOf?: Id;
  /** This file shows where the subject is in another asset: white is kept. Hidden from the media bin. */
  matteOf?: Id;
  createdAt: number;
}

export type TrackKind = 'visual' | 'audio';

export interface Track {
  id: Id;
  kind: TrackKind;
  name: string;
  hidden: boolean;
  muted: boolean;
  locked: boolean;
}

/** Transform values that can be animated with keyframes: all of them. */
export type AnimatableProp = 'x' | 'y' | 'width' | 'height' | 'scale' | 'rotation' | 'opacity';
export const ANIMATABLE_PROPS: readonly AnimatableProp[] = ['x', 'y', 'width', 'height', 'scale', 'rotation', 'opacity'];

/**
 * Visual transform. (x, y) is the CENTER of the clip in project pixels.
 * `width`/`height` are the unscaled box size, `scale` multiplies both (so scaling is
 * a single animatable value and aspect ratio is preserved by default).
 */
export interface Transform {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  /** Degrees, clockwise. */
  rotation: number;
  /** 0..1 */
  opacity: number;
}

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold';

export interface Keyframe {
  /** Time relative to the clip start. */
  time: TimeMs;
  value: number;
  /** Easing used for the segment that STARTS at this keyframe. */
  easing: Easing;
}

/** Everything that can hold keyframes: the transform, a media clip's volume, and filter values. */
export type KeyframeProp = AnimatableProp | 'volume' | `filter.${FilterProp}` | `mask.${MaskProp}`;

export type KeyframeMap = Partial<Record<KeyframeProp, Keyframe[]>>;

export interface ClipBase {
  id: Id;
  type: string;
  trackId: Id;
  name: string;
  /** Position on the timeline. */
  start: TimeMs;
  duration: TimeMs;
  /** Length of the fade from/to transparent and silent. Absent = no fade. */
  fadeIn?: TimeMs;
  fadeOut?: TimeMs;
}

export interface VisualClipBase extends ClipBase {
  transform: Transform;
  keyframes: KeyframeMap;
  flipX?: boolean;
  flipY?: boolean;
  filter?: ClipFilter;
  /** Blend into the clip that starts where this one ends. Inactive while no clip does. */
  transition?: ClipTransition;
  /** Share of the source removed from each side (media clips). The box always shows what remains. */
  crop?: Crop;
  /** How the clip mixes with what is below it. Absent = normal. */
  blendMode?: BlendMode;
  /** Show only part of the clip. */
  mask?: ClipMask;
  animIn?: ClipAnimation;
  animOut?: ClipAnimation;
  loop?: ClipLoop;
}

export interface Crop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type BlendMode =
  | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn'
  | 'hard-light' | 'soft-light' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';

export interface ClipMask {
  shape: ShapeKind;
  /** Center, as a share of the clip's box: 0.5 is the middle. */
  x: number;
  y: number;
  /** Size, as a share of the clip's box. */
  width: number;
  height: number;
  /** Softness of the edge, in project pixels at scale 1. */
  feather: number;
  invert?: boolean;
}

export type AnimationType =
  | 'fade' | 'slideUp' | 'slideDown' | 'slideLeft' | 'slideRight' | 'zoomIn' | 'zoomOut' | 'pop' | 'spin' | 'bounce'
  | 'typewriter' | 'words';

export interface ClipAnimation {
  type: AnimationType;
  duration: TimeMs;
}

export type LoopType = 'pulse' | 'wiggle' | 'float' | 'shake' | 'spin' | 'blink';

/** Motion that repeats for as long as the clip runs. */
export interface ClipLoop {
  type: LoopType;
  /** Length of one cycle. */
  period: TimeMs;
}

/** The mask values that can animate. */
export type MaskProp = 'x' | 'y' | 'width' | 'height' | 'feather';
export const MASK_PROPS: readonly MaskProp[] = ['x', 'y', 'width', 'height', 'feather'];

/** Colour and blur adjustments. Absent values are neutral. */
export interface ClipFilter {
  /** -1..1 */
  brightness?: number;
  /** -1..1 */
  contrast?: number;
  /** -1 (grey)..1 */
  saturation?: number;
  /** Degrees, -180..180 */
  hue?: number;
  /** -1 (cool)..1 (warm) */
  temperature?: number;
  /** -1 (green)..1 (magenta) */
  tint?: number;
  /** 0..1 */
  sepia?: number;
  /** 0..1 */
  vignette?: number;
  /** 0..1 */
  sharpen?: number;
  /** Project pixels. */
  blur?: number;
  /** Green screen: this colour turns transparent. Absent = off. */
  keyColor?: string;
  /** 0..1, how far from `keyColor` still counts as the key. */
  keySimilarity?: number;
  /** 0..1, how gradual the edge is. */
  keySmoothness?: number;
}

/** The filter values that can animate. */
export type FilterProp = 'brightness' | 'contrast' | 'saturation' | 'hue' | 'temperature' | 'tint' | 'sepia' | 'vignette' | 'sharpen' | 'blur';
export const FILTER_PROPS: readonly FilterProp[] = ['brightness', 'contrast', 'saturation', 'hue', 'temperature', 'tint', 'sepia', 'vignette', 'sharpen', 'blur'];

export type TransitionType =
  | 'dissolve' | 'dipBlack' | 'dipWhite' | 'wipeLeft' | 'wipeRight' | 'wipeUp' | 'wipeDown'
  | 'slideLeft' | 'slideRight' | 'slideUp' | 'slideDown' | 'zoom' | 'iris' | 'blur' | 'spin' | 'glitch';

export interface ClipTransition {
  type: TransitionType;
  /** Centered on the cut. Shortened in use if either clip is shorter. */
  duration: TimeMs;
}

/** A clip that plays an imported asset (image, gif, video or audio). */
export interface MediaClip extends VisualClipBase {
  type: 'media';
  assetId: Id;
  /** Offset into the source media where this clip begins (trim-in). */
  sourceStart: TimeMs;
  /** 0..2, linear gain. */
  volume: number;
  /** Source seconds played per timeline second. Absent = 1. */
  speed?: number;
  /** Keep the original pitch when `speed` is not 1. Absent = true. */
  keepPitch?: boolean;
  /** Asset whose picture says what to keep: the subject, with the background cut away. */
  matte?: Id;
  /** Plays only the sound of a video asset (see `separateAudio`). Lives on an audio track. */
  audioOnly?: boolean;
}

export interface TextStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  strokeColor: string;
  strokeWidth: number;
  /** Empty string = no background box. */
  background: string;
  /** Absent or empty = no shadow. */
  shadowColor?: string;
  /** Project pixels. */
  shadowBlur?: number;
}

export interface TextClip extends VisualClipBase {
  type: 'text';
  text: string;
  style: TextStyle;
  /** When each word is spoken (ms after the clip start), for captions shown word by word. */
  wordStarts?: TimeMs[];
  /** Part of the captions: exported as subtitles as well as drawn. */
  caption?: boolean;
}

export interface SolidClip extends VisualClipBase {
  type: 'solid';
  color: string;
  /** Stands in for media in a template, until the user fills it. */
  placeholder?: boolean;
}

export type ShapeKind =
  | 'rectangle' | 'rounded' | 'circle' | 'triangle' | 'diamond' | 'pentagon' | 'hexagon' | 'star'
  | 'heart' | 'cross' | 'chevron' | 'arrow' | 'doubleArrow' | 'bubble';

export interface ShapeClip extends VisualClipBase {
  type: 'shape';
  shape: ShapeKind;
  /** Empty string = no fill. */
  fill: string;
  stroke: string;
  /** Project pixels at scale 1. 0 = no outline. */
  strokeWidth: number;
  /** Project pixels at scale 1 (`rounded` only). */
  cornerRadius?: number;
}

/** Applies its filter to everything on the tracks below it, for as long as it runs. */
export interface AdjustmentClip extends VisualClipBase {
  type: 'adjustment';
}

export type Clip = MediaClip | TextClip | SolidClip | ShapeClip | AdjustmentClip;
export type ClipType = Clip['type'];
