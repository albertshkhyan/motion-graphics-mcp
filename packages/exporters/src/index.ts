import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { createEngineContext, evaluateTarget, sceneTimeline, targetInfo } from '@motion-graphics-mcp/animation-engine';
import { MgmError, PROJECT_FILE } from '@motion-graphics-mcp/core';
import { checkCompatibility, detectFeatures, FORMAT_INFO, type Feature, type OutputFormat, type RendererCapabilities } from '@motion-graphics-mcp/renderer-sdk';
import { clearFrameFiles, frameFileName, frameToSvg, listFrameFiles, SvgRasterRenderer } from '@motion-graphics-mcp/renderers';
import { allLayers, type Composition, type Layer, type Project } from '@motion-graphics-mcp/scene-schema';
import { exportEasing } from './easing-map.js';

export { exportEasing, type EasingExport } from './easing-map.js';

export const EXPORT_KINDS = ['bundle', 'timing-spec', 'svg-frames', 'sprite-sheet', 'png-sequence', 'attribution'] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

// ---------------------------------------------------------------------------
// timing spec
// ---------------------------------------------------------------------------

export interface TimingSpec {
  specVersion: '1.0';
  project: string;
  target: string;
  fps: number;
  durationMs: number;
  compositions: Array<{
    id: string;
    width: number;
    height: number;
    durationMs: number;
    /** Offset of this composition within the exported target (sequence), ms. */
    startMs: number;
    markers: Array<{ id: string; timeMs: number; label: string; kind: string }>;
    layers: Array<{
      id: string;
      name: string;
      type: string;
      parentId: string | null;
      inMs: number;
      outMs: number | null;
      tracks: Array<{
        property: string;
        loop: string;
        modifiers: unknown[];
        segments: Array<{ fromMs: number; toMs: number; durationMs: number; from: unknown; to: unknown; easing: ReturnType<typeof exportEasing> }>;
        keyframes: Array<{ timeMs: number; value: unknown }>;
      }>;
      textAnimators?: unknown[];
    }>;
  }>;
}

function layerTracks(layer: Layer): TimingSpec['compositions'][number]['layers'][number]['tracks'] {
  return Object.entries(layer.tracks).map(([property, track]) => {
    const ks = [...track.keyframes].sort((a, b) => a.time - b.time);
    return {
      property,
      loop: track.loop,
      modifiers: track.modifiers,
      keyframes: ks.map((k) => ({ timeMs: Math.round(k.time * 1000), value: k.value })),
      segments: ks.slice(0, -1).map((k, i) => {
        const next = ks[i + 1]!;
        const durationMs = Math.round((next.time - k.time) * 1000);
        return { fromMs: Math.round(k.time * 1000), toMs: Math.round(next.time * 1000), durationMs, from: k.value, to: next.value, easing: exportEasing(k.easing, durationMs) };
      }),
    };
  });
}

/** Platform-neutral timing specification: every animated property with exact times, values and easing equivalents. */
export function buildTimingSpec(project: Project, target: string): TimingSpec {
  const info = targetInfo(project, target);
  const comps: Array<{ comp: Composition; start: number }> =
    target === 'sequence' ? sceneTimeline(project).map((s) => ({ comp: s.composition, start: s.start })) : [{ comp: project.compositions.find((c) => c.id === target)!, start: 0 }];
  return {
    specVersion: '1.0',
    project: project.name,
    target,
    fps: info.fps,
    durationMs: Math.round(info.duration * 1000),
    compositions: comps.map(({ comp, start }) => ({
      id: comp.id,
      width: comp.width,
      height: comp.height,
      durationMs: Math.round(comp.duration * 1000),
      startMs: Math.round(start * 1000),
      markers: comp.markers.map((m) => ({ id: m.id, timeMs: Math.round(m.time * 1000), label: m.label, kind: m.kind })),
      layers: allLayers(comp).map((l) => ({
        id: l.id,
        name: l.name,
        type: l.type,
        parentId: l.parentId,
        inMs: Math.round(l.inPoint * 1000),
        outMs: l.outPoint === null ? null : Math.round(l.outPoint * 1000),
        tracks: layerTracks(l),
        ...(l.type === 'text' && l.animators.length ? { textAnimators: l.animators } : {}),
      })),
    })),
  };
}

