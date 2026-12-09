import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { computeLayerBounds, createEngineContext, defaultFonts, evaluateTarget, layoutText, targetInfo } from '@motion-graphics-mcp/animation-engine';
import { MgmError } from '@motion-graphics-mcp/core';
import { SvgRasterRenderer } from '@motion-graphics-mcp/renderers';
import { allLayers, type Project } from '@motion-graphics-mcp/scene-schema';
import { TextStyleSchema } from '@motion-graphics-mcp/scene-schema';

export interface ImageComparison {
  width: number;
  height: number;
  differentPixels: number;
  differentRatio: number;
  /** Mean absolute channel difference 0..255. */
  meanAbsoluteError: number;
  /** Peak signal-to-noise ratio in dB (Infinity for identical images). */
  psnr: number;
  identical: boolean;
  diffPng: Buffer;
}

export function decodePng(buf: Buffer): { width: number; height: number; data: Buffer } {
  try {
    const png = PNG.sync.read(buf);
    return { width: png.width, height: png.height, data: png.data };
  } catch (err) {
    throw new MgmError('INVALID_INPUT', `Not a readable PNG: ${(err as Error).message}`);
  }
}

/** Pixel comparison of two PNGs (same size required). */
export function compareImages(a: Buffer, b: Buffer, threshold = 0.1): ImageComparison {
  const A = decodePng(a);
  const B = decodePng(b);
  if (A.width !== B.width || A.height !== B.height) {
    throw new MgmError('INVALID_INPUT', `Images differ in size (${A.width}x${A.height} vs ${B.width}x${B.height})`, { hint: 'Render both frames at the same scale.' });
  }
  return compareRgba(A.data, B.data, A.width, A.height, threshold);
}

/** Pixel comparison of two straight-alpha RGBA buffers of the same size. */
export function compareRgba(a: Buffer, b: Buffer, width: number, height: number, threshold = 0.1): ImageComparison {
  const diff = new PNG({ width, height });
  const differentPixels = pixelmatch(a, b, diff.data, width, height, { threshold, includeAA: false });
  let sumAbs = 0;
  let sumSq = 0;
  for (let i = 0; i < a.length; i++) {
    if ((i & 3) === 3) continue;
    const d = a[i]! - b[i]!;
    sumAbs += Math.abs(d);
    sumSq += d * d;
  }
  const channels = (a.length / 4) * 3;
  const mse = sumSq / channels;
  return {
    width,
    height,
    differentPixels,
    differentRatio: differentPixels / (width * height),
    meanAbsoluteError: sumAbs / channels,
    psnr: mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse),
    identical: sumSq === 0,
    diffPng: PNG.sync.write(diff),
  };
}

function labelPaths(text: string, size: number): string {
  const layout = layoutText(defaultFonts(), TextStyleSchema.parse({ content: text, fontSize: size, fontWeight: 600, align: 'left' }));
  return layout.glyphs.filter((g) => g.d).map((g) => `<path transform="translate(${g.x.toFixed(2)} ${g.y.toFixed(2)})" d="${g.d}"/>`).join('');
}

export interface ContactSheetOptions {
  target: string;
  /** Number of evenly spaced frames, or explicit frame list. */
  count?: number;
  frames?: number[];
  columns?: number;
  /** Width of each thumbnail in pixels. */
  thumbWidth?: number;
}

