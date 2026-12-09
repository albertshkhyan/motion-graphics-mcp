import type { Cubic, Subpath } from '@motion-graphics-mcp/animation-engine';
import type { AnimatedProperty, EasingHandle, LottieBezier, LottieKeyframe, ShapeProperty } from './types.js';

const r3 = (n: number) => {
  const v = Math.round(n * 1000) / 1000;
  return v === 0 ? 0 : v;
};

export function translateSubpaths(subpaths: Subpath[], dx: number, dy: number): Subpath[] {
  if (dx === 0 && dy === 0) return subpaths;
  return subpaths.map((sp) => ({
    start: [sp.start[0] + dx, sp.start[1] + dy],
    segs: sp.segs.map((s) => [s[0] + dx, s[1] + dy, s[2] + dx, s[3] + dy, s[4] + dx, s[5] + dy] as Cubic),
    closed: sp.closed,
  }));
}

export function lerpSubpaths(a: Subpath[], b: Subpath[], t: number): Subpath[] {
  const l = (x: number, y: number) => x + (y - x) * t;
  return a.map((sa, i) => {
    const sb = b[i]!;
    return {
      start: [l(sa.start[0], sb.start[0]), l(sa.start[1], sb.start[1])],
      segs: sa.segs.map((s, j) => s.map((v, k) => l(v, sb.segs[j]![k]!)) as Cubic),
      closed: sa.closed || sb.closed,
    };
  });
}

/** Largest distance any control point travels between two paths of the same structure. */
export function maxPointDelta(a: Subpath[], b: Subpath[]): number {
  let max = 0;
  a.forEach((sa, i) => {
    const sb = b[i]!;
    max = Math.max(max, Math.hypot(sa.start[0] - sb.start[0], sa.start[1] - sb.start[1]));
    sa.segs.forEach((s, j) => {
      const t = sb.segs[j]!;
      for (let k = 0; k < 6; k += 2) max = Math.max(max, Math.hypot(s[k]! - t[k]!, s[k + 1]! - t[k + 1]!));
    });
  });
  return max;
}

export function structureKey(subpaths: Subpath[]): string {
  return subpaths.map((s) => `${s.segs.length}${s.closed ? 'c' : 'o'}`).join(',');
}

export function sameGeometry(a: Subpath[], b: Subpath[], eps = 1e-6): boolean {
  return structureKey(a) === structureKey(b) && maxPointDelta(a, b) <= eps;
}

function splitCubic(p0: [number, number], c: Cubic, t: number): [Cubic, Cubic] {
  const [x1, y1, x2, y2, x3, y3] = c;
  const l = (a: number, b: number) => a + (b - a) * t;
  const ax = l(p0[0], x1), ay = l(p0[1], y1);
  const bx = l(x1, x2), by = l(y1, y2);
  const cx = l(x2, x3), cy = l(y2, y3);
  const dx = l(ax, bx), dy = l(ay, by);
  const ex = l(bx, cx), ey = l(by, cy);
  const fx = l(dx, ex), fy = l(dy, ey);
  return [
    [ax, ay, dx, dy, fx, fy],
    [ex, ey, cx, cy, x3, y3],
  ];
}

/** Split a cubic into `n` equal-parameter pieces. */
function splitInto(p0: [number, number], c: Cubic, n: number): Cubic[] {
  const out: Cubic[] = [];
  let rest = c;
  let start = p0;
  for (let k = n; k > 1; k--) {
    const [a, b] = splitCubic(start, rest, 1 / k);
    out.push(a);
    rest = b;
    start = [a[4], a[5]];
  }
  out.push(rest);
  return out;
}

/**
 * Subdivide a subpath to exactly `count` segments. The split pattern depends only on the segment
 * count, so two paths with the same structure are subdivided identically and still interpolate exactly
 * (de Casteljau subdivision commutes with linear interpolation).
 */
function subdivideTo(sp: Subpath, count: number): Subpath {
  const n = sp.segs.length;
  if (n >= count) return sp;
  const segs: Cubic[] = [];
  let start = sp.start;
  sp.segs.forEach((s, k) => {
    const pieces = Math.floor(count / n) + (k < count % n ? 1 : 0);
    segs.push(...splitInto(start, s, pieces));
    start = [s[4], s[5]];
  });
  return { start: [...sp.start], segs, closed: sp.closed };
}

function degenerate(at: [number, number], count: number, closed: boolean): Subpath {
  return { start: [...at], segs: Array.from({ length: count }, () => [at[0], at[1], at[0], at[1], at[0], at[1]] as Cubic), closed };
}

function lastPoint(subpaths: Subpath[]): [number, number] {
  const sp = subpaths[subpaths.length - 1];
  if (!sp) return [0, 0];
  const s = sp.segs[sp.segs.length - 1];
  return s ? [s[4], s[5]] : sp.start;
}

