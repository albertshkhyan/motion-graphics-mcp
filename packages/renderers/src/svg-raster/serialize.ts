import fs from 'node:fs';
import type { FrameTree, GroupNode, Matrix, RenderNode, ResolvedEffect } from '@motion-graphics-mcp/animation-engine';
import { bboxIsEmpty, EMPTY_BBOX, isIdentity, multiply, pathBBox, rectBBox, scale as scaleMatrix, type BBox } from '@motion-graphics-mcp/animation-engine';
import type { Paint } from '@motion-graphics-mcp/scene-schema';

const n = (v: number) => {
  if (!Number.isFinite(v)) return '0';
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Scale/rotation coefficients multiply coordinates, so they keep 6 decimals (3 cost pixels at 10^4 px offsets). */
const coef = (v: number) => {
  if (!Number.isFinite(v)) return '0';
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
};

function matrixAttr(m: Matrix): string {
  return isIdentity(m) ? '' : ` transform="matrix(${coef(m[0])} ${coef(m[1])} ${coef(m[2])} ${coef(m[3])} ${n(m[4])} ${n(m[5])})"`;
}

/** Cache of data URIs for image assets (keyed by absolute path + mtime). */
const dataUriCache = new Map<string, string>();
export function fileDataUri(file: string, mime: string): string {
  const st = fs.statSync(file);
  const key = `${file}:${st.mtimeMs}:${st.size}`;
  let uri = dataUriCache.get(key);
  if (!uri) {
    uri = `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
    if (dataUriCache.size > 200) dataUriCache.clear();
    dataUriCache.set(key, uri);
  }
  return uri;
}

export interface SerializeOptions {
  scale?: number;
  /** Output viewport in pixels (set internally). */
  viewport?: { width: number; height: number };
  transparent?: boolean;
  /** Resolved PNG data for video nodes, keyed by node key. */
  videoFrames?: Map<string, Buffer>;
}

class Defs {
  private parts: string[] = [];
  private counter = 0;
  id(prefix: string): string {
    return `${prefix}${++this.counter}`;
  }
  add(xml: string): void {
    this.parts.push(xml);
  }
  toString(): string {
    return this.parts.length ? `<defs>${this.parts.join('')}</defs>` : '';
  }
}

function paintAttr(defs: Defs, paint: Paint | null, attr: 'fill' | 'stroke'): string {
  if (paint === null) return ` ${attr}="none"`;
  if (typeof paint === 'string') return ` ${attr}="${esc(paint)}"`;
  const id = defs.id('g');
  const stops = paint.stops.map((s) => `<stop offset="${n(s.offset)}" stop-color="${esc(s.color)}"/>`).join('');
  if (paint.type === 'linearGradient') {
    defs.add(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(paint.from[0])}" y1="${n(paint.from[1])}" x2="${n(paint.to[0])}" y2="${n(paint.to[1])}">${stops}</linearGradient>`);
  } else {
    defs.add(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${n(paint.center[0])}" cy="${n(paint.center[1])}" r="${n(paint.radius)}">${stops}</radialGradient>`);
  }
  return ` ${attr}="url(#${id})"`;
}

function filterFor(defs: Defs, effects: ResolvedEffect[]): string {
  const active = effects.filter((e) => !(e.type === 'blur' && e.radius <= 0.01));
  if (active.length === 0) return '';
  const id = defs.id('f');
  const prims: string[] = [];
  let input = 'SourceGraphic';
  const merges: string[] = [];
  active.forEach((e, i) => {
    if (e.type === 'blur') {
      prims.push(`<feGaussianBlur in="${input}" stdDeviation="${n(e.radius / 2)}" result="b${i}"/>`);
      input = `b${i}`;
    } else if (e.type === 'dropShadow') {
      prims.push(
        `<feGaussianBlur in="SourceAlpha" stdDeviation="${n(e.blur / 2)}" result="sb${i}"/>`,
        `<feOffset in="sb${i}" dx="${n(e.offset[0])}" dy="${n(e.offset[1])}" result="so${i}"/>`,
        `<feFlood flood-color="${esc(e.color)}" result="sc${i}"/>`,
        `<feComposite in="sc${i}" in2="so${i}" operator="in" result="s${i}"/>`,
      );
      merges.push(`s${i}`);
    } else {
      prims.push(
        `<feGaussianBlur in="SourceAlpha" stdDeviation="${n(e.radius / 2)}" result="gb${i}"/>`,
        `<feFlood flood-color="${esc(e.color)}" result="gc${i}"/>`,
        `<feComposite in="gc${i}" in2="gb${i}" operator="in" result="gt${i}"/>`,
        `<feComponentTransfer in="gt${i}" result="g${i}"><feFuncA type="linear" slope="${n(e.strength)}"/></feComponentTransfer>`,
      );
      merges.push(`g${i}`);
    }
  });
  const merge = merges.length ? `<feMerge>${merges.map((m) => `<feMergeNode in="${m}"/>`).join('')}<feMergeNode in="${input}"/></feMerge>` : '';
  defs.add(`<filter id="${id}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB">${prims.join('')}${merge}</filter>`);
  return ` filter="url(#${id})"`;
}

function nodeContent(defs: Defs, node: RenderNode, opts: SerializeOptions, world: Matrix): string {
  switch (node.kind) {
    case 'group':
      return node.children.map((c) => serializeNode(defs, c, opts, world)).join('');
    case 'path': {
      let attrs = ` d="${node.d}"` + paintAttr(defs, node.fill, 'fill');
      if (node.fillRule === 'evenodd') attrs += ' fill-rule="evenodd"';
      if (node.stroke) {
        const s = node.stroke;
        attrs += paintAttr(defs, s.paint, 'stroke') + ` stroke-width="${n(s.width)}" stroke-linecap="${s.lineCap}" stroke-linejoin="${s.lineJoin}"`;
        if (s.dash?.length) attrs += ` stroke-dasharray="${s.dash.map(n).join(' ')}"`;
        if (s.dashOffset) attrs += ` stroke-dashoffset="${n(s.dashOffset)}"`;
      }
      return `<path${attrs}/>`;
    }
    case 'image': {
      const href = fileDataUri(node.file, node.mime);
      const x = -node.width / 2;
      const y = -node.height / 2;
      if (node.crop) {
        const c = node.crop;
        return `<svg x="${n(x)}" y="${n(y)}" width="${n(node.width)}" height="${n(node.height)}" viewBox="${n(c.x)} ${n(c.y)} ${n(c.width)} ${n(c.height)}" preserveAspectRatio="none"><image href="${href}" width="${n(c.sourceWidth)}" height="${n(c.sourceHeight)}" preserveAspectRatio="none"/></svg>`;
      }
      return `<image href="${href}" x="${n(x)}" y="${n(y)}" width="${n(node.width)}" height="${n(node.height)}" preserveAspectRatio="none"/>`;
    }
    case 'video': {
      const png = opts.videoFrames?.get(node.key);
      if (!png) return '';
      return `<image href="data:image/png;base64,${png.toString('base64')}" x="${n(-node.width / 2)}" y="${n(-node.height / 2)}" width="${n(node.width)}" height="${n(node.height)}" preserveAspectRatio="none"/>`;
    }
  }
}

const WHITEN = '<feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 1 0"/>';
const BLACKEN = '<feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/>';
const INVERT_LUMA = '<feColorMatrix type="matrix" values="-1 0 0 0 1  0 -1 0 0 1  0 0 -1 0 1  0 0 0 1 0"/>';

function maskFor(defs: Defs, mask: NonNullable<RenderNode['mask']>, opts: SerializeOptions, parentWorld: Matrix): string | null {
  const id = defs.id('m');
  const matte = serializeNode(defs, mask.node, opts, parentWorld);
  // An empty (off-screen) matte hides everything, or nothing when inverted.
  if (!matte) return mask.invert ? '' : null;
  let content: string;
  const big = 'x="-100000" y="-100000" width="200000" height="200000"';
  if (mask.mode === 'luma') {
    if (mask.invert) {
      const fid = defs.id('f');
      defs.add(`<filter id="${fid}" color-interpolation-filters="sRGB">${INVERT_LUMA}</filter>`);
      content = `<rect ${big} fill="#fff"/><g filter="url(#${fid})">${matte}</g>`;
    } else content = matte;
  } else {
    // alpha (and clip) mattes: convert coverage to white (or black when inverted) luminance.
    const fid = defs.id('f');
    defs.add(`<filter id="${fid}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB">${mask.invert ? BLACKEN : WHITEN}</filter>`);
    content = mask.invert ? `<rect ${big} fill="#fff"/><g filter="url(#${fid})">${matte}</g>` : `<g filter="url(#${fid})">${matte}</g>`;
  }
  defs.add(`<mask id="${id}" maskUnits="userSpaceOnUse" ${big}>${content}</mask>`);
  return ` mask="url(#${id})"`;
}

/** Padding added to bounds for effects that draw outside the geometry. */
function effectPad(node: RenderNode): number {
  return node.effects.reduce((acc, e) => acc + (e.type === 'blur' ? e.radius * 1.5 : e.type === 'glow' ? e.radius * 1.5 : e.blur * 1.5 + Math.hypot(e.offset[0], e.offset[1])), 0);
}

function leafBBox(node: RenderNode, world: Matrix): BBox {
  if (node.kind === 'path') {
    const b = pathBBox(node.d, world);
    const pad = node.stroke ? (node.stroke.width / 2) * Math.sqrt(Math.abs(world[0] * world[3] - world[1] * world[2])) + 1 : 1;
    return bboxIsEmpty(b) ? b : { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
  }
  if (node.kind === 'image' || node.kind === 'video') return rectBBox(-node.width / 2, -node.height / 2, node.width, node.height, world);
  return { ...EMPTY_BBOX };
}

/**
 * True when a box cannot contribute pixels to the viewport. Culling such nodes is both an
 * optimisation and a guard: resvg 2.6 panics when a layer (opacity/filter/mask group) has an
 * empty intersection with the canvas.
 */
function offscreen(b: BBox, pad: number, vp: { width: number; height: number }): boolean {
  if (bboxIsEmpty(b)) return true;
  if (b.maxX - b.minX < 1e-3 && b.maxY - b.minY < 1e-3) return true;
  return b.maxX + pad <= 0 || b.maxY + pad <= 0 || b.minX - pad >= vp.width || b.minY - pad >= vp.height;
}

function serializeNode(defs: Defs, node: RenderNode, opts: SerializeOptions, parentWorld: Matrix): string {
  if (node.opacity <= 0.0005) return '';
  const world = multiply(parentWorld, node.matrix);
  const vp = opts.viewport!;
  if (node.kind !== 'group' && offscreen(leafBBox(node, world), effectPad(node), vp)) return '';
  if (node.clipPath && offscreen(pathBBox(node.clipPath, world), effectPad(node), vp)) return '';
  let inner = nodeContent(defs, node, opts, world);
  if (!inner) return '';
  if (node.clipPath) {
    const cid = defs.id('c');
    defs.add(`<clipPath id="${cid}"><path d="${node.clipPath}"/></clipPath>`);
    inner = `<g clip-path="url(#${cid})">${inner}</g>`;
  }
  let attrs = matrixAttr(node.matrix);
  if (node.opacity < 1) attrs += ` opacity="${n(node.opacity)}"`;
  attrs += filterFor(defs, node.effects);
  // The blend mode applies to the matted result: a mask isolates its group, so a blend inside it
  // would only blend with transparency (After Effects and Lottie blend the matted layer with the backdrop).
  const blend = node.blend !== 'normal' ? ` style="mix-blend-mode:${node.blend}"` : '';
  if (!node.mask) attrs += blend;
  let out = attrs || node.kind === 'group' ? `<g${attrs}>${inner}</g>` : inner;
  if (node.mask) {
    const maskAttr = maskFor(defs, node.mask, opts, parentWorld);
    if (maskAttr === null) return '';
    if (maskAttr || blend) out = `<g${maskAttr}${blend}>${out}</g>`;
  }
  return out;
}

/** Serialise a frame tree into a standalone SVG document. */
export function frameToSvg(frame: FrameTree, opts: SerializeOptions = {}): string {
  const scale = opts.scale ?? 1;
  const w = Math.max(1, Math.round(frame.width * scale));
  const h = Math.max(1, Math.round(frame.height * scale));
  const defs = new Defs();
  const body = serializeNode(defs, frame.root as GroupNode, { ...opts, viewport: { width: w, height: h } }, scaleMatrix(scale, scale));
  let bg = '';
  if (!opts.transparent && frame.background) {
    bg = `<rect width="${frame.width}" height="${frame.height}"${paintAttr(defs, frame.background, 'fill')}/>`;
  }
  const content = `${bg}${body}`;
  const wrapped = scale === 1 ? content : `<g transform="scale(${n(scale)})">${content}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="isolation:isolate">${defs.toString()}${wrapped}</svg>`;
}
