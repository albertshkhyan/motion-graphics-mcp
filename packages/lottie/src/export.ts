import path from 'node:path';
import {
  BUILTIN_FONT_DIR,
  createEngineContext,
  evaluateLayerProperty,
  parsePath,
  pointOnPath,
  prepareMorph,
  rectPath,
  shapeToPath,
  textGlyphStates,
  wrapText,
  type EngineContext,
  type Subpath,
} from '@motion-graphics-mcp/animation-engine';
import { MgmError } from '@motion-graphics-mcp/core';
import { SLOT_PROPERTIES, SLOT_VALUE_TYPES, type AnimValue, type Composition, type GroupLayer, type Layer, type Paint, type Project, type ShapeLayer, type Slot, type SlotKind, type SlotProperty, type SlotTarget, type Stroke, type TextLayer, type Track, type ValueKind } from '@motion-graphics-mcp/scene-schema';
import { applyModifiers, asNumber, asVec2, defaultInterpolator, evaluateTrack, frameCount, parseColor, resolveEasing, sortedKeyframes } from '@motion-graphics-mcp/timeline';
import { checkSlots } from '@motion-graphics-mcp/visual-qa';
import { easingPieces } from './bezier-fit.js';
import { lerpSubpaths, LINEAR_EASE, maxPointDelta, pathProperties, sameGeometry, structureKey, toLottieBezier, translateSubpaths, type PathKey } from './paths.js';
import { asScalar, asVector, sampledProperty, splitColor, staticScalar, staticVector, vectorProperty, type BakedProperty, type PropertyContext, type Vec } from './props.js';
import { loadFont } from './fonts.js';
import type { GradientFields, LottieAnimation, LottieFont, LottieLayer, LottieMask, LottieTransform, NullLayer, PrecompAsset, PrecompLayer, ScalarProperty, ShapeItem, ShapeLayer as LottieShapeLayer, ShapeProperty, TextAnimator, TextDocument, TextLayer as LottieTextLayer, VectorProperty } from './types.js';

/** bodymovin version written to `v`; players use it to pick their parsing rules. */
export const LOTTIE_VERSION = '5.12.0';

/**
 * Groups and the camera become precompositions. Precomps clip to their size, so they are made large and
 * their content is shifted to the middle by a root null layer.
 */
const CONTAINER_SIZE = 32768;
const CONTAINER_OFFSET = CONTAINER_SIZE / 2;

/** Largest accepted difference between the Lottie value and the engine value, per property type. */
export const TOLERANCES = {
  /** Pixels. */
  position: 0.05,
  /** Percent. */
  scale: 0.05,
  /** Degrees. */
  rotation: 0.05,
  /** Percent. */
  opacity: 0.1,
  /** Colour channel, 0..1. */
  color: 0.002,
  /** Pixels. */
  width: 0.02,
  /** Percent. */
  trim: 0.05,
  /** Pixels (path control points). */
  path: 0.05,
} as const;

export interface ExportNote {
  layerId: string | null;
  layerName: string | null;
  feature: string;
  detail: string;
}

export interface Omission extends ExportNote {
  /** What was left out: the whole layer, its effects, its matte, or a composition-level feature. */
  scope: 'layer' | 'effect' | 'mask' | 'composition';
}

export interface LottieExportReport {
  target: string;
  composition: string;
  width: number;
  height: number;
  fps: number;
  /** Frame count (the animation's `op`). */
  frames: number;
  durationSeconds: number;
  layers: { total: number; exported: number; omitted: number; hidden: number };
  keyframes: number;
  /** Properties written as per-frame samples instead of eased keyframes, with the reason. */
  sampled: BakedProperty[];
  omitted: Omission[];
  approximated: ExportNote[];
  /** Slots written to the file, with their default values in Lottie units. */
  slots: ExportedSlot[];
  /** How text was written: glyph outlines (default) or native text layers. */
  text: 'outlines' | 'native';
  /** Fonts of native text layers: the app must ship each file, or the player draws another font. */
  fonts: ExportedFont[];
}

export interface ExportedFont {
  /** `fName` in the file. */
  name: string;
  /** Family embedded in the font file, which players match. */
  family: string;
  style: string;
  weight: number;
  /** The font file: relative to the project for imported fonts, or the engine's built-in file. */
  file: string;
  origin: 'built-in' | 'project';
  /** Text layers that use it. */
  layers: string[];
}

export interface ExportedSlot {
  id: string;
  label: string;
  kind: SlotKind;
  /** Lottie value type: which Skottie setter changes it (setColorSlot, setScalarSlot, setVec2Slot, setTextSlot). */
  type: 'color' | 'scalar' | 'vec2' | 'text';
  /** Default in Lottie units: colour [r, g, b, 1] in 0..1, opacity 0..100, scale in percent, degrees, pixels; text: the string. */
  default: number | number[] | string;
  /** Properties in the file that carry the slot id. */
  properties: number;
  targets: SlotTarget[];
}

export interface LottieExportResult {
  animation: LottieAnimation;
  report: LottieExportReport;
}

const BLEND: Record<string, number> = {
  normal: 0,
  multiply: 1,
  screen: 2,
  overlay: 3,
  darken: 4,
  lighten: 5,
  'color-dodge': 6,
  'color-burn': 7,
  'hard-light': 8,
  'soft-light': 9,
  difference: 10,
  exclusion: 11,
};

const LINE_CAP = { butt: 1, round: 2, square: 3 } as const;
/** Font style names by CSS weight, as `fStyle` (players read the weight from it). */
const WEIGHT_STYLES: Record<number, string> = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };
const LINE_JOIN = { miter: 1, round: 2, bevel: 3 } as const;

const PRIMITIVE_PARAMS: Record<string, string[]> = {
  rect: ['shape.width', 'shape.height', 'shape.cornerRadius'],
  ellipse: ['shape.width', 'shape.height'],
  polygon: ['shape.radius'],
  star: ['shape.innerRadius', 'shape.outerRadius'],
};

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

function animated(track: Track | undefined): boolean {
  return !!track && (track.keyframes.length > 0 || track.modifiers.length > 0);
}

/** Same rules as the engine's track evaluation, for tracks that do not belong to a layer (camera). */
function evalTrackValue(track: Track | undefined, base: AnimValue, kind: ValueKind, time: number): AnimValue {
  if (!track) return base;
  if (track.keyframes.length === 0) return applyModifiers(base, track.modifiers, time, kind);
  return evaluateTrack(track, time, defaultInterpolator(kind), kind) ?? base;
}