/** Render a labelled grid of frames into one PNG (fast visual overview for agents and QA reports). */
export async function contactSheet(project: Project, projectDir: string, options: ContactSheetOptions): Promise<{ png: Buffer; frames: number[]; width: number; height: number; warnings: string[] }> {
  const info = targetInfo(project, options.target);
  const total = Math.max(1, Math.round(info.duration * info.fps));
  const count = Math.max(1, Math.min(options.count ?? 12, 64));
  const frames = options.frames?.length
    ? options.frames.filter((f) => f >= 0 && f < total)
    : Array.from({ length: Math.min(count, total) }, (_, i) => Math.min(total - 1, Math.round((i * (total - 1)) / Math.max(1, Math.min(count, total) - 1))));
  if (frames.length === 0) throw new MgmError('INVALID_INPUT', 'No frames to render in contact sheet');
  const thumbW = Math.max(64, Math.min(options.thumbWidth ?? 320, 960));
  const scale = thumbW / info.width;
  const thumbH = Math.round(info.height * scale);
  const columns = Math.max(1, Math.min(options.columns ?? Math.ceil(Math.sqrt(frames.length * (info.height / info.width) * 1.6)), frames.length));
  const rows = Math.ceil(frames.length / columns);
  const pad = 8;
  const labelH = 22;
  const W = columns * (thumbW + pad) + pad;
  const H = rows * (thumbH + labelH + pad) + pad;
  const renderer = new SvgRasterRenderer();
  const warnings = new Set<string>();
  const images: string[] = [];
  for (const [i, frame] of frames.entries()) {
    const r = await renderer.renderFrame({ project, projectDir, target: options.target, frame, scale });
    r.warnings.forEach((w) => warnings.add(w));
    const x = pad + (i % columns) * (thumbW + pad);
    const y = pad + Math.floor(i / columns) * (thumbH + labelH + pad);
    const label = `#${frame}  ${(frame / info.fps).toFixed(2)}s`;
    images.push(
      `<image href="data:image/png;base64,${r.data.toString('base64')}" x="${x}" y="${y}" width="${r.width}" height="${r.height}"/>` +
        `<rect x="${x}" y="${y}" width="${thumbW}" height="${thumbH}" fill="none" stroke="#3a3a4a"/>` +
        `<g fill="#d0d0dc" transform="translate(${x + 2} ${y + thumbH + 12})">${labelPaths(label, 13)}</g>`,
    );
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#16161d"/>${images.join('')}</svg>`;
  const png = new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
  return { png, frames, width: W, height: H, warnings: [...warnings] };
}

export interface ClippingFinding {
  layerId: string;
  kind: 'partially-outside' | 'fully-outside' | 'outside-safe-area';
  frames: number[];
  firstTime: number;
  /** Largest overflow beyond the frame edge in pixels. */
  maxOverflow: number;
  message: string;
}

/**
 * Detect layers cut off by the frame edge, layers fully outside while visible, and text outside
 * the title-safe area. Layers that start/end off-screen (entrances/exits) are reported as info only
 * when clipping persists for more than `persistFrames`.
 */
export function detectClipping(project: Project, projectDir: string, target: string, options: { safeArea?: number; persistFrames?: number; maxSamples?: number } = {}): ClippingFinding[] {
  const ctx = createEngineContext(project, projectDir);
  const info = targetInfo(project, target);
  const total = Math.max(1, Math.round(info.duration * info.fps));
  const step = Math.max(1, Math.ceil(total / (options.maxSamples ?? 300)));
  const safe = options.safeArea ?? 0.05;
  const persist = options.persistFrames ?? Math.round(info.fps * 0.5);
  const textLayers = new Set(project.compositions.flatMap((c) => allLayers(c)).filter((l) => l.type === 'text').map((l) => l.id));
  const hits = new Map<string, { kind: ClippingFinding['kind']; frames: number[]; maxOverflow: number }>();
  for (let f = 0; f < total; f += step) {
    const tree = evaluateTarget(ctx, target, f / info.fps);
    for (const b of computeLayerBounds(tree)) {
      if (b.opacity < 0.05) continue;
      const { minX, minY, maxX, maxY } = b.bbox;
      const overflow = Math.max(0, -minX, -minY, maxX - info.width, maxY - info.height);
      const fully = maxX <= 0 || maxY <= 0 || minX >= info.width || minY >= info.height;
      let kind: ClippingFinding['kind'] | null = null;
      if (fully) kind = 'fully-outside';
      else if (overflow > 1) kind = 'partially-outside';
      else if (textLayers.has(b.layerId)) {
        const mx = info.width * safe;
        const my = info.height * safe;
        if (minX < mx || minY < my || maxX > info.width - mx || maxY > info.height - my) kind = 'outside-safe-area';
      }
      if (!kind) continue;
      const key = `${b.layerId}|${kind}`;
      const entry = hits.get(key) ?? { kind, frames: [], maxOverflow: 0 };
      entry.frames.push(f);
      entry.maxOverflow = Math.max(entry.maxOverflow, overflow);
      hits.set(key, entry);
    }
  }
  const findings: ClippingFinding[] = [];
  for (const [key, h] of hits) {
    const layerId = key.split('|')[0]!;
    if (h.frames.length * step < persist && h.kind !== 'outside-safe-area') continue;
    const msg =
      h.kind === 'fully-outside'
        ? `Layer "${layerId}" is visible but entirely outside the frame for ${h.frames.length * step} frames (wasted render work or a positioning mistake)`
        : h.kind === 'partially-outside'
          ? `Layer "${layerId}" is cut off by the frame edge for ${h.frames.length * step} frames (overflow up to ${Math.round(h.maxOverflow)}px)`
          : `Text layer "${layerId}" enters the ${Math.round(safe * 100)}% title-safe margin`;
    findings.push({ layerId, kind: h.kind, frames: h.frames.slice(0, 50), firstTime: h.frames[0]! / info.fps, maxOverflow: Math.round(h.maxOverflow), message: msg });
  }
  return findings.sort((a, b) => a.firstTime - b.firstTime);
}

export function readPngFile(file: string): Buffer {
  if (!fs.existsSync(file)) throw new MgmError('NOT_FOUND', `File not found: ${file}`);
  return fs.readFileSync(file);
}
