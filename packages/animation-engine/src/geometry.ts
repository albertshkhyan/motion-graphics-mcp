import type { ShapeGeometry } from '@motion-graphics-mcp/scene-schema';
import { svgPathProperties } from 'svg-path-properties';
import svgpath from 'svgpath';
import { apply, type Matrix } from './matrix.js';

/** A cubic segment: [c1x, c1y, c2x, c2y, x, y] (the start point is the previous end point). */
export type Cubic = [number, number, number, number, number, number];
export interface Subpath {
  start: [number, number];
  segs: Cubic[];
  closed: boolean;
}

const KAPPA = 0.5522847498307936;
const fmt = (n: number) => (Math.abs(n) < 1e-9 ? '0' : String(Math.round(n * 1000) / 1000));

// ---------------------------------------------------------------------------
// primitives -> path data (centred on the origin)
// ---------------------------------------------------------------------------

export function rectPath(w: number, h: number, r: number): string {
  const x = -w / 2;
  const y = -h / 2;
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr === 0) return `M${fmt(x)} ${fmt(y)}H${fmt(x + w)}V${fmt(y + h)}H${fmt(x)}Z`;
  const k = rr * (1 - KAPPA);
  return [
    `M${fmt(x + rr)} ${fmt(y)}`,
    `H${fmt(x + w - rr)}`,
    `C${fmt(x + w - k)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + k)} ${fmt(x + w)} ${fmt(y + rr)}`,
    `V${fmt(y + h - rr)}`,
    `C${fmt(x + w)} ${fmt(y + h - k)} ${fmt(x + w - k)} ${fmt(y + h)} ${fmt(x + w - rr)} ${fmt(y + h)}`,
    `H${fmt(x + rr)}`,
    `C${fmt(x + k)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - k)} ${fmt(x)} ${fmt(y + h - rr)}`,
    `V${fmt(y + rr)}`,
    `C${fmt(x)} ${fmt(y + k)} ${fmt(x + k)} ${fmt(y)} ${fmt(x + rr)} ${fmt(y)}`,
    'Z',
  ].join('');
}

export function ellipsePath(w: number, h: number): string {
  const rx = w / 2;
  const ry = h / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return [
    `M${fmt(0)} ${fmt(-ry)}`,
    `C${fmt(kx)} ${fmt(-ry)} ${fmt(rx)} ${fmt(-ky)} ${fmt(rx)} 0`,
    `C${fmt(rx)} ${fmt(ky)} ${fmt(kx)} ${fmt(ry)} 0 ${fmt(ry)}`,
    `C${fmt(-kx)} ${fmt(ry)} ${fmt(-rx)} ${fmt(ky)} ${fmt(-rx)} 0`,
    `C${fmt(-rx)} ${fmt(-ky)} ${fmt(-kx)} ${fmt(-ry)} 0 ${fmt(-ry)}`,
    'Z',
  ].join('');
}

export function polygonPath(sides: number, radius: number): string {
  const pts: string[] = [];
  for (let i = 0; i < sides; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
    pts.push(`${fmt(Math.cos(a) * radius)} ${fmt(Math.sin(a) * radius)}`);
  }
  return `M${pts.join('L')}Z`;
}

export function starPath(points: number, inner: number, outer: number): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    pts.push(`${fmt(Math.cos(a) * r)} ${fmt(Math.sin(a) * r)}`);
  }
  return `M${pts.join('L')}Z`;
}

export function shapeToPath(shape: ShapeGeometry): string {
  switch (shape.kind) {
    case 'rect':
      return rectPath(shape.width, shape.height, shape.cornerRadius);
    case 'ellipse':
      return ellipsePath(shape.width, shape.height);
    case 'polygon':
      return polygonPath(shape.sides, shape.radius);
    case 'star':
      return starPath(shape.points, shape.innerRadius, shape.outerRadius);
    case 'path':
      return shape.d;
  }
}

// ---------------------------------------------------------------------------
// path parsing into cubic subpaths
// ---------------------------------------------------------------------------

const parseCache = new Map<string, Subpath[]>();

