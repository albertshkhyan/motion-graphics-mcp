import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TextStyle } from '@motion-graphics-mcp/scene-schema';
import opentype, { type Font, type Glyph } from 'opentype.js';

export const BUILTIN_FONT_DIR = fileURLToPath(new URL('../fonts/', import.meta.url));

interface FontEntry {
  family: string;
  weight: number;
  file: string;
  font?: Font;
}

/**
 * Fonts are rendered as outlines (glyph paths), never as system text, so renders are identical
 * on every machine. Built-in: Poppins (SIL OFL 1.1) in weights 400/600/700/900.
 */
export class FontRegistry {
  private entries: FontEntry[] = [];

  constructor(registerBuiltins = true) {
    if (registerBuiltins) {
      for (const [w, f] of [[400, 'Regular'], [600, 'SemiBold'], [700, 'Bold'], [900, 'Black']] as const) {
        this.register('Poppins', w, path.join(BUILTIN_FONT_DIR, `Poppins-${f}.ttf`));
      }
    }
  }

  register(family: string, weight: number, file: string): void {
    this.entries = this.entries.filter((e) => !(e.family.toLowerCase() === family.toLowerCase() && e.weight === weight));
    this.entries.push({ family, weight, file });
  }

  families(): Array<{ family: string; weights: number[] }> {
    const map = new Map<string, number[]>();
    for (const e of this.entries) map.set(e.family, [...(map.get(e.family) ?? []), e.weight].sort((a, b) => a - b));
    return [...map].map(([family, weights]) => ({ family, weights }));
  }

  has(family: string): boolean {
    return this.entries.some((e) => e.family.toLowerCase() === family.toLowerCase());
  }

  /** Resolve the closest weight in a family; falls back to Poppins and reports the substitution. */
  resolve(family: string, weight: number): { font: Font; family: string; weight: number; file: string; substituted: boolean } {
    let candidates = this.entries.filter((e) => e.family.toLowerCase() === family.toLowerCase());
    let substituted = false;
    if (candidates.length === 0) {
      candidates = this.entries.filter((e) => e.family === 'Poppins');
      substituted = true;
    }
    if (candidates.length === 0) throw new Error(`Font family "${family}" is not registered and no fallback is available`);
    const best = candidates.reduce((a, b) => (Math.abs(b.weight - weight) < Math.abs(a.weight - weight) ? b : a));
    if (!best.font) {
      const buf = fs.readFileSync(best.file);
      best.font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    }
    return { font: best.font, family: best.family, weight: best.weight, file: best.file, substituted };
  }
}

export interface LaidOutGlyph {
  char: string;
  /** Outline path in glyph-local coordinates (origin at the glyph's baseline start). */
  d: string;
  x: number;
  y: number;
  advance: number;
  charIndex: number;
  wordIndex: number;
  lineIndex: number;
}

export interface TextLayout {
  glyphs: LaidOutGlyph[];
  lineCount: number;
  wordCount: number;
  width: number;
  height: number;
  substitutedFont: boolean;
  /** Characters the font has no glyph for (drawn as the font's .notdef box). */
  missingGlyphs: string[];
}

const glyphPathCache = new Map<string, string>();

function glyphPath(fontKey: string, glyph: Glyph, size: number): string {
  const key = `${fontKey}|${glyph.index}|${size}`;
  let d = glyphPathCache.get(key);
  if (d === undefined) {
    d = glyph.getPath(0, 0, size).toPathData(2);
    if (glyphPathCache.size > 20000) glyphPathCache.clear();
    glyphPathCache.set(key, d);
  }
  return d;
}

/**
 * The words of each line as the engine draws them: explicit newlines, then words wrapped at maxWidth.
 * Runs of spaces count as one, and spaces at line ends are dropped.
 */
export function wrapText(registry: FontRegistry, style: TextStyle, overrides: { fontSize?: number; letterSpacing?: number } = {}): string[][] {
  const size = overrides.fontSize ?? style.fontSize;
  const spacing = overrides.letterSpacing ?? style.letterSpacing;
  const { font } = registry.resolve(style.fontFamily, style.fontWeight);
  const scale = size / font.unitsPerEm;
  const spaceAdvance = (font.charToGlyph(' ').advanceWidth ?? font.unitsPerEm * 0.25) * scale;
  return splitLines(font, style, scale, spacing, spaceAdvance);
}

