import { allLayers, type Composition, type Layer, type Project } from '@motion-graphics-mcp/scene-schema';

/** Features a SceneSpec can use. Renderers declare their support for each. */
export const FEATURES = [
  'shapes',
  'text',
  'images',
  'svg-images',
  'video-layers',
  'gradients',
  'strokes',
  'trim-paths',
  'shape-morphing',
  'motion-paths',
  'masks',
  'group-clipping',
  'blend-modes',
  'blur',
  'drop-shadow',
  'glow',
  'motion-blur',
  'particles',
  'nested-compositions',
  'camera-2d',
  'transitions',
  'sprite-sheets',
  'text-animators',
  'procedural-modifiers',
  'audio',
  'transparency',
] as const;
export type Feature = (typeof FEATURES)[number];

export type SupportLevel = 'full' | 'partial' | 'none';

export const OUTPUT_FORMATS = ['mp4', 'webm', 'mov', 'gif', 'png-sequence', 'png', 'svg'] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export interface FormatInfo {
  format: OutputFormat;
  container: string;
  videoCodec: string | null;
  alpha: boolean;
  audio: boolean;
  description: string;
}

export const FORMAT_INFO: Record<OutputFormat, FormatInfo> = {
  mp4: { format: 'mp4', container: 'mp4', videoCodec: 'h264 (libx264)', alpha: false, audio: true, description: 'Universal delivery format (H.264, yuv420p).' },
  webm: { format: 'webm', container: 'webm', videoCodec: 'vp9 (libvpx-vp9)', alpha: true, audio: true, description: 'Web video with alpha channel support (VP9 yuva420p).' },
  mov: { format: 'mov', container: 'mov', videoCodec: 'prores 4444 (prores_ks)', alpha: true, audio: true, description: 'Editing/mastering format with alpha (ProRes 4444).' },
  gif: { format: 'gif', container: 'gif', videoCodec: 'gif', alpha: false, audio: false, description: 'Animated GIF with generated palette (1-bit transparency is not used).' },
  'png-sequence': { format: 'png-sequence', container: 'directory', videoCodec: null, alpha: true, audio: false, description: 'Numbered PNG frames with alpha.' },
  png: { format: 'png', container: 'png', videoCodec: null, alpha: true, audio: false, description: 'Single still frame.' },
  svg: { format: 'svg', container: 'svg', videoCodec: null, alpha: true, audio: false, description: 'Single vector frame (SVG source as rendered).' },
};

export interface FeatureSupport {
  level: SupportLevel;
  notes?: string;
}

export interface RendererCapabilities {
  id: string;
  name: string;
  description: string;
  /** Dimension of the renderer's native output. */
  dimensions: '2d' | '3d';
  deterministic: boolean;
  features: Record<Feature, FeatureSupport>;
  formats: OutputFormat[];
  maxWidth: number;
  maxHeight: number;
  maxFps: number;
  /** External programs required at runtime. */
  requires: string[];
  license: string;
}

export interface DependencyStatus {
  name: string;
  found: boolean;
  version: string | null;
  path: string | null;
  hint?: string;
}

export interface RendererStatus {
  id: string;
  available: boolean;
  /** Formats usable right now given installed dependencies. */
  availableFormats: OutputFormat[];
  dependencies: DependencyStatus[];
  problems: string[];
}

export interface FeatureUsage {
  feature: Feature;
  /** Where the feature is used, e.g. "main/logo (mask)". */
  locations: string[];
}