/** Convert one subpath to Lottie's vertex/tangent form. `openForm` writes a closed path with an explicit closing vertex. */
export function toLottieBezier(sp: Subpath, openForm = false): LottieBezier {
  const v: number[][] = [];
  const i: number[][] = [];
  const o: number[][] = [];
  const n = sp.segs.length;
  if (sp.closed && !openForm) {
    // The last segment ends at the start point and becomes the closing segment.
    const pts: Array<[number, number]> = [sp.start];
    for (let k = 0; k < n - 1; k++) pts.push([sp.segs[k]![4], sp.segs[k]![5]]);
    for (let k = 0; k < n; k++) {
      const p = pts[k]!;
      const out = sp.segs[k]!;
      const into = sp.segs[(k - 1 + n) % n]!;
      v.push([r3(p[0]), r3(p[1])]);
      o.push([r3(out[0] - p[0]), r3(out[1] - p[1])]);
      i.push([r3(into[2] - p[0]), r3(into[3] - p[1])]);
    }
    return { c: true, v, i, o };
  }
  const pts: Array<[number, number]> = [sp.start, ...sp.segs.map((s) => [s[4], s[5]] as [number, number])];
  for (let k = 0; k <= n; k++) {
    const p = pts[k]!;
    const out = sp.segs[k];
    const into = sp.segs[k - 1];
    v.push([r3(p[0]), r3(p[1])]);
    o.push(out ? [r3(out[0] - p[0]), r3(out[1] - p[1])] : [0, 0]);
    i.push(into ? [r3(into[2] - p[0]), r3(into[3] - p[1])] : [0, 0]);
  }
  return { c: sp.closed, v, i, o };
}

/** Easing of a path keyframe towards the next one. */
export type PathEase = { kind: 'hold' } | { kind: 'bezier'; bez: [number, number, number, number] };

/**
 * A path value at a time (frames). Keys of the same `group` share a vertex structure and interpolate;
 * a key followed by a key of another group holds its value until that key (callers place the last key
 * of a group just before the next group's first key).
 */
export interface PathKey {
  t: number;
  value: Subpath[];
  /** Easing towards the next key; ignored on the last key. */
  ease: PathEase;
  group: number;
}

export const LINEAR_EASE: PathEase = { kind: 'bezier', bez: [0, 0, 1, 1] };
const handle = (x: number, y: number): EasingHandle => ({ x: [x], y: [y] });

/**
 * Turn path keys into one Lottie `sh` property per subpath index. Every keyframe of a property gets the
 * same vertex count (subdivision and degenerate padding), as Lottie players require.
 */
export function pathProperties(keys: PathKey[]): ShapeProperty[] {
  if (keys.length === 0) return [];
  if (keys.every((k) => sameGeometry(k.value, keys[0]!.value))) {
    return keys[0]!.value.map((sp) => ({ a: 0, k: toLottieBezier(sp) }));
  }
  const nSub = Math.max(...keys.map((k) => k.value.length));
  const segCounts: number[] = [];
  const openForm: boolean[] = [];
  for (let j = 0; j < nSub; j++) {
    segCounts.push(Math.max(1, ...keys.map((k) => k.value[j]?.segs.length ?? 0)));
    openForm.push(new Set(keys.map((k) => k.value[j]?.closed ?? true)).size > 1);
  }
  const padPoint = new Map<number, [number, number]>();
  const unified = keys.map((k) => {
    if (!padPoint.has(k.group)) padPoint.set(k.group, lastPoint(k.value));
    const subs: Subpath[] = [];
    for (let j = 0; j < nSub; j++) {
      const sp = k.value[j];
      subs.push(sp ? subdivideTo(sp, segCounts[j]!) : degenerate(padPoint.get(k.group)!, segCounts[j]!, true));
    }
    return subs;
  });
  const out: ShapeProperty[] = [];
  for (let j = 0; j < nSub; j++) {
    const kfs: Array<LottieKeyframe<LottieBezier[]>> = keys.map((k, idx) => {
      const kf: LottieKeyframe<LottieBezier[]> = { t: Math.round(k.t * 10000) / 10000, s: [toLottieBezier(unified[idx]![j]!, openForm[j])] };
      const next = keys[idx + 1];
      if (next) {
        if (k.ease.kind === 'hold' || next.group !== k.group) kf.h = 1;
        else {
          kf.o = handle(k.ease.bez[0], k.ease.bez[1]);
          kf.i = handle(k.ease.bez[2], k.ease.bez[3]);
        }
      }
      return kf;
    });
    out.push({ a: 1, k: kfs } as AnimatedProperty<LottieBezier[]>);
  }
  return out;
}
