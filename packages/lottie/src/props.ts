import type { AnimValue, Easing, Keyframe, Track } from '@motion-graphics-mcp/scene-schema';
import { resolveEasing, sortedKeyframes } from '@motion-graphics-mcp/timeline';
import { bezierAt, easingPieces, type Bez } from './bezier-fit.js';
import type { AnimatedProperty, EasingHandle, LottieKeyframe, ScalarProperty, StaticProperty, VectorProperty } from './types.js';

export type Vec = number[];

/** Why a property was sampled per frame instead of keyframed analytically. */
export type BakeReason = 'modifier' | 'loop' | 'easing' | 'color-space' | 'clamp' | 'motion-path' | 'derived';

export interface BakedProperty {
  layerId: string | null;
  property: string;
  reason: BakeReason;
}

export interface PropertyContext {
  fps: number;
  /** Last frame that can be displayed (the animation's op). Samples cover frames 0..lastFrame. */
  lastFrame: number;
  baked: BakedProperty[];
  keyframes: { count: number };
}

export interface VectorSpec {
  layerId: string | null;
  property: string;
  track: Track | undefined;
  /** Maps an engine keyframe value to the Lottie vector. */
  toLottie: (v: AnimValue) => Vec;
  /** The exact engine value at a time (seconds), mapped to the Lottie vector. */
  sample: (time: number) => Vec;
  /** Largest acceptable difference, in Lottie units. */
  tolerance: number;
  /** Sample every frame regardless of the track (derived values such as motion paths). */
  forceBake?: BakeReason;
  /**
   * Set when Lottie cannot interpolate like the engine at all (colours blend in linear light in the
   * engine and in sRGB in Lottie): segments are then sampled for this reason without trying a fit.
   */
  sampleOnly?: BakeReason;
}

const LINEAR: Bez = [0, 0, 1, 1];
const handle = (x: number, y: number): EasingHandle => ({ x: [x], y: [y] });
const round = (v: Vec, digits = 3): Vec => {
  const f = 10 ** digits;
  return v.map((n) => {
    const r = Math.round(n * f) / f;
    return r === 0 ? 0 : r;
  });
};
const rt = (t: number) => Math.round(t * 10000) / 10000;

function lerpVec(a: Vec, b: Vec, t: number): Vec {
  return a.map((x, i) => x + (b[i]! - x) * t);
}

function maxDiff(a: Vec, b: Vec): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]! - b[i]!));
  return m;
}

/** Evaluate Lottie keyframes the way players do (used to self-check every exported property). */
export function evalKeyframes(kfs: Array<LottieKeyframe<Vec>>, frame: number): Vec {
  const first = kfs[0]!;
  if (kfs.length === 1 || frame <= first.t) return first.s;
  const last = kfs[kfs.length - 1]!;
  if (frame >= last.t) return last.s;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i]!;
    const b = kfs[i + 1]!;
    if (frame >= a.t && frame < b.t) {
      if (a.h) return a.s;
      const u = (frame - a.t) / (b.t - a.t);
      const bez: Bez = a.o && a.i ? [a.o.x[0]!, a.o.y[0]!, a.i.x[0]!, a.i.y[0]!] : LINEAR;
      return lerpVec(a.s, b.s, bezierAt(bez, u));
    }
  }
  return last.s;
}

function linearKey(t: number, s: Vec): LottieKeyframe<Vec> {
  return { t: rt(t), s: round(s, 4), o: handle(0, 0), i: handle(1, 1) };
}

/**
 * Sample at the given frames and drop samples that linear interpolation between their neighbours
 * reproduces within the tolerance.
 */
function sampledKeys(frames: number[], sample: (frame: number) => Vec, tolerance: number): Array<LottieKeyframe<Vec>> {
  const values = frames.map(sample);
  const keep: number[] = [0];
  let anchor = 0;
  for (let i = 2; i < frames.length; i++) {
    // Can [anchor, i] be a single linear segment?
    let ok = true;
    for (let k = anchor + 1; k < i && ok; k++) {
      const u = (frames[k]! - frames[anchor]!) / (frames[i]! - frames[anchor]!);
      if (maxDiff(lerpVec(values[anchor]!, values[i]!, u), values[k]!) > tolerance) ok = false;
    }
    if (!ok) {
      keep.push(i - 1);
      anchor = i - 1;
    }
  }
  if (frames.length > 1) keep.push(frames.length - 1);
  return keep.map((i) => linearKey(frames[i]!, values[i]!));
}