export function parsePath(d: string): Subpath[] {
  const cached = parseCache.get(d);
  if (cached) return cached;
  const subpaths: Subpath[] = [];
  let current: Subpath | null = null;
  let cx = 0;
  let cy = 0;
  const lineTo = (x: number, y: number) => {
    current!.segs.push([cx + (x - cx) / 3, cy + (y - cy) / 3, cx + ((x - cx) * 2) / 3, cy + ((y - cy) * 2) / 3, x, y]);
    cx = x;
    cy = y;
  };
  const ensure = () => {
    if (!current) {
      current = { start: [cx, cy], segs: [], closed: false };
      subpaths.push(current);
    }
  };
  svgpath(d)
    .abs()
    .unarc()
    .unshort()
    .iterate((seg) => {
      const cmd = seg[0];
      switch (cmd) {
        case 'M':
          current = { start: [seg[1] as number, seg[2] as number], segs: [], closed: false };
          subpaths.push(current);
          cx = seg[1] as number;
          cy = seg[2] as number;
          break;
        case 'L':
          ensure();
          lineTo(seg[1] as number, seg[2] as number);
          break;
        case 'H':
          ensure();
          lineTo(seg[1] as number, cy);
          break;
        case 'V':
          ensure();
          lineTo(cx, seg[1] as number);
          break;
        case 'C':
          ensure();
          current!.segs.push([seg[1], seg[2], seg[3], seg[4], seg[5], seg[6]] as Cubic);
          cx = seg[5] as number;
          cy = seg[6] as number;
          break;
        case 'Q': {
          ensure();
          const [qx, qy, x, y] = [seg[1] as number, seg[2] as number, seg[3] as number, seg[4] as number];
          current!.segs.push([cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y]);
          cx = x;
          cy = y;
          break;
        }
        case 'Z':
        case 'z':
          if (current) {
            const sp: Subpath = current;
            if (Math.hypot(cx - sp.start[0], cy - sp.start[1]) > 1e-6) lineTo(sp.start[0], sp.start[1]);
            sp.closed = true;
            cx = sp.start[0];
            cy = sp.start[1];
            current = null;
          }
          break;
        default:
          break;
      }
    });
  const result = subpaths.filter((s) => s.segs.length > 0);
  if (parseCache.size > 2000) parseCache.clear();
  parseCache.set(d, result);
  return result;
}

export function serializeSubpaths(subpaths: Subpath[]): string {
  let out = '';
  for (const sp of subpaths) {
    out += `M${fmt(sp.start[0])} ${fmt(sp.start[1])}`;
    for (const s of sp.segs) out += `C${fmt(s[0])} ${fmt(s[1])} ${fmt(s[2])} ${fmt(s[3])} ${fmt(s[4])} ${fmt(s[5])}`;
    if (sp.closed) out += 'Z';
  }
  return out;
}

// ---------------------------------------------------------------------------
// shape morphing
// ---------------------------------------------------------------------------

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

function segStart(sp: Subpath, i: number): [number, number] {
  if (i === 0) return sp.start;
  const prev = sp.segs[i - 1]!;
  return [prev[4], prev[5]];
}

/** Subdivide the longest segments until the subpath has `count` segments. */
function subdivideTo(sp: Subpath, count: number): Subpath {
  const out: Subpath = { start: [...sp.start], segs: sp.segs.map((s) => [...s] as Cubic), closed: sp.closed };
  while (out.segs.length < count) {
    let longest = 0;
    let best = -1;
    for (let i = 0; i < out.segs.length; i++) {
      const p0 = segStart(out, i);
      const s = out.segs[i]!;
      const len = Math.hypot(s[4] - p0[0], s[5] - p0[1]) + 1e-9 * i;
      if (len > longest) {
        longest = len;
        best = i;
      }
    }
    const [a, b] = splitCubic(segStart(out, best), out.segs[best]!, 0.5);
    out.segs.splice(best, 1, a, b);
  }
  return out;
}

