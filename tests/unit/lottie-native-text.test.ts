import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportLottie, importLottie, validateLottie, verifyLottie, verifySlots, type LottieAnimation } from '@motion-graphics-mcp/lottie';
import { ProjectSchema, SCENE_SPEC_VERSION, type Project, type ProjectInput } from '@motion-graphics-mcp/scene-schema';
import { blockyFont } from '../fixtures/blocky-font.js';

const tr = (position: [number, number], extra: Record<string, unknown> = {}) => ({ position, anchor: [0, 0], scale: [1, 1], rotation: 0, ...extra });

function project(layer: Record<string, unknown>, opts: { slots?: unknown[]; assets?: unknown[] } = {}): Project {
  return ProjectSchema.parse({
    specVersion: SCENE_SPEC_VERSION, id: 'p', name: 'P', createdAt: 'now', updatedAt: 'now', assets: opts.assets ?? [],
    compositions: [{ id: 'main', name: 'Main', width: 600, height: 400, fps: 30, duration: 1, background: '#ffffff', layers: [{ id: 't', name: 'Title', type: 'text', fill: '#1d4ed8', transform: tr([300, 200]), ...layer }], slots: opts.slots ?? [] }],
    scenes: [{ id: 's', name: 'S', compositionId: 'main' }],
  } as ProjectInput);
}

async function nativeExport(p: Project, dir = '/tmp') {
  const { animation, report } = exportLottie(p, dir, { target: 'main', text: 'native' });
  const verification = await verifyLottie({ project: p, projectDir: dir, animation, report, samples: 2 });
  return { animation, report, verification };
}
const verdict = (v: { worst: { differentRatio: number; meanAbsoluteError: number } }) => `diff ${v.worst.differentRatio.toFixed(4)}, MAE ${v.worst.meanAbsoluteError.toFixed(2)}`;
/** Text layers anywhere in the file (groups are written as precompositions). */
const textLayers = (a: LottieAnimation) => [...a.layers, ...a.assets.flatMap((x) => x.layers)].filter((l) => l.ty === 5);