function frameRange(from: number, to: number): number[] {
  const out: number[] = [];
  for (let f = Math.ceil(from); f <= Math.floor(to); f++) out.push(f);
  return out;
}

function finish(ctx: PropertyContext, kfs: Array<LottieKeyframe<Vec>>): StaticProperty<Vec> | AnimatedProperty<Vec> {
  if (kfs.length === 0) return { a: 0, k: [0] };
  const first = kfs[0]!.s;
  if (kfs.every((k) => maxDiff(k.s, first) === 0)) return { a: 0, k: round(first) };
  const last = kfs[kfs.length - 1]!;
  delete last.o;
  delete last.i;
  delete last.h;
  ctx.keyframes.count += kfs.length;
  return { a: 1, k: kfs.map((k) => ({ ...k, s: round(k.s, 4) })) };
}

/** Easing pieces for one keyframe segment, or null when it must be sampled. */
function segmentPieces(easing: Easing | undefined, spanSeconds: number, spanFrames: number, tolerance: number): { pieces: Array<{ u0: number; bez: Bez }>; f: (u: number) => number } | null {
  const f = resolveEasing(easing, spanSeconds);
  if (easing && typeof easing === 'object' && easing.type === 'cubicBezier') return { pieces: [{ u0: 0, bez: [...easing.points] }], f };
  if (easing && typeof easing === 'object' && easing.type === 'steps') return null;
  const pieces = easingPieces(f, tolerance, Math.min(0.5, 1.5 / Math.max(spanFrames, 1e-6)));
  return pieces ? { pieces: pieces.map((p) => ({ u0: p.u0, bez: p.bez })), f } : null;
}

/**
 * Build a Lottie property for a numeric/vector/color track. Keyframe segments become cubic-bezier
 * keyframes when the easing can be fitted within the tolerance; anything else (springs that need too
 * many pieces, bounce, steps, loops, modifiers, clamping, colour blending) is sampled per frame.
 * Every analytic segment is checked against the engine at each frame before it is accepted.
 */
