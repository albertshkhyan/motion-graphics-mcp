/**
 * Lottie JSON -> SceneSpec. Every Lottie layer becomes a group carrying its transform, timing, blend
 * mode and parent; its content (shapes, a precomposition, a solid, an image) sits inside in layer
 * coordinates. Single-child groups are folded into their child, so simple files give simple layers.
 *
 * Properties become keyframes with the same easing where SceneSpec can express them exactly. Where it
 * cannot (per-dimension easing, colours, animated group transforms under a shared fill, trims over
 * several paths) the value is sampled once per frame and the property is listed in the report.
 * Features with no SceneSpec equivalent are listed as omitted or approximated, never dropped silently.
 *
 * Slots: properties carrying a slot id ("sid") are read with the slot's value, as players draw them. A
 * slot whose every property maps to a slot target (fill, stroke colour and width, opacity, position,
 * scale, rotation) in the main composition becomes a SceneSpec slot; the others keep their value only.
 *
 * Text layers (ty 5) become SceneSpec text layers, one per text document, placed so their first baseline
 * sits where the Lottie one does. That needs the font's metrics: pass the fonts the project will render
 * with (a family that is missing is measured with Poppins, as the engine draws it).
 */
import { defaultFonts, IDENTITY, layoutText, multiply, serializeSubpaths, trs, pathLength, type FontRegistry, type Matrix, type Subpath } from '@motion-graphics-mcp/animation-engine';
import { MgmError, uniqueId } from '@motion-graphics-mcp/core';
import { BLEND_MODES, CompositionSchema, SLOT_PROPERTIES, SLOT_VALUE_TYPES, SlotSchema, type AnimValue, type Composition, type Easing, type Keyframe, type Paint, type Slot, type SlotKind, type SlotProperty, type SlotTarget, type Track } from '@motion-graphics-mcp/scene-schema';
import { checkSlots } from '@motion-graphics-mcp/visual-qa';
import { styleWeight } from './fonts.js';
import {
  bezierToSubpath,
  cssColor,
  easeFor,
  ellipseBezier,
  hasExpression,
  hasSpatialTangents,
  isAnimated,
  isLinearEase,
  normKeys,
  pathValueAt,
  perDimensionEase,
  polystarBezier,
  positionAt,
  rectBezier,
  scalarAt,
  shapeKeys,
  spatialSegment,
  toNumbers,
  transformSubpath,
  trimPaths,
  trimRanges,
  valueAt,
  type Json,
  type NKey,
} from './lottie-eval.js';

export interface ImportNote {
  feature: string;
  detail: string;
  /** Lottie layer names where it occurs (at most 10). */
  layers: string[];
  count: number;
}

export interface SampledProperty {
  layerId: string;
  property: string;
  reason: string;
}

export interface LottieImportReport {
  source: { name: string; version: string; width: number; height: number; fps: number; frames: number; layers: number; precomps: number; images: number };
  /** The composition that plays the whole file. */
  composition: string;
  compositions: string[];
  /** SceneSpec layers created, nested ones included. */
  layerCount: number;
  /** Features with no SceneSpec equivalent: they are not in the project. */
  omitted: ImportNote[];
  /** Features imported in a simplified form. */
  approximated: ImportNote[];
  /** Properties sampled once per frame instead of keeping the file's keyframes. */
  sampled: SampledProperty[];
  /** The file's slots: editable ones became slots of the main composition, the others keep their value. */
  slots: ImportedSlot[];
  /** Fonts the imported text layers use, and whether the project has each family. */
  fonts: ImportedFont[];
}

export interface ImportedFont {
  /** `fName` in the file. */
  name: string;
  family: string;
  style: string;
  weight: number;
  /** False when the project has no font of that family: the text is drawn with Poppins until the font is imported. */
  available: boolean;
}

export interface ImportedSlot {
  id: string;
  /** Properties in the file that carry the slot id. */
  properties: number;
  /** True when it became a slot of the main composition (set_slot, export_lottie keep it). */
  editable: boolean;
  /** Why it is not editable. */
  reason?: string;
  kind?: SlotKind;
  /** Lottie value type: which Skottie setter changes it. */
  type?: 'color' | 'scalar' | 'vec2' | 'text';
  /** Value in Lottie units: colour [r, g, b, a] in 0..1, opacity 0..100, scale in percent, degrees, pixels; text: the string. */
  default?: number | number[] | string;
  targets: SlotTarget[];
}

/** One slot id in a Lottie file: how many properties carry it and whether the slots table gives it a value. */
export interface LottieFileSlot {
  id: string;
  properties: number;
  /** In the top-level "slots" table. Without it, players use the property's own value. */
  inTable: boolean;
  /** The table's value ("p"), when there is one. */
  value?: unknown;
}

export interface ImportedImage {
  id: string;
  name: string;
  mime: string;
  extension: string;
  data: Buffer;
  width: number | null;
  height: number | null;
  /** Where it came from in the Lottie file: "embedded" or the relative path. */
  origin: string;
}

export interface LottieImportResult {
  /** The main composition first, then one per precomposition. Not yet part of any project. */
  compositions: Composition[];
  mainCompositionId: string;
  images: ImportedImage[];
  report: LottieImportReport;
}

export interface LottieImportOptions {
  /** Name of the main composition (default: the file's name). */
  name?: string;
  /** Ids already used in the target project; new ids avoid them and are added. */
  taken?: Set<string>;
  /** Reads an external image referenced by the file (path relative to the file). Return null when unavailable. */
  loadFile?: (relativePath: string) => Buffer | null;
  /** Fonts the project renders with (default: the built-in Poppins weights). Text is placed with their metrics. */
  fonts?: FontRegistry;
}

/** A layer under construction: SceneSpec layer input, completed by the schema's defaults at the end. */
type L = Record<string, any> & { id: string; type: string; name: string };

interface LayerTime {
  /** Container frame shown at container time 0. */
  f0: number;
  /** Last container frame that can be shown. */
  fEnd: number;
  /** Layer start time and stretch: container frame = st + layerFrame * sr. */
  st: number;
  sr: number;
}

/** Composition frame -> container frame: a + b * frame. */
interface FrameMap {
  a: number;
  b: number;
}
const IDENTITY_MAP: FrameMap = { a: 0, b: 1 };

interface LayerCtx {
  lt: LayerTime;
  /** Container frames in which the layer is visible. */
  range: [number, number];
  /** Lottie layer name, for notes. */
  label: string;
}

interface TrimRef {
  item: Json;
  /** Path items the trim affects, top to bottom (mode 2 trims them as one path). */
  scope: Json[];
}

interface PathRef {
  item: Json;
  /** Group transforms between the style's group and the path, outermost first. */
  chain: Json[];
  /** Trims applied to the path, innermost first. */
  trims: TrimRef[];
}

interface Converted {
  base: AnimValue;
  track?: Track;
}

const PATH_ITEMS = new Set(['sh', 'rc', 'el', 'sr']);
const STYLE_ITEMS = new Set(['fl', 'st', 'gf', 'gs']);
const MODIFIER_NAMES: Record<string, string> = {
  rp: 'repeater',
  rd: 'round corners',
  mm: 'merge paths',
  op: 'offset path',
  pb: 'pucker & bloat',
  tw: 'twist',
  zz: 'zig zag',
};
const LAYER_TYPE_NAMES: Record<number, string> = { 5: 'text', 6: 'audio', 7: 'video placeholder', 8: 'image sequence', 9: 'video', 10: 'image placeholder', 11: 'guide', 12: 'adjustment', 13: 'camera', 14: 'light', 15: 'data' };
const LINE_CAPS = ['butt', 'butt', 'round', 'square'] as const;
const LINE_JOINS = ['miter', 'miter', 'round', 'bevel'] as const;
const MATTE_MODES: Record<number, { mode: 'alpha' | 'luma'; invert: boolean }> = {
  1: { mode: 'alpha', invert: false },
  2: { mode: 'alpha', invert: true },
  3: { mode: 'luma', invert: false },
  4: { mode: 'luma', invert: true },
};

const same = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-9);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const vec2 = (v: number[], fallback: [number, number] = [0, 0]): [number, number] => [v[0] ?? fallback[0], v[1] ?? v[0] ?? fallback[1]];
const r4 = (t: number) => Math.round(t * 1e6) / 1e6;
/**
 * Seconds for a frame time, rounded down to a microsecond: a layer or hold keyframe that starts on a
 * frame must start no later than that frame's time (rounding up would delay it by a frame).
 */
const tsec = (t: number) => Math.floor(t * 1e6 + 1e-6) / 1e6;
const isIdentityMatrix = (m: Matrix) => Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && Math.abs(m[3] - 1) < 1e-9;

function propStatic(p: Json): boolean {
  if (!p) return true;
  if (p.s === true || (p.x !== undefined && p.y !== undefined && p.k === undefined)) return !isAnimated(p.x) && !isAnimated(p.y);
  return !isAnimated(p);
}

function itemStatic(item: Json): boolean {
  switch (item.ty) {
    case 'sh':
      return propStatic(item.ks);
    case 'rc':
      return propStatic(item.p) && propStatic(item.s) && propStatic(item.r);
    case 'el':
      return propStatic(item.p) && propStatic(item.s);
    case 'sr':
      return ['p', 'r', 'pt', 'ir', 'or', 'is', 'os'].every((k) => propStatic(item[k]));
    default:
      return true;
  }
}

const trStatic = (tr: Json) => !tr || ['a', 'p', 's', 'r', 'sk', 'sa'].every((k) => propStatic(tr[k]));
const trimStatic = (t: TrimRef) => ['s', 'e', 'o'].every((k) => propStatic(t.item[k]));

/** Matrix of a Lottie transform ("ks" or a group's "tr") at a frame. Skew is not applied. */
function transformMatrix(tr: Json, frame: number): Matrix {
  if (!tr) return IDENTITY;
  const s = tr.s ? valueAt(tr.s, frame) : [100, 100];
  const a = tr.a ? valueAt(tr.a, frame) : [0, 0];
  const r = tr.r ? scalarAt(tr.r, frame) : tr.rz ? scalarAt(tr.rz, frame) : 0;
  return trs(positionAt(tr.p, frame), r, [(s[0] ?? 100) / 100, (s[1] ?? s[0] ?? 100) / 100], vec2(a));
}

/** Untrimmed geometry of one path item, in its own coordinates. */
function itemSubpaths(item: Json, frame: number): Subpath[] {
  let b = null;
  switch (item.ty) {
    case 'sh':
      b = pathValueAt(item.ks, frame);
      break;
    case 'rc':
      b = rectBezier(valueAt(item.p, frame), valueAt(item.s, frame), scalarAt(item.r, frame), item.d === 3);
      break;
    case 'el':
      b = ellipseBezier(valueAt(item.p, frame), valueAt(item.s, frame), item.d === 3);
      break;
    case 'sr':
      b = polystarBezier(item, frame);
      break;
  }
  const sp = b ? bezierToSubpath(b) : null;
  return sp ? [sp] : [];
}

