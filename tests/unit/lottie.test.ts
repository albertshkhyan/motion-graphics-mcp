import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEngineContext, evaluateComposition } from '@motion-graphics-mcp/animation-engine';
import { loadProject } from '@motion-graphics-mcp/core';
import { bezierAt, easingPieces, exportLottie, validateLottie, verifyLottie, type LottieAnimation, type LottieLayer } from '@motion-graphics-mcp/lottie';
import { frameToSvg } from '@motion-graphics-mcp/renderers';
import { ProjectSchema, SCENE_SPEC_VERSION, type ProjectInput } from '@motion-graphics-mcp/scene-schema';
import { NAMED_EASING_FNS, resolveEasing } from '@motion-graphics-mcp/timeline';

const repo = path.resolve(import.meta.dirname, '../..');
const kf = (time: number, value: unknown, easing?: unknown) => ({ time, value, ...(easing ? { easing } : {}) });
const tr = (position: [number, number]) => ({ position, anchor: [0, 0], scale: [1, 1], rotation: 0 });

function project(layers: unknown[], comp: Record<string, unknown> = {}) {
  return ProjectSchema.parse({
    specVersion: SCENE_SPEC_VERSION,
    id: 'lottie-test',
    name: 'Lottie test',
    createdAt: 'now',
    updatedAt: 'now',
    compositions: [{ id: 'main', name: 'Main', width: 640, height: 360, fps: 30, duration: 2, background: '#0f172a', layers, ...comp }],
    scenes: [{ id: 's1', name: 'S1', compositionId: 'main' }],
  } as ProjectInput);
}

function allLayers(anim: LottieAnimation): LottieLayer[] {
  return [...anim.layers, ...anim.assets.flatMap((a) => a.layers)];
}

describe('easing fit', () => {
  it('expresses polynomial, sine, expo, circ and back easings as bezier pieces within tolerance', () => {
    for (const [name, f] of Object.entries(NAMED_EASING_FNS)) {
      if (name === 'hold' || name.includes('Bounce')) continue;
      const pieces = easingPieces(f, 0.001, 1 / 60);
      expect(pieces, name).not.toBeNull();
      // Re-evaluate the piecewise curve against the easing.
      for (let i = 0; i <= 100; i++) {
        const u = i / 100;
        const p = [...pieces!].reverse().find((x) => u >= x.u0)!;
        const f0 = f(p.u0);
        const f1 = f(p.u1);
        const v = f0 + (f1 - f0) * bezierAt(p.bez, (u - p.u0) / (p.u1 - p.u0));
        expect(Math.abs(v - f(u)), `${name} at ${u}`).toBeLessThan(0.0015);
      }
    }
  });

  it('needs one piece for an ease-out cubic and gives up on bounce (sampled per frame instead)', () => {
    expect(easingPieces(NAMED_EASING_FNS.easeOutCubic, 0.001, 1 / 60)).toHaveLength(1);
    expect(easingPieces(NAMED_EASING_FNS.easeOutBounce, 0.001, 1 / 60)).toBeNull();
    expect(easingPieces(resolveEasing({ type: 'spring', stiffness: 170, damping: 14, mass: 1, velocity: 0 }, 1), 0.001, 1 / 60)!.length).toBeGreaterThan(1);
  });
});

describe('Lottie export of the bundled examples', () => {
  // Acceptance: every example exports to a schema-valid file that Skottie renders like the engine.
  for (const name of ['svg-shape-morph', 'bottom-nav-notch', 'logo-reveal', 'kinetic-typography', 'character-from-phone']) {
    it(name, async () => {
      const dir = path.join(repo, 'examples', name);
      const p = loadProject(dir);
      const { animation, report } = exportLottie(p, dir);
      const v = validateLottie(animation);
      expect(v.errors).toEqual([]);
      expect(v.warnings).toEqual([]);
      const check = await verifyLottie({ project: p, projectDir: dir, animation, report, samples: 5 });
      expect(check.playerWarnings).toEqual([]);
      for (const f of check.frames) {
        expect(f.differentRatio, `frame ${f.frame}`).toBeLessThan(0.0005);
        expect(f.meanAbsoluteError, `frame ${f.frame}`).toBeLessThan(0.5);
      }
      expect(check.passed).toBe(true);
    });
  }

  it('lists what it leaves out instead of dropping it silently', () => {
    const dir = path.join(repo, 'examples', 'logo-reveal');
    const { report } = exportLottie(loadProject(dir), dir);
    const features = report.omitted.map((o) => o.feature);
    expect(features).toContain('particles');
    expect(features).toContain('image-layer');
    expect(features).toContain('effects');
    expect(report.layers.omitted).toBeGreaterThan(0);
  });
});

