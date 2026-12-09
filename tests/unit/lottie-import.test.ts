import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadProject, newProject } from '@motion-graphics-mcp/core';
import { compareWithSkottie, exportLottie, importLottie, normalizeLegacyColors, sampleFrames, type LottieImportResult } from '@motion-graphics-mcp/lottie';
import { ProjectSchema, type Layer, type Project } from '@motion-graphics-mcp/scene-schema';
import { FIXTURES } from '../fixtures/lottie-import-fixtures.js';

const repo = path.resolve(import.meta.dirname, '../..');
/** Set LOTTIE_IMPORT_DEBUG=dir to write the worst frame of each comparison there. */
const debugDir = process.env.LOTTIE_IMPORT_DEBUG;

/** A project holding the imported compositions, with images written to a temporary project directory. */
function asProject(result: LottieImportResult, base?: Project): { project: Project; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-lottie-import-'));
  const project = base ? structuredClone(base) : newProject({ name: 'Imported' });
  if (!base) project.compositions = [];
  project.compositions.push(...result.compositions);
  for (const img of result.images) {
    const rel = `assets/image/${img.id}.${img.extension}`;
    fs.mkdirSync(path.join(dir, 'assets/image'), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), img.data);
    project.assets.push({ id: img.id, name: img.name, kind: 'image', path: rel, mime: img.mime, bytes: img.data.length, sha256: '0'.repeat(64), width: img.width, height: img.height, duration: null, source: { type: 'imported', origin: null, tool: null, prompt: null }, license: { id: 'unknown', attribution: null, url: null }, createdAt: 'now', metadata: {} });
  }
  return { project: ProjectSchema.parse(project), dir };
}

async function compare(name: string, animation: unknown, result: LottieImportResult, projectDir?: string, base?: Project) {
  const { project, dir } = asProject(result, base);
  const main = result.compositions[0]!;
  const cmp = await compareWithSkottie({ project, projectDir: projectDir ?? dir, compositionId: result.mainCompositionId, animation, fps: main.fps, frames: sampleFrames(Math.round(main.duration * main.fps), 12) });
  if (debugDir) {
    fs.writeFileSync(path.join(debugDir, `${name}.png`), cmp.worstImage);
    fs.appendFileSync(path.join(debugDir, 'summary.txt'), `${name} ${JSON.stringify(cmp.worst)} sampled=${result.report.sampled.length} approx=${result.report.approximated.map((n) => n.feature).join('|')}\n`);
  }
  return cmp;
}

