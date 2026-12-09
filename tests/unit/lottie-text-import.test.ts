import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEngineContext } from '@motion-graphics-mcp/animation-engine';
import { compareWithSkottie, importLottie, sampleFrames, type LottieImportOptions } from '@motion-graphics-mcp/lottie';
import { ProjectSchema, SCENE_SPEC_VERSION, type Layer, type Project, type ProjectInput, type TextLayer } from '@motion-graphics-mcp/scene-schema';
import { blockyFont } from '../fixtures/blocky-font.js';

const st = (k: unknown) => ({ a: 0, k });
type Doc = Record<string, unknown>;
const DOC: Doc = { s: 48, f: 'F', t: 'Hello World', j: 0, tr: 0, lh: 57.6, ls: 0, fc: [0.1, 0.2, 0.8] };

/** A 600x400 file with one text layer at the centre; `docs` are its document keyframes. */
function textFile(docs: Array<{ s: Doc; t: number }>, opts: { family?: string; style?: string; ascent?: number; ks?: Record<string, unknown>; extra?: Record<string, unknown> } = {}) {
  return {
    v: '5.12.0', fr: 30, ip: 0, op: 30, w: 600, h: 400, ddd: 0, assets: [],
    fonts: { list: [{ fName: 'F', fFamily: opts.family ?? 'Poppins', fStyle: opts.style ?? 'Bold', ascent: opts.ascent ?? 75 }] },
    layers: [{ ty: 5, nm: 'Title', ind: 1, ip: 0, op: 30, st: 0, sr: 1, ddd: 0, ks: { p: st([300, 200]), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100), ...opts.ks }, t: { d: { k: docs }, p: {}, m: { g: 1, a: st([0, 0]) }, a: [] } }],
    ...opts.extra,
  };
}
const one = (doc: Doc = {}, opts?: Parameters<typeof textFile>[1]) => textFile([{ s: { ...DOC, ...doc }, t: 0 }], opts);

function asProject(r: ReturnType<typeof importLottie>, assets: unknown[] = []): Project {
  return ProjectSchema.parse({ specVersion: SCENE_SPEC_VERSION, id: 'p', name: 'P', createdAt: 'now', updatedAt: 'now', assets, compositions: r.compositions, scenes: [{ id: 's', name: 'S', compositionId: r.mainCompositionId }] } as ProjectInput);
}

/** Import, then compare the imported composition with Skottie (given the built-in fonts and the project's). */
async function importAndCompare(anim: unknown, options: LottieImportOptions & { assets?: unknown[]; dir?: string } = {}) {
  const r = importLottie(anim, options);
  const project = asProject(r, options.assets);
  const { fps, frames } = r.report.source;
  const cmp = await compareWithSkottie({ project, projectDir: options.dir ?? '/tmp', compositionId: r.mainCompositionId, animation: anim, fps, frames: sampleFrames(frames, 6) });
  return { r, project, cmp };
}

function texts(layers: Layer[]): TextLayer[] {
  return layers.flatMap((l) => (l.type === 'text' ? [l] : l.type === 'group' ? texts(l.children) : []));
}
const notes = (r: ReturnType<typeof importLottie>) => [...r.report.omitted, ...r.report.approximated].map((n) => n.feature);
const verdict = (cmp: Awaited<ReturnType<typeof compareWithSkottie>>) => `diff ${cmp.worst.differentRatio.toFixed(4)}, MAE ${cmp.worst.meanAbsoluteError.toFixed(2)} at frame ${cmp.worst.frame}`;