class Importer {
  private readonly notes = new Map<string, ImportNote & { kind: 'omitted' | 'approximated' }>();
  private readonly sampled: SampledProperty[] = [];
  private readonly compositions: Composition[] = [];
  private readonly precomps = new Map<string, { id: string; f0: number } | null>();
  private readonly precompStack = new Set<string>();
  private readonly images = new Map<string, ImportedImage | null>();
  private readonly assets = new Map<string, Json>();
  private readonly taken: Set<string>;
  private readonly fr: number;
  private trimRefs = new WeakMap<Json, TrimRef>();
  /** Slotted properties read so far: which SceneSpec property each one became (ids follow folds and merges). */
  private readonly slotUses: Array<{ sid: string; layerId: string; property: string; value: number[] | string }> = [];
  /** The file's property objects that carry a slot id and were read into a property. */
  private readonly slotRead = new Set<Json>();
  private readonly fonts: FontRegistry;
  private readonly usedFonts = new Map<string, ImportedFont>();

  constructor(
    private readonly anim: Json,
    private readonly options: LottieImportOptions,
    private readonly fileSlots: LottieFileSlot[] = [],
  ) {
    this.taken = options.taken ?? new Set();
    this.fonts = options.fonts ?? defaultFonts();
    this.fr = Number(anim.fr);
    for (const a of Array.isArray(anim.assets) ? anim.assets : []) if (a && typeof a.id === 'string') this.assets.set(a.id, a);
  }

  // -------------------------------------------------------------------------
  // bookkeeping
  // -------------------------------------------------------------------------

  private newId(name: string): string {
    const id = uniqueId(name, this.taken);
    this.taken.add(id);
    return id;
  }

  private note(kind: 'omitted' | 'approximated', feature: string, detail: string, layer: string | null): void {
    const key = `${kind}\u0000${feature}\u0000${detail}`;
    let n = this.notes.get(key);
    if (!n) {
      n = { kind, feature, detail, layers: [], count: 0 };
      this.notes.set(key, n);
    }
    n.count++;
    if (layer && !n.layers.includes(layer) && n.layers.length < 10) n.layers.push(layer);
  }

  /** Remember that a property carrying a slot id became `property` of layer `layerId`. */
  private slotUse(p: Json, label: { layerId: string; property: string }, value?: string): void {
    if (!p || typeof p !== 'object' || typeof p.sid !== 'string') return;
    this.slotRead.add(p);
    if (!this.slotUses.some((u) => u.sid === p.sid && u.layerId === label.layerId && u.property === label.property)) {
      this.slotUses.push({ sid: p.sid, layerId: label.layerId, property: label.property, value: value ?? (isAnimated(p) ? [] : toNumbers(p.k)) });
    }
  }

  private hasSlot(layerId: string, property?: string): boolean {
    return this.slotUses.some((u) => u.layerId === layerId && (property === undefined || u.property === property));
  }

  private slotOf(layerId: string, property: string): string | undefined {
    return this.slotUses.find((u) => u.layerId === layerId && u.property === property)?.sid;
  }

  /** Layers `from` became layer `to`: their slotted properties follow. */
  private moveSlotUses(from: string[], to: string): void {
    for (const u of this.slotUses) if (from.includes(u.layerId)) u.layerId = to;
    const seen = new Set<string>();
    for (let i = this.slotUses.length - 1; i >= 0; i--) {
      const u = this.slotUses[i]!;
      const key = `${u.sid}|${u.layerId}|${u.property}`;
      if (seen.has(key)) this.slotUses.splice(i, 1);
      else seen.add(key);
    }
  }

  private sec(lt: LayerTime, layerFrame: number): number {
    return (lt.st + layerFrame * lt.sr - lt.f0) / this.fr;
  }

  private local(lt: LayerTime, containerFrame: number): number {
    return (containerFrame - lt.st) / lt.sr;
  }

  /** Whole container frames within a range, at least one. */
  private frames(lt: LayerTime, range: [number, number]): number[] {
    const from = Math.ceil(Math.max(range[0], lt.f0) - 1e-9);
    const to = Math.floor(Math.min(range[1], lt.fEnd) + 1e-9);
    const out: number[] = [];
    for (let f = from; f <= to; f++) out.push(f);
    if (out.length === 0) out.push(Math.max(lt.f0, Math.min(Math.round(range[0]), lt.fEnd)));
    return out;
  }

  // -------------------------------------------------------------------------
  // properties
  // -------------------------------------------------------------------------

  /** Keyframes in container seconds, or null when the file's keyframes cannot be kept as they are. */
  private exactKeys<V>(keys: Array<NKey<V>>, lt: LayerTime, map: (v: V) => AnimValue | null): Keyframe[] | null {
    let start = 0;
    const times = keys.map((k) => this.sec(lt, k.t));
    for (let n = 0; n < keys.length; n++) if (times[n]! <= 1e-9) start = n;
    if (times[start]! < -1e-9 && start < keys.length - 1 && !keys[start]!.hold) return null;
    const out: Keyframe[] = [];
    for (let n = start; n < keys.length; n++) {
      const k = keys[n]!;
      const value = map(k.s);
      if (value === null) return null;
      let easing: Easing = 'linear';
      if (n < keys.length - 1) {
        if (k.hold) easing = 'hold';
        else if (k.ease) {
          const b = easeFor(k.ease, 0);
          easing = isLinearEase(b) ? 'linear' : { type: 'cubicBezier', points: [r4(b[0]), r4(b[1]), r4(b[2]), r4(b[3])] };
        }
      }
      out.push({ time: Math.max(0, tsec(times[n]!)), value, easing });
    }
    return out;
  }

  private track(keyframes: Keyframe[]): Track {
    return { keyframes, loop: 'none', modifiers: [] };
  }

  /** Sample a value once per container frame. Points on a straight line between their neighbours are dropped. */
  private sample(fn: (containerFrame: number) => AnimValue, lt: LayerTime, range: [number, number], kind: 'number' | 'vec2' | 'color' | 'path', label: { layerId: string; property: string; reason: string }): Converted {
    const frames = this.frames(lt, range);
    const values = frames.map(fn);
    const times = frames.map((f) => tsec((f - lt.f0) / this.fr));
    const nums = (v: AnimValue) => (typeof v === 'number' ? [v] : Array.isArray(v) ? v : null);
    const keep: number[] = [0];
    for (let j = 1; j < values.length - 1; j++) {
      const a = keep[keep.length - 1]!;
      let drop: boolean;
      if (kind === 'color' || kind === 'path') drop = values[j] === values[a] && values[j] === values[j + 1];
      else {
        const va = nums(values[a]!)!;
        const vb = nums(values[j + 1]!)!;
        drop = true;
        for (let m = a + 1; m <= j && drop; m++) {
          const u = (times[m]! - times[a]!) / (times[j + 1]! - times[a]!);
          const vm = nums(values[m]!)!;
          drop = vm.every((x, d) => Math.abs(x - (va[d]! + (vb[d]! - va[d]!) * u)) < 1e-3);
        }
      }
      if (!drop) keep.push(j);
    }
    if (values.length > 1) keep.push(values.length - 1);
    const first = values[0]!;
    if (keep.every((j) => JSON.stringify(values[j]) === JSON.stringify(first))) return { base: first };
    this.sampled.push(label);
    const easing: Easing = kind === 'path' ? 'hold' : 'linear';
    return { base: first, track: this.track(keep.map((j) => ({ time: times[j]!, value: values[j]!, easing }))) };
  }

  /** A scalar, vector or colour property: static value, the file's keyframes, or per-frame samples. */
  private prop(p: Json, ctx: LayerCtx, kind: 'number' | 'vec2' | 'color', map: (v: number[]) => AnimValue, fallback: number[], label: { layerId: string; property: string }, range = ctx.range): Converted {
    if (!p) return { base: map(fallback) };
    this.slotUse(p, label);
    if (hasExpression(p)) this.note('approximated', 'expressions', 'Expressions are ignored; the keyframed value is used.', ctx.label);
    if (!isAnimated(p)) {
      const v = toNumbers(p.k);
      return { base: map(v.length ? v : fallback) };
    }
    const keys = normKeys(p);
    if (keys.length === 0) return { base: map(fallback) };
    const first = keys[0]!.s;
    if (keys.every((k) => same(k.s, first) && (k.end === undefined || same(k.end, first)))) return { base: map(first) };
    const continuous = keys.every((k, n) => k.end === undefined || n === keys.length - 1 || same(k.end, keys[n + 1]!.s));
    if (kind !== 'color' && continuous && !keys.some((k) => perDimensionEase(k.ease, k.s.length))) {
      const kfs = this.exactKeys(keys, ctx.lt, map);
      if (kfs) return kfs.length === 1 ? { base: kfs[0]!.value } : { base: kfs[0]!.value, track: this.track(kfs) };
    }
    const reason = kind === 'color' ? 'colours blend in linear light in SceneSpec and in sRGB in Lottie' : !continuous ? 'keyframes with separate end values' : keys.some((k) => perDimensionEase(k.ease, k.s.length)) ? 'different easing per dimension' : 'keyframes before the start of the animation';
    return this.sample((f) => map(valueAt(p, this.local(ctx.lt, f))), ctx.lt, range, kind, { ...label, reason });
  }