export function vectorProperty(ctx: PropertyContext, spec: VectorSpec): StaticProperty<Vec> | AnimatedProperty<Vec> {
  const fps = ctx.fps;
  const sampleAt = (frame: number) => spec.sample(frame / fps);
  const kfsSrc: Keyframe[] = spec.track ? sortedKeyframes(spec.track) : [];
  const modifiers = spec.track?.modifiers.length ?? 0;
  const lastKeyFrame = kfsSrc.length ? kfsSrc[kfsSrc.length - 1]!.time * fps : 0;
  let bake: BakeReason | null = spec.forceBake ?? null;
  if (!bake && modifiers > 0) bake = 'modifier';
  if (!bake && kfsSrc.length > 1 && spec.track!.loop !== 'none' && lastKeyFrame < ctx.lastFrame) bake = 'loop';
  if (bake) {
    ctx.baked.push({ layerId: spec.layerId, property: spec.property, reason: bake });
    return finish(ctx, sampledKeys(frameRange(0, ctx.lastFrame), sampleAt, spec.tolerance));
  }
  if (kfsSrc.length <= 1) return { a: 0, k: round(sampleAt(kfsSrc.length ? lastKeyFrame : 0)) };

  const out: Array<LottieKeyframe<Vec>> = [];
  let sampledReason: BakeReason | null = null;
  for (let i = 0; i < kfsSrc.length - 1; i++) {
    const a = kfsSrc[i]!;
    const b = kfsSrc[i + 1]!;
    const ta = a.time * fps;
    const tb = b.time * fps;
    if (tb - ta <= 1e-9) continue;
    const va = spec.toLottie(a.value);
    const vb = spec.toLottie(b.value);
    if (a.easing === 'hold' || maxDiff(va, vb) === 0) {
      const s = sampleAt(ta);
      // A hold is exact only when the engine really holds the (possibly clamped) start value.
      const inner = frameRange(ta + 1e-9, tb - 1e-9);
      if (inner.every((f) => maxDiff(sampleAt(f), s) <= spec.tolerance)) {
        out.push({ t: rt(ta), s, h: 1 });
        continue;
      }
    }
    const delta = maxDiff(va, vb);
    const fit = a.easing !== 'hold' && delta > 0 && !spec.sampleOnly ? segmentPieces(a.easing, b.time - a.time, tb - ta, spec.tolerance / delta) : null;
    if (fit) {
      const cand: Array<LottieKeyframe<Vec>> = fit.pieces.map((p) => ({
        t: rt(ta + p.u0 * (tb - ta)),
        s: lerpVec(va, vb, fit.f(p.u0)),
        o: handle(p.bez[0], p.bez[1]),
        i: handle(p.bez[2], p.bez[3]),
      }));
      const check = [...cand, { t: rt(tb), s: vb }];
      const inner = frameRange(ta, tb - 1e-9);
      if (inner.every((f) => maxDiff(evalKeyframes(check, f), sampleAt(f)) <= spec.tolerance * 1.05 + 1e-9)) {
        out.push(...cand);
        continue;
      }
      sampledReason ??= 'clamp';
    } else sampledReason ??= 'easing';
    // Sample this segment at its start and at each frame inside it.
    const frames = [ta, ...frameRange(ta + 1e-9, tb - 1e-9)];
    const keys = sampledKeys(frames, sampleAt, spec.tolerance);
    out.push(...keys);
  }
  const last = kfsSrc[kfsSrc.length - 1]!;
  out.push({ t: rt(last.time * fps), s: sampleAt(last.time * fps) });
  if (sampledReason) ctx.baked.push({ layerId: spec.layerId, property: spec.property, reason: spec.sampleOnly ?? sampledReason });
  return finish(ctx, out);
}

/** Bake arbitrary per-frame values (derived from several properties) into a property. */
export function sampledProperty(ctx: PropertyContext, layerId: string | null, property: string, sample: (frame: number) => Vec, tolerance: number, reason: BakeReason): StaticProperty<Vec> | AnimatedProperty<Vec> {
  const keys = sampledKeys(frameRange(0, ctx.lastFrame), sample, tolerance);
  const prop = finish(ctx, keys);
  if (prop.a === 1) ctx.baked.push({ layerId, property, reason });
  return prop;
}

/** Scalar properties store a plain number when static. */
export function asScalar(p: StaticProperty<Vec> | AnimatedProperty<Vec>): ScalarProperty {
  return p.a === 0 ? { a: 0, k: p.k[0]! } : p;
}

export function asVector(p: StaticProperty<Vec> | AnimatedProperty<Vec>): VectorProperty {
  return p;
}

/** Split a 4-channel [r, g, b, a] colour property into a Lottie colour (alpha 1) and an opacity (0..100). */
export function splitColor(p: StaticProperty<Vec> | AnimatedProperty<Vec>): { c: VectorProperty; o: ScalarProperty } {
  if (p.a === 0) return { c: { a: 0, k: [p.k[0]!, p.k[1]!, p.k[2]!, 1] }, o: { a: 0, k: round([p.k[3]! * 100])[0]! } };
  const alphaConst = p.k.every((k) => k.s[3] === p.k[0]!.s[3]);
  return {
    c: { a: 1, k: p.k.map((k) => ({ ...k, s: [k.s[0]!, k.s[1]!, k.s[2]!, 1] })) },
    o: alphaConst ? { a: 0, k: round([p.k[0]!.s[3]! * 100])[0]! } : { a: 1, k: p.k.map((k) => ({ ...k, s: round([k.s[3]! * 100]) })) },
  };
}

export function staticScalar(k: number): ScalarProperty {
  return { a: 0, k };
}

export function staticVector(k: Vec): VectorProperty {
  return { a: 0, k };
}