function splitLines(font: Font, style: TextStyle, scale: number, spacing: number, spaceAdvance: number): string[][] {
  const measureWord = (word: string): number => {
    const glyphs = font.stringToGlyphs(word);
    let w = 0;
    glyphs.forEach((g, i) => {
      w += (g.advanceWidth ?? 0) * scale + spacing;
      const next = glyphs[i + 1];
      if (next) w += font.getKerningValue(g, next) * scale;
    });
    return w;
  };

  // Split into lines (explicit newlines + optional wrapping).
  const lines: string[][] = [];
  for (const raw of style.content.split('\n')) {
    const words = raw.split(/ +/).filter((w, i, arr) => w.length > 0 || arr.length === 1);
    if (!style.maxWidth) {
      lines.push(words);
      continue;
    }
    let line: string[] = [];
    let width = 0;
    for (const w of words) {
      const ww = measureWord(w);
      if (line.length && width + spaceAdvance + ww > style.maxWidth) {
        lines.push(line);
        line = [w];
        width = ww;
      } else {
        width += (line.length ? spaceAdvance : 0) + ww;
        line.push(w);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Lay out text centred vertically on y = 0, aligned horizontally around x = 0 (left: starts at 0). */
export function layoutText(registry: FontRegistry, style: TextStyle, overrides: { fontSize?: number; letterSpacing?: number } = {}): TextLayout {
  const size = overrides.fontSize ?? style.fontSize;
  const spacing = overrides.letterSpacing ?? style.letterSpacing;
  const { font, family, weight, substituted } = registry.resolve(style.fontFamily, style.fontWeight);
  const fontKey = `${family}-${weight}`;
  const scale = size / font.unitsPerEm;
  const spaceAdvance = (font.charToGlyph(' ').advanceWidth ?? font.unitsPerEm * 0.25) * scale;
  const lines = splitLines(font, style, scale, spacing, spaceAdvance);

  const lineHeight = size * style.lineHeight;
  const totalHeight = lineHeight * lines.length;
  const emCenter = ((font.ascender + font.descender) / 2) * scale;
  const glyphs: LaidOutGlyph[] = [];
  let charIndex = 0;
  let wordIndex = 0;
  let maxWidth = 0;
  const missing = new Set<string>();

  lines.forEach((words, lineIndex) => {
    const lineGlyphs: LaidOutGlyph[] = [];
    let x = 0;
    words.forEach((word, wi) => {
      if (wi > 0) x += spaceAdvance + spacing;
      const gs = font.stringToGlyphs(word);
      const chars = [...word];
      gs.forEach((g, gi) => {
        const advance = (g.advanceWidth ?? 0) * scale;
        if (g.index === 0 && chars[gi]) missing.add(chars[gi]!);
        lineGlyphs.push({ char: chars[gi] ?? '', d: glyphPath(fontKey, g, size), x, y: 0, advance, charIndex: charIndex++, wordIndex, lineIndex });
        x += advance + spacing;
        const next = gs[gi + 1];
        if (next) x += font.getKerningValue(g, next) * scale;
      });
      wordIndex++;
    });
    const lineWidth = Math.max(0, x - spacing);
    maxWidth = Math.max(maxWidth, lineWidth);
    const offsetX = style.align === 'center' ? -lineWidth / 2 : style.align === 'right' ? -lineWidth : 0;
    const baseline = -totalHeight / 2 + lineHeight * (lineIndex + 0.5) + emCenter;
    for (const g of lineGlyphs) {
      g.x += offsetX;
      g.y = baseline;
      glyphs.push(g);
    }
  });

  return { glyphs: glyphs.filter((g) => g.d.length > 0 || g.char === ' '), lineCount: lines.length, wordCount: wordIndex, width: maxWidth, height: totalHeight, substitutedFont: substituted, missingGlyphs: [...missing] };
}

/** Read family name and approximate CSS weight from a TTF/OTF file (throws if unparseable). */
export function readFontInfo(file: string): { family: string; weight: number; glyphs: number } {
  const buf = fs.readFileSync(file);
  const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
  // opentype.js 2 keeps names per platform (windows, macintosh, unicode); 1.x kept them at the top level.
  type Names = Record<string, Record<string, string> | undefined>;
  const all = font.names as unknown as Names & Record<'windows' | 'macintosh' | 'unicode', Names | undefined>;
  const name = (key: string): string | undefined => {
    for (const table of [all.windows, all.macintosh, all.unicode, all]) {
      const entry = table?.[key];
      const v = entry?.en ?? (entry ? Object.values(entry)[0] : undefined);
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return undefined;
  };
  // The typographic family ("Poppins" for Poppins SemiBold) is what players and CSS match on; the legacy family
  // ("Poppins SemiBold") only groups four styles.
  const family = name('preferredFamily') ?? name('typographicFamily') ?? name('fontFamily') ?? path.basename(file, path.extname(file));
  const sub = (name('preferredSubfamily') ?? name('typographicSubfamily') ?? name('fontSubfamily') ?? 'Regular').toLowerCase();
  const weightClass = Number((font as unknown as { tables: { os2?: { usWeightClass?: number } } }).tables.os2?.usWeightClass);
  const weight =
    weightClass >= 1 && weightClass <= 1000
      ? weightClass
      : /black|heavy/.test(sub) ? 900 : /extrabold|ultrabold/.test(sub) ? 800 : /semibold|demibold/.test(sub) ? 600 : /bold/.test(sub) ? 700 : /medium/.test(sub) ? 500 : /extralight|ultralight/.test(sub) ? 200 : /light/.test(sub) ? 300 : /thin/.test(sub) ? 100 : 400;
  return { family, weight, glyphs: (font as unknown as { numGlyphs?: number }).numGlyphs ?? 0 };
}