/** Find every feature a target uses (sequence or a composition, including nested compositions). */
export function detectFeatures(project: Project, target: string): FeatureUsage[] {
  const usage = new Map<Feature, Set<string>>();
  const add = (f: Feature, where: string) => {
    if (!usage.has(f)) usage.set(f, new Set());
    usage.get(f)!.add(where);
  };
  const visitedComps = new Set<string>();
  const visitComp = (comp: Composition) => {
    if (visitedComps.has(comp.id)) return;
    visitedComps.add(comp.id);
    if (comp.background === null || (typeof comp.background === 'string' && isTranslucentColor(comp.background))) add('transparency', `${comp.id} (transparent background)`);
    else if (typeof comp.background === 'object') add('gradients', `${comp.id} (background)`);
    if (comp.motionBlur.enabled) add('motion-blur', comp.id);
    if (Object.keys(comp.camera.tracks).length || comp.camera.position || comp.camera.zoom !== 1 || comp.camera.rotation !== 0) add('camera-2d', comp.id);
    if (comp.audio.length) add('audio', comp.id);
    for (const layer of allLayers(comp)) visitLayer(comp, layer);
  };
  const visitLayer = (comp: Composition, layer: Layer) => {
    const where = `${comp.id}/${layer.id}`;
    switch (layer.type) {
      case 'shape':
        add('shapes', where);
        if (layer.shape.kind === 'path' && layer.tracks['shape.d']?.keyframes.length) add('shape-morphing', where);
        break;
      case 'text':
        add('text', where);
        if (layer.animators.length) add('text-animators', where);
        break;
      case 'image': {
        const asset = project.assets.find((a) => a.id === layer.assetId);
        add(asset?.kind === 'svg' ? 'svg-images' : 'images', where);
        if (layer.spriteSheet) add('sprite-sheets', where);
        break;
      }
      case 'video':
        add('video-layers', where);
        break;
      case 'composition': {
        add('nested-compositions', where);
        const child = project.compositions.find((c) => c.id === layer.compositionId);
        if (child) visitComp(child);
        break;
      }
      case 'particles':
        add('particles', where);
        break;
      case 'group':
        if (layer.clip) add('group-clipping', where);
        break;
    }
    if ('fill' in layer && layer.fill && typeof layer.fill === 'object') add('gradients', where);
    if ('stroke' in layer && layer.stroke) {
      add('strokes', where);
      if (layer.stroke.trimStart > 0 || layer.stroke.trimEnd < 1 || layer.tracks['stroke.trimStart'] || layer.tracks['stroke.trimEnd']) add('trim-paths', where);
    }
    if (layer.mask) add('masks', `${where} (${layer.mask.mode})`);
    if (layer.blendMode !== 'normal') add('blend-modes', `${where} (${layer.blendMode})`);
    if (layer.motionPath) add('motion-paths', where);
    for (const e of layer.effects) add(e.type === 'blur' ? 'blur' : e.type === 'dropShadow' ? 'drop-shadow' : 'glow', where);
    if (Object.values(layer.tracks).some((t) => t.modifiers.length)) add('procedural-modifiers', where);
  };
  if (target === 'sequence') {
    project.scenes.forEach((s, i) => {
      const comp = project.compositions.find((c) => c.id === s.compositionId);
      if (comp) visitComp(comp);
      if (i > 0 && s.transitionIn.type !== 'cut') add('transitions', `${s.id} (${s.transitionIn.type})`);
    });
  } else {
    const comp = project.compositions.find((c) => c.id === target);
    if (comp) visitComp(comp);
  }
  return [...usage].map(([feature, locs]) => ({ feature, locations: [...locs].sort() }));
}

/** True for "transparent", #rgba/#rrggbbaa and rgba()/hsla() colours whose alpha is below 1. */
function isTranslucentColor(c: string): boolean {
  const v = c.trim().toLowerCase();
  if (v === 'transparent') return true;
  if (/^#([0-9a-f]{4}|[0-9a-f]{8})$/.test(v)) return !/^#([0-9a-f]{3}f|[0-9a-f]{6}ff)$/.test(v);
  const m = /^(?:rgba|hsla)\([^)]*,\s*([\d.]+)(%?)\s*\)$/.exec(v);
  if (!m) return false;
  const a = Number(m[1]) / (m[2] ? 100 : 1);
  return a < 1;
}

export interface CompatibilityIssue {
  feature: Feature | 'format';
  severity: 'error' | 'warning';
  message: string;
  locations: string[];
  alternatives: string[];
}

export interface CompatibilityReport {
  renderer: string;
  format: OutputFormat;
  compatible: boolean;
  issues: CompatibilityIssue[];
  featuresUsed: FeatureUsage[];
}

const ALTERNATIVES: Partial<Record<Feature, string[]>> = {
  'video-layers': ['Convert the clip to a PNG sequence or sprite sheet and use an image layer with spriteSheet.'],
  'motion-blur': ['Simulate with a directional blur effect keyframed on fast moves.', 'Disable composition motion blur.'],
  transparency: ['Render to webm, mov or png-sequence to keep alpha.', 'Set a composition background colour.'],
  audio: ['Render to mp4, webm or mov to include audio.', 'Mux audio later with FFmpeg.'],
  masks: ['Use a group with clip (rectangular) instead of a layer mask.'],
  'blend-modes': ['Use opacity with a solid colour overlay instead of a blend mode.'],
};

