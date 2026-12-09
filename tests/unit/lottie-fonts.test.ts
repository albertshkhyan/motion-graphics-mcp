import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BUILTIN_FONT_DIR, readFontInfo } from '@motion-graphics-mcp/animation-engine';
import { MgmError } from '@motion-graphics-mcp/core';
import { builtinFonts, compareWithSkottie, fontWarnings, hasTextLayers, loadFont, matchFonts, skottieFonts, SkottiePlayer, styleWeight, type SkottieFont } from '@motion-graphics-mcp/lottie';
import { ProjectSchema, SCENE_SPEC_VERSION, type ProjectInput } from '@motion-graphics-mcp/scene-schema';
import { blockyFont } from '../fixtures/blocky-font.js';

const st = (k: unknown) => ({ a: 0, k });

/** A Lottie file with one native text layer in the given font. */
function textFile(fonts: Array<{ family: string; style: string }>, text = 'Hello') {
  return {
    v: '5.12.0', fr: 30, ip: 0, op: 30, w: 400, h: 200, ddd: 0, assets: [],
    fonts: { list: fonts.map((f, i) => ({ fName: `F${i}`, fFamily: f.family, fStyle: f.style, ascent: 75 })) },
    layers: [
      {
        ty: 5, nm: 'Title', ind: 1, ip: 0, op: 30, st: 0, sr: 1, ddd: 0,
        ks: { p: st([20, 120]), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100) },
        t: { d: { k: [{ s: { s: 64, f: 'F0', t: text, j: 0, tr: 0, lh: 76.8, ls: 0, fc: [0, 0, 0] }, t: 0 }] }, p: {}, m: { g: 1, a: st([0, 0]) }, a: [] },
      },
    ],
  };
}

/** Opaque pixels in a frame, as a fingerprint of what was drawn. */
async function ink(file: unknown, fonts?: SkottieFont[]): Promise<number> {
  const player = await SkottiePlayer.open(file as object, { fonts });
  try {
    const px = player.renderFrame(0);
    let n = 0;
    for (let i = 3; i < px.length; i += 4) if (px[i]! > 128) n++;
    return n;
  } finally {
    player.dispose();
  }
}

function tmpFont(name: string, data: Buffer): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-fonts-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, data);
  return file;
}

