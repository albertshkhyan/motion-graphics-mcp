import path from 'node:path';
import {
  getPropertyDescriptor,
  sequenceDuration,
  type AnimValue,
  type Composition,
  type Layer,
  type Paint,
  type Project,
  type Scene,
  type TextAnimator,
  type TextLayer,
  type Track,
  type ValueKind,
  type Vec2,
} from '@motion-graphics-mcp/scene-schema';
import { applyModifiers, asNumber, asVec2, defaultInterpolator, evaluateTrack, hash01, resolveEasing } from '@motion-graphics-mcp/timeline';
import svgpath from 'svgpath';
import { morphPath, pathLength, pointOnPath, rectPath, shapeToPath } from './geometry.js';
import { IDENTITY, multiply, rotate, scale, translate, trs, type Matrix } from './matrix.js';
import { evaluateParticles } from './particles.js';
import type { FrameTree, GroupNode, PathNode, RenderNode, ResolvedEffect, ResolvedStroke } from './render-tree.js';
import { FontRegistry, layoutText, type LaidOutGlyph } from './text.js';

export interface EngineContext {
  project: Project;
  /** Absolute project directory, used to resolve asset paths. */
  projectDir: string;
  fonts: FontRegistry;
}

export function createEngineContext(project: Project, projectDir: string, fonts?: FontRegistry): EngineContext {
  return { project, projectDir, fonts: fonts ?? projectFonts(project, projectDir) };
}

const projectFontCache = new Map<string, FontRegistry>();

/** Built-in fonts plus every font asset imported into the project. */
function projectFonts(project: Project, projectDir: string): FontRegistry {
  const fontAssets = project.assets.filter((a) => a.kind === 'font');
  if (fontAssets.length === 0) return defaultFonts();
  const key = `${projectDir}|${fontAssets.map((a) => `${a.id}:${a.sha256}`).join(',')}`;
  let reg = projectFontCache.get(key);
  if (!reg) {
    reg = new FontRegistry();
    for (const a of fontAssets) {
      const family = typeof a.metadata.fontFamily === 'string' ? a.metadata.fontFamily : a.name;
      const weight = typeof a.metadata.fontWeight === 'number' ? a.metadata.fontWeight : 400;
      reg.register(family, weight, path.join(projectDir, a.path));
    }
    if (projectFontCache.size > 20) projectFontCache.clear();
    projectFontCache.set(key, reg);
  }
  return reg;
}

let sharedFonts: FontRegistry | undefined;
export function defaultFonts(): FontRegistry {
  sharedFonts ??= new FontRegistry();
  return sharedFonts;
}

interface EvalState {
  ctx: EngineContext;
  warnings: Set<string>;
  /** Time used for layers that opt out of motion blur. */
  centerTime: number | undefined;
  /** Guards against runaway recursion in nested compositions. */
  depth: number;
}

// ---------------------------------------------------------------------------
// property evaluation
// ---------------------------------------------------------------------------

const morphInterpolator = (a: AnimValue, b: AnimValue, t: number): AnimValue => morphPath(String(a), String(b), t);
const directMorphInterpolator = (a: AnimValue, b: AnimValue, t: number): AnimValue => morphPath(String(a), String(b), t, false);

function evalTrack(track: Track | undefined, base: AnimValue, kind: ValueKind, time: number, morph: 'auto' | 'direct' = 'auto'): AnimValue {
  if (!track) return base;
  if (track.keyframes.length === 0) return applyModifiers(base, track.modifiers, time, kind);
  return evaluateTrack(track, time, defaultInterpolator(kind, morph === 'direct' ? directMorphInterpolator : morphInterpolator), kind) ?? base;
}

function clampProp(layer: Layer, property: string, v: number): number {
  const d = getPropertyDescriptor(layer.type, property);
  let out = v;
  if (d?.min !== undefined) out = Math.max(d.min, out);
  if (d?.max !== undefined) out = Math.min(d.max, out);
  return out;
}

function num(layer: Layer, property: string, base: number, time: number): number {
  return clampProp(layer, property, asNumber(evalTrack(layer.tracks[property], base, 'number', time)));
}