// ---------------------------------------------------------------------------
// export compatibility (video + React Native targets)
// ---------------------------------------------------------------------------

export type Platform = 'lottie' | 'react-native-reanimated' | 'react-native-skia' | 'css';

type Level = 'full' | 'partial' | 'none';
const PLATFORM_MATRIX: Record<Platform, Partial<Record<Feature, { level: Level; note: string }>>> = {
  lottie: {
    shapes: { level: 'full', note: 'Shape layers.' },
    text: { level: 'partial', note: 'export_lottie writes glyph outlines, so no fonts are needed on device; animated font size or letter spacing is not exported.' },
    'text-animators': { level: 'partial', note: 'export_lottie samples them into per-glyph transforms (Lottie text animators are poorly supported by lottie-react-native).' },
    images: { level: 'full', note: 'Image assets (export_lottie does not write image layers yet).' },
    'svg-images': { level: 'partial', note: 'Convert SVG assets to shape layers.' },
    'video-layers': { level: 'none', note: 'Lottie has no video layers.' },
    gradients: { level: 'full', note: 'Gradient fills/strokes.' },
    strokes: { level: 'full', note: '' },
    'trim-paths': { level: 'full', note: 'Trim paths.' },
    'shape-morphing': { level: 'partial', note: 'Supported when vertex counts match; the engine normalises paths so this is exportable.' },
    'motion-paths': { level: 'full', note: 'Spatial bezier position.' },
    masks: { level: 'full', note: 'Masks and track mattes (performance cost on Android).' },
    'group-clipping': { level: 'full', note: 'Precomp / mask.' },
    'blend-modes': { level: 'partial', note: 'Limited support in lottie-react-native.' },
    blur: { level: 'partial', note: 'Gaussian blur effect not supported on all players.' },
    'drop-shadow': { level: 'partial', note: 'Drop shadow effect support varies.' },
    glow: { level: 'none', note: 'No glow effect in Lottie.' },
    'motion-blur': { level: 'none', note: 'Not supported by mobile players.' },
    particles: { level: 'none', note: 'No particle system; bake to video/sprite sheet.' },
    'nested-compositions': { level: 'full', note: 'Precomps (export_lottie does not write nested compositions yet).' },
    'camera-2d': { level: 'partial', note: 'export_lottie wraps the scene in a precomp that carries the camera transform.' },
    transitions: { level: 'partial', note: 'Bake into layer animation.' },
    'sprite-sheets': { level: 'partial', note: 'Image sequence layers increase file size.' },
    'procedural-modifiers': { level: 'partial', note: 'export_lottie samples them into keyframes.' },
    audio: { level: 'none', note: 'Lottie has no audio.' },
    transparency: { level: 'full', note: '' },
  },
  'react-native-reanimated': {
    shapes: { level: 'partial', note: 'Views with borderRadius for rect/ellipse; arbitrary paths need react-native-svg or Skia.' },
    text: { level: 'full', note: 'Text components (uses device fonts).' },
    'text-animators': { level: 'partial', note: 'Split text into per-character Animated.Text views.' },
    images: { level: 'full', note: 'Animated.Image.' },
    'svg-images': { level: 'partial', note: 'react-native-svg.' },
    'video-layers': { level: 'partial', note: 'react-native-video with your own sync.' },
    gradients: { level: 'partial', note: 'expo-linear-gradient / react-native-linear-gradient.' },
    strokes: { level: 'partial', note: 'Borders only; path strokes need SVG/Skia.' },
    'trim-paths': { level: 'partial', note: 'react-native-svg strokeDashoffset via useAnimatedProps.' },
    'shape-morphing': { level: 'partial', note: 'react-native-svg Path d via useAnimatedProps with an interpolator (or use Skia).' },
    'motion-paths': { level: 'partial', note: 'Sample the path into keyframes or compute in a worklet.' },
    masks: { level: 'partial', note: '@react-native-masked-view/masked-view.' },
    'group-clipping': { level: 'full', note: 'overflow: hidden.' },
    'blend-modes': { level: 'none', note: 'Not available for RN views (use Skia).' },
    blur: { level: 'partial', note: 'expo-blur for backdrops; layer blur needs Skia.' },
    'drop-shadow': { level: 'full', note: 'shadow*/elevation styles.' },
    glow: { level: 'partial', note: 'Approximate with colored shadow.' },
    'motion-blur': { level: 'none', note: 'Not available in real time.' },
    particles: { level: 'partial', note: 'Feasible for < ~50 views; prefer Skia.' },
    'nested-compositions': { level: 'full', note: 'Component composition.' },
    'camera-2d': { level: 'full', note: 'Transform a container view.' },
    transitions: { level: 'full', note: 'Layout animations / shared element transitions.' },
    'sprite-sheets': { level: 'full', note: 'Image with animated translate inside an overflow-hidden view.' },
    'procedural-modifiers': { level: 'full', note: 'withRepeat / worklet math.' },
    audio: { level: 'partial', note: 'expo-av; sync manually.' },
    transparency: { level: 'full', note: '' },
  },
  'react-native-skia': {
    shapes: { level: 'full', note: 'Path/Rect/RoundedRect/Circle.' },
    text: { level: 'full', note: 'Text/Glyphs with bundled fonts (useFont).' },
    'text-animators': { level: 'full', note: 'Glyphs component with per-glyph transforms.' },
    images: { level: 'full', note: 'Image.' },
    'svg-images': { level: 'full', note: 'ImageSVG.' },
    'video-layers': { level: 'partial', note: 'useVideo (Skia >= 1.0).' },
    gradients: { level: 'full', note: 'LinearGradient/RadialGradient shaders.' },
    strokes: { level: 'full', note: 'style="stroke".' },
    'trim-paths': { level: 'full', note: 'Path start/end props.' },
    'shape-morphing': { level: 'full', note: 'usePathInterpolation (requires matching verb counts, which the engine guarantees after normalisation).' },
    'motion-paths': { level: 'full', note: 'Path contour measure in a worklet.' },
    masks: { level: 'full', note: 'Mask component (alpha/luminance).' },
    'group-clipping': { level: 'full', note: 'Group clip.' },
    'blend-modes': { level: 'full', note: 'blendMode prop.' },
    blur: { level: 'full', note: 'BlurMask / Blur image filter.' },
    'drop-shadow': { level: 'full', note: 'Shadow image filter.' },
    glow: { level: 'full', note: 'Shadow/Blur with color.' },
    'motion-blur': { level: 'none', note: 'Not practical in real time.' },
    particles: { level: 'full', note: 'Atlas / Points with shared values (keep counts modest).' },
    'nested-compositions': { level: 'full', note: 'Group.' },
    'camera-2d': { level: 'full', note: 'Group transform.' },
    transitions: { level: 'full', note: '' },
    'sprite-sheets': { level: 'full', note: 'Atlas or Image with rect clip.' },
    'procedural-modifiers': { level: 'full', note: 'Worklets.' },
    audio: { level: 'none', note: 'Use expo-av separately.' },
    transparency: { level: 'full', note: '' },
  },
  css: {
    shapes: { level: 'partial', note: 'SVG or border-radius boxes.' },
    text: { level: 'full', note: '' },
    'text-animators': { level: 'partial', note: 'Wrap characters in spans with animation-delay.' },
    images: { level: 'full', note: '' },
    'svg-images': { level: 'full', note: '' },
    'video-layers': { level: 'full', note: '<video>.' },
    gradients: { level: 'full', note: '' },
    strokes: { level: 'full', note: 'SVG.' },
    'trim-paths': { level: 'full', note: 'stroke-dashoffset.' },
    'shape-morphing': { level: 'partial', note: 'CSS d: path() animation (Chromium) or SMIL.' },
    'motion-paths': { level: 'full', note: 'offset-path.' },
    masks: { level: 'full', note: 'mask-image / clip-path.' },
    'group-clipping': { level: 'full', note: '' },
    'blend-modes': { level: 'full', note: 'mix-blend-mode.' },
    blur: { level: 'full', note: 'filter: blur().' },
    'drop-shadow': { level: 'full', note: 'filter: drop-shadow().' },
    glow: { level: 'partial', note: 'drop-shadow with spread.' },
    'motion-blur': { level: 'none', note: '' },
    particles: { level: 'partial', note: 'Canvas/JS required for many particles.' },
    'nested-compositions': { level: 'full', note: '' },
    'camera-2d': { level: 'full', note: 'Transform a wrapper.' },
    transitions: { level: 'full', note: '' },
    'sprite-sheets': { level: 'full', note: 'steps() background-position.' },
    'procedural-modifiers': { level: 'partial', note: 'Bake noise to keyframes.' },
    audio: { level: 'partial', note: '<audio> with JS sync.' },
    transparency: { level: 'full', note: '' },
  },
};

