/**
 * Evaluating Lottie properties and shapes the way players do, for the importer. Covers the variants
 * found in files from different exporters: old-style keyframes with "e" end values, per-dimension
 * easing, hold keyframes, spatial position tangents, and colours in 0..1 or 0..255.
 */
import { pathLength, pointOnPath, type Cubic, type Subpath } from '@motion-graphics-mcp/animation-engine';
import { bezierAt, type Bez } from './bezier-fit.js';
import type { LottieBezier } from './types.js';

/** Raw Lottie JSON as read from a file: shapes vary between exporters, so it is read defensively. */
export type Json = any;

export interface Ease {
  ox: number[];
  oy: number[];
  ix: number[];
  iy: number[];
}

/** A keyframe in one normalised form. `end` is set for old files whose keyframes carry their own end value. */
export interface NKey<V> {
  t: number;
  s: V;
  end?: V;
  hold: boolean;
  ease: Ease | null;
  to?: number[];
  ti?: number[];
}

export const toNumbers = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number) : typeof v === 'number' ? [v] : []);

export function isAnimated(p: Json): boolean {
  if (!p || typeof p !== 'object') return false;
  const k = p.k;
  return Array.isArray(k) && k.length > 0 && typeof k[0] === 'object' && k[0] !== null && !Array.isArray(k[0]) && 't' in k[0];
}

/** True when the property has an expression (ignored by the importer, as by most players). */
export const hasExpression = (p: Json): boolean => !!p && typeof p === 'object' && typeof p.x === 'string' && p.x.length > 0;