function vec(layer: Layer, property: string, base: Vec2, time: number): Vec2 {
  return asVec2(evalTrack(layer.tracks[property], base, 'vec2', time));
}

function color(layer: Layer, property: string, base: Paint | null, time: number): Paint | null {
  const track = layer.tracks[property];
  if (!track || track.keyframes.length === 0) return base;
  return String(evalTrack(track, typeof base === 'string' ? base : '#000000', 'color', time));
}

function layerTime(state: EvalState, layer: Layer, time: number): number {
  return !layer.motionBlur && state.centerTime !== undefined ? state.centerTime : time;
}

export function isLayerActive(layer: Layer, time: number): boolean {
  return layer.visible && time >= layer.inPoint && (layer.outPoint === null || time < layer.outPoint);
}

/** Local transform matrix of a layer at a time (excluding parents). */
export function layerLocalMatrix(layer: Layer, time: number): { matrix: Matrix; opacity: number } {
  let position = vec(layer, 'transform.position', layer.transform.position, time);
  let rotation = num(layer, 'transform.rotation', layer.transform.rotation, time);
  if (layer.motionPath) {
    const progress = num(layer, 'motionPath.progress', layer.motionPath.progress, time);
    const p = pointOnPath(layer.motionPath.d, progress);
    position = p.point;
    if (layer.motionPath.autoOrient) rotation += p.angle;
  }
  const sc = vec(layer, 'transform.scale', layer.transform.scale, time);
  const anchor = vec(layer, 'transform.anchor', layer.transform.anchor, time);
  return { matrix: trs(position, rotation, sc, anchor), opacity: num(layer, 'opacity', layer.opacity, time) };
}

/** World matrix within a container, following transform-only parent chains. */
function containerMatrices(state: EvalState, layers: Layer[], time: number): Map<string, Matrix> {
  const local = new Map<string, Matrix>();
  for (const l of layers) local.set(l.id, layerLocalMatrix(l, layerTime(state, l, time)).matrix);
  const world = new Map<string, Matrix>();
  const byId = new Map(layers.map((l) => [l.id, l]));
  const resolve = (id: string, seen: Set<string>): Matrix => {
    const cached = world.get(id);
    if (cached) return cached;
    const l = byId.get(id)!;
    let m = local.get(id)!;
    if (l.parentId && byId.has(l.parentId) && !seen.has(l.parentId)) {
      seen.add(id);
      m = multiply(resolve(l.parentId, seen), m);
    }
    world.set(id, m);
    return m;
  };
  for (const l of layers) resolve(l.id, new Set());
  return world;
}

// ---------------------------------------------------------------------------
// layer content
// ---------------------------------------------------------------------------

function resolveEffects(layer: Layer, time: number): ResolvedEffect[] {
  let blurSeen = false;
  return layer.effects.map((e) => {
    if (e.type === 'blur' && !blurSeen) {
      blurSeen = true;
      return { type: 'blur', radius: num(layer, 'effects.blur.radius', e.radius, time) };
    }
    return e as ResolvedEffect;
  });
}

function resolveStroke(layer: Layer & { stroke: import('@motion-graphics-mcp/scene-schema').Stroke | null }, d: string, time: number): ResolvedStroke | null {
  const s = layer.stroke;
  if (!s) return null;
  const width = num(layer, 'stroke.width', s.width, time);
  if (width <= 0) return null;
  const trimStart = num(layer, 'stroke.trimStart', s.trimStart, time);
  const trimEnd = num(layer, 'stroke.trimEnd', s.trimEnd, time);
  const paint = color(layer, 'stroke.paint', s.paint, time) ?? s.paint;
  const out: ResolvedStroke = { paint, width, lineCap: s.lineCap, lineJoin: s.lineJoin, ...(s.dash ? { dash: s.dash } : {}) };
  if (trimStart > 0 || trimEnd < 1) {
    const len = pathLength(d);
    const visible = Math.max(0, trimEnd - trimStart) * len;
    // Fully trimmed: draw nothing (a near-zero dash would still show a round or square cap as a dot).
    if (visible <= 0) return null;
    out.dash = [visible, len + 1];
    out.dashOffset = -trimStart * len;
  }
  return out;
}