/** Exporters that exist today for each platform (code generation is phase 4). */
const PLATFORM_EXPORTER: Record<Platform, { available: boolean; via: string }> = {
  lottie: { available: true, via: 'export_lottie: one composition to Lottie JSON, checked against the Lottie schema and compared frame by frame with Skottie. Images, video, particles, nested compositions, effects and motion blur are not exported yet (reported per layer).' },
  'react-native-reanimated': { available: false, via: 'Code generation is planned for phase 4. The timing-spec export already provides Reanimated withTiming/withSpring calls per segment.' },
  'react-native-skia': { available: false, via: 'Code generation is planned for phase 4. Use timing-spec + exported SVG path data.' },
  css: { available: false, via: 'CSS keyframe generation is planned for phase 4. timing-spec includes CSS timing functions.' },
};

export interface ExportCompatibilityReport {
  target: string;
  featuresUsed: Array<{ feature: Feature; locations: string[] }>;
  video: Array<{ format: OutputFormat; compatible: boolean; issues: Array<{ severity: string; message: string; alternatives: string[] }>; alpha: boolean; audio: boolean }>;
  platforms: Array<{
    platform: Platform;
    overall: Level;
    exporterAvailable: boolean;
    exporterNote: string;
    features: Array<{ feature: Feature; level: Level; note: string; locations: string[] }>;
    blockers: string[];
  }>;
  recommendations: string[];
}