  /** Position: static, keyframed, a motion path when it moves along curves, or samples. */
  private position(p: Json, ctx: LayerCtx, layerId: string, autoOrient: boolean, range: [number, number]): { base: [number, number]; track?: Track; motionPath?: { d: string; progress: number; autoOrient: boolean }; progress?: Track } {
    const label = { layerId, property: 'transform.position' };
    const v2 = (v: number[]) => vec2(v);
    if (!p) return { base: [0, 0] };
    // Separate X/Y positions carry their slot ids on "x" and "y", which no slot target matches.
    if (p.k !== undefined) this.slotUse(p, label);
    if (p.s === true || (p.x !== undefined && p.y !== undefined && p.k === undefined)) {
      if (autoOrient) this.note('approximated', 'auto-orient', 'Auto-orient on a layer with separate X/Y position is ignored.', ctx.label);
      const xs = isAnimated(p.x);
      const ys = isAnimated(p.y);
      if (!xs && !ys) return { base: [scalarAt(p.x, 0), scalarAt(p.y, 0)] };
      const kx = xs ? normKeys(p.x) : null;
      const ky = ys ? normKeys(p.y) : null;
      const sameTiming = kx && ky && kx.length === ky.length && kx.every((k, n) => k.t === ky[n]!.t && k.hold === ky[n]!.hold && same(easeFor(k.ease), easeFor(ky[n]!.ease)));
      if ((!kx || !ky || sameTiming) && [kx, ky].every((k) => !k || k.every((x) => x.end === undefined))) {
        const keys = (kx ?? ky)!;
        const cx = scalarAt(p.x, 0);
        const cy = scalarAt(p.y, 0);
        const merged = this.exactKeys(
          keys.map((k, n) => ({ ...k, s: [kx ? kx[n]!.s[0]! : cx, ky ? ky[n]!.s[0]! : cy] })),
          ctx.lt,
          v2,
        );
        if (merged) return merged.length === 1 ? { base: merged[0]!.value as [number, number] } : { base: merged[0]!.value as [number, number], track: this.track(merged) };
      }
      const s = this.sample((f) => positionAt(p, this.local(ctx.lt, f)), ctx.lt, range, 'vec2', { ...label, reason: 'separate X/Y position with different keyframes' });
      return { base: s.base as [number, number], ...(s.track ? { track: s.track } : {}) };
    }
    if (!isAnimated(p)) return { base: vec2(toNumbers(p.k)) };
    const keys = normKeys(p);
    if (keys.length < 2) return { base: vec2(keys[0]?.s ?? []) };
    if (hasSpatialTangents(keys) || autoOrient) {
      const path = this.motionPath(keys, ctx.lt, autoOrient);
      if (path) return path;
      if (autoOrient) this.note('approximated', 'auto-orient', 'Auto-orient was dropped where the position could not become a motion path.', ctx.label);
      const s = this.sample((f) => positionAt(p, this.local(ctx.lt, f)), ctx.lt, range, 'vec2', { ...label, reason: 'curved motion that could not become a motion path' });
      return { base: s.base as [number, number], ...(s.track ? { track: s.track } : {}) };
    }
    const c = this.prop(p, ctx, 'vec2', v2, [0, 0], label, range);
    return { base: c.base as [number, number], ...(c.track ? { track: c.track } : {}) };
  }

  /**
   * Spatial keyframes as a motion path: the path joins the keyframed positions with their tangents and
   * "motionPath.progress" reaches each keyframe's share of the length with the keyframe's easing. Players
   * move along spatial curves by arc length, as the engine does, so this is exact.
   */
  private motionPath(keys: Array<NKey<number[]>>, lt: LayerTime, autoOrient: boolean) {
    const segs: string[] = [];
    const lengths: number[] = [];
    for (let n = 0; n < keys.length - 1; n++) {
      const a = keys[n]!;
      const to = a.end ?? keys[n + 1]!.s;
      if (!same(to.slice(0, 2), keys[n + 1]!.s.slice(0, 2))) return null;
      const d = spatialSegment(a, to);
      segs.push(d.slice(d.indexOf('C')));
      lengths.push(pathLength(d));
    }
    const total = lengths.reduce((s, x) => s + x, 0);
    if (total < 1e-6) return null;
    const p0 = keys[0]!.s;
    const d = `M${p0[0] ?? 0} ${p0[1] ?? 0}${segs.join('')}`;
    let acc = 0;
    const progressKeys = keys.map((k, n) => {
      const value = n === keys.length - 1 ? 1 : acc / total;
      if (n < lengths.length) acc += lengths[n]!;
      return { ...k, s: [value] };
    });
    const kfs = this.exactKeys(progressKeys, lt, (v) => clamp01(v[0]!));
    if (!kfs) return null;
    return {
      base: vec2(p0),
      motionPath: { d, progress: kfs[0]!.value as number, autoOrient },
      ...(kfs.length > 1 ? { progress: this.track(kfs) } : {}),
    };
  }

  /** Transform, opacity, tracks and motion path of a layer ("ks") or a shape group ("tr"). */
  private transform(tr: Json, ctx: LayerCtx, layerId: string, autoOrient: boolean): Pick<L, 'transform' | 'opacity' | 'tracks' | 'motionPath'> {
    const tracks: Record<string, Track> = {};
    const range: [number, number] = [ctx.lt.f0, ctx.lt.fEnd];
    const put = (property: string, c: Converted) => {
      if (c.track) tracks[property] = c.track;
      return c.base;
    };
    const lbl = (property: string) => ({ layerId, property });
    const t = tr ?? {};
    const anchor = put('transform.anchor', this.prop(t.a, ctx, 'vec2', (v) => vec2(v), [0, 0], lbl('transform.anchor'), range));
    const scale = put('transform.scale', this.prop(t.s, ctx, 'vec2', (v) => { const s = vec2(v, [100, 100]); return [s[0] / 100, s[1] / 100] as [number, number]; }, [100, 100], lbl('transform.scale'), range));
    const rotation = put('transform.rotation', this.prop(t.r ?? t.rz, ctx, 'number', (v) => v[0] ?? 0, [0], lbl('transform.rotation'), range));
    const opacity = put('opacity', this.prop(t.o, ctx, 'number', (v) => clamp01((v[0] ?? 100) / 100), [100], lbl('opacity'), range));
    const pos = this.position(t.p, ctx, layerId, autoOrient, range);
    if (pos.track) tracks['transform.position'] = pos.track;
    if (pos.progress) tracks['motionPath.progress'] = pos.progress;
    if (t.sk && !(propStatic(t.sk) && scalarAt(t.sk, 0) === 0)) this.note('approximated', 'skew', 'Skew is not supported and was dropped.', ctx.label);
    for (const k of ['rx', 'ry', 'or']) {
      const v = t[k];
      if (v && (!propStatic(v) || valueAt(v, 0).some((x) => x !== 0))) {
        this.note('approximated', '3D transforms', 'X/Y rotation and orientation of 3D layers are dropped; the layer is flattened to 2D.', ctx.label);
        break;
      }
    }
    return { transform: { position: pos.base, anchor, scale, rotation }, opacity, tracks, motionPath: pos.motionPath ?? null };
  }

  // -------------------------------------------------------------------------
  // shapes
  // -------------------------------------------------------------------------

  /** Trims of a group, keyed by item index; each lists the path items above it. */
  private groupTrims(items: Json[]): Map<number, TrimRef> {
    const out = new Map<number, TrimRef>();
    items.forEach((it, j) => {
      if (it?.ty !== 'tm' || it.hd) return;
      let ref = this.trimRefs.get(it);
      if (!ref) {
        const scope: Json[] = [];
        const walk = (list: Json[]) => list.forEach((x) => (x.hd ? null : PATH_ITEMS.has(x.ty) ? scope.push(x) : x.ty === 'gr' && Array.isArray(x.it) ? walk(x.it) : null));
        walk(items.slice(0, j));
        ref = { item: it, scope };
        this.trimRefs.set(it, ref);
      }
      out.set(j, ref);
    });
    return out;
  }

  private trimsBelow(trims: Map<number, TrimRef>, k: number, inherited: TrimRef[]): TrimRef[] {
    const local = [...trims.entries()].filter(([j]) => j > k).sort((a, b) => a[0] - b[0]).map(([, t]) => t);
    return [...local, ...inherited];
  }

  /** Every path item above index `upTo` in a group, nested groups included. */
  private collectPaths(items: Json[], upTo: number, chain: Json[], inherited: TrimRef[]): PathRef[] {
    const trims = this.groupTrims(items);
    const out: PathRef[] = [];
    for (let k = 0; k < upTo; k++) {
      const it = items[k];
      if (!it || it.hd) continue;
      if (PATH_ITEMS.has(it.ty)) out.push({ item: it, chain, trims: this.trimsBelow(trims, k, inherited) });
      else if (it.ty === 'gr' && Array.isArray(it.it)) {
        const tr = it.it.find((x: Json) => x?.ty === 'tr');
        out.push(...this.collectPaths(it.it, it.it.length, tr ? [...chain, tr] : chain, this.trimsBelow(trims, k, inherited)));
      }
    }
    return out;
  }

  /** Geometry of path refs at a layer frame, trims and group transforms applied. */
  private refSubpaths(ref: PathRef, frame: number, applyTrims: boolean): Subpath[] {
    let sp = itemSubpaths(ref.item, frame);
    if (applyTrims) {
      for (const t of ref.trims) {
        const ranges = trimRanges(scalarAt(t.item.s, frame, 0), scalarAt(t.item.e, frame, 100), scalarAt(t.item.o, frame, 0));
        if (t.item.m === 2 && t.scope.length > 1) {
          const all = t.scope.map((it) => (it === ref.item ? sp : itemSubpaths(it, frame)));
          sp = trimPaths(all, ranges, 2)[t.scope.indexOf(ref.item)] ?? [];
        } else sp = trimPaths([sp], ranges, 1)[0] ?? [];
      }
    }
    let m: Matrix = IDENTITY;
    for (const tr of ref.chain) m = multiply(m, transformMatrix(tr, frame));
    return isIdentityMatrix(m) && m[4] === 0 && m[5] === 0 ? sp : sp.map((s) => transformSubpath(s, m));
  }