describe('fonts for Skottie', () => {
  it('reads a font file\'s typographic family and weight (what players and CSS match on)', () => {
    // Poppins SemiBold and Black name their legacy family "Poppins SemiBold"/"Poppins Black"; the typographic family is "Poppins".
    expect(['Regular', 'SemiBold', 'Bold', 'Black'].map((w) => readFontInfo(path.join(BUILTIN_FONT_DIR, `Poppins-${w}.ttf`))).map((i) => `${i.family} ${i.weight}`)).toEqual(['Poppins 400', 'Poppins 600', 'Poppins 700', 'Poppins 900']);
    expect(readFontInfo(tmpFont('Whatever-Name.ttf', blockyFont('Bold')))).toMatchObject({ family: 'Blocky', weight: 700 });
  });

  it('reads style names as weights', () => {
    expect(['Regular', 'Bold', 'SemiBold', 'Semi Bold Italic', 'Black', 'ExtraLight', 'Light', 'Medium', 'Thin', 'Italic'].map(styleWeight)).toEqual([400, 700, 600, 600, 900, 200, 300, 500, 100, 400]);
  });

  it('draws native text only with fonts, in the weight the style names', async () => {
    const bold = textFile([{ family: 'Poppins', style: 'Bold' }]);
    const regular = textFile([{ family: 'Poppins', style: 'Regular' }]);
    expect(await ink(bold)).toBe(0);
    const fonts = builtinFonts();
    expect(fonts.map((f) => `${f.family} ${f.weight}`)).toEqual(['Poppins 400', 'Poppins 600', 'Poppins 700', 'Poppins 900']);
    const b = await ink(bold, fonts);
    const r = await ink(regular, fonts);
    expect(r).toBeGreaterThan(500);
    expect(b).toBeGreaterThan(r * 1.3);
  });

  it('uses a supplied font of another family, and says which font serves each of the file\'s fonts', async () => {
    const file = tmpFont('Blocky-Regular.ttf', blockyFont());
    const blocky = textFile([{ family: 'Blocky', style: 'Regular' }]);
    const withoutIt = skottieFonts();
    const withIt = skottieFonts({ files: [file] });
    expect(withIt.at(-1)).toMatchObject({ family: 'Blocky', weight: 400, origin: 'supplied' });
    // Without it Skottie silently draws Poppins; with it, blocks.
    const a = await ink(blocky, withoutIt);
    const b = await ink(blocky, withIt);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a * 1.5);

    const missing = matchFonts(blocky, withoutIt);
    expect(missing).toEqual([{ name: 'F0', family: 'Blocky', style: 'Regular', font: null, exactWeight: false }]);
    expect(fontWarnings(missing)).toEqual([expect.stringMatching(/^Font "Blocky" Regular \(F0\) is not supplied: Skottie draws its text with another font/)]);
    expect(matchFonts(blocky, withIt)[0]).toMatchObject({ font: { family: 'Blocky', weight: 400, origin: 'supplied', file }, exactWeight: true });
    // A weight the family lacks: the nearest one, with a warning.
    const light = matchFonts(textFile([{ family: 'poppins', style: 'Light' }]), withoutIt);
    expect(light[0]).toMatchObject({ font: { family: 'Poppins', weight: 400, origin: 'built-in' }, exactWeight: false });
    expect(fontWarnings(light)).toEqual([expect.stringMatching(/only in weight 400/)]);
  });

  it('adds the project\'s font assets, skips missing ones, and refuses files that are not fonts', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-font-project-'));
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets/blocky.ttf'), blockyFont('Bold'));
    const asset = (id: string, rel: string) => ({ id, name: id, kind: 'font', path: rel, mime: 'font/ttf', bytes: 1, sha256: '0'.repeat(64), width: null, height: null, duration: null, source: { type: 'imported', origin: null, tool: null, prompt: null }, license: { id: 'unknown', attribution: null, url: null }, createdAt: 'now', metadata: {} });
    const project = ProjectSchema.parse({
      specVersion: SCENE_SPEC_VERSION, id: 'p', name: 'P', createdAt: 'now', updatedAt: 'now',
      assets: [asset('blocky', 'assets/blocky.ttf'), asset('gone', 'assets/gone.ttf')],
      compositions: [{ id: 'main', name: 'Main', width: 400, height: 200, fps: 30, duration: 1, background: null, layers: [] }],
      scenes: [{ id: 's', name: 'S', compositionId: 'main' }],
    } as ProjectInput);
    const fonts = skottieFonts({ project, projectDir: dir, files: [path.join(dir, 'assets/blocky.ttf')] });
    expect(fonts.map((f) => `${f.family} ${f.weight} ${f.origin}`)).toEqual(['Poppins 400 built-in', 'Poppins 600 built-in', 'Poppins 700 built-in', 'Poppins 900 built-in', 'Blocky 700 project']);

    const notFont = tmpFont('notes.ttf', Buffer.from('not a font'));
    expect(() => loadFont(notFont, 'supplied')).toThrow(MgmError);
    expect(() => loadFont(notFont, 'supplied')).toThrow(/not a TrueType or OpenType font/);
    expect(() => loadFont(path.join(dir, 'nope.ttf'), 'supplied')).toThrow(/No font file/);
  });

  it('gives compareWithSkottie the engine\'s fonts unless told otherwise', async () => {
    // An empty composition against a file whose text Skottie draws only with fonts.
    const project = ProjectSchema.parse({
      specVersion: SCENE_SPEC_VERSION, id: 'p', name: 'P', createdAt: 'now', updatedAt: 'now',
      compositions: [{ id: 'main', name: 'Main', width: 400, height: 200, fps: 30, duration: 1, background: null, layers: [] }],
      scenes: [{ id: 's', name: 'S', compositionId: 'main' }],
    } as ProjectInput);
    const file = textFile([{ family: 'Poppins', style: 'Bold' }]);
    const base = { project, projectDir: '/tmp', compositionId: 'main', animation: file, fps: 30, frames: [0] };
    expect((await compareWithSkottie(base)).passed).toBe(false);
    expect((await compareWithSkottie({ ...base, fonts: [] })).passed).toBe(true);
  });

  it('finds text layers in the main layers and in precompositions', () => {
    const file = textFile([{ family: 'Poppins', style: 'Bold' }]);
    expect(hasTextLayers(file)).toBe(true);
    expect(hasTextLayers({ ...file, layers: [], assets: [{ id: 'pc', layers: file.layers }] })).toBe(true);
    expect(hasTextLayers({ ...file, layers: [] })).toBe(false);
  });
});
