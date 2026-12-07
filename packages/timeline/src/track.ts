import type { AnimValue, Keyframe, Modifier, Track, ValueKind, Vec2 } from '@motion-graphics-mcp/scene-schema';
import { lerpColor } from './color.js';
import { resolveEasing } from './easing.js';
import { fractalNoise1D } from './random.js';

/** Interpolates between two values of a given kind. Path morphing is injected by the engine. */
export type Interpolator = (a: AnimValue, b: AnimValue, t: number) => AnimValue;

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function defaultInterpolator(kind: ValueKind, pathMorph?: Interpolator): Interpolator {
  switch (kind) {
    case 'number':
      return (a, b, t) => lerp(asNumber(a), asNumber(b), t);
    case 'vec2':
      return (a, b, t) => {
        const va = asVec2(a);
        const vb = asVec2(b);
        return [lerp(va[0], vb[0], t), lerp(va[1], vb[1], t)];
      };
    case 'color':
      return (a, b, t) => lerpColor(String(a), String(b), Math.min(1, Math.max(0, t)));
    case 'path':
      return pathMorph ?? ((a, b, t) => (t < 1 ? a : b));
  }
}

export function asNumber(v: AnimValue): number {
  if (typeof v === 'number') return v;
  if (Array.isArray(v)) return v[0];
  const n = Number(v);
  if (Number.isNaN(n)) throw new Error(`Expected a number, got "${v}"`);
  return n;
}

export function asVec2(v: AnimValue): Vec2 {
  if (Array.isArray(v)) return v;
  if (typeof v === 'number') return [v, v];
  throw new Error(`Expected a [x, y] vector, got "${v}"`);
}

export function sortedKeyframes(track: Track): Keyframe[] {
  return [...track.keyframes].sort((a, b) => a.time - b.time);
}

/** Map an absolute time into the keyframed range according to the loop mode. */
function loopTime(time: number, first: number, last: number, mode: Track['loop']): number {
  const span = last - first;
  if (mode === 'none' || span <= 0 || time <= last) return time;
  const local = time - first;
  if (mode === 'cycle') return first + (local % span);
  const cycle = Math.floor(local / span);
  const r = local % span;
  return first + (cycle % 2 === 0 ? r : span - r);
}

export interface SegmentInfo {
  from: Keyframe;
  to: Keyframe;
  /** Eased progress (may exceed [0, 1] for overshooting easings). */
  progress: number;
  /** Linear progress through the segment. */
  linear: number;
}

/** Locate the keyframe segment for a time. Returns null when the track has no keyframes. */
export function findSegment(keyframes: Keyframe[], time: number): SegmentInfo | { hold: Keyframe } | null {
  if (keyframes.length === 0) return null;
  const first = keyframes[0]!;
  if (keyframes.length === 1 || time <= first.time) return { hold: first };
  const last = keyframes[keyframes.length - 1]!;
  if (time >= last.time) return { hold: last };
  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i]!;
    const b = keyframes[i + 1]!;
    if (time >= a.time && time < b.time) {
      const span = b.time - a.time;
      const linear = span > 0 ? (time - a.time) / span : 1;
      if (a.easing === 'hold') return { hold: a };
      const progress = resolveEasing(a.easing, span)(linear);
      return { from: a, to: b, progress, linear };
    }
  }
  return { hold: last };
}

/** Evaluate a track at a given time (seconds). Returns undefined when the track has no keyframes. */
export function evaluateTrack(track: Track, time: number, interpolate: Interpolator, kind: ValueKind): AnimValue | undefined {
  const keyframes = sortedKeyframes(track);
  if (keyframes.length === 0) return undefined;
  const t = loopTime(time, keyframes[0]!.time, keyframes[keyframes.length - 1]!.time, track.loop);
  const seg = findSegment(keyframes, t);
  if (!seg) return undefined;
  const base = 'hold' in seg ? seg.hold.value : interpolate(seg.from.value, seg.to.value, seg.progress);
  return applyModifiers(base, track.modifiers, time, kind);
}

export function applyModifiers(value: AnimValue, modifiers: Modifier[], time: number, kind: ValueKind): AnimValue {
  if (modifiers.length === 0 || (kind !== 'number' && kind !== 'vec2')) return value;
  let out = value;
  for (const m of modifiers) {
    if (m.type === 'wiggle') {
      if (kind === 'number') out = asNumber(out) + fractalNoise1D(time * m.frequency, m.seed, m.octaves) * m.amplitude;
      else {
        const v = asVec2(out);
        out = [
          v[0] + fractalNoise1D(time * m.frequency, m.seed, m.octaves) * m.amplitude,
          v[1] + fractalNoise1D(time * m.frequency, m.seed + 7919, m.octaves) * m.amplitude,
        ];
      }
    } else {
      const o = Math.sin(2 * Math.PI * m.frequency * time + m.phase) * m.amplitude;
      if (kind === 'number') out = asNumber(out) + o;
      else {
        const v = asVec2(out);
        out = [v[0] + (m.axis === 'y' ? 0 : o), v[1] + (m.axis === 'x' ? 0 : o)];
      }
    }
  }
  return out;
}

/** Validate that every keyframe value matches the expected kind. Returns human-readable problems. */
export function checkTrackValues(track: Track, kind: ValueKind): string[] {
  const problems: string[] = [];
  track.keyframes.forEach((k, i) => {
    const v = k.value;
    const ok =
      kind === 'number'
        ? typeof v === 'number'
        : kind === 'vec2'
          ? Array.isArray(v) || typeof v === 'number'
          : typeof v === 'string';
    if (!ok) problems.push(`keyframe ${k.id ?? i} at ${k.time}s has value ${JSON.stringify(v)} but a ${kind} is expected`);
  });
  return problems;
}
