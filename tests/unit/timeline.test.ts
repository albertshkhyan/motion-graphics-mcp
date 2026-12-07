import { describe, expect, it } from 'vitest';
import { contrastRatio, cubicBezier, defaultInterpolator, evaluateTrack, formatColor, lerpColor, NAMED_EASING_FNS, parseColor, resolveEasing, springEasing, stepsEasing, frameCount, timeToFrame } from '@motion-graphics-mcp/timeline';
import { TrackSchema, NAMED_EASINGS } from '@motion-graphics-mcp/scene-schema';

describe('easing', () => {
  it('every named easing starts at 0 and ends at 1', () => {
    for (const name of NAMED_EASINGS) {
      if (name === 'hold') continue;
      const f = NAMED_EASING_FNS[name];
      expect(f(0), name).toBeCloseTo(0, 6);
      expect(f(1), name).toBeCloseTo(1, 6);
    }
  });

  it('cubic-bezier(0,0,1,1) is linear and ease curves are monotonic', () => {
    const lin = cubicBezier(0, 0, 1, 1);
    for (let u = 0; u <= 1; u += 0.1) expect(lin(u)).toBeCloseTo(u, 4);
    const ease = cubicBezier(0.25, 0.1, 0.25, 1);
    let prev = -1;
    for (let u = 0; u <= 1.0001; u += 0.05) {
      const v = ease(Math.min(1, u));
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it('spring lands exactly on 1, overshoots when underdamped, and is monotonic when overdamped', () => {
    const bouncy = springEasing({ type: 'spring', stiffness: 200, damping: 10, mass: 1, velocity: 0 }, 1);
    expect(bouncy(0)).toBeCloseTo(0, 6);
    expect(bouncy(1)).toBeCloseTo(1, 6);
    let max = 0;
    for (let u = 0; u <= 1; u += 0.01) max = Math.max(max, bouncy(u));
    expect(max).toBeGreaterThan(1.05);
    const stiff = springEasing({ type: 'spring', stiffness: 100, damping: 60, mass: 1, velocity: 0 }, 1);
    let prev = -1;
    for (let u = 0; u <= 1; u += 0.01) {
      expect(stiff(u)).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = stiff(u);
    }
    expect(stiff(1)).toBeCloseTo(1, 6);
  });

  it('steps easing jumps in discrete increments', () => {
    const s = stepsEasing(4, 'end');
    expect(s(0.1)).toBe(0);
    expect(s(0.3)).toBe(0.25);
    expect(s(1)).toBe(1);
  });

  it('resolveEasing defaults to easeInOutCubic', () => {
    expect(resolveEasing(undefined)(0.25)).toBeCloseTo(NAMED_EASING_FNS.easeInOutCubic(0.25), 9);
  });
});

describe('color', () => {
  it('parses and formats hex, rgb() and rgba()', () => {
    expect(parseColor('#ff0000')).toEqual([255, 0, 0, 1]);
    expect(parseColor('#0f08')[3]).toBeCloseTo(0.533, 2);
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual([10, 20, 30, 0.5]);
    expect(formatColor([255, 128, 0, 1]).toLowerCase()).toMatch(/^#ff8000|rgb/);
  });

  it('interpolates in linear light (midpoint of black/white is brighter than 50% sRGB)', () => {
    const mid = parseColor(lerpColor('#000000', '#ffffff', 0.5));
    expect(mid[0]).toBeGreaterThan(180);
  });

  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
  });
});

describe('tracks', () => {
  const num = defaultInterpolator('number');
  const track = (k: Array<{ time: number; value: number; easing?: string }>, extra: Record<string, unknown> = {}) => TrackSchema.parse({ keyframes: k, ...extra });

  it('interpolates, clamps before the first and after the last keyframe', () => {
    const t = track([{ time: 1, value: 0, easing: 'linear' }, { time: 3, value: 100 }]);
    expect(evaluateTrack(t, 0, num, 'number')).toBe(0);
    expect(evaluateTrack(t, 2, num, 'number')).toBeCloseTo(50, 6);
    expect(evaluateTrack(t, 9, num, 'number')).toBe(100);
  });

  it('hold easing keeps the value until the next keyframe', () => {
    const t = track([{ time: 0, value: 1, easing: 'hold' }, { time: 1, value: 5 }]);
    expect(evaluateTrack(t, 0.99, num, 'number')).toBe(1);
    expect(evaluateTrack(t, 1, num, 'number')).toBe(5);
  });

  it('cycle and pingpong loops', () => {
    const k = [{ time: 0, value: 0, easing: 'linear' }, { time: 1, value: 10 }];
    expect(evaluateTrack(track(k, { loop: 'cycle' }), 1.25, num, 'number')).toBeCloseTo(2.5, 6);
    expect(evaluateTrack(track(k, { loop: 'pingpong' }), 1.25, num, 'number')).toBeCloseTo(7.5, 6);
  });

  it('wiggle is deterministic for a seed and bounded by its amplitude', () => {
    const t = track([{ time: 0, value: 0 }], { modifiers: [{ type: 'wiggle', frequency: 3, amplitude: 10, seed: 42 }] });
    const a = [0.1, 0.7, 1.3, 2.9].map((x) => evaluateTrack(t, x, num, 'number') as number);
    const b = [0.1, 0.7, 1.3, 2.9].map((x) => evaluateTrack(t, x, num, 'number') as number);
    expect(a).toEqual(b);
    for (const v of a) expect(Math.abs(v)).toBeLessThanOrEqual(10 + 1e-9);
    expect(new Set(a.map((v) => v.toFixed(4))).size).toBeGreaterThan(1);
  });

  it('frame math', () => {
    expect(frameCount(2, 30)).toBe(60);
    expect(timeToFrame(0.5, 60)).toBe(30);
  });
});