/** Honest feature-by-feature compatibility for every export target, including interactive React Native. */
export function exportCompatibility(project: Project, target: string, caps: RendererCapabilities): ExportCompatibilityReport {
  const featuresUsed = detectFeatures(project, target);
  const video = (['mp4', 'webm', 'mov', 'gif', 'png-sequence'] as OutputFormat[]).map((format) => {
    const r = checkCompatibility(project, target, caps, format);
    return { format, compatible: r.compatible, issues: r.issues.map((i) => ({ severity: i.severity, message: i.message, alternatives: i.alternatives })), alpha: FORMAT_INFO[format].alpha, audio: FORMAT_INFO[format].audio };
  });
  const platforms = (Object.keys(PLATFORM_MATRIX) as Platform[]).map((platform) => {
    const features = featuresUsed.map((u) => {
      const entry = PLATFORM_MATRIX[platform][u.feature] ?? { level: 'none' as Level, note: 'Unknown support' };
      return { feature: u.feature, level: entry.level, note: entry.note, locations: u.locations };
    });
    const overall: Level = features.some((f) => f.level === 'none') ? 'none' : features.some((f) => f.level === 'partial') ? 'partial' : 'full';
    return {
      platform,
      overall,
      exporterAvailable: PLATFORM_EXPORTER[platform].available,
      exporterNote: PLATFORM_EXPORTER[platform].via,
      features,
      blockers: features.filter((f) => f.level === 'none').map((f) => `${f.feature}: ${f.note}`),
    };
  });
  const recommendations: string[] = [];
  const used = new Set(featuresUsed.map((f) => f.feature));
  if (used.has('particles')) recommendations.push('Particles cannot be expressed in Lottie; for mobile, implement them with React Native Skia or ship a transparent webm/sprite sheet.');
  if (used.has('motion-blur')) recommendations.push('Motion blur is render-only; interactive targets should drop it.');
  if (used.has('shape-morphing')) recommendations.push('For React Native, morphs are best done with Skia usePathInterpolation; export path data from the timing spec.');
  if (!used.has('particles') && !used.has('video-layers') && !used.has('glow') && !used.has('motion-blur')) recommendations.push('This scene uses only vector features available in Lottie and Skia; it is a good candidate for an interactive implementation.');
  recommendations.push('Cinematic sequences (multiple scenes, camera moves, heavy effects) are usually better shipped as video; reserve interactive code for UI micro-interactions driven by gestures/state.');
  return { target, featuresUsed, video, platforms, recommendations };
}