function colorVec(v: AnimValue | null): Vec {
  const [r, g, b, a] = parseColor(String(v ?? '#000000'));
  return [r / 255, g / 255, b / 255, a];
}

function unwrapDegrees(values: number[]): number[] {
  const out: number[] = [];
  let offset = 0;
  values.forEach((v, i) => {
    if (i > 0) {
      const prev = values[i - 1]!;
      const d = v - prev;
      if (d > 180) offset -= 360;
      else if (d < -180) offset += 360;
    }
    out.push(v + offset);
  });
  return out;
}

function identityTransform(position: [number, number] = [0, 0]): LottieTransform {
  return { a: staticVector([0, 0]), p: staticVector(position), s: staticVector([100, 100]), r: staticScalar(0), o: staticScalar(100) };
}

function groupTransform(): ShapeItem {
  return { ty: 'tr', ...identityTransform() };
}

function gradientFields(paint: Exclude<Paint, string>): GradientFields {
  let last = 0;
  const stops = paint.stops.map((s) => {
    // SVG clamps a stop offset that is smaller than an earlier one.
    last = Math.max(last, s.offset);
    const [r, g, b, a] = parseColor(s.color);
    return { offset: last, rgb: [r / 255, g / 255, b / 255], a };
  });
  const k: number[] = [];
  for (const s of stops) k.push(r4(s.offset), r4(s.rgb[0]!), r4(s.rgb[1]!), r4(s.rgb[2]!));
  if (stops.some((s) => s.a < 1)) for (const s of stops) k.push(r4(s.offset), r4(s.a));
  const g = { p: stops.length, k: { a: 0 as const, k } };
  if (paint.type === 'linearGradient') return { s: staticVector([...paint.from]), e: staticVector([...paint.to]), t: 1, g };
  return { s: staticVector([...paint.center]), e: staticVector([paint.center[0] + paint.radius, paint.center[1]]), t: 2, g, h: staticScalar(0), a: staticScalar(0) };
}

type ResolvedPaint = { kind: 'color'; c: VectorProperty; o: ScalarProperty } | { kind: 'gradient'; fields: GradientFields };

interface StrokeItems {
  item: ShapeItem;
  trim: ShapeItem | null;
}

/** The composition a target names: a composition id, or "sequence" when it has a single scene. */
export function resolveLottieTarget(project: Project, target: string): { composition: Composition; duration: number } {
  if (target === 'sequence') {
    if (project.scenes.length > 1) {
      throw new MgmError('UNSUPPORTED_FEATURE', `The sequence has ${project.scenes.length} scenes; a Lottie file holds one composition.`, {
        hint: `Export each scene's composition by id instead (target: ${project.scenes.map((s) => `"${s.compositionId}"`).join(', ')}).`,
      });
    }
    const scene = project.scenes[0];
    const composition = scene ? project.compositions.find((c) => c.id === scene.compositionId) : project.compositions[0];
    if (!composition) throw new MgmError('NOT_FOUND', 'The sequence has no composition to export');
    return { composition, duration: scene?.duration ?? composition.duration };
  }
  const composition = project.compositions.find((c) => c.id === target);
  if (!composition) {
    throw new MgmError('NOT_FOUND', `Composition "${target}" not found`, { hint: `Use one of: ${project.compositions.map((c) => c.id).join(', ')}, or "sequence".` });
  }
  return { composition, duration: composition.duration };
}

class LottieExporter {
  readonly fps: number;
  readonly op: number;
  readonly ctx: PropertyContext;
  readonly assets: PrecompAsset[] = [];
  readonly omitted: Omission[] = [];
  readonly approximated: ExportNote[] = [];
  readonly counts = { total: 0, exported: 0, omitted: 0, hidden: 0 };
  private assetIds = new Set<string>();
  /** Slot of each target, keyed by layer id and property. */
  private slotOf = new Map<string, Slot>();
  /** Value written for each slot that some exported property uses (and, for text, the slot table's text document). */
  private slotUses = new Map<string, { value: number | number[] | string; table?: unknown }>();
  /** Fonts of native text layers, by `fName`. */
  private fonts = new Map<string, LottieFont & { report: ExportedFont }>();

  constructor(
    readonly project: Project,
    readonly engine: EngineContext,
    readonly comp: Composition,
    readonly duration: number,
    readonly projectDir: string,
    readonly textMode: 'outlines' | 'native' = 'outlines',
  ) {
    this.fps = comp.fps;
    this.op = frameCount(duration, comp.fps);
    this.ctx = { fps: this.fps, lastFrame: this.op, baked: [], keyframes: { count: 0 } };
    const errors = checkSlots(comp).filter((i) => i.severity === 'error');
    if (errors.length) {
      throw new MgmError('INVALID_INPUT', `The slots of ${comp.id} cannot be exported: ${errors.map((e) => e.message).join('; ')}`, { hint: errors[0]!.fix ?? 'Fix the slots with set_slot or remove_slot.', details: errors });
    }
    for (const slot of comp.slots) for (const t of slot.targets) this.slotOf.set(`${t.layerId}\u0000${t.property}`, slot);
  }

  /** Give a property its slot id when the layer's property is a slot target. Slot targets are static (checked above). */
  private slotted<P extends { a: 0 | 1; k: unknown; sid?: string }>(layer: Layer, property: SlotProperty, prop: P): P {
    const slot = this.slotOf.get(`${layer.id}\u0000${property}`);
    if (!slot || prop.a !== 0) return prop;
    prop.sid = slot.id;
    const use = this.slotUses.get(slot.id);
    if (!use) this.slotUses.set(slot.id, { value: structuredClone(prop.k) as number | number[] });
    else if (JSON.stringify(use.value) !== JSON.stringify(prop.k)) this.approx(layer, 'slot-default', `"${property}" of this layer is ${JSON.stringify(prop.k)} in the file, but slot "${slot.id}" defaults to ${JSON.stringify(use.value)}; players with slots draw the default.`);
    return prop;
  }

  private omit(layer: Layer | null, scope: Omission['scope'], feature: string, detail: string): void {
    this.omitted.push({ layerId: layer?.id ?? null, layerName: layer?.name ?? null, scope, feature, detail });
  }

  private approx(layer: Layer | null, feature: string, detail: string): void {
    this.approximated.push({ layerId: layer?.id ?? null, layerName: layer?.name ?? null, feature, detail });
  }

  // -------------------------------------------------------------------------
  // properties
  // -------------------------------------------------------------------------

