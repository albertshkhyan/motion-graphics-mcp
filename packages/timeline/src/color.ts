/** RGBA with channels 0..255 and alpha 0..1. */
export type Rgba = [number, number, number, number];

export function parseColor(input: string): Rgba {
  const s = input.trim();
  if (s === 'transparent') return [0, 0, 0, 0];
  if (s.startsWith('#')) {
    let hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join('');
    const n = (i: number) => parseInt(hex.slice(i, i + 2), 16);
    const r = n(0);
    const g = n(2);
    const b = n(4);
    const a = hex.length === 8 ? n(6) / 255 : 1;
    if ([r, g, b, a].some((v) => Number.isNaN(v))) throw new Error(`Invalid color "${input}"`);
    return [r, g, b, a];
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m && m[1]) {
    const parts = m[1].split(',').map((p) => Number(p.trim()));
    const [r = NaN, g = NaN, b = NaN, a = 1] = parts;
    if ([r, g, b, a].some((v) => Number.isNaN(v))) throw new Error(`Invalid color "${input}"`);
    return [r, g, b, a];
  }
  throw new Error(`Unsupported color "${input}". Use hex, rgb(), rgba() or "transparent".`);
}

const toHex = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');

export function formatColor([r, g, b, a]: Rgba): string {
  const base = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  return a >= 0.9995 ? base : `${base}${toHex(a * 255)}`;
}

/** Interpolate in linear-light RGB with premultiplied alpha to avoid muddy midpoints and dark fringes. */
export function lerpColor(a: string, b: string, t: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  const srgb = (v: number) => {
    const c = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return c * 255;
  };
  const alpha = ca[3] + (cb[3] - ca[3]) * t;
  const out: Rgba = [0, 0, 0, alpha];
  for (let i = 0; i < 3; i++) {
    const pa = lin(ca[i]!) * ca[3];
    const pb = lin(cb[i]!) * cb[3];
    const p = pa + (pb - pa) * t;
    out[i] = alpha > 0 ? srgb(p / alpha) : 0;
  }
  return formatColor(out);
}

/** Relative luminance (WCAG) of an sRGB color. */
export function luminance(color: string): number {
  const [r, g, b] = parseColor(color);
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