// ---------------------------------------------------------------------------
// file exports
// ---------------------------------------------------------------------------

export interface ExportOptions {
  kind: ExportKind;
  target: string;
  /** Absolute output directory (created). */
  outputDir: string;
  startFrame?: number;
  endFrame?: number;
  /** Export every n-th frame (svg-frames, sprite-sheet). */
  step?: number;
  scale?: number;
  columns?: number;
  transparent?: boolean;
}

export interface ExportResult {
  kind: ExportKind;
  files: string[];
  details: Record<string, unknown>;
}

function frameRange(project: Project, o: ExportOptions): number[] {
  const info = targetInfo(project, o.target);
  const total = Math.max(1, Math.round(info.duration * info.fps));
  const start = Math.max(0, o.startFrame ?? 0);
  const end = Math.min(total - 1, o.endFrame ?? total - 1);
  const step = Math.max(1, o.step ?? 1);
  const out: number[] = [];
  for (let f = start; f <= end; f += step) out.push(f);
  if (out.length > 2000) throw new MgmError('INVALID_INPUT', `Export would produce ${out.length} frames`, { hint: 'Use step or a smaller frame range (max 2000 frames).' });
  return out;
}

export async function exportProject(project: Project, projectDir: string, o: ExportOptions, attribution: (p: Project) => string): Promise<ExportResult> {
  fs.mkdirSync(o.outputDir, { recursive: true });
  switch (o.kind) {
    case 'bundle': {
      const files: string[] = [];
      const write = (rel: string, data: string | Buffer) => {
        const abs = path.join(o.outputDir, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, data);
        files.push(abs);
      };
      write(PROJECT_FILE, JSON.stringify(project, null, 2) + '\n');
      for (const a of project.assets) {
        const src = path.join(projectDir, a.path);
        if (fs.existsSync(src)) write(a.path, fs.readFileSync(src));
      }
      write('ATTRIBUTION.md', attribution(project));
      return { kind: 'bundle', files, details: { assets: project.assets.length } };
    }
    case 'timing-spec': {
      const spec = buildTimingSpec(project, o.target);
      const file = path.join(o.outputDir, `${o.target}.timing.json`);
      fs.writeFileSync(file, JSON.stringify(spec, null, 2) + '\n');
      return { kind: 'timing-spec', files: [file], details: { layers: spec.compositions.reduce((n, c) => n + c.layers.length, 0) } };
    }
    case 'attribution': {
      const file = path.join(o.outputDir, 'ATTRIBUTION.md');
      fs.writeFileSync(file, attribution(project));
      return { kind: 'attribution', files: [file], details: {} };
    }
    case 'svg-frames': {
      const ctx = createEngineContext(project, projectDir);
      const info = targetInfo(project, o.target);
      const files: string[] = [];
      const frames = frameRange(project, o);
      // Replace an earlier export in the same folder: remove its frame files only.
      clearFrameFiles(o.outputDir, 'svg');
      for (const f of frames) {
        const tree = evaluateTarget(ctx, o.target, f / info.fps);
        const file = path.join(o.outputDir, frameFileName(f, 'svg'));
        fs.writeFileSync(file, frameToSvg(tree, { scale: o.scale ?? 1, transparent: o.transparent ?? false }));
        files.push(file);
      }
      return { kind: 'svg-frames', files, details: { frames: files.length, note: 'Video layers are omitted from SVG frames.' } };
    }
    case 'png-sequence': {
      const renderer = new SvgRasterRenderer();
      const r = await renderer.renderVideo({ project, projectDir, target: o.target, format: 'png-sequence', output: o.outputDir, scale: o.scale ?? 1, ...(o.startFrame !== undefined ? { startFrame: o.startFrame } : {}), ...(o.endFrame !== undefined ? { endFrame: o.endFrame } : {}) });
      // The renderer replaces earlier frame files in outputDir, so this lists exactly this export's frames.
      return { kind: 'png-sequence', files: listFrameFiles(o.outputDir, 'png'), details: { frames: r.frames, width: r.width, height: r.height } };
    }
    case 'sprite-sheet': {
      const renderer = new SvgRasterRenderer();
      const info = targetInfo(project, o.target);
      const frames = frameRange(project, o);
      const scale = o.scale ?? 0.5;
      const cw = Math.round(info.width * scale);
      const ch = Math.round(info.height * scale);
      const columns = Math.max(1, Math.min(o.columns ?? Math.ceil(Math.sqrt(frames.length)), frames.length));
      const rows = Math.ceil(frames.length / columns);
      if (cw * columns > 16384 || ch * rows > 16384) throw new MgmError('INVALID_INPUT', `Sprite sheet would be ${cw * columns}x${ch * rows}px`, { hint: 'Reduce scale, use step, or a smaller frame range (max 16384px per side).' });
      const cells: string[] = [];
      const atlas: Array<{ frame: number; x: number; y: number; w: number; h: number }> = [];
      for (const [i, f] of frames.entries()) {
        const r = await renderer.renderFrame({ project, projectDir, target: o.target, frame: f, scale, ...(o.transparent ? { transparent: true } : {}) });
        const x = (i % columns) * cw;
        const y = Math.floor(i / columns) * ch;
        cells.push(`<image href="data:image/png;base64,${r.data.toString('base64')}" x="${x}" y="${y}" width="${cw}" height="${ch}"/>`);
        atlas.push({ frame: f, x, y, w: cw, h: ch });
      }
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cw * columns}" height="${ch * rows}">${cells.join('')}</svg>`;
      const png = new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
      const file = path.join(o.outputDir, `${o.target}.sprite.png`);
      const json = path.join(o.outputDir, `${o.target}.sprite.json`);
      fs.writeFileSync(file, png);
      const sheetFps = info.fps / Math.max(1, o.step ?? 1);
      fs.writeFileSync(json, JSON.stringify({ image: path.basename(file), cellWidth: cw, cellHeight: ch, columns, rows, frameCount: frames.length, fps: sheetFps, frames: atlas, spriteSheetLayer: { columns, rows, frameCount: frames.length, fps: sheetFps, loop: true } }, null, 2) + '\n');
      return { kind: 'sprite-sheet', files: [file, json], details: { columns, rows, frameCount: frames.length, cellWidth: cw, cellHeight: ch } };
    }
  }
}