describe('native text export', () => {
  it('keeps outlines by default', () => {
    const { animation, report } = exportLottie(project({ text: { content: 'Hello', fontSize: 48 } }), '/tmp', { target: 'main' });
    expect(textLayers(animation)).toEqual([]);
    expect(animation.fonts).toBeUndefined();
    expect(report).toMatchObject({ text: 'outlines', fonts: [] });
  });

  it('writes a text layer and the font to ship, and counts them as player extensions', async () => {
    const { animation, report, verification } = await nativeExport(project({ text: { content: 'Hello\nWorld', fontSize: 48, fontWeight: 600, align: 'center', lineHeight: 1.3 } }));
    const [t] = textLayers(animation);
    expect(t!.t.d.k[0]!.s).toMatchObject({ s: 48, f: 'Poppins-SemiBold', t: 'Hello\rWorld', j: 2, lh: 62.4, fc: [0.1137, 0.3059, 0.8471] });
    expect(animation.fonts).toEqual({ list: [{ fName: 'Poppins-SemiBold', fFamily: 'Poppins', fStyle: 'SemiBold', ascent: 105 }] });
    expect(report.fonts).toEqual([{ name: 'Poppins-SemiBold', family: 'Poppins', style: 'SemiBold', weight: 600, file: 'Poppins-SemiBold.ttf', origin: 'built-in', layers: ['t'] }]);
    const v = validateLottie(animation);
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual([]);
    expect(v.extensions).toMatchObject({ fonts: 1, 'text layer (ty 5)': 1 });
    expect(verification.passed, verdict(verification)).toBe(true);
  });

  const cases: Record<string, Record<string, unknown>> = {
    'left, centre and right': { text: { content: 'Left', fontSize: 48, align: 'left' } },
    'centre': { text: { content: 'Centre text', fontSize: 48, align: 'center' } },
    'right, with spaces to collapse': { text: { content: '  Two  spaces ', fontSize: 48, align: 'right' } },
    'three lines, regular': { text: { content: 'One\nTwo lines\nThree', fontSize: 40, fontWeight: 400, lineHeight: 1.4 } },
    'a box that wraps, left': { text: { content: 'A box of text that wraps onto lines', fontSize: 40, align: 'left', maxWidth: 260 } },
    'a box that wraps, centre': { text: { content: 'A box of text that wraps onto lines', fontSize: 40, align: 'center', maxWidth: 260 } },
    'a box that wraps, right': { text: { content: 'A box of text that wraps onto lines', fontSize: 40, align: 'right', maxWidth: 260 } },
    'a stroke': { text: { content: 'Outlined', fontSize: 64 }, stroke: { paint: '#f97316', width: 3 } },
    'letter spacing, left-aligned': { text: { content: 'Spaced out', fontSize: 48, align: 'left', letterSpacing: 6 } },
    'an animated transform': { text: { content: 'Turning', fontSize: 56 }, opacity: 0.8, tracks: { 'transform.rotation': { keyframes: [{ time: 0, value: 0 }, { time: 1, value: 30, easing: 'easeInOutCubic' }] } } },
  };
  for (const [name, layer] of Object.entries(cases)) {
    it(`matches the engine in Skottie: ${name}`, async () => {
      const { animation, report, verification } = await nativeExport(project(layer));
      expect(textLayers(animation), JSON.stringify(report.approximated)).toHaveLength(1);
      expect(report.approximated).toEqual([]);
      expect(verification.passed, verdict(verification)).toBe(true);
    });
  }

  it('falls back to outlines per layer, with the reason', async () => {
    const reasons = (layer: Record<string, unknown>, slots?: unknown[]) => {
      const { animation, report } = exportLottie(project(layer, { slots }), '/tmp', { target: 'main', text: 'native' });
      expect(textLayers(animation)).toEqual([]);
      return report.approximated.filter((a) => a.feature === 'text-outlines').map((a) => a.detail);
    };
    const text = { content: 'Fallback', fontSize: 48 };
    expect(reasons({ text, animators: [{ unit: 'char', from: { opacity: 0 } }] })).toEqual([expect.stringMatching(/text animators/)]);
    expect(reasons({ text: { ...text, letterSpacing: 4, align: 'center' } })).toEqual([expect.stringMatching(/letter spacing on centred or right-aligned text/)]);
    expect(reasons({ text, fill: { type: 'linearGradient', from: [-100, 0], to: [100, 0], stops: [{ offset: 0, color: '#000' }, { offset: 1, color: '#fff' }] } })).toEqual([expect.stringMatching(/fill is a gradient/)]);
    expect(reasons({ text, fill: 'rgba(0, 0, 0, 0.5)' })).toEqual([expect.stringMatching(/semi-transparent/)]);
    expect(reasons({ text, stroke: { paint: '#000', width: 2, trimEnd: 0.5 } })).toEqual([expect.stringMatching(/trimmed/)]);
    expect(reasons({ text, tracks: { fill: { keyframes: [{ time: 0, value: '#000000' }, { time: 1, value: '#ff0000' }] } } })).toEqual([expect.stringMatching(/fill colour is animated/)]);
    expect(reasons({ text }, [{ id: 'ink', targets: [{ layerId: 't', property: 'fill' }] }])).toEqual([expect.stringMatching(/target of slot "ink"/)]);
  });

  it('names a project font by its embedded family, with its file to ship', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-native-font-'));
    fs.mkdirSync(path.join(dir, 'assets/font'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets/font/brand.otf'), blockyFont('Bold'));
    const assets = [{ id: 'brand', name: 'Brand', kind: 'font', path: 'assets/font/brand.otf', mime: 'font/otf', bytes: 1, sha256: '2'.repeat(64), width: null, height: null, duration: null, source: { type: 'imported', origin: null, tool: null, prompt: null }, license: { id: 'unknown', attribution: null, url: null }, createdAt: 'now', metadata: { fontFamily: 'Blocky', fontWeight: 700 } }];
    const p = project({ text: { content: 'Blocks\nin a box', fontFamily: 'Blocky', fontWeight: 700, fontSize: 48, align: 'center', maxWidth: 300 } }, { assets });
    const { animation, report, verification } = await nativeExport(p, dir);
    expect(animation.fonts!.list).toEqual([{ fName: 'Blocky-Bold', fFamily: 'Blocky', fStyle: 'Bold', ascent: 80 }]);
    expect(report.fonts).toEqual([expect.objectContaining({ family: 'Blocky', weight: 700, file: 'assets/font/brand.otf', origin: 'project' })]);
    expect(verification.passed, verdict(verification)).toBe(true);
  });
});

describe('text slots', () => {
  const slots = [{ id: 'headline', label: 'Headline', targets: [{ layerId: 't', property: 'text.content' }] }];

  it('makes the text a slot of native text, checked by changing it in Skottie', async () => {
    for (const text of [{ content: 'Hello World', fontSize: 48, align: 'left' }, { content: 'A headline that wraps in its box', fontSize: 40, align: 'center', maxWidth: 280 }]) {
      const p = project({ text }, { slots });
      const { animation, report } = await nativeExport(p);
      expect(textLayers(animation)[0]!.t.d.sid).toBe('headline');
      expect(report.slots).toEqual([expect.objectContaining({ id: 'headline', kind: 'text', type: 'text', default: text.content, properties: 1 })]);
      expect((animation.slots!.headline!.p as { k: unknown[] }).k).toHaveLength(1);
      expect(validateLottie(animation).errors).toEqual([]);
      const [probe] = await verifySlots({ project: p, projectDir: '/tmp', animation, report });
      expect(probe, JSON.stringify(probe?.comparison)).toMatchObject({ slot: 'headline', found: true, changed: true, passed: true });
    }
  });

  it('leaves a text slot out of outline exports, and says why', () => {
    const { animation, report } = exportLottie(project({ text: { content: 'Hello', fontSize: 48 } }, { slots }), '/tmp', { target: 'main' });
    expect(animation.slots).toBeUndefined();
    expect(report.omitted.find((o) => o.feature === 'slot')?.detail).toMatch(/text slots need native text/);
  });

  it('round-trips: native export, import, native export keeps the text, its slot and the frame', async () => {
    const p = project({ text: { content: 'Round\ntrip', fontSize: 52, fontWeight: 900, align: 'right' }, stroke: { paint: '#000000', width: 2 } }, { slots });
    const first = await nativeExport(p);
    const r = importLottie(first.animation);
    const main = r.compositions[0]!;
    expect(main.slots).toEqual([{ id: 'headline', label: '', targets: [expect.objectContaining({ property: 'text.content' })] }]);
    const imported = ProjectSchema.parse({ specVersion: SCENE_SPEC_VERSION, id: 'i', name: 'I', createdAt: 'now', updatedAt: 'now', compositions: r.compositions, scenes: [{ id: 's', name: 'S', compositionId: r.mainCompositionId }] } as ProjectInput);
    const { animation, report } = exportLottie(imported, '/tmp', { target: r.mainCompositionId, text: 'native' });
    const doc = textLayers(animation)[0]!.t.d;
    expect(doc.sid).toBe('headline');
    expect(doc.k[0]!.s).toMatchObject({ t: 'Round\rtrip', s: 52, f: 'Poppins-Black', j: 1 });
    expect(report.slots[0]).toMatchObject({ id: 'headline', default: 'Round\ntrip' });
    const v = await verifyLottie({ project: imported, projectDir: '/tmp', animation, report, samples: 2 });
    expect(v.passed, verdict(v)).toBe(true);
  });
});