  private layerVector(layer: Layer, property: string, map: (v: AnimValue) => Vec, tolerance: number, extra: Partial<Parameters<typeof vectorProperty>[1]> = {}) {
    const fallback: AnimValue = 0;
    return vectorProperty(this.ctx, {
      layerId: layer.id,
      property,
      track: layer.tracks[property],
      toLottie: map,
      sample: (t) => map(evaluateLayerProperty(layer, property, t) ?? fallback),
      tolerance,
      ...extra,
    });
  }

  private transform(layer: Layer, offset: [number, number] = [0, 0]): LottieTransform {
    const vec = (v: AnimValue) => asVec2(v);
    const anchor = this.layerVector(layer, 'transform.anchor', (v) => [vec(v)[0] + offset[0], vec(v)[1] + offset[1]], TOLERANCES.position);
    const scale = this.layerVector(layer, 'transform.scale', (v) => [vec(v)[0] * 100, vec(v)[1] * 100], TOLERANCES.scale);
    const opacity = this.layerVector(layer, 'opacity', (v) => [asNumber(v) * 100], TOLERANCES.opacity);
    let position: VectorProperty;
    let rotation: ScalarProperty;
    const mp = layer.motionPath;
    if (mp) {
      // The position follows the path by arc length; the engine's result is sampled per frame.
      const frames = Array.from({ length: this.op + 1 }, (_, f) => f);
      const at = frames.map((f) => pointOnPath(mp.d, asNumber(evaluateLayerProperty(layer, 'motionPath.progress', f / this.fps) ?? 0)));
      position = sampledProperty(this.ctx, layer.id, 'transform.position', (f) => at[f]!.point, TOLERANCES.position, 'motion-path');
      if (mp.autoOrient) {
        const angles = unwrapDegrees(at.map((p) => p.angle));
        rotation = asScalar(sampledProperty(this.ctx, layer.id, 'transform.rotation', (f) => [asNumber(evaluateLayerProperty(layer, 'transform.rotation', f / this.fps) ?? 0) + angles[f]!], TOLERANCES.rotation, 'motion-path'));
      } else rotation = asScalar(this.layerVector(layer, 'transform.rotation', (v) => [asNumber(v)], TOLERANCES.rotation));
    } else {
      position = this.layerVector(layer, 'transform.position', (v) => [...vec(v)], TOLERANCES.position);
      rotation = asScalar(this.layerVector(layer, 'transform.rotation', (v) => [asNumber(v)], TOLERANCES.rotation));
    }
    return {
      a: asVector(anchor),
      p: this.slotted(layer, 'transform.position', asVector(position)),
      s: this.slotted(layer, 'transform.scale', asVector(scale)),
      r: this.slotted(layer, 'transform.rotation', rotation),
      o: this.slotted(layer, 'opacity', asScalar(opacity)),
    };
  }

  /** A fill or stroke paint: animated solid colour, static colour, or static gradient. */
  private paint(layer: Layer, property: 'fill' | 'stroke.paint', base: Paint | null): ResolvedPaint | null {
    const track = layer.tracks[property];
    if (track && track.keyframes.length > 0) {
      if (base !== null && typeof base !== 'string') this.approx(layer, 'gradient-replaced', `"${property}" has colour keyframes, which replace its gradient (as in the engine).`);
      const prop = this.layerVector(layer, property, (v) => colorVec(v), TOLERANCES.color, { sampleOnly: 'color-space' });
      return { kind: 'color', ...splitColor(prop) };
    }
    if (base === null) return null;
    if (typeof base === 'string') {
      const { c, o } = splitColor({ a: 0, k: colorVec(base).map(r4) });
      return { kind: 'color', c: this.slotted(layer, property === 'fill' ? 'fill' : 'stroke.paint', c), o };
    }
    return { kind: 'gradient', fields: gradientFields(base) };
  }

  private fillItem(layer: Layer, base: Paint | null): ShapeItem | null {
    const p = this.paint(layer, 'fill', base);
    if (!p) return null;
    const r = layer.type === 'shape' && layer.fillRule === 'evenodd' ? 2 : 1;
    if (p.kind === 'color') return { ty: 'fl', c: p.c, o: p.o, r };
    return { ty: 'gf', o: staticScalar(100), r, ...p.fields };
  }

  private strokeItems(layer: Layer, stroke: Stroke | null): StrokeItems | null {
    if (!stroke) return null;
    const widthTrack = layer.tracks['stroke.width'];
    if (!animated(widthTrack) && stroke.width <= 0) return null;
    const w = this.slotted(layer, 'stroke.width', asScalar(this.layerVector(layer, 'stroke.width', (v) => [asNumber(v)], TOLERANCES.width)));
    if (animated(widthTrack)) this.approx(layer, 'stroke-width-zero', 'Where an animated stroke width reaches 0 some players draw a hairline; the engine draws nothing.');
    const p = this.paint(layer, 'stroke.paint', stroke.paint)!;
    const common = { w, lc: LINE_CAP[stroke.lineCap], lj: LINE_JOIN[stroke.lineJoin], ml: 4 } as const;
    let item: ShapeItem;
    if (p.kind === 'color') {
      item = { ty: 'st', c: p.c, o: p.o, ...common };
      if (stroke.dash?.length) {
        const pattern = stroke.dash.length % 2 ? [...stroke.dash, ...stroke.dash] : stroke.dash;
        item.d = [...pattern.map((v, i) => ({ n: (i % 2 ? 'g' : 'd') as 'g' | 'd', nm: `${i % 2 ? 'gap' : 'dash'}${Math.floor(i / 2)}`, v: staticScalar(v) })), { n: 'o' as const, nm: 'offset', v: staticScalar(0) }];
      }
    } else {
      item = { ty: 'gs', o: staticScalar(100), ...common, ...p.fields };
      if (stroke.dash?.length) this.approx(layer, 'gradient-stroke-dash', 'Dashes on a gradient stroke are not exported.');
    }
    const trimmed = animated(layer.tracks['stroke.trimStart']) || animated(layer.tracks['stroke.trimEnd']) || stroke.trimStart > 0 || stroke.trimEnd < 1;
    if (!trimmed) return { item, trim: null };
    if (stroke.dash?.length) this.approx(layer, 'dash-with-trim', 'While trimmed, the engine replaces the dash pattern with the trim; Lottie applies both.');
    const s = asScalar(this.layerVector(layer, 'stroke.trimStart', (v) => [asNumber(v) * 100], TOLERANCES.trim));
    const e = asScalar(this.layerVector(layer, 'stroke.trimEnd', (v) => [asNumber(v) * 100], TOLERANCES.trim));
    return { item, trim: { ty: 'tm', s, e, o: staticScalar(0), m: 1 } };
  }

