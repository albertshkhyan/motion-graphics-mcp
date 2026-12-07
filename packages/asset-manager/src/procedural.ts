import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { mulberry32 } from '@motion-graphics-mcp/timeline';

/**
 * Procedural SVG generators. These are deterministic algorithms (seeded), not AI generation:
 * assets are recorded with source.type = "procedural" and the generator name.
 */
const ColorStr = z.string().min(1);

export const PROCEDURAL_GENERATORS = {
  'gradient-mesh': z.object({ width: z.number().int().min(16).max(8192), height: z.number().int().min(16).max(8192), colors: z.array(ColorStr).min(2).max(6), seed: z.number().int().default(1) }),
  'dot-grid': z.object({ width: z.number().int().min(16).max(8192), height: z.number().int().min(16).max(8192), spacing: z.number().positive().default(32), radius: z.number().positive().default(2), color: ColorStr.default('#ffffff'), background: ColorStr.nullable().default(null), opacity: z.number().min(0).max(1).default(0.25) }),
  blobs: z.object({ width: z.number().int().min(16).max(8192), height: z.number().int().min(16).max(8192), count: z.number().int().min(1).max(40).default(6), colors: z.array(ColorStr).min(1).default(() => (['#7c3aed', '#06b6d4', '#f43f5e'])), blur: z.number().nonnegative().default(80), seed: z.number().int().default(1), background: ColorStr.nullable().default('#0b0b12') }),
  waves: z.object({ width: z.number().int().min(16).max(8192), height: z.number().int().min(16).max(8192), layers: z.number().int().min(1).max(12).default(4), colors: z.array(ColorStr).min(1).default(() => (['#0ea5e9', '#6366f1', '#a855f7'])), amplitude: z.number().nonnegative().default(40), seed: z.number().int().default(1), background: ColorStr.nullable().default(null) }),
  'noise-grain': z.object({ width: z.number().int().min(16).max(4096), height: z.number().int().min(16).max(4096), opacity: z.number().min(0).max(1).default(0.12), frequency: z.number().positive().default(0.9), seed: z.number().int().default(1) }),
} as const;

export type ProceduralGenerator = keyof typeof PROCEDURAL_GENERATORS;

function f(n: number): string {
  return String(Math.round(n * 100) / 100);
}

export function generateProceduralSvg(generator: ProceduralGenerator, rawParams: unknown): { svg: string; width: number; height: number } {
  const schema = PROCEDURAL_GENERATORS[generator];
  if (!schema) throw new Error(`Unknown generator "${generator}"`);
  const p = schema.parse(rawParams) as Record<string, unknown> & { width: number; height: number };
  const { width: w, height: h } = p;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  let body = '';
  switch (generator) {
    case 'gradient-mesh': {
      const colors = p.colors as string[];
      const rand = mulberry32(p.seed as number);
      const defs = colors
        .map((c, i) => `<radialGradient id="r${i}" cx="${f(rand())}" cy="${f(rand())}" r="${f(0.6 + rand() * 0.5)}"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`)
        .join('');
      body = `<defs>${defs}</defs><rect width="${w}" height="${h}" fill="${colors[0]}"/>${colors.map((_, i) => `<rect width="${w}" height="${h}" fill="url(#r${i})"/>`).join('')}`;
      break;
    }
    case 'dot-grid': {
      const sp = p.spacing as number;
      let dots = '';
      for (let y = sp / 2; y < h; y += sp) for (let x = sp / 2; x < w; x += sp) dots += `<circle cx="${f(x)}" cy="${f(y)}" r="${p.radius}"/>`;
      body = `${p.background ? `<rect width="${w}" height="${h}" fill="${p.background}"/>` : ''}<g fill="${p.color}" fill-opacity="${p.opacity}">${dots}</g>`;
      break;
    }
    case 'blobs': {
      const rand = mulberry32(p.seed as number);
      const colors = p.colors as string[];
      let blobs = '';
      for (let i = 0; i < (p.count as number); i++) {
        const cx = rand() * w;
        const cy = rand() * h;
        const r = (0.15 + rand() * 0.25) * Math.min(w, h);
        blobs += `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(r * (0.8 + rand() * 0.4))}" ry="${f(r)}" fill="${colors[i % colors.length]}" fill-opacity="0.85"/>`;
      }
      body = `<defs><filter id="b" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${p.blur}"/></filter></defs>${p.background ? `<rect width="${w}" height="${h}" fill="${p.background}"/>` : ''}<g filter="url(#b)">${blobs}</g>`;
      break;
    }
    case 'waves': {
      const rand = mulberry32(p.seed as number);
      const colors = p.colors as string[];
      const layers = p.layers as number;
      let paths = '';
      for (let i = 0; i < layers; i++) {
        const base = h * (0.45 + (i / layers) * 0.45);
        const amp = (p.amplitude as number) * (0.6 + rand() * 0.8);
        const freq = 1 + rand() * 2;
        const phase = rand() * Math.PI * 2;
        let d = `M0 ${f(h)} L0 ${f(base)}`;
        for (let x = 0; x <= w; x += Math.max(4, w / 120)) d += ` L${f(x)} ${f(base + Math.sin((x / w) * Math.PI * 2 * freq + phase) * amp)}`;
        d += ` L${f(w)} ${f(h)} Z`;
        paths += `<path d="${d}" fill="${colors[i % colors.length]}" fill-opacity="${f(0.55 + (0.45 * i) / layers)}"/>`;
      }
      body = `${p.background ? `<rect width="${w}" height="${h}" fill="${p.background}"/>` : ''}${paths}`;
      break;
    }
    case 'noise-grain': {
      body = `<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="${p.frequency}" numOctaves="2" seed="${p.seed}" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><rect width="${w}" height="${h}" filter="url(#n)" opacity="${p.opacity}"/>`;
      break;
    }
  }
  return { svg: `${open}${body}</svg>`, width: w, height: h };
}

export function writeProceduralSvg(projectDir: string, id: string, svg: string): string {
  const rel = path.join('assets', 'procedural', `${id}.svg`);
  fs.mkdirSync(path.join(projectDir, 'assets', 'procedural'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, rel), svg, 'utf8');
  return rel;
}
