/**
 * Fonts for Skottie. Skottie draws a native text layer (ty 5) only with font bytes passed in; it then
 * matches the file's `fonts.list` family and style against the fonts' own names. A family it does not
 * have is silently drawn with another supplied font, so callers report which families were supplied.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BUILTIN_FONT_DIR, readFontInfo } from '@motion-graphics-mcp/animation-engine';
import { MgmError } from '@motion-graphics-mcp/core';
import type { Project } from '@motion-graphics-mcp/scene-schema';

export interface SkottieFont {
  /** Family name embedded in the font file (what Skottie matches `fFamily` against). */
  family: string;
  weight: number;
  file: string;
  data: Buffer;
  origin: 'built-in' | 'project' | 'supplied';
}

/** A CSS weight for a font style name ("Bold", "SemiBold Italic"...), as readFontInfo reads subfamilies. */
export function styleWeight(style: string): number {
  const s = style.toLowerCase().replace(/[\s_-]/g, '');
  if (/black|heavy/.test(s)) return 900;
  if (/extrabold|ultrabold/.test(s)) return 800;
  if (/semibold|demibold/.test(s)) return 600;
  if (/bold/.test(s)) return 700;
  if (/medium/.test(s)) return 500;
  if (/extralight|ultralight/.test(s)) return 200;
  if (/light/.test(s)) return 300;
  if (/thin|hairline/.test(s)) return 100;
  return 400;
}

const cache = new Map<string, { mtimeMs: number; font: SkottieFont }>();

/** Read one font file (cached by path and modification time). Throws INVALID_INPUT when it is not a font. */
export function loadFont(file: string, origin: SkottieFont['origin']): SkottieFont {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new MgmError('NOT_FOUND', `No font file at ${file}`);
  }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs) return { ...hit.font, origin };
  let info: ReturnType<typeof readFontInfo>;
  try {
    info = readFontInfo(file);
  } catch (err) {
    throw new MgmError('INVALID_INPUT', `${path.basename(file)} is not a TrueType or OpenType font: ${(err as Error).message}`, { hint: 'Pass .ttf or .otf files.' });
  }
  const font: SkottieFont = { family: info.family, weight: info.weight, file, data: fs.readFileSync(file), origin };
  if (cache.size > 64) cache.clear();
  cache.set(file, { mtimeMs: stat.mtimeMs, font });
  return font;
}

/** The engine's built-in fonts: Poppins 400, 600, 700 and 900. */
export function builtinFonts(): SkottieFont[] {
  return ['Regular', 'SemiBold', 'Bold', 'Black'].map((w) => loadFont(path.join(BUILTIN_FONT_DIR, `Poppins-${w}.ttf`), 'built-in'));
}

/**
 * Fonts to give Skottie: the built-in ones, the project's font assets (when a project is given) and any
 * extra files, without duplicates. Project font files that are missing on disk are skipped.
 */
export function skottieFonts(input: { project?: Project; projectDir?: string; files?: string[] } = {}): SkottieFont[] {
  const out = builtinFonts();
  const seen = new Set(out.map((f) => f.file));
  const add = (f: SkottieFont) => {
    if (seen.has(f.file)) return;
    seen.add(f.file);
    out.push(f);
  };
  if (input.project && input.projectDir) {
    for (const a of input.project.assets) {
      if (a.kind !== 'font') continue;
      const file = path.join(input.projectDir, a.path);
      if (fs.existsSync(file)) add(loadFont(file, 'project'));
    }
  }
  for (const file of input.files ?? []) add(loadFont(file, 'supplied'));
  return out;
}

export interface LottieFontUse {
  /** `fName`: how the file's text documents refer to the font. */
  name: string;
  family: string;
  style: string;
  /** The supplied font Skottie will use for it, or null when the family is missing (Skottie then substitutes another font). */
  font: { family: string; weight: number; file: string; origin: SkottieFont['origin'] } | null;
  /** True when that font's weight is the one the style asks for. */
  exactWeight: boolean;
}

/** The file's fonts (`fonts.list`) and which supplied font serves each. */
export function matchFonts(animation: unknown, fonts: SkottieFont[]): LottieFontUse[] {
  const list = (animation as { fonts?: { list?: unknown } } | null)?.fonts?.list;
  if (!Array.isArray(list)) return [];
  return list
    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
    .map((f) => {
      const family = String(f.fFamily ?? '');
      const style = String(f.fStyle ?? 'Regular');
      const want = styleWeight(style);
      const same = fonts.filter((x) => x.family.toLowerCase() === family.toLowerCase());
      const best = same.length ? same.reduce((a, b) => (Math.abs(b.weight - want) < Math.abs(a.weight - want) ? b : a)) : null;
      return { name: String(f.fName ?? ''), family, style, font: best ? { family: best.family, weight: best.weight, file: best.file, origin: best.origin } : null, exactWeight: !!best && best.weight === want };
    });
}

/** Whether a Lottie file has native text layers (ty 5), in the main layers or any precomposition. */
export function hasTextLayers(animation: unknown): boolean {
  const a = animation as { layers?: unknown; assets?: unknown } | null;
  const lists = [a?.layers, ...(Array.isArray(a?.assets) ? a.assets.map((x: { layers?: unknown }) => x?.layers) : [])];
  return lists.some((l) => Array.isArray(l) && l.some((ly: { ty?: unknown }) => ly?.ty === 5));
}

/** Warnings for a file's fonts: families Skottie will substitute, and weights it will approximate. */
export function fontWarnings(uses: LottieFontUse[]): string[] {
  const out: string[] = [];
  for (const u of uses) {
    if (!u.font) out.push(`Font "${u.family}" ${u.style} (${u.name}) is not supplied: Skottie draws its text with another font. Pass the font file in fonts.`);
    else if (!u.exactWeight) out.push(`Font "${u.family}" ${u.style} is supplied only in weight ${u.font.weight}: Skottie draws it with that weight.`);
  }
  return out;
}