  /**
   * Geometry + paint as shape items. Fill and stroke share one group unless the stroke is trimmed:
   * a trim path would also cut the fill, so the trimmed stroke gets its own group, drawn on top.
   */
  private paintGroups(layer: Layer, shapes: ShapeProperty[], fill: ShapeItem | null, stroke: StrokeItems | null, subpathCount: number): ShapeItem[] {
    const sh = (): ShapeItem[] => shapes.map((ks) => ({ ty: 'sh', ks }));
    if (stroke?.trim) {
      if (subpathCount > 1) this.approx(layer, 'trim-multiple-subpaths', `Trim on a path with ${subpathCount} subpaths: each subpath is trimmed separately in Lottie; the engine trims along the total length.`);
      const out: ShapeItem[] = [{ ty: 'gr', nm: 'Stroke', it: [...sh(), stroke.trim, stroke.item, groupTransform()] }];
      if (fill) out.push({ ty: 'gr', nm: 'Fill', it: [...sh(), fill, groupTransform()] });
      return out;
    }
    const it: ShapeItem[] = [...sh()];
    if (stroke) it.push(stroke.item);
    if (fill) it.push(fill);
    if (it.length === shapes.length) return [];
    it.push(groupTransform());
    return [{ ty: 'gr', nm: 'Shape', it }];
  }

  // -------------------------------------------------------------------------
  // geometry
  // -------------------------------------------------------------------------

  /** Path keys sampled per frame from the engine (looping morphs, animated primitives). */
  private sampledPathKeys(layer: ShapeLayer): PathKey[] {
    const keys: PathKey[] = [];
    let group = -1;
    let lastKey = '';
    const values: Subpath[][] = [];
    for (let f = 0; f <= this.op; f++) values.push(parsePath(String(evaluateLayerProperty(layer, 'shape.d', f / this.fps) ?? 'M0 0')));
    values.forEach((value, f) => {
      const prev = values[f - 1];
      const next = values[f + 1];
      // Inside a run of identical geometry only the first and last frames are needed.
      if (prev && next && sameGeometry(prev, value) && sameGeometry(value, next)) return;
      const key = structureKey(value);
      if (key !== lastKey) {
        group++;
        lastKey = key;
      }
      keys.push({ t: f, value, ease: LINEAR_EASE, group });
    });
    return keys;
  }

  /** Keys for a morph track: eased pieces per keyframe segment, each segment with its own vertex matching. */
  private morphKeys(layer: ShapeLayer, track: Track): PathKey[] | null {
    const kfs = sortedKeyframes(track);
    const fps = this.fps;
    type Seg = { ta: number; tb: number; a: Subpath[]; b: Subpath[]; hold: boolean; easing: (typeof kfs)[number]['easing']; span: number };
    const segs: Seg[] = [];
    for (let i = 0; i < kfs.length - 1; i++) {
      const a = kfs[i]!;
      const b = kfs[i + 1]!;
      if (b.time - a.time <= 1e-9) continue;
      if (a.easing === 'hold') {
        const p = parsePath(String(a.value));
        segs.push({ ta: a.time * fps, tb: b.time * fps, a: p, b: p, hold: true, easing: a.easing, span: b.time - a.time });
        continue;
      }
      const [A, B] = prepareMorph(String(a.value), String(b.value), !(layer.shape.kind === 'path' && layer.shape.morph === 'direct'));
      segs.push({ ta: a.time * fps, tb: b.time * fps, a: A, b: B, hold: false, easing: a.easing, span: b.time - a.time });
    }
    const keys: PathKey[] = [];
    let group = 0;
    segs.forEach((s, i) => {
      const next = segs[i + 1];
      if (s.hold || maxPointDelta(s.a, s.b) === 0) {
        keys.push({ t: s.ta, value: s.a, ease: { kind: 'hold' }, group });
      } else {
        const f = resolveEasing(s.easing, s.span);
        const delta = maxPointDelta(s.a, s.b);
        let pieces: Array<{ u0: number; bez: [number, number, number, number] }> | null = null;
        if (s.easing && typeof s.easing === 'object' && s.easing.type === 'cubicBezier') pieces = [{ u0: 0, bez: [...s.easing.points] }];
        else if (!(s.easing && typeof s.easing === 'object' && s.easing.type === 'steps')) {
          pieces = easingPieces(f, TOLERANCES.path / delta, Math.min(0.5, 1.5 / (s.tb - s.ta)))?.map((p) => ({ u0: p.u0, bez: p.bez })) ?? null;
        }
        if (pieces) {
          for (const p of pieces) keys.push({ t: s.ta + p.u0 * (s.tb - s.ta), value: lerpSubpaths(s.a, s.b, f(p.u0)), ease: { kind: 'bezier', bez: p.bez }, group });
        } else {
          this.ctx.baked.push({ layerId: layer.id, property: 'shape.d', reason: 'easing' });
          const frames = [s.ta];
          for (let fr = Math.floor(s.ta) + 1; fr < s.tb; fr++) frames.push(fr);
          for (const fr of frames) keys.push({ t: fr, value: lerpSubpaths(s.a, s.b, f((fr - s.ta) / (s.tb - s.ta))), ease: LINEAR_EASE, group });
        }
      }
      // End of the segment: continue into the next one when it starts from the same geometry, else hold.
      if (next && sameGeometry(s.b, next.a)) return;
      if (next) {
        keys.push({ t: Math.max(keys[keys.length - 1]!.t + 1e-3, s.tb - 1e-3), value: s.b, ease: { kind: 'hold' }, group });
        group++;
      } else keys.push({ t: s.tb, value: s.b, ease: LINEAR_EASE, group });
    });
    return keys;
  }

  /** Lottie `sh` properties for a shape layer, plus the largest subpath count (for trim notes). */
  private geometry(layer: ShapeLayer): { shapes: ShapeProperty[]; subpaths: number } {
    const s = layer.shape;
    let keys: PathKey[];
    if (s.kind === 'path') {
      const track = layer.tracks['shape.d'];
      const kfs = track ? sortedKeyframes(track) : [];
      if (kfs.length <= 1) keys = [{ t: 0, value: parsePath(kfs.length ? String(kfs[0]!.value) : s.d), ease: LINEAR_EASE, group: 0 }];
      else if (track!.loop !== 'none' && kfs[kfs.length - 1]!.time * this.fps < this.op) {
        this.ctx.baked.push({ layerId: layer.id, property: 'shape.d', reason: 'loop' });
        keys = this.sampledPathKeys(layer);
      } else keys = this.morphKeys(layer, track!) ?? this.sampledPathKeys(layer);
    } else if ((PRIMITIVE_PARAMS[s.kind] ?? []).some((p) => animated(layer.tracks[p]))) {
      this.ctx.baked.push({ layerId: layer.id, property: 'shape', reason: 'derived' });
      keys = this.sampledPathKeys(layer);
    } else keys = [{ t: 0, value: parsePath(shapeToPath(s)), ease: LINEAR_EASE, group: 0 }];
    const shapes = pathProperties(keys);
    for (const p of shapes) if (p.a === 1) this.ctx.keyframes.count += p.k.length;
    return { shapes, subpaths: Math.max(0, ...keys.map((k) => k.value.length)) };
  }