function shapeD(layer: Extract<Layer, { type: 'shape' }>, time: number): string {
  const s = layer.shape;
  switch (s.kind) {
    case 'rect':
      return shapeToPath({ ...s, width: num(layer, 'shape.width', s.width, time), height: num(layer, 'shape.height', s.height, time), cornerRadius: num(layer, 'shape.cornerRadius', s.cornerRadius, time) });
    case 'ellipse':
      return shapeToPath({ ...s, width: num(layer, 'shape.width', s.width, time), height: num(layer, 'shape.height', s.height, time) });
    case 'polygon':
      return shapeToPath({ ...s, radius: num(layer, 'shape.radius', s.radius, time) });
    case 'star':
      return shapeToPath({ ...s, innerRadius: num(layer, 'shape.innerRadius', s.innerRadius, time), outerRadius: num(layer, 'shape.outerRadius', s.outerRadius, time) });
    case 'path':
      return String(evalTrack(layer.tracks['shape.d'], s.d, 'path', time, s.morph));
  }
}

interface UnitState {
  opacity: number;
  offset: Vec2;
  scale: number;
  rotation: number;
}

function orderIndex(order: TextAnimator['order'], index: number, count: number, seed: number): number {
  switch (order) {
    case 'forward':
      return index;
    case 'reverse':
      return count - 1 - index;
    case 'center':
      return Math.abs(index - (count - 1) / 2);
    case 'edges':
      return (count - 1) / 2 - Math.abs(index - (count - 1) / 2);
    case 'random': {
      // Stable permutation rank by hashed key.
      const keys = Array.from({ length: count }, (_, i) => ({ i, k: hash01(seed, i) })).sort((a, b) => a.k - b.k);
      return keys.findIndex((x) => x.i === index);
    }
  }
}

function unitStates(animators: TextAnimator[], unitKey: 'charIndex' | 'wordIndex' | 'lineIndex', count: number, time: number, units: number[]): Map<number, UnitState> {
  const out = new Map<number, UnitState>();
  for (const u of units) out.set(u, { opacity: 1, offset: [0, 0], scale: 1, rotation: 0 });
  for (const a of animators) {
    const key = a.unit === 'char' ? 'charIndex' : a.unit === 'word' ? 'wordIndex' : 'lineIndex';
    if (key !== unitKey) continue;
    const ease = resolveEasing(a.easing, a.duration);
    for (const u of units) {
      const startAt = a.start + orderIndex(a.order, u, count, a.seed) * a.stagger;
      const linear = Math.max(0, Math.min(1, (time - startAt) / a.duration));
      const e = ease(linear);
      // hidden-ness: 1 = fully at "from" state, 0 = identity
      const h = a.direction === 'in' ? 1 - e : e;
      const st = out.get(u)!;
      const f = a.from;
      if (f.opacity !== undefined) st.opacity *= Math.max(0, Math.min(1, 1 + (f.opacity - 1) * h));
      if (f.offset) st.offset = [st.offset[0] + f.offset[0] * h, st.offset[1] + f.offset[1] * h];
      if (f.scale !== undefined) st.scale *= 1 + (f.scale - 1) * h;
      if (f.rotation !== undefined) st.rotation += f.rotation * h;
    }
  }
  return out;
}

export interface TextGlyphState {
  glyph: LaidOutGlyph;
  /** Animator transform, applied after translate(glyph.x, glyph.y). */
  matrix: Matrix;
  /** Combined char × word × line animator opacity. */
  opacity: number;
}