/** Rotate a closed subpath so it starts at segment `k`. */
function rotateClosed(sp: Subpath, k: number): Subpath {
  if (!sp.closed || k === 0) return sp;
  const n = sp.segs.length;
  const segs: Cubic[] = [];
  for (let i = 0; i < n; i++) segs.push(sp.segs[(i + k) % n]!);
  return { start: segStart(sp, k), segs, closed: true };
}

function reverseSubpath(sp: Subpath): Subpath {
  const pts: Array<[number, number]> = [sp.start];
  for (const s of sp.segs) pts.push([s[4], s[5]]);
  const segs: Cubic[] = [];
  for (let i = sp.segs.length - 1; i >= 0; i--) {
    const s = sp.segs[i]!;
    const p0 = pts[i]!;
    segs.push([s[2], s[3], s[0], s[1], p0[0], p0[1]]);
  }
  return { start: pts[pts.length - 1]!, segs, closed: sp.closed };
}

function alignmentCost(a: Subpath, b: Subpath): number {
  let cost = Math.hypot(a.start[0] - b.start[0], a.start[1] - b.start[1]) ** 2;
  for (let i = 0; i < a.segs.length; i++) cost += Math.hypot(a.segs[i]![4] - b.segs[i]![4], a.segs[i]![5] - b.segs[i]![5]) ** 2;
  return cost;
}

function centroid(sp: Subpath): [number, number] {
  let x = sp.start[0];
  let y = sp.start[1];
  for (const s of sp.segs) {
    x += s[4];
    y += s[5];
  }
  const n = sp.segs.length + 1;
  return [x / n, y / n];
}

function degenerateLike(sp: Subpath, at: [number, number]): Subpath {
  return { start: [...at], segs: sp.segs.map(() => [at[0], at[1], at[0], at[1], at[0], at[1]] as Cubic), closed: sp.closed };
}

const morphCache = new Map<string, [Subpath[], Subpath[]]>();

/**
 * Prepare two paths for point-to-point interpolation: equal subpath and segment counts and, with
 * `align` (the default), the start point and direction of each closed subpath of `db` that moves
 * least. Without `align`, vertex N of `da` moves to vertex N of `db` (Lottie / After Effects).
 */
export function prepareMorph(da: string, db: string, align = true): [Subpath[], Subpath[]] {
  const key = `${align ? 'a' : 'd'}\u0000${da}\u0000${db}`;
  const cached = morphCache.get(key);
  if (cached) return cached;
  const a = parsePath(da).map((s) => ({ ...s }));
  const b = parsePath(db).map((s) => ({ ...s }));
  if (a.length === 0 || b.length === 0) throw new Error('Cannot morph an empty path');
  while (a.length < b.length) a.push(degenerateLike(b[a.length]!, centroid(a[a.length - 1]!)));
  while (b.length < a.length) b.push(degenerateLike(a[b.length]!, centroid(b[b.length - 1]!)));
  const outA: Subpath[] = [];
  const outB: Subpath[] = [];
  for (let i = 0; i < a.length; i++) {
    const n = Math.max(a[i]!.segs.length, b[i]!.segs.length);
    const sa = subdivideTo(a[i]!, n);
    let sb = subdivideTo(b[i]!, n);
    if (align && sa.closed && sb.closed) {
      let best = sb;
      let bestCost = Infinity;
      for (const candidate of [sb, reverseSubpath(sb)]) {
        for (let k = 0; k < n; k++) {
          const rotated = rotateClosed(candidate, k);
          const cost = alignmentCost(sa, rotated);
          if (cost < bestCost) {
            bestCost = cost;
            best = rotated;
          }
        }
      }
      sb = best;
    }
    outA.push(sa);
    outB.push(sb);
  }
  if (morphCache.size > 500) morphCache.clear();
  morphCache.set(key, [outA, outB]);
  return [outA, outB];
}

