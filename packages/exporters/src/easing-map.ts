import type { Easing, NamedEasing } from '@motion-graphics-mcp/scene-schema';
import { cubicBezier, resolveEasing } from '@motion-graphics-mcp/timeline';

/**
 * Cubic-bezier fits for Penner easings (easings.net). These are approximations: the maximum
 * deviation from the engine's exact curve is measured and reported, never assumed.
 */
const BEZIER_FITS: Partial<Record<NamedEasing, [number, number, number, number]>> = {
  linear: [0, 0, 1, 1],
  easeInSine: [0.12, 0, 0.39, 0],
  easeOutSine: [0.61, 1, 0.88, 1],
  easeInOutSine: [0.37, 0, 0.63, 1],
  easeInQuad: [0.11, 0, 0.5, 0],
  easeOutQuad: [0.5, 1, 0.89, 1],
  easeInOutQuad: [0.45, 0, 0.55, 1],
  easeInCubic: [0.32, 0, 0.67, 0],
  easeOutCubic: [0.33, 1, 0.68, 1],
  easeInOutCubic: [0.65, 0, 0.35, 1],
  easeInQuart: [0.5, 0, 0.75, 0],
  easeOutQuart: [0.25, 1, 0.5, 1],
  easeInOutQuart: [0.76, 0, 0.24, 1],
  easeInQuint: [0.64, 0, 0.78, 0],
  easeOutQuint: [0.22, 1, 0.36, 1],
  easeInOutQuint: [0.83, 0, 0.17, 1],
  easeInExpo: [0.7, 0, 0.84, 0],
  easeOutExpo: [0.16, 1, 0.3, 1],
  easeInOutExpo: [0.87, 0, 0.13, 1],
  easeInCirc: [0.55, 0, 1, 0.45],
  easeOutCirc: [0, 0.55, 0.45, 1],
  easeInOutCirc: [0.85, 0, 0.15, 1],
  easeInBack: [0.36, 0, 0.66, -0.56],
  easeOutBack: [0.34, 1.56, 0.64, 1],
  easeInOutBack: [0.68, -0.6, 0.32, 1.6],
};

export interface EasingExport {
  /** Engine easing as stored in the SceneSpec. */
  source: Easing;
  /** CSS timing function, or null when no faithful equivalent exists. */
  css: string | null;
  /** React Native Reanimated code fragment for withTiming/withSpring. */
  reanimated: string;
  /** Max |difference| between the exported curve and the engine curve over u ∈ [0,1] (0 = exact). */
  maxError: number | null;
  exact: boolean;
  note?: string;
}

function measure(a: (u: number) => number, b: (u: number) => number): number {
  let max = 0;
  for (let i = 0; i <= 200; i++) {
    const u = i / 200;
    max = Math.max(max, Math.abs(a(u) - b(u)));
  }
  return Math.round(max * 10000) / 10000;
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

export function exportEasing(easing: Easing | undefined, durationMs: number): EasingExport {
  const e: Easing = easing ?? 'easeInOutCubic';
  if (typeof e === 'string') {
    if (e === 'hold') return { source: e, css: 'steps(1, end)', reanimated: 'withDelay(duration, withTiming(target, { duration: 0 }))', maxError: 0, exact: true, note: 'Value jumps at the next keyframe.' };
    const fit = BEZIER_FITS[e];
    if (!fit) {
      return { source: e, css: null, reanimated: `withTiming(target, { duration: ${Math.round(durationMs)}, easing: Easing.${e.includes('Bounce') ? 'bounce' : 'elastic(1)'} })`, maxError: null, exact: false, note: `${e} has no cubic-bezier equivalent; use a spring or Reanimated's Easing.${e.includes('Bounce') ? 'bounce' : 'elastic'} (shape differs).` };
    }
    const err = e === 'linear' ? 0 : measure(resolveEasing(e), cubicBezier(...fit));
    const css = e === 'linear' ? 'linear' : `cubic-bezier(${fit.map(fmt).join(', ')})`;
    return { source: e, css, reanimated: `withTiming(target, { duration: ${Math.round(durationMs)}, easing: Easing.bezier(${fit.map(fmt).join(', ')}) })`, maxError: err, exact: err === 0 };
  }
  switch (e.type) {
    case 'cubicBezier':
      return { source: e, css: `cubic-bezier(${e.points.map(fmt).join(', ')})`, reanimated: `withTiming(target, { duration: ${Math.round(durationMs)}, easing: Easing.bezier(${e.points.map(fmt).join(', ')}) })`, maxError: 0, exact: true };
    case 'steps':
      return { source: e, css: `steps(${e.count}, ${e.position})`, reanimated: `withTiming(target, { duration: ${Math.round(durationMs)}, easing: Easing.steps(${e.count}, ${e.position === 'end'}) })`, maxError: 0, exact: true };
    case 'spring':
      return {
        source: e,
        css: null,
        reanimated: `withSpring(target, { stiffness: ${e.stiffness}, damping: ${e.damping}, mass: ${e.mass}, velocity: ${e.velocity} })`,
        maxError: null,
        exact: false,
        note: `The engine evaluates the same damped-spring physics but forces it to land at the next keyframe (${Math.round(durationMs)} ms); a free Reanimated spring may settle at a different time. Use the CSS linear() approximation or sample the curve for CSS.`,
      };
  }
}