/** Lay out a text layer and resolve its text animators at a time: one entry per visible-outline glyph. */
export function textGlyphStates(fonts: FontRegistry, layer: TextLayer, time: number): { layout: ReturnType<typeof layoutText>; glyphs: TextGlyphState[] } {
  const fontSize = num(layer, 'text.fontSize', layer.text.fontSize, time);
  const letterSpacing = num(layer, 'text.letterSpacing', layer.text.letterSpacing, time);
  const layout = layoutText(fonts, layer.text, { fontSize, letterSpacing });
  const glyphs = layout.glyphs.filter((g) => g.d.length > 0);

  // Combined per-glyph state across char/word/line animators.
  const charStates = unitStates(layer.animators, 'charIndex', glyphs.length ? Math.max(...layout.glyphs.map((g) => g.charIndex)) + 1 : 0, time, [...new Set(glyphs.map((g) => g.charIndex))]);
  const wordStates = unitStates(layer.animators, 'wordIndex', layout.wordCount, time, [...new Set(glyphs.map((g) => g.wordIndex))]);
  const lineStates = unitStates(layer.animators, 'lineIndex', layout.lineCount, time, [...new Set(glyphs.map((g) => g.lineIndex))]);

  const bounds = (sel: (g: LaidOutGlyph) => number, idx: number): Vec2 => {
    const gs = glyphs.filter((g) => sel(g) === idx);
    const minX = Math.min(...gs.map((g) => g.x));
    const maxX = Math.max(...gs.map((g) => g.x + g.advance));
    const y = gs[0]?.y ?? 0;
    return [(minX + maxX) / 2, y - fontSize * 0.35];
  };
  const unitMatrix = (st: UnitState, center: Vec2): Matrix => {
    if (st.scale === 1 && st.rotation === 0) return translate(st.offset[0], st.offset[1]);
    return multiply(translate(center[0] + st.offset[0], center[1] + st.offset[1]), multiply(rotate(st.rotation), multiply(scale(st.scale, st.scale), translate(-center[0], -center[1]))));
  };
  const centerCache = new Map<string, Vec2>();
  const center = (kind: 'c' | 'w' | 'l', g: LaidOutGlyph): Vec2 => {
    const k = `${kind}${kind === 'c' ? g.charIndex : kind === 'w' ? g.wordIndex : g.lineIndex}`;
    let c = centerCache.get(k);
    if (!c) {
      c = kind === 'c' ? [g.x + g.advance / 2, g.y - fontSize * 0.35] : kind === 'w' ? bounds((x) => x.wordIndex, g.wordIndex) : bounds((x) => x.lineIndex, g.lineIndex);
      centerCache.set(k, c);
    }
    return c;
  };

  return {
    layout,
    glyphs: glyphs.map((g) => {
      const cs = charStates.get(g.charIndex)!;
      const ws = wordStates.get(g.wordIndex)!;
      const ls = lineStates.get(g.lineIndex)!;
      let m = unitMatrix(cs, center('c', g));
      m = multiply(unitMatrix(ws, center('w', g)), m);
      m = multiply(unitMatrix(ls, center('l', g)), m);
      return { glyph: g, matrix: m, opacity: cs.opacity * ws.opacity * ls.opacity };
    }),
  };
}

