/**
 * Hand-made Lottie files covering features the importer handles beyond what our own exporter writes,
 * in the forms After Effects (Bodymovin) and other tools produce. Each is checked against Skottie.
 */
type J = Record<string, unknown>;

const st = (k: unknown) => ({ a: 0, k });
const kf = (t: number, s: number[], ease: [number, number, number, number] = [0.33, 0, 0.67, 1], extra: J = {}) => ({ t, s, o: { x: [ease[0]], y: [ease[1]] }, i: { x: [ease[2]], y: [ease[3]] }, ...extra });
const anim = (...k: unknown[]) => ({ a: 1, k });
const ks = (o: J = {}) => ({ a: st([0, 0, 0]), p: st([0, 0, 0]), s: st([100, 100, 100]), r: st(0), o: st(100), ...o });
const tr = (o: J = {}) => ({ ty: 'tr', ...ks(o) });
const fill = (c: number[], o: J = {}) => ({ ty: 'fl', c: st([...c, 1]), o: st(100), r: 1, ...o });
const stroke = (c: number[], w: number, o: J = {}) => ({ ty: 'st', c: st([...c, 1]), o: st(100), w: st(w), lc: 2, lj: 2, ml: 4, ...o });
const shapeLayer = (ind: number, nm: string, shapes: unknown[], o: J = {}) => ({ ddd: 0, ind, ty: 4, nm, sr: 1, ks: ks(), ao: 0, shapes, ip: 0, op: 60, st: 0, bm: 0, ...o });
const file = (layers: unknown[], o: J = {}) => ({ v: '5.7.4', fr: 30, ip: 0, op: 60, w: 200, h: 200, nm: 'fixture', ddd: 0, assets: [], layers, ...o });
const square = (x: number, y: number, s: number) => ({ c: true, v: [[x, y], [x + s, y], [x + s, y + s], [x, y + s]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] });
const RED = [0.9, 0.2, 0.2];
const BLUE = [0.2, 0.4, 0.95];
const GREEN = [0.2, 0.8, 0.4];

