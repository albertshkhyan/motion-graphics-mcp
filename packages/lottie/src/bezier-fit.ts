import type { EasingFn } from '@motion-graphics-mcp/timeline';

/** CSS-style cubic-bezier control points [x1, y1, x2, y2]. */
export type Bez = [number, number, number, number];

export interface EasingPiece {
  /** Start and end of the piece in linear segment progress (0..1). */
  u0: number;
  u1: number;
  bez: Bez;
}

const FIT_SAMPLES = 48;
const CHECK_SAMPLES = 160;

const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** Parameter t at which the bezier's x(t) equals x (x(t) is monotonic when x1, x2 lie in [0, 1]). */
function solveT(x: number, x1: number, x2: number): number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  let t = x;
  for (let i = 0; i < 8; i++) {
    const err = ((ax * t + bx) * t + cx) * t - x;
    if (Math.abs(err) < 1e-9) return t;
    const d = (3 * ax * t + 2 * bx) * t + cx;
    if (Math.abs(d) < 1e-7) break;
    t -= err / d;
  }
  let lo = 0;
  let hi = 1;
  t = x;
  for (let i = 0; i < 60; i++) {
    const v = ((ax * t + bx) * t + cx) * t;
    if (Math.abs(v - x) < 1e-9) break;
    if (v < x) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return t;
}

/** Value of cubic-bezier(x1, y1, x2, y2) at progress u. */
export function bezierAt(bez: Bez, u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const t = solveT(u, bez[0], bez[2]);
  const mt = 1 - t;
  return 3 * mt * mt * t * bez[1] + 3 * mt * t * t * bez[3] + t * t * t;
}

/** For fixed x1, x2 the y values enter linearly: solve them by least squares and report the max error. */
function fitY(x1: number, x2: number, us: number[], gs: number[]): { bez: Bez; err: number } {
  let saa = 0;
  let sab = 0;
  let sbb = 0;
  let sar = 0;
  let sbr = 0;
  const rows: Array<[number, number, number]> = [];
  for (let j = 0; j < us.length; j++) {
    const t = solveT(us[j]!, x1, x2);
    const mt = 1 - t;
    const a = 3 * mt * mt * t;
    const b = 3 * mt * t * t;
    const r = gs[j]! - t * t * t;
    rows.push([a, b, r]);
    saa += a * a;
    sab += a * b;
    sbb += b * b;
    sar += a * r;
    sbr += b * r;
  }
  const det = saa * sbb - sab * sab;
  let y1 = x1;
  let y2 = x2;
  if (Math.abs(det) > 1e-12) {
    y1 = (sar * sbb - sbr * sab) / det;
    y2 = (sbr * saa - sar * sab) / det;
  }
  let err = 0;
  for (const [a, b, r] of rows) err = Math.max(err, Math.abs(a * y1 + b * y2 - r));
  return { bez: [x1, y1, x2, y2], err };
}

/** Best cubic-bezier for a normalised curve g: [0,1] → R with g(0) = 0 and g(1) = 1. */
export function fitBezier(g: (s: number) => number): { bez: Bez; maxError: number } {
  const us: number[] = [];
  const gs: number[] = [];
  for (let j = 1; j < FIT_SAMPLES; j++) {
    const u = j / FIT_SAMPLES;
    us.push(u);
    gs.push(g(u));
  }
  let best = { bez: [0, 0, 1, 1] as Bez, err: Infinity };
  for (let i = 0; i <= 20; i++) {
    for (let k = 0; k <= 20; k++) {
      const cand = fitY(i / 20, k / 20, us, gs);
      if (cand.err < best.err) best = cand;
    }
  }
  // Pattern search around the best grid point.
  let step = 0.025;
  while (step > 1e-4) {
    let moved = false;
    for (const [dx1, dx2] of [[step, 0], [-step, 0], [0, step], [0, -step]] as const) {
      const x1 = Math.min(1, Math.max(0, best.bez[0] + dx1));
      const x2 = Math.min(1, Math.max(0, best.bez[2] + dx2));
      const cand = fitY(x1, x2, us, gs);
      if (cand.err < best.err - 1e-12) {
        best = cand;
        moved = true;
      }
    }
    if (!moved) step /= 2;
  }
  const bez = best.bez.map(r4) as Bez;
  bez[0] = Math.min(1, Math.max(0, bez[0]));
  bez[2] = Math.min(1, Math.max(0, bez[2]));
  let maxError = 0;
  for (let j = 0; j <= CHECK_SAMPLES; j++) {
    const u = j / CHECK_SAMPLES;
    maxError = Math.max(maxError, Math.abs(bezierAt(bez, u) - g(u)));
  }
  return { bez, maxError };
}

/**
 * Split an easing curve into cubic-bezier pieces whose error stays within `tolerance` (in eased
 * progress units). Returns null when a piece would have to be shorter than `minPiece`: the caller
 * then samples the segment frame by frame instead.
 */
export function easingPieces(f: EasingFn, tolerance: number, minPiece: number, maxDepth = 6): EasingPiece[] | null {
  const out: EasingPiece[] = [];
  const fit = (u0: number, u1: number, depth: number): boolean => {
    const f0 = f(u0);
    const f1 = f(u1);
    const df = f1 - f0;
    const g = (s: number) => f(u0 + s * (u1 - u0));
    if (Math.abs(df) < 1e-9) {
      // Flat between the ends: a piece is fine only if the curve stays flat inside.
      let dev = 0;
      for (let j = 1; j < CHECK_SAMPLES; j++) dev = Math.max(dev, Math.abs(g(j / CHECK_SAMPLES) - f0));
      if (dev <= tolerance) {
        out.push({ u0, u1, bez: [0, 0, 1, 1] });
        return true;
      }
    } else {
      const { bez, maxError } = fitBezier((s) => (g(s) - f0) / df);
      if (maxError * Math.abs(df) <= tolerance) {
        out.push({ u0, u1, bez });
        return true;
      }
    }
    const mid = (u0 + u1) / 2;
    if (depth >= maxDepth || mid - u0 < minPiece) return false;
    return fit(u0, mid, depth + 1) && fit(mid, u1, depth + 1);
  };
  return fit(0, 1, 0) ? out : null;
}