  // -------------------------------------------------------------------------
  // layers
  // -------------------------------------------------------------------------

  private timing(layer: Layer): { ip: number; op: number } {
    const ip = r6(layer.inPoint * this.fps);
    const op = layer.outPoint === null ? this.op : Math.max(ip, r6(layer.outPoint * this.fps));
    return { ip, op };
  }

  private shapeLayer(layer: ShapeLayer, ind: number): LottieShapeLayer {
    const { shapes, subpaths } = this.geometry(layer);
    const fill = this.fillItem(layer, layer.fill);
    const stroke = this.strokeItems(layer, layer.stroke);
    return { ty: 4, nm: layer.name, ind, ...this.timing(layer), ks: this.transform(layer), shapes: this.paintGroups(layer, shapes, fill, stroke, subpaths) };
  }

  /**
   * Why a text layer cannot be native text in Lottie, or null when it can. Native text draws the same
   * glyphs, but only static, solid, untrimmed styling survives, and Skottie spaces letters like the
   * engine only on left-aligned text.
   */
  private nativeTextBlocker(layer: TextLayer): string | null {
    if (layer.animators.length) return 'it has text animators';
    if (animated(layer.tracks['text.fontSize']) || animated(layer.tracks['text.letterSpacing'])) return 'its font size or letter spacing is animated';
    if (layer.text.letterSpacing !== 0 && layer.text.align !== 'left') return 'letter spacing on centred or right-aligned text does not match in Skottie';
    const solid = (paint: Paint | null | undefined, property: string, what: string): string | null => {
      if (animated(layer.tracks[property])) return `its ${what} colour is animated`;
      if (paint === null || paint === undefined) return null;
      if (typeof paint !== 'string') return `its ${what} is a gradient`;
      if (parseColor(paint)[3] < 1) return `its ${what} is semi-transparent`;
      return null;
    };
    const fill = solid(layer.fill, 'fill', 'fill');
    if (fill) return fill;
    const st = layer.stroke;
    if (st) {
      const stroke = solid(st.paint, 'stroke.paint', 'stroke');
      if (stroke) return stroke;
      if (animated(layer.tracks['stroke.width'])) return 'its stroke width is animated';
      if (st.dash?.length) return 'its stroke is dashed';
      if (st.trimStart > 0 || st.trimEnd < 1 || animated(layer.tracks['stroke.trimStart']) || animated(layer.tracks['stroke.trimEnd'])) return 'its stroke is trimmed';
    }
    for (const property of ['fill', 'stroke.paint', 'stroke.width'] as const) {
      const slot = this.slotOf.get(`${layer.id}\u0000${property}`);
      if (slot) return `its ${property} is a target of slot "${slot.id}", and native text colours and widths cannot be slots`;
    }
    return null;
  }

  /** The `fonts.list` entry for the font the engine draws a text layer with. */
  private fontFor(layer: TextLayer): { entry: LottieFont; font: ReturnType<EngineContext['fonts']['resolve']>['font'] } {
    const resolved = this.engine.fonts.resolve(layer.text.fontFamily, layer.text.fontWeight);
    if (resolved.substituted) this.approx(layer, 'text-font-substituted', `Font "${layer.text.fontFamily}" is not in the project; the file names ${resolved.family}, which the engine draws instead.`);
    const info = loadFont(resolved.file, 'project');
    const style = WEIGHT_STYLES[Math.round(info.weight / 100) * 100] ?? 'Regular';
    const name = `${info.family.replace(/[^A-Za-z0-9]+/g, '')}-${style}`;
    let entry = this.fonts.get(name);
    if (!entry) {
      const builtIn = path.resolve(resolved.file).startsWith(path.resolve(BUILTIN_FONT_DIR));
      const file = builtIn ? path.basename(resolved.file) : path.relative(this.projectDir, resolved.file).split(path.sep).join('/');
      const ascent = r4((resolved.font.ascender / resolved.font.unitsPerEm) * 100);
      entry = { fName: name, fFamily: info.family, fStyle: style, ascent, report: { name, family: info.family, style, weight: info.weight, file, origin: builtIn ? 'built-in' : 'project', layers: [] } };
      this.fonts.set(name, entry);
    }
    if (!entry.report.layers.includes(layer.id)) entry.report.layers.push(layer.id);
    const { report: _r, ...lottie } = entry;
    return { entry: lottie, font: resolved.font };
  }