/** Check a target against renderer capabilities and an output format. Unsupported features are errors, never silent downgrades. */
export function checkCompatibility(project: Project, target: string, caps: RendererCapabilities, format: OutputFormat): CompatibilityReport {
  const featuresUsed = detectFeatures(project, target);
  const issues: CompatibilityIssue[] = [];
  if (!caps.formats.includes(format)) {
    issues.push({ feature: 'format', severity: 'error', message: `Renderer "${caps.id}" cannot output ${format}`, locations: [], alternatives: [`Supported formats: ${caps.formats.join(', ')}`] });
  }
  const fmt = FORMAT_INFO[format];
  for (const u of featuresUsed) {
    const support = caps.features[u.feature];
    if (support.level === 'none') {
      issues.push({ feature: u.feature, severity: 'error', message: `"${u.feature}" is not supported by renderer "${caps.id}"${support.notes ? ` (${support.notes})` : ''}`, locations: u.locations, alternatives: ALTERNATIVES[u.feature] ?? [] });
    } else if (support.level === 'partial') {
      issues.push({ feature: u.feature, severity: 'warning', message: `"${u.feature}" is only partially supported by "${caps.id}": ${support.notes ?? 'see renderer docs'}`, locations: u.locations, alternatives: ALTERNATIVES[u.feature] ?? [] });
    }
    if (u.feature === 'transparency' && !fmt.alpha) {
      issues.push({ feature: 'transparency', severity: 'warning', message: `${format} has no alpha channel; transparent areas will be rendered black`, locations: u.locations, alternatives: ALTERNATIVES.transparency ?? [] });
    }
    if (u.feature === 'audio' && !fmt.audio) {
      issues.push({ feature: 'audio', severity: 'warning', message: `${format} cannot carry audio; audio clips will be omitted`, locations: u.locations, alternatives: ALTERNATIVES.audio ?? [] });
    }
  }
  return { renderer: caps.id, format, compatible: !issues.some((i) => i.severity === 'error'), issues, featuresUsed };
}

export interface RenderProgress {
  phase: 'preparing' | 'rendering' | 'encoding' | 'verifying' | 'done';
  framesDone: number;
  framesTotal: number;
  /** Seconds elapsed. */
  elapsed: number;
  /** Estimated seconds remaining (null until measurable). */
  eta: number | null;
}

export type RenderQuality = 'draft' | 'standard' | 'high';

export interface RenderFrameRequest {
  project: Project;
  projectDir: string;
  /** "sequence" or a composition id. */
  target: string;
  frame: number;
  /** Output scale factor (0.1 .. 4). */
  scale?: number;
  format?: 'png' | 'svg';
  /** Render with a transparent background regardless of composition background. */
  transparent?: boolean;
}

export interface RenderFrameResult {
  data: Buffer;
  mime: 'image/png' | 'image/svg+xml';
  width: number;
  height: number;
  frame: number;
  time: number;
  warnings: string[];
}

export interface RenderVideoRequest {
  project: Project;
  projectDir: string;
  target: string;
  format: OutputFormat;
  /** Absolute output path (file, or directory for png-sequence). */
  output: string;
  startFrame?: number;
  /** Inclusive end frame. */
  endFrame?: number;
  scale?: number;
  quality?: RenderQuality;
  includeAudio?: boolean;
  /** Parallel frame rasterisation. */
  concurrency?: number;
  timeoutMs?: number;
}

export interface RenderVideoResult {
  output: string;
  format: OutputFormat;
  width: number;
  height: number;
  fps: number;
  frames: number;
  duration: number;
  elapsedMs: number;
  warnings: string[];
  compatibility: CompatibilityReport;
}

/** Contract every rendering adapter implements. */
export interface Renderer {
  readonly id: string;
  capabilities(): RendererCapabilities;
  status(): Promise<RendererStatus>;
  renderFrame(request: RenderFrameRequest): Promise<RenderFrameResult>;
  renderVideo(request: RenderVideoRequest, onProgress?: (p: RenderProgress) => void, signal?: AbortSignal): Promise<RenderVideoResult>;
}