export function normKeys<V = number[]>(p: Json, value: (raw: unknown) => V = toNumbers as unknown as (raw: unknown) => V): Array<NKey<V>> {
  const raw: Json[] = p.k;
  const out: Array<NKey<V>> = [];
  for (let n = 0; n < raw.length; n++) {
    const k = raw[n];
    const s = k.s ?? raw[n - 1]?.e;
    if (s === undefined || typeof k.t !== 'number') continue;
    const key: NKey<V> = {
      t: k.t,
      s: value(s),
      hold: k.h === 1,
      ease: k.o && k.i ? { ox: toNumbers(k.o.x), oy: toNumbers(k.o.y), ix: toNumbers(k.i.x), iy: toNumbers(k.i.y) } : null,
    };
    if (k.e !== undefined) key.end = value(k.e);
    if (k.to) key.to = toNumbers(k.to);
    if (k.ti) key.ti = toNumbers(k.ti);
    out.push(key);
  }
  return out.sort((a, b) => a.t - b.t);
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const pick = (a: number[], d: number, fallback: number) => a[d] ?? a[0] ?? fallback;

/** The easing of one dimension, CSS style [x1, y1, x2, y2] with x clamped to [0, 1] as players do. */
export function easeFor(ease: Ease | null, d = 0): Bez {
  if (!ease) return [0, 0, 1, 1];
  return [clamp01(pick(ease.ox, d, 0)), pick(ease.oy, d, 0), clamp01(pick(ease.ix, d, 1)), pick(ease.iy, d, 1)];
}

/** True when dimensions of a vector use different easing curves. */
export function perDimensionEase(ease: Ease | null, dims: number): boolean {
  if (!ease) return false;
  const first = easeFor(ease, 0);
  for (let d = 1; d < dims; d++) {
    const e = easeFor(ease, d);
    if (e.some((v, i) => Math.abs(v - first[i]!) > 1e-9)) return true;
  }
  return false;
}

export const isLinearEase = (b: Bez) => Math.abs(b[0] - b[1]) < 1e-9 && Math.abs(b[2] - b[3]) < 1e-9;

/** The segment of `keys` containing `frame`, or the clamped end value. */
function locate<V>(keys: Array<NKey<V>>, frame: number): { value: V } | { a: NKey<V>; b: NKey<V>; to: V; u: number } {
  const first = keys[0]!;
  if (keys.length === 1 || frame <= first.t) return { value: first.s };
  const last = keys[keys.length - 1]!;
  if (frame >= last.t) {
    const prev = keys[keys.length - 2]!;
    return { value: prev.end !== undefined && last.t === prev.t ? prev.end : last.s };
  }
  for (let n = 0; n < keys.length - 1; n++) {
    const a = keys[n]!;
    const b = keys[n + 1]!;
    if (frame >= a.t && frame < b.t) {
      if (a.hold) return { value: a.s };
      return { a, b, to: a.end ?? b.s, u: (frame - a.t) / (b.t - a.t) };
    }
  }
  return { value: last.s };
}

/** Value of a scalar or vector property at a frame (the property's own time). */
export function valueAt(p: Json, frame: number): number[] {
  if (!p || p.k === undefined) return [];
  if (!isAnimated(p)) return toNumbers(p.k);
  const keys = normKeys(p);
  if (keys.length === 0) return [];
  const hit = locate(keys, frame);
  if ('value' in hit) return hit.value;
  const { a, to, u } = hit;
  return a.s.map((v, d) => v + ((to[d] ?? v) - v) * bezierAt(easeFor(a.ease, d), u));
}

export const scalarAt = (p: Json, frame: number, fallback = 0): number => valueAt(p, frame)[0] ?? fallback;

/** Whether keyframes of a position move along curves (non-zero spatial tangents). */
export function hasSpatialTangents(keys: Array<NKey<number[]>>): boolean {
  return keys.some((k) => [...(k.to ?? []), ...(k.ti ?? [])].some((v) => Math.abs(v) > 1e-9));
}

export function spatialSegment(a: NKey<number[]>, to: number[]): string {
  const p0 = [a.s[0] ?? 0, a.s[1] ?? 0];
  const p3 = [to[0] ?? 0, to[1] ?? 0];
  const c1 = [p0[0]! + (a.to?.[0] ?? 0), p0[1]! + (a.to?.[1] ?? 0)];
  const c2 = [p3[0]! + (a.ti?.[0] ?? 0), p3[1]! + (a.ti?.[1] ?? 0)];
  return `M${p0[0]} ${p0[1]}C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${p3[0]} ${p3[1]}`;
}

/** Position at a frame, following spatial tangents by arc length as players do. Handles separated x/y. */
export function positionAt(p: Json, frame: number): [number, number] {
  if (!p) return [0, 0];
  if (p.s === true || (p.x !== undefined && p.y !== undefined && p.k === undefined)) {
    return [scalarAt(p.x, frame), scalarAt(p.y, frame)];
  }
  if (!isAnimated(p)) {
    const v = toNumbers(p.k);
    return [v[0] ?? 0, v[1] ?? 0];
  }
  const keys = normKeys(p);
  if (keys.length === 0) return [0, 0];
  const hit = locate(keys, frame);
  if ('value' in hit) return [hit.value[0] ?? 0, hit.value[1] ?? 0];
  const { a, to, u } = hit;
  const e = bezierAt(easeFor(a.ease, 0), u);
  if ((a.to && a.to.some((v) => v !== 0)) || (a.ti && a.ti.some((v) => v !== 0))) {
    const d = spatialSegment(a, to);
    if (pathLength(d) > 1e-9) return pointOnPath(d, e).point;
  }
  return [(a.s[0] ?? 0) + ((to[0] ?? 0) - (a.s[0] ?? 0)) * e, (a.s[1] ?? 0) + ((to[1] ?? 0) - (a.s[1] ?? 0)) * e];
}

// ---------------------------------------------------------------------------
// colours
// ---------------------------------------------------------------------------

const hex2 = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');

/** Lottie colour (0..1, or 0..255 in some old files) to a CSS colour. Fill and stroke colours ignore alpha, as players do. */
export function cssColor(v: number[], alpha = 1): string {
  const rgb = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
  const scale = rgb.some((c) => c > 1) ? 1 : 255;
  const [r, g, b] = rgb.map((c) => c * scale) as [number, number, number];
  if (alpha >= 1) return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${Math.round(Math.max(0, alpha) * 1000) / 1000})`;
}

// ---------------------------------------------------------------------------
// bezier paths
// ---------------------------------------------------------------------------

function asBezier(raw: unknown): LottieBezier | null {
  const b = (Array.isArray(raw) ? raw[0] : raw) as Json;
  if (!b || !Array.isArray(b.v)) return null;
  return { c: !!b.c, v: b.v, i: b.i ?? b.v.map(() => [0, 0]), o: b.o ?? b.v.map(() => [0, 0]) };
}

export function shapeKeys(p: Json): Array<NKey<LottieBezier | null>> {
  return normKeys(p, asBezier);
}

/** The bezier of an "sh" property at a frame. Keyframes with different vertex counts do not interpolate. */
export function pathValueAt(p: Json, frame: number): LottieBezier | null {
  if (!p) return null;
  if (!isAnimated(p)) return asBezier(p.k);
  const keys = shapeKeys(p);
  if (keys.length === 0) return null;
  const hit = locate(keys, frame);
  if ('value' in hit) return hit.value;
  const { a, to, u } = hit;
  const from = a.s;
  if (!from || !to || from.v.length !== to.v.length) return from;
  const e = bezierAt(easeFor(a.ease, 0), u);
  const l = (x: number[][], y: number[][]) => x.map((pt, k) => [pt[0]! + ((y[k]?.[0] ?? pt[0]!) - pt[0]!) * e, pt[1]! + ((y[k]?.[1] ?? pt[1]!) - pt[1]!) * e]);
  return { c: from.c, v: l(from.v, to.v), i: l(from.i, to.i), o: l(from.o, to.o) };
}

/** A Lottie bezier as a subpath. A closed path always ends with an explicit closing segment, so every keyframe has the same structure. */
export function bezierToSubpath(b: LottieBezier): Subpath | null {
  const n = b.v.length;
  if (n === 0) return null;
  const v = (k: number) => [b.v[k]![0] ?? 0, b.v[k]![1] ?? 0] as [number, number];
  const o = (k: number) => [b.o[k]?.[0] ?? 0, b.o[k]?.[1] ?? 0];
  const i = (k: number) => [b.i[k]?.[0] ?? 0, b.i[k]?.[1] ?? 0];
  const seg = (from: number, to: number): Cubic => {
    const p0 = v(from);
    const p3 = v(to);
    return [p0[0] + o(from)[0]!, p0[1] + o(from)[1]!, p3[0] + i(to)[0]!, p3[1] + i(to)[1]!, p3[0], p3[1]];
  };
  const segs: Cubic[] = [];
  for (let k = 0; k < n - 1; k++) segs.push(seg(k, k + 1));
  if (b.c) segs.push(seg(n - 1, 0));
  if (segs.length === 0) return null;
  return { start: v(0), segs, closed: b.c };
}

/** Reverse the drawing direction, keeping the first vertex first (After Effects "reversed" shapes). */
function reverseBezier(b: LottieBezier): LottieBezier {
  const order = [0, ...b.v.map((_, k) => b.v.length - 1 - k).slice(0, -1)];
  return { c: b.c, v: order.map((k) => b.v[k]!), i: order.map((k) => b.o[k]!), o: order.map((k) => b.i[k]!) };
}

/** Circle approximation constant used by lottie-web and Skottie. */
const ROUND = 0.5519;

/** Rectangle "rc": starts at the top right corner and runs clockwise, as in lottie-web. */
export function rectBezier(center: number[], size: number[], roundness: number, reversed: boolean): LottieBezier {
  const [cx, cy] = [center[0] ?? 0, center[1] ?? 0];
  const [w, h] = [size[0] ?? 0, size[1] ?? 0];
  const x1 = cx - w / 2, x2 = cx + w / 2, y1 = cy - h / 2, y2 = cy + h / 2;
  const r = Math.max(0, Math.min(roundness, w / 2, h / 2));
  let b: LottieBezier;
  if (r <= 0) {
    b = { c: true, v: [[x2, y1], [x2, y2], [x1, y2], [x1, y1]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] };
  } else {
    const k = r * ROUND;
    b = {
      c: true,
      v: [[x2, y1 + r], [x2, y2 - r], [x2 - r, y2], [x1 + r, y2], [x1, y2 - r], [x1, y1 + r], [x1 + r, y1], [x2 - r, y1]],
      i: [[0, -k], [0, 0], [k, 0], [0, 0], [0, k], [0, 0], [-k, 0], [0, 0]],
      o: [[0, 0], [0, k], [0, 0], [-k, 0], [0, 0], [0, -k], [0, 0], [k, 0]],
    };
  }
  return reversed ? reverseBezier(b) : b;
}

/** Ellipse "el": starts at the top and runs clockwise. */
export function ellipseBezier(center: number[], size: number[], reversed: boolean): LottieBezier {
  const [cx, cy] = [center[0] ?? 0, center[1] ?? 0];
  const rx = (size[0] ?? 0) / 2;
  const ry = (size[1] ?? 0) / 2;
  const kx = rx * ROUND;
  const ky = ry * ROUND;
  const b: LottieBezier = {
    c: true,
    v: [[cx, cy - ry], [cx + rx, cy], [cx, cy + ry], [cx - rx, cy]],
    i: [[-kx, 0], [0, -ky], [kx, 0], [0, ky]],
    o: [[kx, 0], [0, ky], [-kx, 0], [0, -ky]],
  };
  return reversed ? reverseBezier(b) : b;
}

/** Star or polygon "sr", following lottie-web's construction (rounded points included). */
export function polystarBezier(item: Json, frame: number): LottieBezier {
  const star = item.sy !== 2;
  const pts = Math.max(1, Math.floor(scalarAt(item.pt, frame, 5)));
  const pos = valueAt(item.p, frame);
  const rot = (scalarAt(item.r, frame) * Math.PI) / 180;
  const outer = scalarAt(item.or, frame);
  const outerRound = scalarAt(item.os, frame) / 100;
  const dir = item.d === 3 ? -1 : 1;
  const count = star ? pts * 2 : pts;
  const angle = (2 * Math.PI) / count;
  const inner = star ? scalarAt(item.ir, frame) : 0;
  const innerRound = star ? scalarAt(item.is, frame) / 100 : 0;
  const v: number[][] = [];
  const i: number[][] = [];
  const o: number[][] = [];
  let current = -Math.PI / 2 + rot;
  let long = true;
  for (let n = 0; n < count; n++) {
    const rad = star ? (long ? outer : inner) : outer;
    const roundness = star ? (long ? outerRound : innerRound) : outerRound;
    const perim = star ? (2 * Math.PI * rad) / (count * 2) : (2 * Math.PI * rad) / (count * 4);
    const x = rad * Math.cos(current);
    const y = rad * Math.sin(current);
    const len = Math.hypot(x, y);
    const ox = len === 0 ? 0 : y / len;
    const oy = len === 0 ? 0 : -x / len;
    const k = perim * roundness * dir;
    v.push([x + (pos[0] ?? 0), y + (pos[1] ?? 0)]);
    o.push([-ox * k, -oy * k]);
    i.push([ox * k, oy * k]);
    long = !long;
    current += angle * dir;
  }
  return { c: true, v, i, o };
}

// ---------------------------------------------------------------------------
// subpath operations
// ---------------------------------------------------------------------------

export function transformSubpath(sp: Subpath, m: [number, number, number, number, number, number]): Subpath {
  const ap = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  return {
    start: ap(sp.start[0], sp.start[1]),
    segs: sp.segs.map((s) => [...ap(s[0], s[1]), ...ap(s[2], s[3]), ...ap(s[4], s[5])] as Cubic),
    closed: sp.closed,
  };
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

/** The part of a cubic between parameters t0 < t1. */
function subCubic(p0: [number, number], c: Cubic, t0: number, t1: number): { start: [number, number]; seg: Cubic } {
  let start = p0;
  let seg = c;
  if (t1 < 1) seg = splitCubic(start, seg, t1)[0];
  if (t0 > 0) {
    const local = t1 > 0 ? t0 / t1 : 0;
    const [a, b] = splitCubic(start, seg, local);
    start = [a[4], a[5]];
    seg = b;
  }
  return { start, seg };
}

const STEPS = 48;

/** Cumulative arc length at STEPS+1 evenly spaced parameters of a cubic. */
function lengthTable(p0: [number, number], c: Cubic): number[] {
  const table = [0];
  let [px, py] = p0;
  for (let k = 1; k <= STEPS; k++) {
    const t = k / STEPS;
    const mt = 1 - t;
    const x = mt * mt * mt * p0[0] + 3 * mt * mt * t * c[0] + 3 * mt * t * t * c[2] + t * t * t * c[4];
    const y = mt * mt * mt * p0[1] + 3 * mt * mt * t * c[1] + 3 * mt * t * t * c[3] + t * t * t * c[5];
    table.push(table[k - 1]! + Math.hypot(x - px, y - py));
    px = x;
    py = y;
  }
  return table;
}

function tAtLength(table: number[], len: number): number {
  const total = table[table.length - 1]!;
  if (len <= 0 || total <= 0) return 0;
  if (len >= total) return 1;
  let k = 1;
  while (k < table.length && table[k]! < len) k++;
  const a = table[k - 1]!;
  const b = table[k]!;
  return (k - 1 + (b > a ? (len - a) / (b - a) : 0)) / STEPS;
}

interface Measured {
  sp: Subpath;
  tables: number[][];
  length: number;
}

function measure(sp: Subpath): Measured {
  const tables: number[][] = [];
  let start = sp.start;
  let length = 0;
  for (const s of sp.segs) {
    const t = lengthTable(start, s);
    tables.push(t);
    length += t[t.length - 1]!;
    start = [s[4], s[5]];
  }
  return { sp, tables, length };
}

/** The part of a subpath between two arc lengths, as an open subpath. */
function cut(m: Measured, from: number, to: number): Subpath | null {
  if (to - from <= 1e-9) return null;
  if (from <= 1e-9 && to >= m.length - 1e-9) return m.sp;
  let acc = 0;
  let start: [number, number] = m.sp.start;
  let outStart: [number, number] | null = null;
  const segs: Cubic[] = [];
  m.sp.segs.forEach((s, k) => {
    const len = m.tables[k]![STEPS]!;
    const a = acc;
    const b = acc + len;
    if (b > from && a < to && len > 0) {
      const t0 = tAtLength(m.tables[k]!, Math.max(0, from - a));
      const t1 = tAtLength(m.tables[k]!, Math.min(len, to - a));
      if (t1 > t0) {
        const part = subCubic(start, s, t0, t1);
        if (!outStart) outStart = part.start;
        segs.push(part.seg);
      }
    }
    acc = b;
    start = [s[4], s[5]];
  });
  if (!outStart || segs.length === 0) return null;
  return { start: outStart, segs, closed: false };
}

/** Visible ranges (fractions of the length) of a Lottie trim, following lottie-web: offset wraps, start and end swap. */
export function trimRanges(start: number, end: number, offsetDeg: number): Array<[number, number]> {
  let o = (offsetDeg % 360) / 360;
  if (o < 0) o += 1;
  const norm = (v: number) => (v > 1 ? 1 : v < 0 ? 0 : v) + o;
  let s = norm(start / 100);
  let e = norm(end / 100);
  if (s > e) [s, e] = [e, s];
  s = Math.round(s * 10000) / 10000;
  e = Math.round(e * 10000) / 10000;
  if (e - s <= 0) return [];
  if (e - s >= 1) return [[0, 1]];
  if (e <= 1) return [[s, e]];
  if (s >= 1) return [[s - 1, e - 1]];
  return [[s, 1], [0, e - 1]];
}

/**
 * Apply a trim to a list of paths (each one subpath list from one shape item). Mode 1 trims every
 * path on its own; mode 2 trims them as one continuous path, in list order.
 */
export function trimPaths(paths: Subpath[][], ranges: Array<[number, number]>, mode: 1 | 2): Subpath[][] {
  if (ranges.length === 1 && ranges[0]![0] === 0 && ranges[0]![1] === 1) return paths;
  const measured = paths.map((p) => p.map(measure));
  if (mode === 1) {
    return measured.map((p) =>
      p.flatMap((m) => {
        const pieces = ranges.map(([a, b]) => cut(m, a * m.length, b * m.length)).filter((x): x is Subpath => !!x);
        return joinWrapped(pieces, ranges);
      }),
    );
  }
  const total = measured.reduce((sum, p) => sum + p.reduce((s, m) => s + m.length, 0), 0);
  let acc = 0;
  return measured.map((p) =>
    p.flatMap((m) => {
      const base = acc;
      acc += m.length;
      const pieces = ranges
        .map(([a, b]) => {
          const from = Math.max(a * total, base) - base;
          const to = Math.min(b * total, base + m.length) - base;
          return to > from ? cut(m, from, to) : null;
        })
        .filter((x): x is Subpath => !!x);
      return joinWrapped(pieces, ranges);
    }),
  );
}

/** A wrapped trim of a closed path gives [s,1] and [0,e]: draw the end piece first so the stroke runs on through the start point. */
function joinWrapped(pieces: Subpath[], ranges: Array<[number, number]>): Subpath[] {
  if (ranges.length !== 2 || pieces.length !== 2) return pieces;
  const [tail, head] = pieces as [Subpath, Subpath];
  const end = tail.segs[tail.segs.length - 1]!;
  if (Math.hypot(end[4] - head.start[0], end[5] - head.start[1]) < 1e-6) return [{ start: tail.start, segs: [...tail.segs, ...head.segs], closed: false }];
  return pieces;
}

export function subpathLength(sp: Subpath): number {
  return measure(sp).length;
}