  /**
   * Native text (ty 5): the same font, size, line height, alignment, box width, fill and stroke. The
   * layer's origin is moved to the first baseline, where Lottie puts point text; box text gets a box
   * whose top sits the font's ascent above that baseline, as players place it.
   */
  private nativeTextLayer(layer: TextLayer, ind: number): LottieTextLayer {
    const style = layer.text;
    const { entry, font } = this.fontFor(layer);
    // Write the lines as the engine draws them: its own line breaks (players wrap a little differently),
    // runs of spaces as one, no spaces at line ends.
    const wrapped = wrapText(this.engine.fonts, style).map((words) => words.join(' '));
    const content = wrapped.join('\n');
    const unwrapped = style.content.split('\n').map((line) => line.split(/ +/).filter(Boolean).join(' ')).join('\n');
    const s = style.fontSize;
    const lh = s * style.lineHeight;
    const lines = wrapped.length;
    const scale = s / font.unitsPerEm;
    // The engine's first baseline, relative to the layer origin (it centres the block on y = 0).
    const baseline = -(lh * lines) / 2 + lh / 2 + ((font.ascender + font.descender) / 2) * scale;
    const doc: TextDocument = { s: r4(s), f: entry.fName, t: content.replace(/\n/g, '\r'), j: style.align === 'right' ? 1 : style.align === 'center' ? 2 : 0, tr: 0, lh: r4(lh), ls: 0 };
    if (typeof layer.fill === 'string') doc.fc = colorVec(layer.fill).slice(0, 3).map(r4);
    if (layer.stroke && layer.stroke.width > 0 && typeof layer.stroke.paint === 'string') {
      doc.sc = colorVec(layer.stroke.paint).slice(0, 3).map(r4);
      doc.sw = r4(layer.stroke.width);
      doc.of = true;
    }
    if (style.maxWidth) {
      // A little wider than the engine's width, so the player keeps the engine's breaks; new text (a slot) wraps in it.
      const w = style.maxWidth + 2 * ((font.charToGlyph(' ').advanceWidth ?? font.unitsPerEm * 0.25) * scale);
      doc.sz = [r4(w), r4(lh * lines + 2 * s)];
      doc.ps = [r4(style.align === 'center' ? -w / 2 : style.align === 'right' ? -w : 0), r4((-entry.ascent / 100) * s)];
    }
    const animators: TextAnimator[] = [];
    if (style.letterSpacing !== 0) {
      // Skottie ignores the document's tracking; a tracking animator in pixels over every character matches the engine.
      animators.push({ nm: 'Letter spacing', s: { t: 0, xe: staticScalar(0), ne: staticScalar(0), a: staticScalar(100), b: 1, rn: 0, sh: 1, s: staticScalar(0), e: staticScalar(100), r: 1 }, a: { t: staticScalar(r4(style.letterSpacing)) } });
    }
    const d: LottieTextLayer['t']['d'] = { k: [{ s: doc, t: 0 }] };
    const slot = this.slotOf.get(`${layer.id}\u0000text.content`);
    if (slot) {
      d.sid = slot.id;
      if (!this.slotUses.has(slot.id)) this.slotUses.set(slot.id, { value: unwrapped, table: { k: [{ s: structuredClone(doc), t: 0 }] } });
      else if (this.slotUses.get(slot.id)!.value !== unwrapped) this.approx(layer, 'slot-default', `The text of this layer differs from slot "${slot.id}"'s default; players with slots draw the default.`);
    }
    return { ty: 5, nm: layer.name, ind, ...this.timing(layer), ks: this.transform(layer, [0, -baseline]), t: { d, p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: animators } };
  }

  /** Text becomes glyph outlines (or, with text: "native", native text layers where it can); text animators become per-glyph transforms sampled per frame. */
  private textLayer(layer: TextLayer, ind: number): LottieShapeLayer | LottieTextLayer | null {
    if (this.textMode === 'native') {
      const blocker = this.nativeTextBlocker(layer);
      if (!blocker) return this.nativeTextLayer(layer, ind);
      this.approx(layer, 'text-outlines', `Written as glyph outlines, not native text: ${blocker}.`);
    }
    if (animated(layer.tracks['text.fontSize']) || animated(layer.tracks['text.letterSpacing'])) {
      this.omit(layer, 'layer', 'text-layout-animation', 'Animated font size or letter spacing changes the glyph layout every frame; Lottie export does not support it yet.');
      return null;
    }
    const fonts = this.engine.fonts;
    const base = textGlyphStates(fonts, layer, 0);
    const hasAnimators = layer.animators.length > 0;
    const perFrame = hasAnimators ? Array.from({ length: this.op + 1 }, (_, f) => textGlyphStates(fonts, layer, f / this.fps).glyphs) : null;
    if (hasAnimators && layer.fill !== null && typeof layer.fill !== 'string') this.approx(layer, 'text-gradient-animated', 'With text animators the gradient moves with each glyph; the engine keeps it fixed to the text block.');
    const fill = this.fillItem(layer, layer.fill);
    const stroke = this.strokeItems(layer, layer.stroke);
    let multiSubpathTrim = false;
    const groups: ShapeItem[] = base.glyphs.map((state, gi) => {
      const g = state.glyph;
      const subpaths = translateSubpaths(parsePath(g.d), g.x, g.y);
      if (subpaths.length > 1 && stroke?.trim) multiSubpathTrim = true;
      const shapes: ShapeProperty[] = subpaths.map((sp) => ({ a: 0, k: toLottieBezier(sp) }));
      const it = this.paintGroups(layer, shapes, fill, stroke ? { ...stroke } : null, 1);
      let tr: ShapeItem = groupTransform();
      if (perFrame) {
        const states = perFrame.map((glyphs) => glyphs[gi]!);
        const rot = unwrapDegrees(states.map((s) => (Math.atan2(s.matrix[1], s.matrix[0]) * 180) / Math.PI));
        const sx = states.map((s) => Math.hypot(s.matrix[0], s.matrix[1]));
        const sy = states.map((s, i) => (s.matrix[0] * s.matrix[3] - s.matrix[1] * s.matrix[2]) / (sx[i]! || 1));
        tr = {
          ty: 'tr',
          a: staticVector([0, 0]),
          p: asVector(sampledProperty(this.ctx, layer.id, `glyph ${gi} position`, (f) => [states[f]!.matrix[4], states[f]!.matrix[5]], TOLERANCES.position, 'derived')),
          s: asVector(sampledProperty(this.ctx, layer.id, `glyph ${gi} scale`, (f) => [sx[f]! * 100, sy[f]! * 100], TOLERANCES.scale, 'derived')),
          r: asScalar(sampledProperty(this.ctx, layer.id, `glyph ${gi} rotation`, (f) => [rot[f]!], TOLERANCES.rotation, 'derived')),
          o: asScalar(sampledProperty(this.ctx, layer.id, `glyph ${gi} opacity`, (f) => [states[f]!.opacity > 0.001 ? states[f]!.opacity * 100 : 0], TOLERANCES.opacity, 'derived')),
        };
      }
      return { ty: 'gr', nm: g.char, it: [...it, tr] } as ShapeItem;
    });
    if (multiSubpathTrim) this.approx(layer, 'trim-multiple-subpaths', 'Glyphs with several outlines (such as "o" or "e") are trimmed per outline in Lottie; the engine trims along the glyph\'s total length.');
    return { ty: 4, nm: layer.name, ind, ...this.timing(layer), ks: this.transform(layer), shapes: groups };
  }