describe('Lottie export structure', () => {
  const layers = [
    { id: 'grad', name: 'grad', type: 'shape', shape: { kind: 'rect', width: 200, height: 120, cornerRadius: 16 }, transform: tr([140, 100]),
      fill: { type: 'linearGradient', from: [-100, 0], to: [100, 0], stops: [{ offset: 0, color: '#ff0080' }, { offset: 1, color: 'rgba(34,197,94,0.5)' }] } },
    { id: 'draw', name: 'draw', type: 'shape', shape: { kind: 'path', d: 'M-80 0 C-30 -60 30 60 80 0' }, transform: tr([140, 260]), fill: null,
      stroke: { paint: '#facc15', width: 8, lineCap: 'round' }, tracks: { 'stroke.trimEnd': { keyframes: [kf(0, 0, 'easeOutCubic'), kf(1.2, 1)] } } },
    { id: 'bounce', name: 'bounce', type: 'shape', shape: { kind: 'ellipse', width: 40, height: 40 }, transform: tr([320, 100]), fill: '#f97316',
      tracks: { 'transform.position': { keyframes: [kf(0, [320, 60], 'easeOutBounce'), kf(1, [320, 200])] }, opacity: { keyframes: [kf(0, 0, 'easeOutBack'), kf(0.6, 1)] } } },
    { id: 'pivot', name: 'pivot', type: 'shape', visible: false, shape: { kind: 'rect', width: 4, height: 4 }, transform: tr([480, 180]), tracks: { 'transform.rotation': { keyframes: [kf(0, 0), kf(2, 120)] } } },
    { id: 'moon', name: 'moon', type: 'shape', parentId: 'pivot', shape: { kind: 'ellipse', width: 24, height: 24 }, transform: tr([80, 0]), fill: '#e879f9', inPoint: 0.3, outPoint: 1.7 },
    { id: 'card', name: 'card', type: 'group', transform: tr([480, 280]), opacity: 0.7, clip: { width: 160, height: 100, cornerRadius: 14 }, mask: { layerId: 'hole', mode: 'alpha', invert: true },
      children: [
        { id: 'c1', name: 'c1', type: 'shape', shape: { kind: 'rect', width: 140, height: 140 }, transform: tr([0, 0]), fill: '#0ea5e9' },
        { id: 'c2', name: 'c2', type: 'shape', shape: { kind: 'rect', width: 90, height: 90 }, transform: tr([40, 20]), fill: '#fde047', parentId: 'c1' },
      ] },
    { id: 'hole', name: 'hole', type: 'shape', shape: { kind: 'ellipse', width: 50, height: 50 }, transform: tr([480, 280]), fill: '#fff',
      tracks: { 'transform.position': { keyframes: [kf(0, [440, 280]), kf(2, [520, 280])] } } },
    { id: 'sparks', name: 'sparks', type: 'particles', emitter: { burst: 10 }, transform: tr([320, 300]) },
  ];

  it('writes groups as precomps, mattes directly above their targets and parents as nulls', async () => {
    const p = project(layers);
    const { animation, report } = exportLottie(p, os.tmpdir(), { target: 'main' });
    expect(validateLottie(animation).errors).toEqual([]);
    const top = animation.layers;
    // The inverted alpha matte sits right above the group it masks and is flagged as a matte.
    const card = top.findIndex((l) => l.nm === 'card');
    expect(top[card]).toMatchObject({ ty: 0, tt: 2, hasMask: true });
    expect(top[card - 1]).toMatchObject({ nm: 'hole', td: 1 });
    expect(top[card]!.tp).toBe(top[card - 1]!.ind);
    // The hidden pivot is not drawn but still carries the moon through a null layer.
    const moon = top.find((l) => l.nm === 'moon')!;
    const pivotNull = top.find((l) => l.ind === moon.parent)!;
    expect(pivotNull.ty).toBe(3);
    expect(top.some((l) => l.nm === 'pivot')).toBe(false);
    expect(moon.ip).toBe(9);
    expect(moon.op).toBe(51);
    // The group's children live in a precomp; c2 follows c1 through a null.
    expect(animation.assets).toHaveLength(1);
    expect(animation.assets[0]!.layers.some((l) => l.nm === 'c2' && l.parent !== undefined)).toBe(true);
    // Particles are reported, and the background is the bottom layer.
    expect(report.omitted).toContainEqual(expect.objectContaining({ layerId: 'sparks', scope: 'layer', feature: 'particles' }));
    expect(top[top.length - 1]!.nm).toBe('Background');
    // Bounce cannot be a bezier; it is sampled and says so.
    expect(report.sampled).toContainEqual(expect.objectContaining({ layerId: 'bounce', property: 'transform.position', reason: 'easing' }));
    const check = await verifyLottie({ project: p, projectDir: os.tmpdir(), animation, report, samples: 8 });
    expect(check.passed, JSON.stringify(check.frames)).toBe(true);
  });

  it('wraps the scene in a camera precomp when the camera moves', async () => {
    const p = project(layers.slice(0, 3), {
      camera: { position: null, zoom: 1, rotation: 0, tracks: { 'camera.zoom': { keyframes: [kf(0, 1), kf(2, 1.4)] }, 'camera.rotation': { keyframes: [kf(0, 0), kf(2, 10)] } } },
    });
    const { animation, report } = exportLottie(p, os.tmpdir(), { target: 'main' });
    expect(animation.layers[0]).toMatchObject({ ty: 0, nm: 'Camera' });
    expect(animation.assets.map((a) => a.id)).toContain('camera');
    const check = await verifyLottie({ project: p, projectDir: os.tmpdir(), animation, report, samples: 5 });
    expect(check.passed, JSON.stringify(check.frames)).toBe(true);
  });

  it('keeps every layer index unique within its composition', () => {
    const { animation } = exportLottie(project(layers), os.tmpdir(), { target: 'main' });
    for (const list of [animation.layers, ...animation.assets.map((a) => a.layers)]) {
      const inds = list.map((l) => l.ind);
      expect(new Set(inds).size).toBe(inds.length);
      for (const l of list) if (l.parent !== undefined) expect(inds).toContain(l.parent);
    }
    expect(allLayers(animation).length).toBeGreaterThan(8);
  });

  it('exports a single-scene sequence and refuses a multi-scene one with a hint', () => {
    const single = project(layers.slice(0, 1));
    expect(exportLottie(single, os.tmpdir()).report.composition).toBe('main');
    const multi = ProjectSchema.parse({ ...single, scenes: [...single.scenes, { id: 's2', name: 'S2', compositionId: 'main' }] });
    expect(() => exportLottie(multi, os.tmpdir())).toThrow(/2 scenes/);
    expect(() => exportLottie(single, os.tmpdir(), { target: 'nope' })).toThrow(/not found/);
  });

  it('writes a background layer only when the background is visible', () => {
    const names = (bg: unknown) => exportLottie(project(layers.slice(0, 1), { background: bg }), os.tmpdir(), { target: 'main' }).animation.layers.map((l) => l.nm);
    expect(names('#0f172a')).toContain('Background');
    expect(names('transparent')).not.toContain('Background');
    expect(names('rgba(0,0,0,0)')).not.toContain('Background');
    expect(names(null)).not.toContain('Background');
  });
});

