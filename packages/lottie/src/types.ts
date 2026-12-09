/**
 * The subset of the Lottie JSON format this package writes. Field names follow the Lottie
 * specification (https://lottie.github.io/lottie-spec/). Times are in frames.
 */

/** One cubic bezier path: vertices with in/out tangents relative to their vertex. */
export interface LottieBezier {
  c: boolean;
  v: number[][];
  i: number[][];
  o: number[][];
}

export interface EasingHandle {
  x: number[];
  y: number[];
}

export interface LottieKeyframe<V = number[]> {
  t: number;
  s: V;
  /** 1 = hold the value until the next keyframe. */
  h?: 1;
  /** Ease out of this keyframe (first control point of the segment). */
  o?: EasingHandle;
  /** Ease into the next keyframe (second control point of the segment). */
  i?: EasingHandle;
}

export interface StaticProperty<V> {
  a: 0;
  k: V;
  /** Slot id: players that support slots take the value from the animation's `slots` table. */
  sid?: string;
}

export interface AnimatedProperty<V = number[]> {
  a: 1;
  k: Array<LottieKeyframe<V>>;
}

export type ScalarProperty = StaticProperty<number> | AnimatedProperty<number[]>;
export type VectorProperty = StaticProperty<number[]> | AnimatedProperty<number[]>;
export type ShapeProperty = StaticProperty<LottieBezier> | AnimatedProperty<LottieBezier[]>;

export interface LottieTransform {
  a: VectorProperty;
  p: VectorProperty;
  s: VectorProperty;
  r: ScalarProperty;
  o: ScalarProperty;
}

export type ShapeItem =
  | { ty: 'gr'; nm?: string; it: ShapeItem[] }
  | { ty: 'sh'; nm?: string; ks: ShapeProperty }
  | { ty: 'fl'; nm?: string; c: VectorProperty; o: ScalarProperty; r: 1 | 2 }
  | {
      ty: 'st';
      nm?: string;
      c: VectorProperty;
      o: ScalarProperty;
      w: ScalarProperty;
      lc: 1 | 2 | 3;
      lj: 1 | 2 | 3;
      ml: number;
      d?: Array<{ n: 'd' | 'g' | 'o'; nm: string; v: ScalarProperty }>;
    }
  | ({ ty: 'gf'; nm?: string; o: ScalarProperty; r: 1 | 2 } & GradientFields)
  | ({
      ty: 'gs';
      nm?: string;
      o: ScalarProperty;
      w: ScalarProperty;
      lc: 1 | 2 | 3;
      lj: 1 | 2 | 3;
      ml: number;
    } & GradientFields)
  | { ty: 'tm'; nm?: string; s: ScalarProperty; e: ScalarProperty; o: ScalarProperty; m: 1 | 2 }
  | ({ ty: 'tr'; nm?: string } & LottieTransform);

export interface GradientFields {
  s: VectorProperty;
  e: VectorProperty;
  /** 1 = linear, 2 = radial. */
  t: 1 | 2;
  g: { p: number; k: StaticProperty<number[]> };
  h?: ScalarProperty;
  a?: ScalarProperty;
}

export interface LottieMask {
  nm: string;
  mode: 'a' | 's' | 'i' | 'n';
  inv: boolean;
  pt: ShapeProperty;
  o: ScalarProperty;
  x: ScalarProperty;
}

interface LayerBase {
  nm: string;
  ind: number;
  ip: number;
  op: number;
  ks: LottieTransform;
  parent?: number;
  /** Track matte mode applied to this layer (1 alpha, 2 inverted alpha, 3 luma, 4 inverted luma). */
  tt?: 1 | 2 | 3 | 4;
  /** Index of the matte layer (Lottie 1.0); the matte also sits directly above this layer. */
  tp?: number;
  /** 1 = this layer is a track matte and is not drawn by itself (lottie-web / Skottie convention). */
  td?: 1;
  /** Blend mode (outside Lottie 1.0, supported by lottie-web and Skottie). */
  bm?: number;
  hasMask?: boolean;
  masksProperties?: LottieMask[];
}

export interface ShapeLayer extends LayerBase {
  ty: 4;
  shapes: ShapeItem[];
}

export interface NullLayer extends LayerBase {
  ty: 3;
}

export interface PrecompLayer extends LayerBase {
  ty: 0;
  refId: string;
  /** Start time of the precomposition, frames. */
  st: number;
  w: number;
  h: number;
  sr: number;
}

/** A text document: what a text layer shows from its keyframe time on (bodymovin extension). */
export interface TextDocument {
  /** Font size, px. */
  s: number;
  /** `fName` of the font in `fonts.list`. */
  f: string;
  /** Text; lines are separated by "\r". */
  t: string;
  /** Justification: 0 left, 1 right, 2 centre. */
  j: 0 | 1 | 2;
  /** Tracking, 1/1000 em. */
  tr: number;
  /** Line height, px. */
  lh: number;
  /** Baseline shift, px. */
  ls: number;
  /** Fill colour, RGB 0..1. */
  fc?: number[];
  /** Stroke colour and width; `of` draws the stroke over the fill. */
  sc?: number[];
  sw?: number;
  of?: boolean;
  /** Text box size and top-left corner (box text wraps inside it). */
  sz?: [number, number];
  ps?: [number, number];
}

export interface TextAnimator {
  nm: string;
  s: Record<string, unknown>;
  a: Record<string, unknown>;
}

export interface TextLayer extends LayerBase {
  ty: 5;
  t: {
    d: { k: Array<{ s: TextDocument; t: number }>; sid?: string };
    p: Record<string, never>;
    m: { g: number; a: StaticProperty<number[]> };
    a: TextAnimator[];
  };
}

export interface LottieFont {
  /** Name text documents refer to. */
  fName: string;
  /** Family name embedded in the font file: players match it against the fonts the app ships. */
  fFamily: string;
  fStyle: string;
  /** Ascent, percent of the font size (where box text's first baseline sits below the box top). */
  ascent: number;
}

export type LottieLayer = ShapeLayer | NullLayer | PrecompLayer | TextLayer;

export interface PrecompAsset {
  id: string;
  nm: string;
  layers: LottieLayer[];
}

export interface LottieMarker {
  tm: number;
  cm: string;
  dr: number;
}

export interface LottieAnimation {
  v: string;
  nm: string;
  fr: number;
  ip: number;
  op: number;
  w: number;
  h: number;
  assets: PrecompAsset[];
  layers: LottieLayer[];
  markers?: LottieMarker[];
  /** Values apps can change at runtime, by slot id; properties refer to them with `sid`. */
  slots?: Record<string, LottieSlot>;
  /** Fonts of native text layers (bodymovin extension). */
  fonts?: { list: LottieFont[] };
}

export interface LottieSlot {
  p: StaticProperty<number | number[]> | { k: Array<{ s: TextDocument; t: number }> };
}