  private groupLayer(layer: GroupLayer, ind: number): PrecompLayer {
    const asset = this.precomp(`group_${layer.id}`, layer.name, layer.children);
    const out: PrecompLayer = { ty: 0, nm: layer.name, ind, ...this.timing(layer), st: 0, refId: asset.id, w: CONTAINER_SIZE, h: CONTAINER_SIZE, sr: 1, ks: this.transform(layer, [CONTAINER_OFFSET, CONTAINER_OFFSET]) };
    if (layer.clip) {
      const clip = translateSubpaths(parsePath(rectPath(layer.clip.width, layer.clip.height, layer.clip.cornerRadius)), CONTAINER_OFFSET, CONTAINER_OFFSET);
      const mask: LottieMask = { nm: 'Clip', mode: 'a', inv: false, pt: { a: 0, k: toLottieBezier(clip[0]!) }, o: staticScalar(100), x: staticScalar(0) };
      out.hasMask = true;
      out.masksProperties = [mask];
    }
    return out;
  }

  private nullLayer(layer: Layer, ind: number, parent: number | undefined): NullLayer {
    return { ty: 3, nm: `${layer.name} (parent)`, ind, ip: 0, op: this.op, ks: this.transform(layer), ...(parent !== undefined ? { parent } : {}) };
  }

  /** One drawable layer, or null when its type cannot be exported. */
  private layer(layer: Layer, ind: number, parent: number | undefined, asMatte: boolean): LottieLayer | null {
    let out: LottieLayer | null;
    switch (layer.type) {
      case 'shape':
        out = this.shapeLayer(layer, ind);
        break;
      case 'text':
        out = this.textLayer(layer, ind);
        break;
      case 'group':
        out = this.groupLayer(layer, ind);
        break;
      case 'image':
      case 'video':
        this.omit(layer, 'layer', `${layer.type}-layer`, `${layer.type === 'image' ? 'Image' : 'Video'} layers are not exported to Lottie yet.`);
        return null;
      case 'particles':
        this.omit(layer, 'layer', 'particles', 'Particles have no Lottie equivalent; render them to video or implement them natively.');
        return null;
      case 'composition':
        this.omit(layer, 'layer', 'nested-composition', 'Nested compositions are not exported to Lottie yet.');
        return null;
    }
    if (!out) return null;
    if (parent !== undefined) out.parent = parent;
    if (layer.effects.length && !asMatte) this.omit(layer, 'effect', 'effects', `Effects not exported: ${layer.effects.map((e) => e.type).join(', ')}.`);
    if (layer.effects.length && asMatte) this.omit(layer, 'effect', 'matte-effects', `Effects on this matte are not exported: ${layer.effects.map((e) => e.type).join(', ')}.`);
    if (!asMatte && layer.blendMode !== 'normal') out.bm = BLEND[layer.blendMode] ?? 0;
    return out;
  }

