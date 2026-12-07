import type { Easing, NamedEasing, SpringEasing } from '@motion-graphics-mcp/scene-schema';

export type EasingFn = (u: number) => number;

const c1 = 1.70158;
const c2 = c1 * 1.525;
const c3 = c1 + 1;
const c4 = (2 * Math.PI) / 3;
const c5 = (2 * Math.PI) / 4.5;

function bounceOut(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
  if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

/** Standard easing curves (Robert Penner equations). */
export const NAMED_EASING_FNS: Record<NamedEasing, EasingFn> = {
  linear: (x) => x,
  hold: () => 0,
  easeInSine: (x) => 1 - Math.cos((x * Math.PI) / 2),
  easeOutSine: (x) => Math.sin((x * Math.PI) / 2),
  easeInOutSine: (x) => -(Math.cos(Math.PI * x) - 1) / 2,
  easeInQuad: (x) => x * x,
  easeOutQuad: (x) => 1 - (1 - x) * (1 - x),
  easeInOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2),
  easeInCubic: (x) => x * x * x,
  easeOutCubic: (x) => 1 - Math.pow(1 - x, 3),
  easeInOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  easeInQuart: (x) => x ** 4,
  easeOutQuart: (x) => 1 - Math.pow(1 - x, 4),
  easeInOutQuart: (x) => (x < 0.5 ? 8 * x ** 4 : 1 - Math.pow(-2 * x + 2, 4) / 2),
  easeInQuint: (x) => x ** 5,
  easeOutQuint: (x) => 1 - Math.pow(1 - x, 5),
  easeInOutQuint: (x) => (x < 0.5 ? 16 * x ** 5 : 1 - Math.pow(-2 * x + 2, 5) / 2),
  easeInExpo: (x) => (x === 0 ? 0 : Math.pow(2, 10 * x - 10)),
  easeOutExpo: (x) => (x === 1 ? 1 : 1 - Math.pow(2, -10 * x)),
  easeInOutExpo: (x) =>
    x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? Math.pow(2, 20 * x - 10) / 2 : (2 - Math.pow(2, -20 * x + 10)) / 2,
  easeInCirc: (x) => 1 - Math.sqrt(1 - x * x),
  easeOutCirc: (x) => Math.sqrt(1 - Math.pow(x - 1, 2)),
  easeInOutCirc: (x) =>
    x < 0.5 ? (1 - Math.sqrt(1 - Math.pow(2 * x, 2))) / 2 : (Math.sqrt(1 - Math.pow(-2 * x + 2, 2)) + 1) / 2,
  easeInBack: (x) => c3 * x * x * x - c1 * x * x,
  easeOutBack: (x) => 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2),
  easeInOutBack: (x) =>
    x < 0.5
      ? (Math.pow(2 * x, 2) * ((c2 + 1) * 2 * x - c2)) / 2
      : (Math.pow(2 * x - 2, 2) * ((c2 + 1) * (x * 2 - 2) + c2) + 2) / 2,
  easeInElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : -Math.pow(2, 10 * x - 10) * Math.sin((x * 10 - 10.75) * c4)),
  easeOutElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1),
  easeInOutElastic: (x) =>
    x === 0
      ? 0
      : x === 1
        ? 1
        : x < 0.5
          ? -(Math.pow(2, 20 * x - 10) * Math.sin((20 * x - 11.125) * c5)) / 2
          : (Math.pow(2, -20 * x + 10) * Math.sin((20 * x - 11.125) * c5)) / 2 + 1,
  easeInBounce: (x) => 1 - bounceOut(1 - x),
  easeOutBounce: bounceOut,
  easeInOutBounce: (x) => (x < 0.5 ? (1 - bounceOut(1 - 2 * x)) / 2 : (1 + bounceOut(2 * x - 1)) / 2),
};

/** CSS cubic-bezier(x1, y1, x2, y2) solved with Newton-Raphson and bisection fallback. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EasingFn {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  const solve = (x: number) => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sampleX(t) - x;
      if (Math.abs(err) < 1e-7) return t;
      const d = sampleDX(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    while (lo < hi) {
      const v = sampleX(t);
      if (Math.abs(v - x) < 1e-7) return t;
      if (x > v) lo = t;
      else hi = t;
      if (hi - lo < 1e-9) break;
      t = (lo + hi) / 2;
    }
    return t;
  };
  return (u) => (u <= 0 ? 0 : u >= 1 ? 1 : sampleY(solve(u)));
}

/**
 * Damped harmonic oscillator from 0 to 1, evaluated in real seconds so that springs
 * feel the same regardless of keyframe spacing. The curve is forced to land on 1 at u = 1
 * by blending the residual during the final 10% so keyframe values are always reached.
 */
export function springEasing(params: SpringEasing, segmentSeconds: number): EasingFn {
  const { stiffness: k, damping: c, mass: m, velocity: v0 } = params;
  const w0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));
  // Displacement from the target: x = progress - 1, so x(0) = -1 and x'(0) = v0.
  const x0 = -1;
  const raw = (t: number): number => {
    let x: number;
    if (zeta < 1) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      x = Math.exp(-zeta * w0 * t) * (x0 * Math.cos(wd * t) + ((v0 + zeta * w0 * x0) / wd) * Math.sin(wd * t));
    } else if (Math.abs(zeta - 1) < 1e-9) {
      x = Math.exp(-w0 * t) * (x0 + (v0 + w0 * x0) * t);
    } else {
      const s = Math.sqrt(zeta * zeta - 1);
      const r1 = -w0 * (zeta - s);
      const r2 = -w0 * (zeta + s);
      const b = (v0 - r1 * x0) / (r2 - r1);
      const a = x0 - b;
      x = a * Math.exp(r1 * t) + b * Math.exp(r2 * t);
    }
    return 1 + x;
  };
  const total = Math.max(segmentSeconds, 1e-6);
  const end = raw(total);
  return (u) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    const value = raw(u * total);
    const s = u > 0.9 ? (u - 0.9) / 0.1 : 0;
    const settle = s * s * (3 - 2 * s);
    return value + (1 - end) * settle;
  };
}

export function stepsEasing(count: number, position: 'start' | 'end'): EasingFn {
  return (u) => {
    if (u >= 1) return 1;
    const step = position === 'start' ? Math.ceil(u * count) : Math.floor(u * count);
    return Math.min(1, Math.max(0, step / count));
  };
}

/** Resolve an easing definition into a function of normalized time. */
export function resolveEasing(easing: Easing | undefined, segmentSeconds = 1): EasingFn {
  if (easing === undefined) return NAMED_EASING_FNS.easeInOutCubic;
  if (typeof easing === 'string') return NAMED_EASING_FNS[easing];
  switch (easing.type) {
    case 'cubicBezier':
      return cubicBezier(...easing.points);
    case 'spring':
      return springEasing(easing, segmentSeconds);
    case 'steps':
      return stepsEasing(easing.count, easing.position);
  }
}

/** Sample an easing to a list of [u, value] pairs (used by the easing curve editor and analysis). */
export function sampleEasing(easing: Easing, samples = 32, segmentSeconds = 1): Array<[number, number]> {
  const fn = resolveEasing(easing, segmentSeconds);
  const out: Array<[number, number]> = [];
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    out.push([u, fn(u)]);
  }
  return out;
}