function textNodes(state: EvalState, layer: TextLayer, time: number): RenderNode[] {
  const { layout, glyphs } = textGlyphStates(state.ctx.fonts, layer, time);
  if (layout.missingGlyphs.length) state.warnings.add(`Text layer "${layer.id}": font "${layer.text.fontFamily}" has no glyph for ${layout.missingGlyphs.map((c) => `"${c}" (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`).join(', ')}; it renders as a box. Replace the character or import a font that covers it.`);
  if (layout.substitutedFont) state.warnings.add(`Font "${layer.text.fontFamily}" is not registered; layer "${layer.id}" uses Poppins instead. Import the font with import_asset (kind font).`);
  const fill = color(layer, 'fill', layer.fill, time);

  const nodes: RenderNode[] = [];
  for (const { glyph: g, matrix, opacity } of glyphs) {
    if (opacity <= 0.001) continue;
    const m = multiply(matrix, translate(g.x, g.y));
    // Glyph geometry is baked into layer space so gradients span the whole text block.
    const d = svgpath(g.d).matrix(m).round(2).toString();
    nodes.push({
      kind: 'path',
      key: `${layer.id}-g${g.charIndex}`,
      matrix: IDENTITY,
      opacity,
      blend: 'normal',
      effects: [],
      d,
      fill,
      stroke: resolveStroke(layer, d, time),
      fillRule: 'nonzero',
    });
  }
  return nodes;
}

function layerContent(state: EvalState, comp: Composition, layer: Layer, time: number): RenderNode[] {
  const { ctx } = state;
  switch (layer.type) {
    case 'shape': {
      const d = shapeD(layer, time);
      return [{ kind: 'path', key: `${layer.id}-shape`, matrix: IDENTITY, opacity: 1, blend: 'normal', effects: [], d, fill: color(layer, 'fill', layer.fill, time), stroke: resolveStroke(layer, d, time), fillRule: layer.fillRule }];
    }
    case 'text':
      return textNodes(state, layer, time);
    case 'image': {
      const asset = ctx.project.assets.find((a) => a.id === layer.assetId);
      if (!asset) {
        state.warnings.add(`Layer "${layer.id}" references missing asset "${layer.assetId}"; it was not drawn.`);
        return [];
      }
      const file = path.join(ctx.projectDir, asset.path);
      const srcW = asset.width ?? 100;
      const srcH = asset.height ?? 100;
      if (layer.spriteSheet) {
        const sh = layer.spriteSheet;
        const cellW = srcW / sh.columns;
        const cellH = srcH / sh.rows;
        const raw = Math.floor((time - layer.inPoint) * sh.fps + 1e-6);
        const frame = sh.loop ? ((raw % sh.frameCount) + sh.frameCount) % sh.frameCount : Math.min(Math.max(raw, 0), sh.frameCount - 1);
        const col = frame % sh.columns;
        const row = Math.floor(frame / sh.columns);
        return [{ kind: 'image', key: `${layer.id}-img`, matrix: IDENTITY, opacity: 1, blend: 'normal', effects: [], file, mime: asset.mime, width: layer.width ?? cellW, height: layer.height ?? cellH, crop: { x: col * cellW, y: row * cellH, width: cellW, height: cellH, sourceWidth: srcW, sourceHeight: srcH } }];
      }
      return [{ kind: 'image', key: `${layer.id}-img`, matrix: IDENTITY, opacity: 1, blend: 'normal', effects: [], file, mime: asset.mime, width: layer.width ?? srcW, height: layer.height ?? srcH }];
    }
    case 'video': {
      const asset = ctx.project.assets.find((a) => a.id === layer.assetId);
      if (!asset) {
        state.warnings.add(`Layer "${layer.id}" references missing asset "${layer.assetId}"; it was not drawn.`);
        return [];
      }
      return [{ kind: 'video', key: `${layer.id}-vid`, matrix: IDENTITY, opacity: 1, blend: 'normal', effects: [], file: path.join(ctx.projectDir, asset.path), sourceTime: layer.sourceStart + (time - layer.inPoint), width: layer.width ?? asset.width ?? 640, height: layer.height ?? asset.height ?? 360 }];
    }
    case 'composition': {
      const child = ctx.project.compositions.find((c) => c.id === layer.compositionId);
      if (!child) {
        state.warnings.add(`Layer "${layer.id}" references missing composition "${layer.compositionId}".`);
        return [];
      }
      if (state.depth > 16) {
        state.warnings.add(`Composition nesting deeper than 16 levels at "${layer.id}"; stopped.`);
        return [];
      }
      const childTime = (time - layer.inPoint) * layer.timeScale + layer.timeOffset;
      const inner = evaluateCompositionTree({ ...state, depth: state.depth + 1 }, child, childTime, true);
      // The precomp is centred on the layer origin and clipped to its own frame.
      inner.matrix = translate(-child.width / 2, -child.height / 2);
      inner.clipPath = `M0 0H${child.width}V${child.height}H0Z`;
      return [inner];
    }
    case 'particles':
      return evaluateParticles(layer.emitter, time - layer.inPoint, layer.id);
    case 'group':
      return containerNodes(state, comp, layer.children, time);
  }
}

function containerNodes(state: EvalState, comp: Composition, layers: Layer[], time: number): RenderNode[] {
  const matrices = containerMatrices(state, layers, time);
  const matteIds = new Set(layers.map((l) => l.mask?.layerId).filter((x): x is string => !!x));
  const nodes: RenderNode[] = [];
  const build = (layer: Layer): GroupNode | null => {
    const t = layerTime(state, layer, time);
    const opacity = num(layer, 'opacity', layer.opacity, t);
    const children = layerContent(state, comp, layer, t);
    const node: GroupNode = {
      kind: 'group',
      key: layer.id,
      layerId: layer.id,
      matrix: matrices.get(layer.id)!,
      opacity,
      blend: layer.blendMode,
      effects: resolveEffects(layer, t),
      children,
    };
    if (layer.type === 'group' && layer.clip) node.clipPath = rectPath(layer.clip.width, layer.clip.height, layer.clip.cornerRadius);
    return node;
  };
  for (const layer of layers) {
    if (matteIds.has(layer.id)) continue;
    const t = layerTime(state, layer, time);
    if (!isLayerActive(layer, t)) continue;
    const node = build(layer);
    if (!node || node.opacity <= 0) continue;
    if (layer.mask) {
      const matte = layers.find((l) => l.id === layer.mask!.layerId);
      if (matte) {
        const matteNode = build(matte);
        // A matte outside its own time range masks everything out (or nothing, when inverted).
        const active = isLayerActive({ ...matte, visible: true }, layerTime(state, matte, time));
        if (matteNode) node.mask = { node: active ? matteNode : { ...matteNode, children: [] }, mode: layer.mask.mode, invert: layer.mask.invert };
      } else {
        state.warnings.add(`Mask layer "${layer.mask.layerId}" for "${layer.id}" not found; mask ignored.`);
      }
    }
    nodes.push(node);
  }
  return nodes;
}

function cameraMatrix(comp: Composition, time: number): Matrix {
  const cam = comp.camera;
  const center: Vec2 = [comp.width / 2, comp.height / 2];
  const position = asVec2(evalTrack(cam.tracks['camera.position'], cam.position ?? center, 'vec2', time));
  const zoom = Math.max(0.01, asNumber(evalTrack(cam.tracks['camera.zoom'], cam.zoom, 'number', time)));
  const rot = asNumber(evalTrack(cam.tracks['camera.rotation'], cam.rotation, 'number', time));
  if (position[0] === center[0] && position[1] === center[1] && zoom === 1 && rot === 0) return IDENTITY;
  return multiply(translate(center[0], center[1]), multiply(rotate(-rot), multiply(scale(zoom, zoom), translate(-position[0], -position[1]))));
}

function evaluateCompositionTree(state: EvalState, comp: Composition, time: number, includeBackground: boolean): GroupNode {
  const content: GroupNode = {
    kind: 'group',
    key: `${comp.id}-camera-d${state.depth}`,
    matrix: cameraMatrix(comp, time),
    opacity: 1,
    blend: 'normal',
    effects: [],
    children: containerNodes(state, comp, comp.layers, time),
  };
  const children: RenderNode[] = [];
  if (includeBackground && comp.background) {
    const bg: PathNode = { kind: 'path', key: `${comp.id}-bg-d${state.depth}`, matrix: IDENTITY, opacity: 1, blend: 'normal', effects: [], d: `M0 0H${comp.width}V${comp.height}H0Z`, fill: comp.background, stroke: null, fillRule: 'nonzero' };
    children.push(bg);
  }
  children.push(content);
  return { kind: 'group', key: `${comp.id}-root-d${state.depth}`, matrix: IDENTITY, opacity: 1, blend: 'normal', effects: [], children };
}

/** Evaluate a composition at a composition-local time (seconds). */
export function evaluateComposition(ctx: EngineContext, compositionId: string, time: number, options: { centerTime?: number } = {}): FrameTree {
  const comp = ctx.project.compositions.find((c) => c.id === compositionId);
  if (!comp) throw new Error(`Composition "${compositionId}" not found`);
  const state: EvalState = { ctx, warnings: new Set(), centerTime: options.centerTime, depth: 0 };
  const root = evaluateCompositionTree(state, comp, time, false);
  return { width: comp.width, height: comp.height, background: comp.background, root, time, warnings: [...state.warnings] };
}

// ---------------------------------------------------------------------------
// scene sequence with transitions
// ---------------------------------------------------------------------------

export interface SceneTiming {
  scene: Scene;
  composition: Composition;
  start: number;
  duration: number;
  /** Overlap with the previous scene (transition length). */
  overlap: number;
}

export function sceneTimeline(project: Project): SceneTiming[] {
  const out: SceneTiming[] = [];
  let cursor = 0;
  project.scenes.forEach((scene, i) => {
    const composition = project.compositions.find((c) => c.id === scene.compositionId);
    if (!composition) return;
    const duration = scene.duration ?? composition.duration;
    const overlap = i === 0 || scene.transitionIn.type === 'cut' ? 0 : Math.min(scene.transitionIn.duration, duration, out[out.length - 1]?.duration ?? 0);
    const start = Math.max(0, cursor - overlap);
    out.push({ scene, composition, start, duration, overlap });
    cursor = start + duration;
  });
  return out;
}

export function sequenceInfo(project: Project): { width: number; height: number; fps: number; duration: number } {
  const first = project.scenes[0] ? project.compositions.find((c) => c.id === project.scenes[0]!.compositionId) : project.compositions[0];
  if (!first) throw new Error('Project has no compositions');
  return { width: first.width, height: first.height, fps: first.fps, duration: project.scenes.length ? sequenceDuration(project) : first.duration };
}

function fitMatrix(comp: Composition, width: number, height: number): Matrix {
  if (comp.width === width && comp.height === height) return IDENTITY;
  const s = Math.min(width / comp.width, height / comp.height);
  return multiply(translate((width - comp.width * s) / 2, (height - comp.height * s) / 2), scale(s, s));
}

/** Evaluate the project's main sequence (scenes + transitions) at a global time. */
export function evaluateSequence(ctx: EngineContext, time: number, options: { centerTime?: number } = {}): FrameTree {
  const { width, height } = sequenceInfo(ctx.project);
  const timeline = sceneTimeline(ctx.project);
  const state: EvalState = { ctx, warnings: new Set(), centerTime: undefined, depth: 0 };
  const children: RenderNode[] = [];
  const centerOffset = options.centerTime !== undefined ? options.centerTime - time : 0;
  const last = timeline[timeline.length - 1];
  const t = last ? Math.min(time, last.start + last.duration - 1e-6) : time;
  timeline.forEach((st, i) => {
    if (t < st.start || t >= st.start + st.duration) return;
    const local = t - st.start;
    const node = evaluateCompositionTree({ ...state, centerTime: options.centerTime !== undefined ? local + centerOffset : undefined }, st.composition, local, true);
    node.matrix = fitMatrix(st.composition, width, height);
    node.key = `scene-${st.scene.id}`;
    const next = timeline[i + 1];
    // Incoming transition for this scene.
    if (st.overlap > 0 && local < st.overlap) {
      const p = resolveEasing(st.scene.transitionIn.easing, st.overlap)(local / st.overlap);
      applyTransition(node, st.scene.transitionIn, p, 'in', width, height);
    }
    // Outgoing: the next scene's transition affects this one.
    if (next && next.overlap > 0 && t >= next.start) {
      const p = resolveEasing(next.scene.transitionIn.easing, next.overlap)((t - next.start) / next.overlap);
      applyTransition(node, next.scene.transitionIn, p, 'out', width, height);
    }
    children.push(node);
  });
  const first = timeline[0]?.composition;
  return {
    width,
    height,
    background: first?.background ?? null,
    root: { kind: 'group', key: 'sequence', matrix: IDENTITY, opacity: 1, blend: 'normal', effects: [], children },
    time,
    warnings: [...state.warnings],
  };
}

function dirVector(direction: 'left' | 'right' | 'up' | 'down', w: number, h: number): Vec2 {
  // Direction the incoming scene travels towards.
  switch (direction) {
    case 'left':
      return [-w, 0];
    case 'right':
      return [w, 0];
    case 'up':
      return [0, -h];
    case 'down':
      return [0, h];
  }
}

function applyTransition(node: GroupNode, tr: Scene['transitionIn'], p: number, phase: 'in' | 'out', w: number, h: number): void {
  const [dx, dy] = dirVector(tr.direction, w, h);
  const wrap = (m: Matrix) => {
    node.matrix = multiply(m, node.matrix);
  };
  switch (tr.type) {
    case 'cut':
      return;
    case 'crossfade':
      if (phase === 'in') node.opacity *= p;
      return;
    case 'slide':
      if (phase === 'in') wrap(translate(-dx * (1 - p), -dy * (1 - p)));
      return;
    case 'push':
      if (phase === 'in') wrap(translate(-dx * (1 - p), -dy * (1 - p)));
      else wrap(translate(dx * p, dy * p));
      return;
    case 'wipe':
      if (phase === 'in') {
        // Reveal from the side opposite to the travel direction.
        const x0 = tr.direction === 'left' ? w * (1 - p) : 0;
        const y0 = tr.direction === 'up' ? h * (1 - p) : 0;
        const ww = tr.direction === 'left' || tr.direction === 'right' ? w * p : w;
        const hh = tr.direction === 'up' || tr.direction === 'down' ? h * p : h;
        node.clipPath = `M${x0} ${y0}H${x0 + ww}V${y0 + hh}H${x0}Z`;
      }
      return;
    case 'zoom': {
      const s = phase === 'in' ? 0.85 + 0.15 * p : 1 + 0.25 * p;
      wrap(multiply(translate(w / 2, h / 2), multiply(scale(s, s), translate(-w / 2, -h / 2))));
      node.opacity *= phase === 'in' ? p : 1 - p;
      return;
    }
    case 'blur': {
      const radius = phase === 'in' ? 24 * (1 - p) : 24 * p;
      if (radius > 0.05) node.effects = [...node.effects, { type: 'blur', radius }];
      node.opacity *= phase === 'in' ? p : 1 - p * 0.5;
      return;
    }
  }
}

/** Evaluate either the main sequence (target "sequence") or a single composition. */
export function evaluateTarget(ctx: EngineContext, target: string, time: number, options: { centerTime?: number } = {}): FrameTree {
  return target === 'sequence' ? evaluateSequence(ctx, time, options) : evaluateComposition(ctx, target, time, options);
}

export function targetInfo(project: Project, target: string): { width: number; height: number; fps: number; duration: number } {
  if (target === 'sequence') return sequenceInfo(project);
  const comp = project.compositions.find((c) => c.id === target);
  if (!comp) throw new Error(`Composition "${target}" not found`);
  return { width: comp.width, height: comp.height, fps: comp.fps, duration: comp.duration };
}

/** Evaluate one animatable property of a layer at a time (used by inspection tools and the studio). */
export function evaluateLayerProperty(layer: Layer, property: string, time: number): AnimValue | null {
  const d = getPropertyDescriptor(layer.type, property);
  if (!d) return null;
  const track = layer.tracks[property];
  const staticValue = (): AnimValue | null => {
    const parts = property.split('.');
    let cur: unknown = layer;
    for (const p of parts) {
      if (cur && typeof cur === 'object' && p in (cur as Record<string, unknown>)) cur = (cur as Record<string, unknown>)[p];
      else if (p === 'paint' && cur && typeof cur === 'object') cur = (cur as Record<string, unknown>).paint;
      else return null;
    }
    if (property === 'effects.blur.radius') {
      const blur = layer.effects.find((e) => e.type === 'blur');
      return blur && blur.type === 'blur' ? blur.radius : 0;
    }
    if (typeof cur === 'number' || typeof cur === 'string' || (Array.isArray(cur) && cur.length === 2)) return cur as AnimValue;
    return null;
  };
  if (property === 'shape.d' && layer.type === 'shape') return shapeD(layer, time);
  const base = staticValue() ?? (d.kind === 'vec2' ? ([0, 0] as Vec2) : d.kind === 'number' ? 0 : d.kind === 'color' ? '#000000' : 'M0 0');
  const v = evalTrack(track, base, d.kind, time);
  return d.kind === 'number' ? clampProp(layer, property, asNumber(v)) : v;
}