describe('Lottie text import', () => {
  it('maps a text document to an editable text layer', async () => {
    const { r, cmp } = await importAndCompare(one({ t: 'Hello\rWorld', j: 2, s: 40, lh: 52, fc: [1, 0, 0] }, { style: 'SemiBold' }));
    const [t] = texts(r.compositions[0]!.layers);
    expect(t!.text).toEqual({ content: 'Hello\nWorld', fontFamily: 'Poppins', fontWeight: 600, fontSize: 40, lineHeight: 1.3, letterSpacing: 0, align: 'center', maxWidth: null });
    expect(t!.fill).toBe('#ff0000');
    expect(t!.stroke).toBeNull();
    expect(notes(r)).toEqual([]);
    expect(r.report.fonts).toEqual([{ name: 'F', family: 'Poppins', style: 'SemiBold', weight: 600, available: true }]);
    expect(cmp.passed, verdict(cmp)).toBe(true);
  });

  const exact: Record<string, Doc> = {
    'point text, left': {},
    'point text, centre': { j: 2 },
    'point text, right': { j: 1 },
    'three lines': { t: 'One\rTwo lines\rThree', j: 2 },
    'a large size': { s: 96, lh: 110 },
    'all caps': { ca: 1, t: 'shout' },
    'a stroke over the fill': { sc: [1, 0.5, 0], sw: 3, of: true },
    'a box, left': { sz: [260, 300], ps: [-130, -150], t: 'A box of text that wraps onto lines' },
    'a box, centre': { j: 2, sz: [260, 300], ps: [-130, -150], t: 'A box of text that wraps onto lines' },
    'a box, right': { j: 1, sz: [260, 300], ps: [-130, -150], t: 'A box of text that wraps onto lines' },
  };
  for (const [name, doc] of Object.entries(exact)) {
    it(`matches Skottie: ${name}`, async () => {
      const { r, cmp } = await importAndCompare(one(doc));
      expect(notes(r)).toEqual([]);
      expect(cmp.passed, verdict(cmp)).toBe(true);
    });
  }

  it('places box text by the file\'s font ascent, or the font\'s own without one', async () => {
    for (const ascent of [75, 40]) {
      const { cmp } = await importAndCompare(one({ sz: [400, 300], ps: [-200, -150], t: 'Box text' }, { ascent }));
      expect(cmp.passed, `ascent ${ascent}: ${verdict(cmp)}`).toBe(true);
    }
    const noAscent = one({ sz: [400, 300], ps: [-200, -150], t: 'Box text' });
    delete (noAscent.fonts.list[0] as { ascent?: number }).ascent;
    const { cmp } = await importAndCompare(noAscent);
    expect(cmp.passed, verdict(cmp)).toBe(true);
  });

  it('turns document keyframes into one text layer each, shown in turn', async () => {
    const docs = ['First', 'Second\rline', 'Third'].map((t, i) => ({ s: { ...DOC, t, j: 2 }, t: i * 10 }));
    const { r, cmp } = await importAndCompare(textFile(docs));
    const ts = texts(r.compositions[0]!.layers);
    expect(ts.map((t) => [t.text.content, t.inPoint, t.outPoint])).toEqual([
      ['First', 0, 0.333333],
      ['Second\nline', 0.333333, 0.666666],
      ['Third', 0.666666, null],
    ]);
    const frames = await compareWithSkottie({ project: asProject(r), projectDir: '/tmp', compositionId: r.mainCompositionId, animation: textFile(docs), fps: 30, frames: [0, 9, 10, 19, 20, 29] });
    expect(frames.passed, verdict(frames)).toBe(true);
    expect(cmp.passed).toBe(true);
  });

  it('keeps text inside animated, parented layers and precompositions', async () => {
    const anim = one({ j: 2 }, { ks: { r: { a: 1, k: [{ t: 0, s: [0], o: { x: [0.4], y: [0] }, i: { x: [0.6], y: [1] } }, { t: 29, s: [30] }] }, o: st(80) } });
    anim.layers.push({ ty: 3, nm: 'Mover', ind: 2, ip: 0, op: 30, st: 0, sr: 1, ddd: 0, ks: { p: { a: 1, k: [{ t: 0, s: [0, 0], o: { x: 0.4, y: 0 }, i: { x: 0.6, y: 1 } }, { t: 29, s: [40, -30] }] }, a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100) } } as never);
    (anim.layers[0] as Record<string, unknown>).parent = 2;
    const { cmp: parented } = await importAndCompare(anim);
    expect(parented.passed, verdict(parented)).toBe(true);

    const pre = one({ j: 2, t: 'Inside' });
    const nested = { ...pre, assets: [{ id: 'pc', w: 600, h: 400, layers: pre.layers }], layers: [{ ty: 0, nm: 'Pre', ind: 1, refId: 'pc', w: 600, h: 400, ip: 0, op: 30, st: 0, sr: 1, ddd: 0, ks: { p: st([320, 210]), a: st([300, 200]), s: st([90, 90]), r: st(0), o: st(100) } }] };
    const { r, cmp } = await importAndCompare(nested);
    expect(r.compositions.length).toBe(2);
    expect(texts(r.compositions[1]!.layers)).toHaveLength(1);
    expect(cmp.passed, verdict(cmp)).toBe(true);
  });

  it('uses the project\'s font, measured with its own metrics', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-text-font-'));
    fs.mkdirSync(path.join(dir, 'assets/font'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'assets/font/blocky.otf'), blockyFont());
    const assets = [{ id: 'blocky', name: 'Blocky', kind: 'font', path: 'assets/font/blocky.otf', mime: 'font/otf', bytes: 1, sha256: '1'.repeat(64), width: null, height: null, duration: null, source: { type: 'imported', origin: null, tool: null, prompt: null }, license: { id: 'unknown', attribution: null, url: null }, createdAt: 'now', metadata: { fontFamily: 'Blocky', fontWeight: 400 } }];
    const fonts = createEngineContext(ProjectSchema.parse({ specVersion: SCENE_SPEC_VERSION, id: 'f', name: 'F', createdAt: 'now', updatedAt: 'now', assets, compositions: [{ id: 'c', name: 'C', width: 100, height: 100, fps: 30, duration: 1, layers: [] }], scenes: [] } as ProjectInput), dir).fonts;
    for (const doc of [{ t: 'Blocks\rof text', j: 2 }, { sz: [300, 300], ps: [-150, -150], t: 'Blocks in a box' }]) {
      const anim = one(doc, { family: 'Blocky', style: 'Regular' });
      const { r, cmp } = await importAndCompare(anim, { fonts, assets, dir });
      expect(texts(r.compositions[0]!.layers)[0]!.text).toMatchObject({ fontFamily: 'Blocky', fontWeight: 400 });
      expect(r.report.fonts[0]).toMatchObject({ family: 'Blocky', available: true });
      expect(cmp.passed, verdict(cmp)).toBe(true);
    }
  });

  it('keeps a missing family by name, drawn with Poppins until the font is imported', async () => {
    const { r, cmp } = await importAndCompare(one({}, { family: 'Brand Sans', style: 'Bold' }));
    expect(texts(r.compositions[0]!.layers)[0]!.text.fontFamily).toBe('Brand Sans');
    expect(r.report.fonts).toEqual([{ name: 'F', family: 'Brand Sans', style: 'Bold', weight: 700, available: false }]);
    expect(r.report.approximated.find((n) => n.feature === 'missing fonts')?.detail).toMatch(/"Brand Sans" Bold is not in the project/);
    // Skottie, given no such font either, draws the same Poppins Bold.
    expect(cmp.passed, verdict(cmp)).toBe(true);
  });

  it('imports text whose glyphs the file embeds as text in its font, and says so', async () => {
    const square = { ty: 'gr', it: [{ ty: 'sh', ks: st({ c: true, v: [[0, 0], [60, 0], [60, -70], [0, -70]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] }) }] };
    const anim = one({ t: 'Hi' }, { extra: { chars: ['H', 'i'].map((ch) => ({ ch, size: 100, style: 'Bold', fFamily: 'Poppins', w: 70, data: { shapes: [square] } })) } });
    const { r, cmp } = await importAndCompare(anim);
    expect(texts(r.compositions[0]!.layers)[0]!.text.content).toBe('Hi');
    expect(notes(r)).toEqual(['embedded glyphs']);
    // Skottie draws fonts, not embedded glyphs.
    expect(cmp.passed, verdict(cmp)).toBe(true);
  });

  it('notes what it draws differently: tracking, fill over stroke, justification, baseline shift, animators, text on a path', () => {
    const doc = (d: Doc) => notes(importLottie(one(d)));
    expect(doc({ tr: 100 })).toEqual(['tracking']);
    expect(importLottie(one({ tr: 100 })).compositions[0]!.layers.flatMap((l) => texts([l]))[0]!.text.letterSpacing).toBeCloseTo(4.8);
    expect(doc({ sc: [1, 0, 0], sw: 2 })).toEqual(['text stroke under fill']);
    expect(doc({ j: 3, sz: [200, 200], ps: [-100, -100] })).toEqual(['justified text']);
    expect(doc({ ls: 6 })).toEqual(['baseline shift']);
    expect(doc({ ca: 2 })).toEqual(['small caps']);
    expect(doc({ t: 'Too many lines\rfor this\rbox', sz: [400, 60], ps: [-200, -30] })).toEqual(['text box height']);
    expect(doc({ t: 'No\rline height', lh: undefined })).toEqual(['line height']);
    const anim = one();
    (anim.layers[0]!.t as Record<string, unknown>).a = [{ s: { t: 0, xe: st(0), ne: st(0), a: st(100), b: 1, rn: 0, sh: 1, r: 1 }, a: { o: st(0) } }];
    (anim.layers[0]!.t as Record<string, unknown>).p = { m: 1 };
    expect(notes(importLottie(anim)).sort()).toEqual(['text animators', 'text on a path']);
  });
});