  /** Geometry of a style's paths: a primitive, static path data, the file's path keyframes, or per-frame samples. */
  private geometry(refs: PathRef[], ctx: LayerCtx, layerId: string, applyTrims: boolean): { shape: L['shape']; position?: [number, number]; track?: Track; tracks?: Record<string, Track> } | null {
    const lf0 = this.local(ctx.lt, Math.max(ctx.range[0], ctx.lt.f0));
    const usesTrims = applyTrims && refs.some((r) => r.trims.length > 0);
    // A rectangle or ellipse whose size (or corner roundness) animates stays a primitive with keyframed size.
    const prim = refs[0]!;
    if (refs.length === 1 && !usesTrims && (prim.item.ty === 'rc' || prim.item.ty === 'el') && propStatic(prim.item.p) && prim.chain.every(trStatic) && !itemStatic(prim.item)) {
      let m: Matrix = IDENTITY;
      for (const tr of prim.chain) m = multiply(m, transformMatrix(tr, lf0));
      if (isIdentityMatrix(m)) {
        const p = valueAt(prim.item.p, lf0);
        const tracks: Record<string, Track> = {};
        const put = (property: string, c: Converted) => {
          if (c.track) tracks[property] = c.track;
          return c.base as number;
        };
        const width = put('shape.width', this.prop(prim.item.s, ctx, 'number', (v) => Math.max(0, v[0] ?? 0), [0, 0], { layerId, property: 'shape.width' }));
        const height = put('shape.height', this.prop(prim.item.s, ctx, 'number', (v) => Math.max(0, v[1] ?? v[0] ?? 0), [0, 0], { layerId, property: 'shape.height' }));
        const position: [number, number] = [(p[0] ?? 0) + m[4], (p[1] ?? 0) + m[5]];
        if (prim.item.ty === 'el') return { shape: { kind: 'ellipse', width, height }, position, tracks };
        const cornerRadius = put('shape.cornerRadius', this.prop(prim.item.r, ctx, 'number', (v) => Math.max(0, v[0] ?? 0), [0], { layerId, property: 'shape.cornerRadius' }));
        return { shape: { kind: 'rect', width, height, cornerRadius }, position, tracks };
      }
    }
    const allStatic = refs.every((r) => itemStatic(r.item) && r.chain.every(trStatic) && (!applyTrims || r.trims.every(trimStatic)));
    if (allStatic) {
      const only = refs[0]!;
      if (refs.length === 1 && !usesTrims && (only.item.ty === 'rc' || only.item.ty === 'el')) {
        let m: Matrix = IDENTITY;
        for (const tr of only.chain) m = multiply(m, transformMatrix(tr, lf0));
        if (isIdentityMatrix(m)) {
          const p = valueAt(only.item.p, lf0);
          const s = valueAt(only.item.s, lf0);
          const position: [number, number] = [(p[0] ?? 0) + m[4], (p[1] ?? 0) + m[5]];
          const [w, h] = [Math.max(0, s[0] ?? 0), Math.max(0, s[1] ?? 0)];
          if (only.item.ty === 'rc') return { shape: { kind: 'rect', width: w, height: h, cornerRadius: Math.max(0, Math.min(scalarAt(only.item.r, lf0), w / 2, h / 2)) }, position };
          return { shape: { kind: 'ellipse', width: w, height: h }, position };
        }
      }
      const sp = refs.flatMap((r) => this.refSubpaths(r, lf0, applyTrims));
      if (sp.length === 0) return null;
      return { shape: { kind: 'path', d: serializeSubpaths(sp), morph: 'direct' } };
    }
    const only = refs[0]!;
    if (refs.length === 1 && only.item.ty === 'sh' && !usesTrims && only.chain.every(trStatic)) {
      let m: Matrix = IDENTITY;
      for (const tr of only.chain) m = multiply(m, transformMatrix(tr, lf0));
      const keys = shapeKeys(only.item.ks);
      const continuous = keys.every((k, n) => k.end === undefined || n === keys.length - 1 || JSON.stringify(k.end) === JSON.stringify(keys[n + 1]!.s));
      if (continuous && keys.length > 1) {
        const kfs = this.exactKeys(keys, ctx.lt, (b) => {
          const sp = b ? bezierToSubpath(b) : null;
          return sp ? serializeSubpaths([isIdentityMatrix(m) && m[4] === 0 && m[5] === 0 ? sp : transformSubpath(sp, m)]) : null;
        });
        if (kfs) return { shape: { kind: 'path', d: kfs[0]!.value as string, morph: 'direct' }, ...(kfs.length > 1 ? { track: this.track(kfs) } : {}) };
      }
    }
    const reason = usesTrims ? 'trim paths that cannot be a stroke trim' : refs.some((r) => !r.chain.every(trStatic)) ? 'paths under animated group transforms' : refs.length > 1 ? 'several animated paths under one fill or stroke' : 'animated rectangle, ellipse or star';
    const s = this.sample(
      (f) => {
        const sp = refs.flatMap((r) => this.refSubpaths(r, this.local(ctx.lt, f), applyTrims));
        return sp.length ? serializeSubpaths(sp) : 'M0 0';
      },
      ctx.lt,
      ctx.range,
      'path',
      { layerId, property: 'shape.d', reason },
    );
    return { shape: { kind: 'path', d: s.base as string, morph: 'direct' }, ...(s.track ? { track: s.track } : {}) };
  }

  /**
   * The offset (0..1) when SceneSpec's stroke trim shows a Lottie trim exactly: a static offset, and start
   * and end that stay ordered, inside 0..100 and clear of wrapping at every frame. Else null.
   */
  private strokeTrimOffset(t: TrimRef, ctx: LayerCtx): number | null {
    if (!propStatic(t.item.o)) return null;
    let o = (scalarAt(t.item.o, 0) % 360) / 360;
    if (o < 0) o += 1;
    for (const f of this.frames(ctx.lt, ctx.range)) {
      const lf = this.local(ctx.lt, f);
      const s = scalarAt(t.item.s, lf, 0);
      const e = scalarAt(t.item.e, lf, 100);
      if (s < -1e-9 || e > 100 + 1e-9 || s > e + 1e-9 || e / 100 + o > 1 + 1e-9) return null;
    }
    return o;
  }

  private strokeTrim(t: TrimRef, offset: number, ctx: LayerCtx, layerId: string): { start: Converted; end: Converted } {
    return {
      start: this.prop(t.item.s, ctx, 'number', (v) => clamp01((v[0] ?? 0) / 100 + offset), [0], { layerId, property: 'stroke.trimStart' }),
      end: this.prop(t.item.e, ctx, 'number', (v) => clamp01((v[0] ?? 100) / 100 + offset), [100], { layerId, property: 'stroke.trimEnd' }),
    };
  }

  /** A gradient paint in the coordinates of a shape layer placed at `origin` in its group. */
  private gradient(style: Json, ctx: LayerCtx, origin: [number, number]): Paint {
    const lf = this.local(ctx.lt, Math.max(ctx.range[0], ctx.lt.f0));
    if (!propStatic(style.s) || !propStatic(style.e) || !propStatic(style.g?.k)) this.note('approximated', 'animated gradients', 'Gradient colours and points keep their value at the layer start.', ctx.label);
    const n = Number(style.g?.p ?? 0);
    const flat = valueAt(style.g?.k, lf);
    const colors: Array<[number, number[]]> = [];
    for (let i = 0; i < n && 4 * i + 3 < flat.length; i++) colors.push([flat[4 * i]!, flat.slice(4 * i + 1, 4 * i + 4)]);
    const alphas: Array<[number, number]> = [];
    for (let i = 4 * n; i + 1 < flat.length; i += 2) alphas.push([flat[i]!, flat[i + 1]!]);
    const interp = <T extends number | number[]>(list: Array<[number, T]>, off: number): T => {
      if (off <= list[0]![0]) return list[0]![1];
      for (let i = 0; i < list.length - 1; i++) {
        const [a, va] = list[i]!;
        const [b, vb] = list[i + 1]!;
        if (off <= b) {
          const u = b > a ? (off - a) / (b - a) : 0;
          if (typeof va === 'number') return (va + ((vb as number) - va) * u) as T;
          return (va as number[]).map((x, d) => x + ((vb as number[])[d]! - x) * u) as T;
        }
      }
      return list[list.length - 1]![1];
    };
    const offsets = [...new Set([...colors.map((c) => c[0]), ...alphas.map((a) => a[0])])].sort((a, b) => a - b);
    let stops = offsets.map((off) => ({ offset: clamp01(off), color: cssColor(colors.length ? interp<number[]>(colors, off) : [0, 0, 0], alphas.length ? interp<number>(alphas, off) : 1) }));
    if (stops.length === 0) stops = [{ offset: 0, color: '#000000' }];
    if (stops.length === 1) stops = [stops[0]!, { ...stops[0]!, offset: 1 }];
    const sv = vec2(valueAt(style.s, lf));
    const ev = vec2(valueAt(style.e, lf));
    const s: [number, number] = [sv[0] - origin[0], sv[1] - origin[1]];
    const e: [number, number] = [ev[0] - origin[0], ev[1] - origin[1]];
    if (style.t === 2) {
      if (style.h && (!propStatic(style.h) || scalarAt(style.h, lf) !== 0)) this.note('approximated', 'radial gradient highlight', 'The highlight offset of radial gradients is dropped.', ctx.label);
      return { type: 'radialGradient', center: s, radius: Math.max(0.001, Math.hypot(e[0] - s[0], e[1] - s[1])), stops };
    }
    return { type: 'linearGradient', from: s, to: e, stops };
  }

  /** Shape layers drawing one fill or stroke item over the paths above it. */
  private styleLayers(style: Json, refs: PathRef[], ctx: LayerCtx, owner: string): L[] {
    const stroke = style.ty === 'st' || style.ty === 'gs';
    const gradient = style.ty === 'gf' || style.ty === 'gs';
    const name = `${owner} ${stroke ? 'stroke' : 'fill'}`.slice(0, 120);

    const build = (group: PathRef[], strokeTrim: { ref: TrimRef; offset: number } | null): L | null => {
      const id = this.newId(name);
      const trim = strokeTrim ? this.strokeTrim(strokeTrim.ref, strokeTrim.offset, ctx, id) : null;
      const tracks: Record<string, Track> = {};
      const put = (property: string, c: Converted) => {
        if (c.track) tracks[property] = c.track;
        return c.base;
      };
      const geo = this.geometry(group, ctx, id, !trim);
      if (!geo) {
        this.taken.delete(id);
        return null;
      }
      if (geo.track) tracks['shape.d'] = geo.track;
      Object.assign(tracks, geo.tracks ?? {});
      const paint: Paint = gradient ? this.gradient(style, ctx, geo.position ?? [0, 0]) : (put(stroke ? 'stroke.paint' : 'fill', this.prop(style.c, ctx, 'color', (v) => cssColor(v), [1, 1, 1], { layerId: id, property: stroke ? 'stroke.paint' : 'fill' })) as string);
      const opacity = put('opacity', this.prop(style.o, ctx, 'number', (v) => clamp01((v[0] ?? 100) / 100), [100], { layerId: id, property: 'opacity' }));
      const layer: L = { type: 'shape', id, name, shape: geo.shape, opacity, tracks, transform: { position: geo.position ?? [0, 0] } };
      if (stroke) {
        const width = put('stroke.width', this.prop(style.w, ctx, 'number', (v) => Math.max(0, v[0] ?? 1), [1], { layerId: id, property: 'stroke.width' }));
        const s: L['stroke'] = { paint, width, lineCap: LINE_CAPS[style.lc as 1 | 2 | 3] ?? 'round', lineJoin: LINE_JOINS[style.lj as 1 | 2 | 3] ?? 'round' };
        if (Array.isArray(style.d) && style.d.length) {
          const dash = style.d.filter((x: Json) => x.n === 'd' || x.n === 'g').map((x: Json) => Math.max(0, scalarAt(x.v, 0)));
          const offset = style.d.find((x: Json) => x.n === 'o');
          if (style.d.some((x: Json) => !propStatic(x.v)) || (offset && scalarAt(offset.v, 0) !== 0)) this.note('approximated', 'dash animation and offset', 'Dashes keep their first lengths and start at the path start.', ctx.label);
          if (trim) this.note('approximated', 'dashes with trim paths', 'A trimmed stroke is drawn solid.', ctx.label);
          if (dash.length && dash.some((x: number) => x > 0)) s.dash = dash;
        }
        if (trim) {
          s.trimStart = put('stroke.trimStart', trim.start);
          s.trimEnd = put('stroke.trimEnd', trim.end);
        }
        layer.stroke = s;
        layer.fill = null;
      } else {
        layer.fill = paint;
        layer.fillRule = style.r === 2 ? 'evenodd' : 'nonzero';
      }
      return layer;
    };

    // A stroke whose paths share one trim keeps it as an editable stroke trim (one layer per path for "simultaneous" trims).
    const first = refs[0]!.trims;
    if (stroke && first.length === 1 && refs.every((r) => r.trims.length === 1 && r.trims[0] === first[0]) && (refs.length === 1 || first[0]!.item.m !== 2)) {
      const offset = this.strokeTrimOffset(first[0]!, ctx);
      if (offset !== null) return refs.map((r) => build([r], { ref: first[0]!, offset })).filter((l): l is L => !!l);
    }
    const l = build(refs, null);
    return l ? [l] : [];
  }