export const FIXTURES: Record<string, J> = {
  /** Rectangles (rounded), ellipses with animated size, stars and polygons with roundness, even-odd fill. */
  primitives: file([
    shapeLayer(1, 'rounded rect', [{ ty: 'gr', nm: 'R', it: [{ ty: 'rc', p: st([50, 50]), s: st([70, 50]), r: st(12), d: 1 }, fill(RED), tr()] }]),
    shapeLayer(2, 'ellipse', [{ ty: 'el', p: st([150, 50]), s: anim(kf(0, [20, 20]), kf(40, [80, 60])), d: 1 }, stroke(BLUE, 6), fill(GREEN)]),
    shapeLayer(3, 'star', [{ ty: 'sr', sy: 1, d: 1, pt: st(5), p: st([50, 150]), r: st(15), ir: st(18), is: st(20), or: st(40), os: st(10) }, fill(BLUE)]),
    shapeLayer(4, 'polygon', [{ ty: 'sr', sy: 2, d: 1, pt: st(6), p: st([150, 150]), r: anim(kf(0, [0]), kf(59, [60])), or: st(35), os: st(30) }, fill(RED)]),
    shapeLayer(5, 'evenodd', [{ ty: 'sh', ks: st(square(5, 5, 190)) }, { ty: 'sh', ks: st(square(25, 25, 150)) }, { ...fill([0.1, 0.1, 0.1]), o: st(40), r: 2 }]),
  ]),

  /** Trim paths: animated with a static offset (editable stroke trim), wrapping, "individually" over two paths, on a fill. */
  trims: file([
    shapeLayer(1, 'trim offset', [{ ty: 'el', p: st([50, 50]), s: st([70, 70]), d: 1 }, stroke(RED, 8), { ty: 'tm', s: anim(kf(0, [0]), kf(40, [30])), e: anim(kf(0, [10]), kf(40, [70])), o: st(20), m: 1 }]),
    shapeLayer(2, 'trim wrap', [{ ty: 'rc', p: st([150, 50]), s: st([70, 70]), r: st(0), d: 1 }, stroke(BLUE, 8), { ty: 'tm', s: st(0), e: st(40), o: anim(kf(0, [0]), kf(59, [360])), m: 1 }]),
    shapeLayer(3, 'trim individually', [
      { ty: 'sh', ks: st({ c: false, v: [[10, 130], [90, 130]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }) },
      { ty: 'sh', ks: st({ c: false, v: [[10, 170], [90, 170]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }) },
      stroke(GREEN, 6),
      { ty: 'tm', s: st(0), e: anim(kf(0, [0]), kf(50, [100])), o: st(0), m: 2 },
    ]),
    shapeLayer(4, 'trim fill', [{ ty: 'el', p: st([150, 150]), s: st([70, 70]), d: 1 }, fill(RED), { ty: 'tm', s: st(0), e: anim(kf(0, [25]), kf(50, [90])), o: st(0), m: 1 }]),
  ]),

  /** Transforms: separated position, curved motion with auto-orient, holds, per-dimension easing, old "e" keyframes, parenting, anchor. */
  transforms: file([
    shapeLayer(1, 'separated', [{ ty: 'rc', p: st([0, 0]), s: st([20, 20]), r: st(3), d: 1 }, fill(RED)], {
      ks: ks({ p: { s: true, x: anim(kf(0, [20]), kf(50, [180])), y: anim(kf(10, [20], [0.8, 0, 0.2, 1]), kf(30, [60]), kf(59, [40])) } }),
    }),
    shapeLayer(2, 'motion path', [{ ty: 'rc', p: st([0, 0]), s: st([24, 12]), r: st(0), d: 1 }, fill(BLUE)], {
      ao: 1,
      ks: ks({ p: anim(kf(0, [30, 170], [0.4, 0, 0.6, 1], { to: [40, -80, 0], ti: [-40, 0, 0] }), kf(30, [100, 100], [0.4, 0, 0.6, 1], { to: [40, 0, 0], ti: [0, 60, 0] }), { t: 59, s: [170, 170] }) }),
    }),
    shapeLayer(3, 'hold and per-dim', [{ ty: 'el', p: st([0, 0]), s: st([30, 30]), d: 1 }, fill(GREEN)], {
      ks: ks({
        p: anim({ t: 0, s: [40, 40], h: 1 }, { t: 20, s: [60, 40], h: 1 }, { t: 40, s: [80, 40] }),
        s: anim({ t: 0, s: [50, 50], o: { x: [0.1, 0.9], y: [0, 0] }, i: { x: [0.2, 0.8], y: [1, 1] } }, { t: 59, s: [150, 80] }),
      }),
    }),
    shapeLayer(4, 'old keyframes', [{ ty: 'rc', p: st([0, 0]), s: st([18, 18]), r: st(0), d: 1 }, fill(RED)], {
      ks: ks({ p: st([150, 120]), r: anim({ t: 0, s: [0], e: [90], o: { x: [0.5], y: [0] }, i: { x: [0.5], y: [1] } }, { t: 30, s: [90], e: [45], o: { x: [0.5], y: [0] }, i: { x: [0.5], y: [1] } }, { t: 59 }) }),
    }),
    { ddd: 0, ind: 5, ty: 3, nm: 'null parent', sr: 1, ks: ks({ p: st([100, 100]), r: anim(kf(0, [0]), kf(59, [90])), a: st([10, 0]), s: st([120, 80]) }), ao: 0, ip: 0, op: 60, st: 0 },
    shapeLayer(6, 'child', [{ ty: 'rc', p: st([0, 0]), s: st([16, 16]), r: st(4), d: 1 }, fill(BLUE)], { parent: 5, ks: ks({ p: st([50, 0]), a: st([8, 8]), o: anim(kf(0, [100]), kf(59, [30])) }) }),
    // A start time on a shape layer does not move its keyframes: they stay in composition frames.
    shapeLayer(7, 'late start', [{ ty: 'rc', p: st([0, 0]), s: st([14, 14]), r: st(0), d: 1 }, fill(GREEN)], { ip: 20, st: 20, ks: ks({ p: anim(kf(25, [20, 100]), kf(45, [60, 100])) }) }),
  ]),

  /** Layer masks (add, subtract, intersect, inverted, opacity, animated path) and track mattes (alpha, inverted, luma). */
  masks: file([
    shapeLayer(1, 'masked add+subtract', [{ ty: 'rc', p: st([50, 50]), s: st([90, 90]), r: st(0), d: 1 }, fill(RED)], {
      hasMask: true,
      masksProperties: [
        { mode: 'a', inv: false, o: st(80), pt: st({ c: true, v: [[50, 5], [95, 50], [50, 95], [5, 50]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] }), o: st(100), x: st(0), nm: 'Mask 1' },
        { mode: 's', inv: false, pt: anim(kf(0, [square(40, 40, 10)]), kf(59, [square(30, 30, 30)])), o: st(100), x: st(0), nm: 'Mask 2' },
      ],
    }),
    shapeLayer(2, 'masked inverted intersect', [{ ty: 'rc', p: st([150, 50]), s: st([90, 90]), r: st(0), d: 1 }, fill(BLUE)], {
      hasMask: true,
      masksProperties: [
        { mode: 'a', inv: true, pt: st(square(130, 30, 40)), o: st(100), x: st(0), nm: 'Mask 1' },
        { mode: 'i', inv: false, pt: st(square(110, 10, 70)), o: st(100), x: st(0), nm: 'Mask 2' },
      ],
    }),
    shapeLayer(3, 'alpha matte', [{ ty: 'el', p: st([50, 150]), s: anim(kf(0, [10, 10]), kf(59, [90, 90])), d: 1 }, fill([1, 1, 1])], { td: 1 }),
    shapeLayer(4, 'alpha matted', [{ ty: 'rc', p: st([50, 150]), s: st([90, 90]), r: st(0), d: 1 }, fill(GREEN)], { tt: 1 }),
    shapeLayer(5, 'luma matte', [{ ty: 'rc', p: st([150, 150]), s: st([90, 90]), r: st(0), d: 1 }, { ty: 'gf', o: st(100), r: 1, s: st([105, 150]), e: st([195, 150]), t: 1, g: { p: 2, k: st([0, 0, 0, 0, 1, 1, 1, 1]) } }], { td: 1 }),
    shapeLayer(6, 'luma matted inverted', [{ ty: 'rc', p: st([150, 150]), s: st([90, 90]), r: st(0), d: 1 }, fill(RED)], { tt: 4 }),
  ]),

  /** Precompositions with time offset and stretch, nested precomps, in/out points, solids, an embedded image. */
  precomps: file(
    [
      { ddd: 0, ind: 1, ty: 0, nm: 'stretched', refId: 'comp_a', sr: 2, st: -10, ks: ks({ p: anim(kf(0, [50, 50]), kf(59, [60, 60])), a: st([50, 50]) }), w: 100, h: 100, ip: 0, op: 60 },
      { ddd: 0, ind: 2, ty: 0, nm: 'offset', refId: 'comp_a', sr: 1, st: 15, ks: ks({ p: st([150, 50]), a: st([50, 50]), s: st([80, 80]), r: anim(kf(15, [0]), kf(55, [45])) }), w: 100, h: 100, ip: 15, op: 55 },
      { ddd: 0, ind: 3, ty: 0, nm: 'nested', refId: 'comp_b', sr: 1, st: 0, ks: ks({ p: st([100, 150]), a: st([100, 50]) }), w: 200, h: 100, ip: 0, op: 60 },
      { ddd: 0, ind: 4, ty: 1, nm: 'solid', sc: '#202840', sw: 200, sh: 200, ks: ks(), ip: 0, op: 60, st: 0 },
    ],
    {
      assets: [
        {
          id: 'comp_a',
          layers: [
            shapeLayer(1, 'spinner', [{ ty: 'rc', p: st([0, 0]), s: st([60, 20]), r: st(10), d: 1 }, fill(RED)], { ks: ks({ p: st([50, 50]), r: anim(kf(0, [0], [0, 0, 1, 1]), kf(60, [360])) }) }),
            shapeLayer(2, 'late dot', [{ ty: 'el', p: st([80, 80]), s: st([20, 20]), d: 1 }, fill(GREEN)], { ip: 20, op: 50 }),
          ],
        },
        {
          id: 'comp_b',
          layers: [
            { ddd: 0, ind: 1, ty: 0, nm: 'inner', refId: 'comp_a', sr: 1, st: 5, ks: ks({ p: st([50, 50]), a: st([50, 50]) }), w: 100, h: 100, ip: 0, op: 60 },
            { ddd: 0, ind: 2, ty: 2, nm: 'image', refId: 'img_0', ks: ks({ p: st([150, 50]), a: st([8, 8]), s: st([300, 300]) }), ip: 0, op: 60, st: 0 },
          ],
        },
        // A 16x16 PNG: blue left half, orange right half.
        { id: 'img_0', w: 16, h: 16, u: '', p: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAOUlEQVR4AaXBMQHAIADAsK5qkLBjSiYbEdgABzxNnvGvzcX8Xm4kkkgiiSSSSCKJJJJIIokkkkiiAwKFA8396wyPAAAAAElFTkSuQmCC', e: 1 },
      ],
    },
  ),

  /** Paint: animated colours, linear and radial gradients with alpha stops, gradient strokes, dashes, opacity, blend modes. */
  paint: file([
    shapeLayer(1, 'colour anim', [{ ty: 'rc', p: st([50, 50]), s: st([80, 80]), r: st(8), d: 1 }, { ty: 'fl', c: anim(kf(0, [1, 0, 0, 1]), kf(59, [0, 0, 1, 1])), o: anim(kf(0, [100]), kf(59, [50])), r: 1 }]),
    shapeLayer(2, 'linear gradient', [{ ty: 'rc', p: st([150, 50]), s: st([80, 80]), r: st(0), d: 1 }, { ty: 'gf', o: st(100), r: 1, s: st([110, 50]), e: st([190, 50]), t: 1, g: { p: 3, k: st([0, 1, 0, 0, 0.5, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0.3]) } }]),
    shapeLayer(3, 'radial gradient', [{ ty: 'el', p: st([50, 150]), s: st([80, 80]), d: 1 }, { ty: 'gf', o: st(100), r: 1, s: st([50, 150]), e: st([90, 150]), t: 2, h: st(0), a: st(0), g: { p: 2, k: st([0, 1, 1, 0, 1, 0, 0.5, 1]) } }]),
    shapeLayer(4, 'gradient stroke dashed', [
      { ty: 'el', p: st([150, 150]), s: st([70, 70]), d: 1 },
      { ty: 'gs', o: st(100), w: st(8), lc: 1, lj: 1, ml: 4, s: st([115, 150]), e: st([185, 150]), t: 1, g: { p: 2, k: st([0, 1, 0.8, 0, 1, 0.2, 0.2, 1]) } },
      { ty: 'st', c: st([1, 1, 1, 1]), o: st(100), w: st(2), lc: 1, lj: 1, ml: 4, d: [{ n: 'd', nm: 'dash', v: st(6) }, { n: 'g', nm: 'gap', v: st(4) }] },
    ]),
    shapeLayer(5, 'multiply', [{ ty: 'rc', p: st([100, 100]), s: st([60, 60]), r: st(0), d: 1 }, fill([1, 0.9, 0.2])], { bm: 1, ks: ks({ o: st(80) }) }),
  ]),

  /** Shape groups: animated group transforms under a shared fill, nested groups, group opacity, hidden items, path morphs. */
  groups: file([
    shapeLayer(1, 'shared fill', [
      { ty: 'gr', nm: 'A', it: [{ ty: 'rc', p: st([0, 0]), s: st([30, 30]), r: st(0), d: 1 }, tr({ p: anim(kf(0, [40, 40]), kf(59, [80, 60])), r: anim(kf(0, [0]), kf(59, [45])) })] },
      { ty: 'gr', nm: 'B', it: [{ ty: 'el', p: st([0, 0]), s: st([30, 30]), d: 1 }, tr({ p: st([40, 90]) })] },
      fill(RED),
    ]),
    shapeLayer(2, 'nested', [
      {
        ty: 'gr',
        nm: 'outer',
        it: [
          { ty: 'gr', nm: 'inner', it: [{ ty: 'rc', p: st([0, 0]), s: st([30, 30]), r: st(5), d: 1 }, fill(BLUE), tr({ p: st([20, 0]), s: anim(kf(0, [100, 100]), kf(59, [150, 60])) })] },
          { ty: 'el', p: st([-20, 0]), s: st([30, 30]), d: 1, hd: true },
          stroke(GREEN, 4),
          tr({ p: st([150, 50]), r: anim(kf(0, [0]), kf(59, [90])), o: st(70) }),
        ],
      },
    ]),
    shapeLayer(3, 'morph', [
      {
        ty: 'sh',
        ks: anim(
          kf(0, [{ c: true, v: [[20, 120], [80, 120], [80, 180], [20, 180]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] }]),
          { t: 59, s: [{ c: true, v: [[50, 110], [90, 150], [50, 190], [10, 150]], i: [[-20, 0], [0, -20], [20, 0], [0, 20]], o: [[20, 0], [0, 20], [-20, 0], [0, -20]] }] },
        ),
      },
      fill(GREEN),
      stroke([0, 0, 0], 2),
    ]),
  ]),
};