describe('engine fixes found by the Lottie comparison', () => {
  it('draws nothing for a fully trimmed stroke (no round-cap dot)', () => {
    const p = project([{ id: 'line', name: 'line', type: 'shape', shape: { kind: 'path', d: 'M0 0 L100 0' }, transform: tr([100, 100]), fill: null, stroke: { paint: '#fff', width: 10, lineCap: 'round', trimEnd: 0 } }]);
    const frame = evaluateComposition(createEngineContext(p, os.tmpdir()), 'main', 0);
    expect(frameToSvg(frame)).not.toMatch(/stroke="#fff"/);
  });

  it('applies a blend mode to the matted result, outside the mask', () => {
    const p = project([
      { id: 'm', name: 'm', type: 'shape', shape: { kind: 'ellipse', width: 80, height: 80 }, transform: tr([100, 100]), fill: '#fff' },
      { id: 't', name: 't', type: 'shape', shape: { kind: 'rect', width: 120, height: 120 }, transform: tr([100, 100]), fill: '#38bdf8', blendMode: 'multiply', mask: { layerId: 'm', mode: 'alpha', invert: false } },
    ]);
    const svg = frameToSvg(evaluateComposition(createEngineContext(p, os.tmpdir()), 'main', 0));
    expect(svg).toMatch(/<g mask="url\(#m\d+\)" style="mix-blend-mode:multiply">/);
  });
});