  /**
   * A fill with the stroke drawn just above it, over the same geometry and opacity, is one SceneSpec shape
   * layer (which draws its stroke over its fill). Returns null when they differ.
   */
  private mergeFillStroke(fillLayer: L, strokeLayer: L, owner: string): L | null {
    if (fillLayer.type !== 'shape' || strokeLayer.type !== 'shape' || fillLayer.stroke || !strokeLayer.stroke || strokeLayer.fill !== null) return null;
    const geometryKeys = (l: L) => Object.keys(l.tracks).filter((k) => k.startsWith('shape.')).sort();
    const sameGeometry =
      JSON.stringify(fillLayer.shape) === JSON.stringify(strokeLayer.shape) &&
      same(fillLayer.transform.position, strokeLayer.transform.position) &&
      JSON.stringify(geometryKeys(fillLayer)) === JSON.stringify(geometryKeys(strokeLayer)) &&
      geometryKeys(fillLayer).every((k) => JSON.stringify(fillLayer.tracks[k]) === JSON.stringify(strokeLayer.tracks[k]));
    const sameOpacity = fillLayer.opacity === strokeLayer.opacity && JSON.stringify(fillLayer.tracks.opacity ?? null) === JSON.stringify(strokeLayer.tracks.opacity ?? null);
    // A trimmed stroke over an untrimmed fill, or gradients placed for another origin, stay separate.
    if (!sameGeometry || !sameOpacity) return null;
    // One opacity for both: only when the same slot (or none) drives the two.
    if (this.slotOf(fillLayer.id, 'opacity') !== this.slotOf(strokeLayer.id, 'opacity')) return null;
    this.taken.delete(fillLayer.id);
    this.taken.delete(strokeLayer.id);
    const id = this.newId(owner);
    this.moveSlotUses([fillLayer.id, strokeLayer.id], id);
    const tracks: Record<string, Track> = { ...fillLayer.tracks };
    for (const [k, v] of Object.entries(strokeLayer.tracks)) if (k.startsWith('stroke.')) tracks[k] = v as Track;
    for (const sampled of this.sampled) if (sampled.layerId === fillLayer.id || sampled.layerId === strokeLayer.id) sampled.layerId = id;
    const seen = new Set<string>();
    for (let i = this.sampled.length - 1; i >= 0; i--) {
      const key = `${this.sampled[i]!.layerId}|${this.sampled[i]!.property}`;
      if (seen.has(key)) this.sampled.splice(i, 1);
      else seen.add(key);
    }
    return { ...fillLayer, id, name: owner.slice(0, 120), stroke: strokeLayer.stroke, tracks };
  }

  /** SceneSpec layers for a shape group's items, bottom to top. */
  private shapeItems(items: Json[], ctx: LayerCtx, inherited: TrimRef[], owner: string): L[] {
    const trims = this.groupTrims(items);
    const out: L[] = [];
    for (let k = items.length - 1; k >= 0; k--) {
      const it = items[k];
      if (!it || it.hd) continue;
      if (STYLE_ITEMS.has(it.ty)) {
        const refs = this.collectPaths(items, k, [], inherited);
        if (refs.length) {
          const layers = this.styleLayers(it, refs, ctx, owner);
          const below = out[out.length - 1];
          const merged = layers.length === 1 && below ? this.mergeFillStroke(below, layers[0]!, owner) : null;
          if (merged) out[out.length - 1] = merged;
          else out.push(...layers);
        }
      } else if (it.ty === 'gr' && Array.isArray(it.it)) {
        const group = this.shapeGroup(it, ctx, this.trimsBelow(trims, k, inherited));
        if (group) out.push(...group);
      } else if (MODIFIER_NAMES[it.ty]) {
        this.note('omitted', MODIFIER_NAMES[it.ty]!, `The ${MODIFIER_NAMES[it.ty]} shape modifier is not supported; shapes are drawn without it.`, ctx.label);
      } else if (!PATH_ITEMS.has(it.ty) && it.ty !== 'tr' && it.ty !== 'tm') {
        this.note('omitted', `shape item "${String(it.ty)}"`, 'Unknown shape item skipped.', ctx.label);
      }
    }
    return out;
  }

  private shapeGroup(gr: Json, ctx: LayerCtx, inherited: TrimRef[]): L[] | null {
    const name = String(gr.nm || 'Group').slice(0, 120);
    const children = this.shapeItems(gr.it, ctx, inherited, name);
    if (children.length === 0) return null;
    const tr = gr.it.find((x: Json) => x?.ty === 'tr');
    const id = this.newId(name);
    const t = this.transform(tr, ctx, id, false);
    const tf = t.transform as { position: number[]; anchor: number[]; scale: number[]; rotation: number };
    const identity = Object.keys(t.tracks).length === 0 && !t.motionPath && t.opacity === 1 && tf.rotation === 0 && same(tf.position, [0, 0]) && same(tf.anchor, [0, 0]) && same(tf.scale, [1, 1]) && !this.hasSlot(id);
    if (identity) {
      this.taken.delete(id);
      return children;
    }
    return [this.fold({ type: 'group', id, name, ...t, children })];
  }

  // -------------------------------------------------------------------------
  // layers
  // -------------------------------------------------------------------------

  /** Fold a group with one untransformed child into that child, so simple layers stay simple. */
  private fold(g: L): L {
    if (g.type !== 'group' || g.children.length !== 1) return g;
    const c: L = g.children[0];
    const ct = c.transform ?? {};
    const pos: number[] = ct.position ?? [0, 0];
    const offsetOnly = c.type === 'composition' || c.type === 'image' || (c.type === 'shape' && c.shape.kind !== 'path');
    const plain = same(ct.anchor ?? [0, 0], [0, 0]) && same(ct.scale ?? [1, 1], [1, 1]) && (ct.rotation ?? 0) === 0 && (same(pos, [0, 0]) || offsetOnly);
    const transformTracks = Object.keys(c.tracks ?? {}).some((k) => k.startsWith('transform.') || k.startsWith('motionPath.'));
    const opacityFree = (c.opacity ?? 1) === 1 && !c.tracks?.opacity;
    const groupOpacityFree = (g.opacity ?? 1) === 1 && !g.tracks?.opacity;
    if (!plain || transformTracks || c.motionPath || c.mask || c.parentId || (c.inPoint ?? 0) !== 0 || (c.outPoint ?? null) !== null || c.visible === false) return g;
    if (!opacityFree && !groupOpacityFree) return g;
    if ((c.blendMode ?? 'normal') !== 'normal' && (g.blendMode ?? 'normal') !== 'normal') return g;
    // A slotted property must survive the fold: the child's transform is absorbed, and only one opacity is kept.
    if (['transform.position', 'transform.scale', 'transform.rotation'].some((p) => this.hasSlot(c.id, p))) return g;
    if (opacityFree ? this.hasSlot(c.id, 'opacity') : this.hasSlot(g.id, 'opacity')) return g;
    this.moveSlotUses([c.id], g.id);
    // The child's offset becomes part of the anchor: T(p) R S T(-a) T(o) = T(p) R S T(-(a - o)).
    const tracks: Record<string, Track> = { ...g.tracks };
    for (const [k, v] of Object.entries(c.tracks ?? {})) if (k !== 'opacity' || !opacityFree) tracks[k] = v as Track;
    const anchor = [g.transform.anchor[0] - pos[0]!, g.transform.anchor[1] - pos[1]!];
    const anchorTrack = tracks['transform.anchor'];
    if (anchorTrack && (pos[0] !== 0 || pos[1] !== 0)) {
      tracks['transform.anchor'] = { ...anchorTrack, keyframes: anchorTrack.keyframes.map((k) => ({ ...k, value: [(k.value as number[])[0]! - pos[0]!, (k.value as number[])[1]! - pos[1]!] })) };
    }
    this.taken.delete(c.id);
    // A composition layer's time runs from its in point: (t - inPoint) * timeScale + timeOffset.
    const timing = c.type === 'composition' ? { timeOffset: (c.timeOffset ?? 0) + (g.inPoint ?? 0) * (c.timeScale ?? 1) } : {};
    return {
      ...c,
      ...timing,
      id: g.id,
      name: g.name,
      visible: g.visible ?? true,
      parentId: g.parentId ?? null,
      inPoint: g.inPoint ?? 0,
      outPoint: g.outPoint ?? null,
      transform: { ...g.transform, anchor },
      opacity: opacityFree ? (g.opacity ?? 1) : c.opacity,
      blendMode: (c.blendMode ?? 'normal') !== 'normal' ? c.blendMode : (g.blendMode ?? 'normal'),
      motionPath: g.motionPath ?? null,
      mask: g.mask ?? null,
      tracks,
    };
  }

  private image(refId: string, label: string): ImportedImage | null {
    if (this.images.has(refId)) return this.images.get(refId)!;
    const a = this.assets.get(refId);
    let result: ImportedImage | null = null;
    if (a) {
      const p = String(a.p ?? '');
      let data: Buffer | null = null;
      let mime = '';
      let origin = 'embedded';
      const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(p);
      if (m) {
        mime = m[1] || 'image/png';
        data = m[2] ? Buffer.from(m[3]!, 'base64') : Buffer.from(decodeURIComponent(m[3]!), 'utf8');
      } else if (p) {
        origin = `${a.u ?? ''}${p}`;
        data = this.options.loadFile?.(origin) ?? null;
        const ext = p.split('.').pop()?.toLowerCase() ?? '';
        mime = ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif' } as Record<string, string>)[ext] ?? '';
      }
      const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/gif': 'gif' } as Record<string, string>)[mime];
      if (data && extension) {
        result = { id: this.newId(a.id || a.nm || 'image'), name: String(a.nm || a.id || 'image').slice(0, 200), mime, extension, data, width: Number(a.w) || null, height: Number(a.h) || null, origin };
      } else {
        this.note('omitted', 'images', data ? `Image "${refId}" has an unsupported type (${mime || 'unknown'}).` : `Image "${refId}" could not be read (${origin}); place it next to the file inside the workspace.`, label);
      }
    } else this.note('omitted', 'images', `Image asset "${refId}" is missing from the file.`, label);
    this.images.set(refId, result);
    return result;
  }