/** Interpolate between two SVG paths. t may overshoot [0, 1] for elastic/back easings. See prepareMorph for `align`. */
export function morphPath(da: string, db: string, t: number, align = true): string {
  if (t === 0) return da;
  if (t === 1) return db;
  const [a, b] = prepareMorph(da, db, align);
  const l = (x: number, y: number) => x + (y - x) * t;
  const out: Subpath[] = a.map((sa, i) => {
    const sb = b[i]!;
    return {
      start: [l(sa.start[0], sb.start[0]), l(sa.start[1], sb.start[1])],
      segs: sa.segs.map((s, j) => s.map((v, k) => l(v, sb.segs[j]![k]!)) as Cubic),
      closed: sa.closed || sb.closed,
    };
  });
  return serializeSubpaths(out);
}

// ---------------------------------------------------------------------------
// measurement
// ---------------------------------------------------------------------------

type PathProps = InstanceType<typeof svgPathProperties>;
const propsCache = new Map<string, PathProps>();

function pathProps(d: string): PathProps {
  let p = propsCache.get(d);
  if (!p) {
    p = new svgPathProperties(d);
    if (propsCache.size > 1000) propsCache.clear();
    propsCache.set(d, p);
  }
  return p;
}

export function pathLength(d: string): number {
  return pathProps(d).getTotalLength();
}

/** Point and tangent angle (degrees) at a 0..1 progress along a path. */
export function pointOnPath(d: string, progress: number): { point: [number, number]; angle: number } {
  const props = pathProps(d);
  const len = props.getTotalLength();
  const at = Math.max(0, Math.min(1, progress)) * len;
  const p = props.getPointAtLength(at);
  const tan = props.getTangentAtLength(at);
  return { point: [p.x, p.y], angle: (Math.atan2(tan.y, tan.x) * 180) / Math.PI };
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const EMPTY_BBOX: BBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };

export function bboxUnion(a: BBox, b: BBox): BBox {
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) };
}

export function bboxIsEmpty(b: BBox): boolean {
  return !(b.maxX >= b.minX && b.maxY >= b.minY);
}

function cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const ts: number[] = [];
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) ts.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const s = Math.sqrt(disc);
      ts.push((-b + s) / (2 * a), (-b - s) / (2 * a));
    }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

/** Tight bounding box of a path after applying a matrix. */
export function pathBBox(d: string, m: Matrix): BBox {
  let box = { ...EMPTY_BBOX };
  const add = (x: number, y: number) => {
    const [tx, ty] = apply(m, x, y);
    box = { minX: Math.min(box.minX, tx), minY: Math.min(box.minY, ty), maxX: Math.max(box.maxX, tx), maxY: Math.max(box.maxY, ty) };
  };
  for (const sp of parsePath(d)) {
    let p0 = sp.start;
    add(p0[0], p0[1]);
    for (const s of sp.segs) {
      // Transform control points first so extrema are computed in the output space (affine maps preserve Béziers).
      const q0 = apply(m, p0[0], p0[1]);
      const q1 = apply(m, s[0], s[1]);
      const q2 = apply(m, s[2], s[3]);
      const q3 = apply(m, s[4], s[5]);
      for (const axis of [0, 1] as const) {
        for (const t of cubicExtrema(q0[axis], q1[axis], q2[axis], q3[axis])) {
          const x = cubicAt(q0[0], q1[0], q2[0], q3[0], t);
          const y = cubicAt(q0[1], q1[1], q2[1], q3[1], t);
          box = { minX: Math.min(box.minX, x), minY: Math.min(box.minY, y), maxX: Math.max(box.maxX, x), maxY: Math.max(box.maxY, y) };
        }
      }
      box = { minX: Math.min(box.minX, q3[0]), minY: Math.min(box.minY, q3[1]), maxX: Math.max(box.maxX, q3[0]), maxY: Math.max(box.maxY, q3[1]) };
      p0 = [s[4], s[5]];
    }
  }
  return box;
}

export function rectBBox(x: number, y: number, w: number, h: number, m: Matrix): BBox {
  const pts = [apply(m, x, y), apply(m, x + w, y), apply(m, x, y + h), apply(m, x + w, y + h)];
  return {
    minX: Math.min(...pts.map((p) => p[0])),
    minY: Math.min(...pts.map((p) => p[1])),
    maxX: Math.max(...pts.map((p) => p[0])),
    maxY: Math.max(...pts.map((p) => p[1])),
  };
}