  /**
   * Lottie layers (top first) for one container: a composition, a group or the camera content.
   * Every layer used as a parent gets a null layer carrying its transform (precomps add an offset to
   * their own transform, and some players skip transforms of layers outside their time range).
   * Each matte is written directly above every layer it masks, flagged td = 1.
   */
  private containerLayers(layers: Layer[], root: { ind: number } | null): LottieLayer[] {
    let nextInd = root ? root.ind + 1 : 1;
    const byId = new Map(layers.map((l) => [l.id, l]));
    const inCycle = new Set<string>();
    for (const l of layers) {
      const seen = new Set<string>([l.id]);
      let cur = l.parentId ? byId.get(l.parentId) : undefined;
      while (cur) {
        if (seen.has(cur.id)) {
          if (cur.id === l.id) inCycle.add(l.id);
          break;
        }
        seen.add(cur.id);
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
    }
    const validParent = (l: Layer) => !!l.parentId && byId.has(l.parentId) && !inCycle.has(l.id);
    for (const l of layers) if (inCycle.has(l.id)) this.approx(l, 'parent-cycle', `Parent link to "${l.parentId}" is part of a cycle and was dropped.`);
    const nullInd = new Map<string, number>();
    for (const l of layers) if (validParent(l) && !nullInd.has(l.parentId!)) nullInd.set(l.parentId!, nextInd++);
    const parentOf = (l: Layer) => (validParent(l) ? nullInd.get(l.parentId!) : root?.ind);
    const matteIds = new Set(layers.map((l) => l.mask?.layerId).filter((id): id is string => !!id && byId.has(id)));

    const bottomUp: LottieLayer[] = [];
    for (const l of layers) {
      this.counts.total++;
      if (matteIds.has(l.id)) continue;
      if (!l.visible) {
        this.counts.hidden++;
        continue;
      }
      const drawn = this.layer(l, nextInd++, parentOf(l), false);
      if (!drawn) {
        this.counts.omitted++;
        continue;
      }
      this.counts.exported++;
      const matte = l.mask ? byId.get(l.mask.layerId) : undefined;
      if (l.mask && matte) {
        const matteInd = nextInd++;
        const ml = this.layer(matte, matteInd, parentOf(matte), true);
        if (!ml) {
          this.omit(l, 'mask', 'matte', `Its matte "${matte.id}" could not be exported, so the layer is drawn without it.`);
        } else {
          ml.td = 1;
          drawn.tt = l.mask.mode === 'luma' ? (l.mask.invert ? 4 : 3) : l.mask.invert ? 2 : 1;
          drawn.tp = matteInd;
          bottomUp.push(drawn, ml);
          continue;
        }
      }
      bottomUp.push(drawn);
    }
    // Mattes count as exported when they mask something.
    for (const id of matteIds) if (byId.get(id)) this.counts.exported++;
    const out = bottomUp.reverse();
    for (const [id, ind] of nullInd) {
      const l = byId.get(id)!;
      out.push(this.nullLayer(l, ind, parentOf(l)));
    }
    if (root) out.push({ ty: 3, nm: 'Origin', ind: root.ind, ip: 0, op: this.op, ks: { ...identityTransform([CONTAINER_OFFSET, CONTAINER_OFFSET]), o: staticScalar(0) } });
    return out;
  }

  private precomp(idBase: string, name: string, layers: Layer[]): PrecompAsset {
    let id = idBase;
    for (let n = 2; this.assetIds.has(id); n++) id = `${idBase}_${n}`;
    this.assetIds.add(id);
    const asset: PrecompAsset = { id, nm: name, layers: this.containerLayers(layers, { ind: 1 }) };
    this.assets.push(asset);
    return asset;
  }

  private cameraLayer(ind: number): PrecompLayer | null {
    const cam = this.comp.camera;
    const center: [number, number] = [this.comp.width / 2, this.comp.height / 2];
    const tracks = ['camera.position', 'camera.zoom', 'camera.rotation'];
    const pos = cam.position ?? center;
    if (!tracks.some((t) => animated(cam.tracks[t])) && pos[0] === center[0] && pos[1] === center[1] && cam.zoom === 1 && cam.rotation === 0) return null;
    const asset = this.precomp('camera', 'Camera', this.comp.layers);
    const ctx = this.ctx;
    const a = vectorProperty(ctx, {
      layerId: null,
      property: 'camera.position',
      track: cam.tracks['camera.position'],
      toLottie: (v) => [asVec2(v)[0] + CONTAINER_OFFSET, asVec2(v)[1] + CONTAINER_OFFSET],
      sample: (t) => {
        const v = asVec2(evalTrackValue(cam.tracks['camera.position'], pos, 'vec2', t));
        return [v[0] + CONTAINER_OFFSET, v[1] + CONTAINER_OFFSET];
      },
      tolerance: TOLERANCES.position,
    });
    const s = vectorProperty(ctx, {
      layerId: null,
      property: 'camera.zoom',
      track: cam.tracks['camera.zoom'],
      toLottie: (v) => [asNumber(v) * 100, asNumber(v) * 100],
      sample: (t) => {
        const z = Math.max(0.01, asNumber(evalTrackValue(cam.tracks['camera.zoom'], cam.zoom, 'number', t)));
        return [z * 100, z * 100];
      },
      tolerance: TOLERANCES.scale,
    });
    const r = vectorProperty(ctx, {
      layerId: null,
      property: 'camera.rotation',
      track: cam.tracks['camera.rotation'],
      toLottie: (v) => [-asNumber(v)],
      sample: (t) => [-asNumber(evalTrackValue(cam.tracks['camera.rotation'], cam.rotation, 'number', t))],
      tolerance: TOLERANCES.rotation,
    });
    return { ty: 0, nm: 'Camera', ind, ip: 0, op: this.op, st: 0, refId: asset.id, w: CONTAINER_SIZE, h: CONTAINER_SIZE, sr: 1, ks: { a: asVector(a), p: staticVector(center), s: asVector(s), r: asScalar(r), o: staticScalar(100) } };
  }

  private backgroundLayer(paint: Paint, ind: number): LottieShapeLayer {
    const { width: w, height: h } = this.comp;
    const shapes: ShapeProperty[] = parsePath(`M0 0H${w}V${h}H0Z`).map((sp) => ({ a: 0, k: toLottieBezier(sp) }));
    const fill: ShapeItem =
      typeof paint === 'string' ? { ty: 'fl', ...splitColor({ a: 0, k: colorVec(paint).map(r4) }), r: 1 } : { ty: 'gf', o: staticScalar(100), r: 1, ...gradientFields(paint) };
    return { ty: 4, nm: 'Background', ind, ip: 0, op: this.op, ks: identityTransform(), shapes: [{ ty: 'gr', nm: 'Background', it: [...shapes.map((ks) => ({ ty: 'sh' as const, ks })), fill, groupTransform()] }] };
  }

  run(target: string): LottieExportResult {
    const comp = this.comp;
    const camera = this.cameraLayer(1);
    const layers: LottieLayer[] = camera ? [camera] : this.containerLayers(comp.layers, null);
    // A fully transparent colour draws nothing: leave the layer out rather than ship an invisible rect.
    if (comp.background && !(typeof comp.background === 'string' && parseColor(comp.background)[3] === 0)) layers.push(this.backgroundLayer(comp.background, Math.max(0, ...layers.map((l) => l.ind)) + 1));
    if (comp.motionBlur.enabled) this.omit(null, 'composition', 'motion-blur', 'Motion blur is not exported; Lottie players draw sharp frames.');
    if (comp.audio.length) this.omit(null, 'composition', 'audio', 'Lottie has no audio; ship the audio separately.');
    const animation: LottieAnimation = {
      v: LOTTIE_VERSION,
      nm: this.project.name,
      fr: this.fps,
      ip: 0,
      op: this.op,
      w: comp.width,
      h: comp.height,
      assets: this.assets,
      layers,
    };
    if (comp.markers.length) animation.markers = comp.markers.map((m) => ({ tm: r4(m.time * this.fps), cm: m.label || m.id, dr: 0 }));
    if (this.fonts.size) animation.fonts = { list: [...this.fonts.values()].map(({ report: _r, ...f }) => f) };
    const slots: ExportedSlot[] = [];
    // Count slot ids as the file will hold them: one shared paint item is written once per glyph or group.
    const sidCount = new Map<string, number>();
    const count = (o: unknown): void => {
      if (Array.isArray(o)) o.forEach(count);
      else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) k === 'sid' && typeof v === 'string' ? sidCount.set(v, (sidCount.get(v) ?? 0) + 1) : count(v);
    };
    if (this.slotUses.size) count([layers, this.assets]);
    for (const slot of comp.slots) {
      const use = this.slotUses.get(slot.id);
      const kind = SLOT_PROPERTIES[slot.targets[0]!.property];
      if (!use) {
        const why = kind === 'text' && this.textMode === 'outlines' ? 'text slots need native text (export with text: "native")' : kind === 'text' ? 'its text layers are written as glyph outlines (see text-outlines), hidden or not exported' : 'its targets are hidden or not exported';
        this.omit(null, 'composition', 'slot', `Slot "${slot.id}" drives no exported property (${why}), so it is left out of the file.`);
        continue;
      }
      (animation.slots ??= {})[slot.id] = { p: (use.table ?? { a: 0, k: use.value }) as never };
      slots.push({ id: slot.id, label: slot.label, kind, type: SLOT_VALUE_TYPES[kind], default: use.value, properties: sidCount.get(slot.id) ?? 0, targets: slot.targets });
    }
    return {
      animation,
      report: {
        target,
        composition: comp.id,
        width: comp.width,
        height: comp.height,
        fps: this.fps,
        frames: this.op,
        durationSeconds: this.duration,
        layers: this.counts,
        keyframes: this.ctx.keyframes.count,
        sampled: this.ctx.baked,
        omitted: this.omitted,
        approximated: this.approximated,
        slots,
        text: this.textMode,
        fonts: [...this.fonts.values()].map((f) => f.report),
      },
    };
  }
}

/**
 * Convert one composition (or a single-scene sequence) to Lottie JSON. Whatever cannot be expressed
 * is listed in the report (omitted or approximated); nothing is dropped silently.
 */
export function exportLottie(project: Project, projectDir: string, options: { target?: string; text?: 'outlines' | 'native' } = {}): LottieExportResult {
  const target = options.target ?? 'sequence';
  const { composition, duration } = resolveLottieTarget(project, target);
  const engine = createEngineContext(project, projectDir);
  return new LottieExporter(project, engine, composition, duration, projectDir, options.text ?? 'outlines').run(target);
}