  private precomp(refId: string, w: number, h: number, label: string): { id: string; f0: number } | null {
    const key = `${refId}\u0000${w}\u0000${h}`;
    if (this.precomps.has(key)) return this.precomps.get(key)!;
    const a = this.assets.get(refId);
    if (!a || !Array.isArray(a.layers)) {
      this.note('omitted', 'precompositions', `Precomposition "${refId}" is missing from the file.`, label);
      this.precomps.set(key, null);
      return null;
    }
    if (this.precompStack.has(refId)) {
      this.note('omitted', 'precompositions', `Precomposition "${refId}" contains itself.`, label);
      return null;
    }
    const layers: Json[] = a.layers;
    const f0 = Math.min(0, ...layers.map((l) => Number(l.ip ?? 0)));
    const fEnd = Math.max(1, ...layers.map((l) => Number(l.op ?? 0)));
    const width = Math.max(16, Math.round(w || 16));
    const height = Math.max(16, Math.round(h || 16));
    if (width !== Math.round(w) || height !== Math.round(h)) this.note('approximated', 'precomposition size', 'Precomposition layers smaller than 16 px are enlarged to 16 px.', label);
    const id = this.newId(a.nm || refId);
    const entry = { id, f0 };
    this.precomps.set(key, entry);
    this.precompStack.add(refId);
    const content = this.container(layers, { f0, fEnd, st: 0, sr: 1 }, IDENTITY_MAP);
    this.precompStack.delete(refId);
    this.compositions.push(this.composition({ id, name: String(a.nm || refId).slice(0, 120), width, height, fps: this.fr, duration: (fEnd - f0) / this.fr, background: null, layers: content }));
    return entry;
  }