describe('Lottie import', () => {
  for (const [name, animation] of Object.entries(FIXTURES)) {
    it(`imports "${name}" and matches Skottie frame by frame`, async () => {
      const result = importLottie(structuredClone(animation));
      const cmp = await compare(name, animation, result);
      expect(result.report.omitted).toEqual([]);
      expect(cmp.passed, `worst ${JSON.stringify(cmp.worst)}; report ${JSON.stringify({ omitted: result.report.omitted, approximated: result.report.approximated })}`).toBe(true);
    });
  }

  it('keeps the file editable: primitives, keyframes with their easing, stroke trims, motion paths, masks, precomp timing', () => {
    const layers = (name: string) => {
      const out = new Map<string, Layer>();
      const walk = (list: Layer[]) => list.forEach((l) => (out.set(l.id, l), l.type === 'group' && walk(l.children)));
      const r = importLottie(structuredClone(FIXTURES[name]!));
      r.compositions.forEach((c) => walk(c.layers));
      return { map: out, result: r };
    };
    const shape = (l: Layer | undefined) => (l?.type === 'shape' ? l : expect.fail(`not a shape: ${l?.id}`));

    const prim = layers('primitives').map;
    expect(shape(prim.get('rounded-rect')).shape).toEqual({ kind: 'rect', width: 70, height: 50, cornerRadius: 12 });
    // Fill and stroke on the same ellipse become one layer; its animated size stays keyframed.
    const ellipse = shape(prim.get('ellipse'));
    expect(ellipse.shape.kind).toBe('ellipse');
    expect(ellipse.fill).toBe('#33cc66');
    expect(ellipse.stroke?.width).toBe(6);
    expect(ellipse.tracks['shape.width']!.keyframes.map((k) => [k.time, k.value, k.easing])).toEqual([[0, 20, { type: 'cubicBezier', points: [0.33, 0, 0.67, 1] }], [1.333333, 80, 'linear']]);
    expect(shape(prim.get('evenodd')).fillRule).toBe('evenodd');

    const trims = shape(layers('trims').map.get('trim-offset'));
    expect(trims.shape.kind).toBe('ellipse');
    expect(trims.tracks['stroke.trimEnd']!.keyframes.map((k) => k.value)).toEqual([0.1 + 20 / 360, 0.7 + 20 / 360]);

    const tf = layers('transforms');
    const moving = tf.map.get('motion-path')!;
    expect(moving.motionPath?.autoOrient).toBe(true);
    expect(moving.tracks['motionPath.progress']!.keyframes.map((k) => k.value)).toEqual([0, expect.closeTo(0.5, 0.2), 1]);
    expect(tf.map.get('hold-and-per-dim')!.tracks['transform.position']!.keyframes.map((k) => k.easing)).toEqual(['hold', 'hold', 'linear']);
    expect(tf.map.get('child')!.parentId).toBe('null-parent');
    expect(tf.result.report.sampled.map((x) => `${x.layerId} ${x.property}`).sort()).toEqual(['hold-and-per-dim transform.scale', 'separated transform.position']);

    const masks = layers('masks').map;
    expect(masks.get('alpha-matted')!.mask).toEqual({ layerId: 'alpha-matte', mode: 'alpha', invert: false });
    expect(masks.get('luma-matted-inverted')!.mask).toEqual({ layerId: 'luma-matte', mode: 'luma', invert: true });
    expect(masks.get('masked-add-subtract-masked')!.mask?.mode).toBe('alpha');

    const pre = layers('precomps');
    expect(pre.result.compositions.map((c) => c.id)).toEqual(['fixture', 'comp-a', 'comp-b']);
    const stretched = pre.map.get('stretched');
    expect(stretched?.type === 'composition' && [stretched.timeScale, stretched.timeOffset]).toEqual([0.5, 10 / 60]);
    expect(pre.map.get('offset')).toMatchObject({ inPoint: 0.5, outPoint: 1.833333 });
    expect(pre.result.images).toHaveLength(1);
    expect(pre.result.images[0]).toMatchObject({ mime: 'image/png', extension: 'png', width: 16, height: 16, origin: 'embedded' });
  });

  it('reports what it cannot import instead of dropping it silently', () => {
    const anim = structuredClone(FIXTURES.primitives!) as { layers: Array<Record<string, unknown>> };
    anim.layers.push(
      { ddd: 0, ind: 10, ty: 5, nm: 'Title', ks: {}, ip: 0, op: 60, st: 0, t: { d: { k: [] } } },
      { ddd: 0, ind: 11, ty: 4, nm: 'Glowing', ks: { o: { a: 0, k: 100, x: 'wiggle(2, 10)' } }, ef: [{ ty: 5, nm: 'Glow' }], shapes: [{ ty: 'rp', c: { a: 0, k: 3 } }, { ty: 'rc', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [10, 10] }, r: { a: 0, k: 0 } }, { ty: 'fl', c: { a: 0, k: [1, 1, 1, 1] }, o: { a: 0, k: 100 } }], ip: 0, op: 60, st: 0, bm: 15 },
    );
    const { report } = importLottie(anim);
    const features = (list: typeof report.omitted) => Object.fromEntries(list.map((n) => [n.feature, n.layers]));
    expect(features(report.omitted)).toEqual({ 'text layers': ['Title'], effects: ['Glowing'], repeater: ['Glowing'] });
    expect(features(report.approximated)).toEqual({ expressions: ['Glowing'], 'blend modes': ['Glowing'] });
  });

  it('reads the 0-255 colours of old Bodymovin files as lottie-web does, and verifies against scaled colours', async () => {
    const modern = FIXTURES.primitives!;
    expect(normalizeLegacyColors(modern).scaled).toBe(0);
    const legacy = structuredClone(modern) as Record<string, unknown>;
    legacy.v = '4.0.0';
    const up = (x: unknown): void => {
      if (Array.isArray(x)) return x.forEach(up);
      if (!x || typeof x !== 'object') return;
      const o = x as Record<string, { k: number[] }>;
      if ((o.ty as unknown) === 'fl' || (o.ty as unknown) === 'st') o.c!.k = o.c!.k.map((c, i) => (i < 3 ? c * 255 : c));
      Object.values(o).forEach(up);
    };
    up(legacy.layers);
    const result = importLottie(structuredClone(legacy));
    expect(result.compositions).toEqual(importLottie(structuredClone(modern)).compositions);
    expect(result.report.approximated.map((n) => n.feature)).toEqual(['0-255 colours']);
    const normalized = normalizeLegacyColors(legacy);
    expect(normalized.scaled).toBe(6);
    expect(legacy.v).toBe('4.0.0');
    const cmp = await compare('legacy-colours', normalized.animation, result);
    expect(cmp.passed, JSON.stringify(cmp.worst)).toBe(true);
  });

  it('rejects files that are not Lottie animations', () => {
    expect(() => importLottie({ hello: 'world' })).toThrow(/layers/);
    expect(() => importLottie({ v: '5', fr: 30, ip: 10, op: 10, w: 100, h: 100, layers: [] })).toThrow(/out point/);
    expect(() => importLottie({ v: '5', fr: 30, ip: 0, op: 10, w: 9000, h: 100, layers: [] })).toThrow(/size/);
  });

  it('avoids ids already used in the target project', () => {
    const r = importLottie(structuredClone(FIXTURES.primitives!), { taken: new Set(['fixture', 'rounded-rect']) });
    expect(r.mainCompositionId).toBe('fixture-2');
    expect(r.compositions[0]!.layers.map((l) => l.id)).toContain('rounded-rect-2');
  });

  it('round-trips every bundled example through export and import', async () => {
    for (const name of ['bottom-nav-notch', 'kinetic-typography', 'logo-reveal', 'svg-shape-morph', 'character-from-phone']) {
      const dir = path.join(repo, 'examples', name);
      const original = loadProject(dir);
      const { animation } = exportLottie(original, dir);
      const result = importLottie(JSON.parse(JSON.stringify(animation)));
      expect(result.report.omitted, name).toEqual([]);
      const base = { ...original, compositions: [], scenes: [] };
      const cmp = await compare(`example-${name}`, animation, result, dir, base as unknown as Project);
      expect(cmp.passed, `${name}: worst ${JSON.stringify(cmp.worst)}`).toBe(true);
    }
  });
});