  private composition(input: Record<string, unknown>): Composition {
    const parsed = CompositionSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new MgmError('IO_ERROR', `Lottie import produced an invalid composition "${String(input.id)}": ${issue?.path.join('.')}: ${issue?.message}`, { hint: 'This is a bug in the importer; please report it with the file.' });
    }
    return parsed.data;
  }

  /**
   * Masks ("masksProperties") as one matte layer in layer coordinates, or null. Each step is a region
   * that may be negated ("everything outside"); De Morgan's laws turn add, subtract, intersect and
   * inverted masks into alpha mattes of the mask shapes themselves, so no "everything" layer is needed.
   */
  private masks(ly: Json, ctx: LayerCtx): { matte: L; invert: boolean } | null {
    const list: Json[] = Array.isArray(ly.masksProperties) ? ly.masksProperties : [];
    const group = (children: L[], name = 'Mask'): L => ({ type: 'group', id: this.newId(name), name, children });
    const withMask = (l: L, matteId: string, invert: boolean): L => ({ ...(l.mask ? group([l], 'Mask step') : l), mask: { layerId: matteId, mode: 'alpha', invert } });
    type Region = { layer: L; neg: boolean };
    /** P ∩ Q, either possibly negated. */
    const inter = (p: Region, q: Region): Region => {
      if (p.neg && q.neg) return { layer: group([p.layer, q.layer]), neg: true };
      if (p.neg) return { layer: group([p.layer, withMask(q.layer, p.layer.id, true)]), neg: false };
      return { layer: group([q.layer, withMask(p.layer, q.layer.id, q.neg)]), neg: false };
    };
    const not = (r: Region): Region => ({ layer: r.layer, neg: !r.neg });
    const union = (p: Region, q: Region): Region => not(inter(not(p), not(q)));
    let acc: Region | null = null;
    list.forEach((m, n) => {
      const mode = String(m.mode ?? 'a');
      if (mode === 'n') return;
      const id = this.newId(`${ctx.label} mask ${n + 1}`);
      const geo = this.geometry([{ item: { ty: 'sh', ks: m.pt }, chain: [], trims: [] }], ctx, id, false);
      if (!geo) {
        this.taken.delete(id);
        return;
      }
      const tracks: Record<string, Track> = {};
      if (geo.track) tracks['shape.d'] = geo.track;
      Object.assign(tracks, geo.tracks ?? {});
      const op = this.prop(m.o, ctx, 'number', (v) => clamp01((v[0] ?? 100) / 100), [100], { layerId: id, property: 'opacity' });
      if (op.track) tracks.opacity = op.track;
      if (m.inv && (op.track || op.base !== 1)) this.note('approximated', 'inverted mask opacity', 'An inverted mask with opacity below 100% lets the full layer show outside its shape.', ctx.label);
      const shape: Region = { layer: { type: 'shape', id, name: String(m.nm || `Mask ${n + 1}`).slice(0, 120), shape: geo.shape, fill: '#ffffff', opacity: op.base, tracks }, neg: !!m.inv };
      const feather = valueAt(m.f, 0);
      if ((m.f && (!propStatic(m.f) || feather.some((x) => x !== 0))) || (m.x && (!propStatic(m.x) || scalarAt(m.x, 0) !== 0))) {
        this.note('approximated', 'mask feather and expansion', 'Masks are drawn with hard, unexpanded edges.', ctx.label);
      }
      if (mode === 's') acc = acc ? inter(acc, not(shape)) : not(shape);
      else if (mode === 'i') acc = acc ? inter(acc, shape) : shape;
      else {
        if (mode !== 'a') this.note('approximated', 'mask modes', `Mask mode "${mode}" is treated as add.`, ctx.label);
        acc = acc ? union(acc, shape) : shape;
      }
    });
    const result = acc as Region | null;
    return result ? { matte: result.layer, invert: result.neg } : null;
  }

  /** One Lottie layer. `map` turns frames of the layer's own composition into container frames (it differs from identity for inlined precompositions). */
  private layer(ly: Json, lt: LayerTime, map: FrameMap): L {
    const label = String(ly.nm || `Layer ${ly.ind ?? ''}`).trim().slice(0, 120) || 'Layer';
    const id = this.newId(label);
    const ip = ly.ip === undefined ? lt.f0 : map.a + map.b * Number(ly.ip);
    const op = ly.op === undefined ? lt.fEnd : map.a + map.b * Number(ly.op);
    // A layer's own keyframes (transform, shapes, masks) are in its container's frames: players subtract `st` from
    // both the frame and the key times, so it cancels. `st` and `sr` only map a precomposition's inner time.
    const time: LayerTime = { ...lt, st: map.a + map.b * Number(ly.st ?? 0), sr: map.b * (Number(ly.sr) || 1) };
    const ctx: LayerCtx = { lt: { ...lt, st: map.a, sr: map.b }, range: [ip, op], label };
    const inPoint = Math.max(0, tsec((ip - lt.f0) / this.fr));
    const outPoint = op >= lt.fEnd ? null : Math.max(inPoint, tsec((op - lt.f0) / this.fr));
    const t = this.transform(ly.ks, ctx, id, ly.ao === 1);
    if (ly.ddd === 1) this.note('approximated', '3D layers', '3D layers are flattened to 2D (Z position and X/Y rotation dropped).', label);
    let blendMode = 'normal';
    if (typeof ly.bm === 'number' && ly.bm > 0) {
      if (ly.bm < BLEND_MODES.length) blendMode = BLEND_MODES[ly.bm]!;
      else this.note('approximated', 'blend modes', `Blend mode ${ly.bm} (hue, saturation, colour, luminosity, add or hard mix) is drawn as normal.`, label);
    }
    if (Array.isArray(ly.ef) && ly.ef.length) this.note('omitted', 'effects', `Layer effects (${ly.ef.map((e: Json) => e.nm || e.ty).slice(0, 4).join(', ')}) are not imported.`, label);
    if (Array.isArray(ly.sy) && ly.sy.length) this.note('omitted', 'layer styles', 'Layer styles (shadows, strokes, glows) are not imported.', label);

    let content: L[] = [];
    switch (ly.ty) {
      case 4:
        content = this.shapeItems(Array.isArray(ly.shapes) ? ly.shapes : [], ctx, [], label);
        break;
      case 0: {
        const w = Number(ly.w ?? this.anim.w);
        const h = Number(ly.h ?? this.anim.h);
        const asset = this.assets.get(String(ly.refId));
        if (ly.tm && asset) this.note('approximated', 'time remapping', 'Time remapping is dropped; the precomposition plays at its own speed.', label);
        if ((w > 8192 || h > 8192) && Array.isArray(asset?.layers) && !this.precompStack.has(String(ly.refId))) {
          // Too large for a composition, and too large for its clipping to matter: inline the layers.
          this.note('approximated', 'large precompositions', 'Precompositions larger than 8192 px are inlined as groups, without clipping at their edges.', label);
          this.precompStack.add(String(ly.refId));
          content = this.container(asset.layers, lt, { a: time.st, b: time.sr });
          this.precompStack.delete(String(ly.refId));
          break;
        }
        const pc = this.precomp(String(ly.refId), w, h, label);
        if (pc) {
          const comp = this.compositions.find((c) => c.id === pc.id);
          const cw = comp?.width ?? w;
          const ch = comp?.height ?? h;
          content = [{ type: 'composition', id: this.newId(`${label} content`), name: label, compositionId: pc.id, transform: { position: [cw / 2, ch / 2] }, timeScale: 1 / time.sr, timeOffset: (lt.f0 - time.st) / (time.sr * this.fr) - pc.f0 / this.fr }];
        }
        break;
      }
      case 1: {
        const sw = Number(ly.sw ?? 0);
        const sh = Number(ly.sh ?? 0);
        const color = /^#[0-9a-fA-F]{6}$/.test(String(ly.sc)) ? String(ly.sc) : '#000000';
        if (sw > 0 && sh > 0) content = [{ type: 'shape', id: this.newId(`${label} solid`), name: label, shape: { kind: 'rect', width: sw, height: sh }, fill: color, transform: { position: [sw / 2, sh / 2] } }];
        break;
      }
      case 2: {
        const img = this.image(String(ly.refId), label);
        if (img) {
          const w = img.width ?? 100;
          const h = img.height ?? 100;
          content = [{ type: 'image', id: this.newId(`${label} image`), name: label, assetId: img.id, width: w, height: h, transform: { position: [w / 2, h / 2] } }];
        }
        break;
      }
      case 3:
        break;
      case 5:
        content = this.textLayers(ly, ctx, label);
        break;
      default:
        this.note('omitted', `${LAYER_TYPE_NAMES[ly.ty] ?? `type ${String(ly.ty)}`} layers`, 'This layer type has no SceneSpec equivalent; an empty group keeps its place.', label);
    }

    let children = content;
    const masked = this.masks(ly, ctx);
    if (masked && content.length) children = [masked.matte, { type: 'group', id: this.newId(`${label} masked`), name: `${label} (masked)`, mask: { layerId: masked.matte.id, mode: 'alpha', invert: masked.invert }, children: content }];
    return this.fold({ type: 'group', id, name: label, visible: ly.hd !== true, inPoint, outPoint: outPoint === null ? null : outPoint, blendMode, ...t, children });
  }

  /** Layers of the main composition or a precomposition, bottom to top, with parents and track mattes linked. */
  private container(layers: Json[], lt: LayerTime, map: FrameMap): L[] {
    const out = layers.map((ly) => ({ ly, layer: this.layer(ly, lt, map) }));
    const byInd = new Map<number, (typeof out)[number]>();
    for (const o of out) if (typeof o.ly.ind === 'number') byInd.set(o.ly.ind, o);
    for (const o of out) {
      if (typeof o.ly.parent === 'number') {
        const p = byInd.get(o.ly.parent);
        if (p && p !== o) o.layer.parentId = p.layer.id;
      }
    }
    const usedMattes = new Set<L>();
    out.forEach((o, idx) => {
      const tt = Number(o.ly.tt ?? 0);
      if (!tt) return;
      const matte = typeof o.ly.tp === 'number' ? byInd.get(o.ly.tp) : out[idx - 1];
      const mode = MATTE_MODES[tt];
      if (!matte || matte === o || !mode) {
        this.note('omitted', 'track mattes', 'A track matte layer could not be found; the layer is drawn unmasked.', o.layer.name);
        return;
      }
      if (o.layer.mask) o.layer = { type: 'group', id: this.newId(`${o.layer.name} matted`), name: o.layer.name, children: [o.layer] };
      o.layer.mask = { layerId: matte.layer.id, ...mode };
      usedMattes.add(matte.layer);
    });
    for (const o of out) if (o.ly.td === 1 && !usedMattes.has(o.layer)) o.layer.visible = false;
    return out.map((o) => o.layer).reverse();
  }

  run(): LottieImportResult {
    const a = this.anim;
    if (!a || typeof a !== 'object' || !Array.isArray(a.layers)) throw new MgmError('INVALID_INPUT', 'Not a Lottie animation: "layers" is missing', { hint: 'Check the file with validate_lottie.' });
    if (!(this.fr >= 1 && this.fr <= 120)) throw new MgmError('INVALID_INPUT', `Lottie frame rate ${String(a.fr)} is outside 1..120`);
    const ip = Number(a.ip ?? 0);
    const op = Number(a.op ?? 0);
    if (!(op > ip)) throw new MgmError('INVALID_INPUT', `Lottie out point (${String(a.op)}) must be after the in point (${String(a.ip)})`);
    const duration = (op - ip) / this.fr;
    if (duration > 3600) throw new MgmError('INVALID_INPUT', 'Lottie animations longer than an hour are not supported');
    const width = Math.round(Number(a.w));
    const height = Math.round(Number(a.h));
    if (!(width >= 16 && width <= 8192 && height >= 16 && height <= 8192)) throw new MgmError('INVALID_INPUT', `Lottie size ${String(a.w)}x${String(a.h)} is outside 16..8192`);

    const name = (this.options.name || String(a.nm || 'Lottie')).slice(0, 120);
    const mainId = this.newId(name);
    const layers = this.container(a.layers, { f0: ip, fEnd: op, st: 0, sr: 1 }, IDENTITY_MAP);
    const markers = (Array.isArray(a.markers) ? a.markers : []).map((m: Json, n: number) => ({ id: this.newId(`marker ${m.cm || n + 1}`), time: Math.max(0, tsec((Number(m.tm ?? 0) - ip) / this.fr)), label: String(m.cm ?? '').slice(0, 200) }));
    const main = this.composition({ id: mainId, name, width, height, fps: this.fr, duration, background: null, layers, markers });
    const slots = this.slots(main);
    if (width % 2 || height % 2) this.note('approximated', 'odd size', `The file is ${width}x${height}; video encoders need even sizes, so render_video asks for an even size (Lottie export and previews are unaffected).`, null);
    if (a.ddd === 1) this.note('approximated', '3D layers', 'The file uses 3D layers; they are flattened to 2D.', null);
    if (Array.isArray(a.chars) && a.chars.length) this.note('approximated', 'embedded glyphs', 'The file embeds glyph outlines ("chars"); text is imported as editable text in its font instead. lottie-web can draw the embedded outlines, Skottie draws fonts only: import the font files for an exact match.', null);
    if (normalizeLegacyColors(a).scaled > 0) this.note('approximated', '0-255 colours', `The file (Bodymovin ${String(a.v)}) stores colours as 0-255; they are read the way lottie-web reads them. Skottie draws such colours as white, so verification compares against a copy with colours scaled to 0-1.`, null);

    const compositions = [main, ...this.compositions];
    let layerCount = 0;
    const count = (list: Composition['layers']) => list.forEach((l) => {
      layerCount++;
      if (l.type === 'group') count(l.children);
    });
    compositions.forEach((c) => count(c.layers));
    const notes = [...this.notes.values()];
    const strip = ({ kind: _k, ...n }: ImportNote & { kind: string }): ImportNote => n;
    return {
      compositions,
      mainCompositionId: mainId,
      images: [...this.images.values()].filter((x): x is ImportedImage => !!x),
      report: {
        source: {
          name: String(a.nm ?? ''),
          version: String(a.v ?? ''),
          width,
          height,
          fps: this.fr,
          frames: Math.round(op - ip),
          layers: a.layers.length,
          precomps: [...this.assets.values()].filter((x) => Array.isArray(x.layers)).length,
          images: [...this.assets.values()].filter((x) => !Array.isArray(x.layers) && x.p !== undefined).length,
        },
        composition: mainId,
        compositions: compositions.map((c) => c.id),
        layerCount,
        omitted: notes.filter((n) => n.kind === 'omitted').map(strip),
        approximated: notes.filter((n) => n.kind === 'approximated').map(strip),
        sampled: this.sampled,
        slots,
        fonts: [...this.usedFonts.values()],
      },
    };
  }

  // -------------------------------------------------------------------------
  // text
  // -------------------------------------------------------------------------

  /** A text layer's documents as SceneSpec text layers in layer coordinates (one per document keyframe). */
  private textLayers(ly: Json, ctx: LayerCtx, label: string): L[] {
    const t = ly.t ?? {};
    const docs: Json[] = Array.isArray(t.d?.k) ? t.d.k.filter((k: Json) => k && typeof k.s === 'object') : [];
    if (docs.length === 0) {
      this.note('omitted', 'empty text', 'A text layer without a text document is kept as an empty group.', label);
      return [];
    }
    if (Array.isArray(t.a) && t.a.length) this.note('omitted', 'text animators', 'Text animators (per-character animation) are not imported; the text is drawn without them. Rebuild them with add_text_animator.', label);
    if (t.p && t.p.m !== undefined) this.note('omitted', 'text on a path', 'Text on a path is drawn on a straight line.', label);
    const layers = docs.map((k, i) => {
      const layer = this.textLayer(k.s, label, docs.length > 1 ? `${label} ${i + 1}` : label);
      if (docs.length > 1) {
        // A document holds from its keyframe to the next one; the first one also before its keyframe.
        const from = i === 0 ? 0 : Math.max(0, tsec(this.sec(ctx.lt, Number(k.t ?? 0))));
        const next = docs[i + 1];
        layer.inPoint = from;
        layer.outPoint = next ? Math.max(from, tsec(this.sec(ctx.lt, Number(next.t ?? 0)))) : null;
      }
      return layer;
    });
    // A text slot holds one document: it stays editable as the text of that one layer.
    if (layers.length === 1) this.slotUse(t.d, { layerId: layers[0]!.id, property: 'text.content' }, String(layers[0]!.text.content));
    return layers;
  }

  /** One text document: style, paint and the offset that puts its first baseline where Lottie puts it. */
  private textLayer(doc: Json, label: string, name: string): L {
    const list: Json[] = Array.isArray(this.anim.fonts?.list) ? this.anim.fonts.list : [];
    const font = list.find((f) => f?.fName === doc.f);
    const family = String(font?.fFamily || doc.f || 'Poppins');
    const style = String(font?.fStyle || 'Regular');
    const fontWeight = Math.min(900, Math.max(100, styleWeight(style)));
    const available = this.fonts.has(family);
    const key = `${family}\u0000${style}`;
    if (!this.usedFonts.has(key)) this.usedFonts.set(key, { name: String(doc.f ?? ''), family, style, weight: fontWeight, available });
    if (!available) this.note('approximated', 'missing fonts', `Font "${family}" ${style} is not in the project; the text keeps that family and is drawn with Poppins until the font is imported (import_asset, or pass it in fonts).`, label);
    if (/italic|oblique/i.test(style)) this.note('approximated', 'italic text', `Italic styles are drawn upright unless the project's "${family}" font is itself italic.`, label);

    const fontSize = Math.max(0.01, Number(doc.s) || 12);
    let content = String(doc.t ?? '').replace(/\r\n|\r|\u0003/g, '\n');
    if (doc.ca === 1) content = content.toUpperCase();
    else if (doc.ca === 2) this.note('approximated', 'small caps', 'Small caps are drawn as typed.', label);
    if (content.length > 5000) {
      this.note('approximated', 'long text', 'Text longer than 5000 characters is cut.', label);
      content = content.slice(0, 5000);
    }
    const lh = Number(doc.lh) > 0 ? Number(doc.lh) : fontSize * 1.2;
    const tracking = Number(doc.tr) || 0;
    if (tracking !== 0) this.note('approximated', 'tracking', 'Letter spacing (tracking) is imported as After Effects and lottie-web show it. Skottie ignores it, so verification against Skottie differs on this text.', label);
    if (Number(doc.ls) && Number(doc.ls) !== 0) this.note('approximated', 'baseline shift', 'Baseline shift is dropped.', label);
    const j = Number(doc.j ?? 0);
    const align = j === 1 || j === 4 ? 'right' : j === 2 || j === 5 ? 'center' : 'left';
    if (j >= 3) this.note('approximated', 'justified text', 'Justified text is drawn aligned to one side (the side of its last line).', label);
    const box = Array.isArray(doc.sz) && doc.sz.length >= 2 && Number(doc.sz[0]) > 0 ? { w: Number(doc.sz[0]), h: Number(doc.sz[1]) || 0, x: Number(doc.ps?.[0] ?? 0), y: Number(doc.ps?.[1] ?? 0) } : null;

    const text = { content, fontFamily: family, fontWeight, fontSize, lineHeight: lh / fontSize, letterSpacing: (tracking * fontSize) / 1000, align, maxWidth: box ? box.w : null };
    // Where the engine puts the first baseline, relative to the layer origin (it centres the block on y = 0).
    const resolved = this.fonts.resolve(family, fontWeight);
    const scale = fontSize / resolved.font.unitsPerEm;
    const lines = layoutText(this.fonts, { ...text, content: content || ' ' } as never).lineCount;
    if (!(Number(doc.lh) > 0) && lines > 1) this.note('approximated', 'line height', 'The file gives no line height; lines are spaced 1.2 times the font size. Players differ here (Skottie stacks such lines).', label);
    const engineBaseline = -(lh * lines) / 2 + lh / 2 + ((resolved.font.ascender + resolved.font.descender) / 2) * scale;
    // Lottie point text has its first baseline on the layer origin; box text starts at the box top.
    let x = 0;
    let baseline = 0;
    if (box) {
      x = box.x + (align === 'center' ? box.w / 2 : align === 'right' ? box.w : 0);
      // The first baseline sits the file's font ascent (percent of the size) below the box top; without one, the font's own ascender.
      baseline = box.y + (Number.isFinite(Number(font?.ascent)) && font?.ascent !== undefined ? (Number(font.ascent) / 100) * fontSize : resolved.font.ascender * scale);
      if (box.h > 0 && lh * lines > box.h + 0.5) this.note('approximated', 'text box height', 'Text past the bottom of its box is drawn; Lottie players may cut it.', label);
    }

    const fc = Array.isArray(doc.fc) ? toNumbers(doc.fc) : null;
    const sc = Array.isArray(doc.sc) ? toNumbers(doc.sc) : null;
    const sw = Number(doc.sw) || 0;
    const stroke = sc && sw > 0 ? { paint: cssColor(sc), width: sw, lineJoin: 'miter', lineCap: 'butt' } : null;
    if (stroke && fc && doc.of !== true) this.note('approximated', 'text stroke under fill', 'The text stroke is drawn over the fill (the file draws the fill over it).', label);
    return { type: 'text', id: this.newId(name), name: name.slice(0, 120), text, fill: fc ? cssColor(fc) : null, stroke, transform: { position: [x, baseline - engineBaseline] } };
  }

  /**
   * The file's slots as slots of the main composition. A slot stays editable only when every property
   * carrying its id became a slot target there and the targets pass the checks export_lottie makes;
   * otherwise its value is kept and a note says why.
   */
  private slots(main: Composition): ImportedSlot[] {
    if (this.fileSlots.length === 0) return [];
    const inMain = new Set<string>();
    const walk = (list: Composition['layers']): void =>
      list.forEach((l) => {
        inMain.add(l.id);
        if (l.type === 'group') walk(l.children);
      });
    walk(main.layers);
    // Slotted properties the importer never read into a property (gradients, separate X/Y, text, images...).
    const unread = new Map<string, number>();
    const visit = (x: Json): void => {
      if (Array.isArray(x)) return x.forEach(visit);
      if (!x || typeof x !== 'object') return;
      if (typeof x.sid === 'string' && !this.slotRead.has(x)) unread.set(x.sid, (unread.get(x.sid) ?? 0) + 1);
      for (const v of Object.values(x)) visit(v as Json);
    };
    visit(this.anim.layers);
    visit(this.anim.assets);

    const out: ImportedSlot[] = [];
    const candidates: Slot[] = [];
    for (const fs of this.fileSlots) {
      const base: ImportedSlot = { id: fs.id, properties: fs.properties, editable: false, targets: [] };
      out.push(base);
      if (fs.properties === 0) {
        base.reason = 'no property in the file uses it';
        continue;
      }
      const uses = this.slotUses.filter((u) => u.sid === fs.id);
      const outside = uses.find((u) => !inMain.has(u.layerId));
      const other = uses.find((u) => !(u.property in SLOT_PROPERTIES));
      let reason: string | undefined;
      if (!SlotSchema.shape.id.safeParse(fs.id).success) reason = 'its id is not a valid slot id (letters, digits and _, not starting with a digit)';
      else if (unread.get(fs.id)) reason = `${unread.get(fs.id)} of its properties were not imported as editable values (gradients, text, images, separate X/Y positions and omitted features are not)`;
      else if (other) reason = `it drives ${other.property}, which a slot cannot target`;
      else if (outside) reason = 'it is used inside a precomposition';
      else if (uses.length === 0) reason = 'its properties were not imported';
      if (reason) {
        base.reason = reason;
        continue;
      }
      const kind = SLOT_PROPERTIES[uses[0]!.property as SlotProperty];
      const value = uses[0]!.value;
      base.kind = kind;
      base.type = SLOT_VALUE_TYPES[kind];
      if (typeof value === 'string') base.default = value;
      else if (value.length) base.default = base.type === 'scalar' ? value[0]! : value;
      base.targets = uses.map((u) => ({ layerId: u.layerId, property: u.property as SlotProperty }));
      candidates.push({ id: fs.id, label: '', targets: base.targets });
    }

    // Drop slots that fail export_lottie's checks (animated, mixed kinds, shared targets...) until none do.
    main.slots = candidates;
    for (;;) {
      const errors = checkSlots(main).filter((i) => i.severity === 'error');
      if (errors.length === 0) break;
      const failed = new Map<string, string>();
      for (const e of errors) {
        const id = e.location.slice(`${main.id}/slots/`.length);
        if (!failed.has(id)) failed.set(id, e.message);
      }
      main.slots = main.slots.filter((s) => !failed.has(s.id));
      for (const [id, message] of failed) {
        const r = out.find((x) => x.id === id)!;
        r.reason = message.replace(/\.$/, '');
      }
    }
    for (const r of out) {
      r.editable = main.slots.some((s) => s.id === r.id);
      if (!r.editable) {
        delete r.kind;
        delete r.type;
        delete r.default;
        r.targets = [];
        if (r.properties > 0) this.note('approximated', 'slots', `Slot "${r.id}" keeps its value but is not editable: ${r.reason}.`, null);
      }
    }
    return out;
  }
}

/**
 * Resolve a file's slots the way players do: every property carrying a slot id ("sid") takes the value
 * of that slot in the top-level "slots" table. Returns a copy (or the file itself when nothing changes)
 * and the slot ids in use or defined, in order of first appearance.
 */
export function resolveSlots(animation: unknown): { animation: unknown; slots: LottieFileSlot[] } {
  const a = animation as Json;
  if (!a || typeof a !== 'object') return { animation, slots: [] };
  const table: Record<string, Json> = a.slots && typeof a.slots === 'object' && !Array.isArray(a.slots) ? a.slots : {};
  const found = new Map<string, LottieFileSlot>();
  const entry = (id: string) => {
    let s = found.get(id);
    if (!s) {
      s = { id, properties: 0, inTable: Object.hasOwn(table, id), ...(Object.hasOwn(table, id) ? { value: table[id]?.p } : {}) };
      found.set(id, s);
    }
    return s;
  };
  let changed = false;
  const copy = JSON.parse(JSON.stringify({ layers: a.layers, assets: a.assets })) as Json;
  const walk = (x: Json): void => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    if (typeof x.sid === 'string') {
      entry(x.sid).properties++;
      const p = table[x.sid]?.p;
      if (p && typeof p === 'object' && !Array.isArray(p)) {
        if (p.k !== undefined && x.k !== undefined) {
          // An animatable property: the slot's value replaces the property's own.
          x.k = JSON.parse(JSON.stringify(p.k));
          if (p.a !== undefined) x.a = p.a;
          else delete x.a;
          changed = true;
        } else if (typeof x.id === 'string' && typeof p.p === 'string') {
          // An image asset: the slot's image replaces the file's.
          for (const k of ['p', 'u', 'e', 'w', 'h']) if (p[k] !== undefined) x[k] = p[k];
          changed = true;
        }
      }
    }
    for (const v of Object.values(x)) walk(v as Json);
  };
  walk(copy);
  for (const id of Object.keys(table)) entry(id);
  const slots = [...found.values()];
  return changed ? { animation: { ...a, layers: copy.layers, ...(a.assets !== undefined ? { assets: copy.assets } : {}) }, slots } : { animation, slots };
}

/** True when a Bodymovin version string is older than 4.1.9, the last version that wrote colours as 0..255. */
function legacyVersion(v: unknown): boolean {
  const parts = String(v ?? '').split('.').map((x) => Number.parseInt(x, 10));
  if (parts.length < 2 || parts.some((x) => !Number.isFinite(x))) return false;
  const [major = 0, minor = 0, patch = 0] = parts;
  return major < 4 || (major === 4 && (minor < 1 || (minor === 1 && patch < 9)));
}

/**
 * Files written by Bodymovin before 4.1.9 store fill and stroke colours as 0..255. lottie-web scales them
 * down; Skottie does not (it draws them white). This returns a copy with those colours scaled to 0..1, the
 * way lottie-web reads the file, and how many colour values were scaled. Files that need nothing come back as is.
 */
export function normalizeLegacyColors(animation: unknown): { animation: unknown; scaled: number } {
  const a = animation as Json;
  if (!a || typeof a !== 'object' || !legacyVersion(a.v)) return { animation, scaled: 0 };
  let scaled = 0;
  const scale = (v: unknown): unknown => {
    if (!Array.isArray(v) || !v.slice(0, 3).some((c) => Number(c) > 1)) return v;
    scaled++;
    return v.map((c, i) => (i < 3 ? Number(c) / 255 : c));
  };
  const copy = JSON.parse(JSON.stringify(a)) as Json;
  const walk = (x: Json): void => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    if ((x.ty === 'fl' || x.ty === 'st') && x.c && typeof x.c === 'object') {
      const k = x.c.k;
      if (Array.isArray(k) && k.length && typeof k[0] === 'object') {
        for (const key of k) {
          if (key && typeof key === 'object') {
            if (key.s !== undefined) key.s = scale(key.s);
            if (key.e !== undefined) key.e = scale(key.e);
          }
        }
      } else x.c.k = scale(k);
    }
    for (const v of Object.values(x)) walk(v as Json);
  };
  walk(copy);
  return scaled ? { animation: copy, scaled } : { animation, scaled: 0 };
}

/**
 * Convert a Lottie animation to SceneSpec compositions. The result is not yet part of a project: the
 * caller adds the compositions and writes the images (see the import_lottie tool).
 */
export function importLottie(animation: unknown, options: LottieImportOptions = {}): LottieImportResult {
  const resolved = resolveSlots(animation);
  return new Importer(resolved.animation as Json, options, resolved.slots).run();
}
