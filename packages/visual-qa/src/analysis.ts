import {
  computeLayerBounds,
  createEngineContext,
  evaluateLayerProperty,
  evaluateTarget,
  targetInfo,
  type EngineContext,
} from '@motion-graphics-mcp/animation-engine';
import { allLayers, findLayer, type Easing, type Project } from '@motion-graphics-mcp/scene-schema';

export interface LayerSample {
  frame: number;
  time: number;
  /** Bounding-box centre in output pixels. */
  center: [number, number];
  width: number;
  height: number;
  opacity: number;
}

/** Sample world-space layer bounds for every frame (bounded by maxSamples). */
export function sampleLayers(ctx: EngineContext, target: string, options: { maxSamples?: number; layerIds?: string[] } = {}): { fps: number; step: number; width: number; height: number; samples: Map<string, LayerSample[]> } {
  const info = targetInfo(ctx.project, target);
  const total = Math.max(1, Math.round(info.duration * info.fps));
  const step = Math.max(1, Math.ceil(total / (options.maxSamples ?? 900)));
  const samples = new Map<string, LayerSample[]>();
  for (let f = 0; f < total; f += step) {
    const time = f / info.fps;
    const tree = evaluateTarget(ctx, target, time);
    for (const b of computeLayerBounds(tree)) {
      if (options.layerIds && !options.layerIds.includes(b.layerId)) continue;
      const list = samples.get(b.layerId) ?? [];
      list.push({ frame: f, time, center: [(b.bbox.minX + b.bbox.maxX) / 2, (b.bbox.minY + b.bbox.maxY) / 2], width: b.bbox.maxX - b.bbox.minX, height: b.bbox.maxY - b.bbox.minY, opacity: b.opacity });
      samples.set(b.layerId, list);
    }
  }
  return { fps: info.fps, step, width: info.width, height: info.height, samples };
}

export interface MovementSegment {
  start: number;
  end: number;
  duration: number;
  distance: number;
  peakSpeed: number;
  /** Speed at the first/last moving sample relative to peak (0 = eased, 1 = abrupt). */
  startAbruptness: number;
  endAbruptness: number;
  /** Coefficient of variation of speed; ~0 means constant (linear) speed. */
  speedVariation: number;
  overshoot: boolean;
}

export interface LayerMotion {
  layerId: string;
  visibleFrom: number | null;
  visibleTo: number | null;
  totalDistance: number;
  peakSpeed: number;
  /** Peak speed in screen-diagonals per second. */
  peakSpeedRelative: number;
  peakScaleRate: number;
  movements: MovementSegment[];
  opacityFlips: number;
  maxOpacityFlipsPerSecond: number;
  offscreenRatio: number;
  easingsUsed: string[];
}

export interface MotionAnalysis {
  target: string;
  fps: number;
  duration: number;
  width: number;
  height: number;
  sampleStep: number;
  layers: LayerMotion[];
  /** Times at which 3+ layers start moving within one frame of each other. */
  simultaneousStarts: Array<{ time: number; layerIds: string[] }>;
  /** Spans with no visible motion longer than 1 s. */
  idleSpans: Array<{ start: number; end: number }>;
  timeToFirstMotion: number | null;
}

function easingName(e: Easing | undefined): string {
  if (e === undefined) return 'easeInOutCubic(default)';
  if (typeof e === 'string') return e;
  return e.type;
}

/** Quantitative motion analysis of rendered geometry (what the viewer actually sees). */
export function analyzeMotion(project: Project, projectDir: string, target: string, options: { layerIds?: string[] } = {}): MotionAnalysis {
  const ctx = createEngineContext(project, projectDir);
  const info = targetInfo(project, target);
  const { fps, step, width, height, samples } = sampleLayers(ctx, target, options);
  const diag = Math.hypot(width, height);
  const dt = step / fps;
  const layers: LayerMotion[] = [];
  const allLayerDefs = project.compositions.flatMap((c) => allLayers(c).map((l) => ({ comp: c, layer: l })));

  for (const [layerId, list] of samples) {
    const speeds: number[] = [0];
    const scaleRates: number[] = [0];
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1]!;
      const b = list[i]!;
      const contiguous = b.frame - a.frame === step;
      speeds.push(contiguous ? Math.hypot(b.center[0] - a.center[0], b.center[1] - a.center[1]) / dt : 0);
      const sa = Math.max(1, Math.hypot(a.width, a.height));
      const sb = Math.max(1, Math.hypot(b.width, b.height));
      scaleRates.push(contiguous ? Math.abs(Math.log(sb / sa)) / dt : 0);
    }
    const moveEps = Math.max(2, diag * 0.002); // px/s threshold for "moving"
    const movements: MovementSegment[] = [];
    let i = 1;
    while (i < list.length) {
      if (speeds[i]! <= moveEps) {
        i++;
        continue;
      }
      const s = i;
      while (i < list.length && speeds[i]! > moveEps) i++;
      const e = i - 1;
      const segSpeeds = speeds.slice(s, e + 1);
      const peak = Math.max(...segSpeeds);
      const mean = segSpeeds.reduce((x, y) => x + y, 0) / segSpeeds.length;
      const sd = Math.sqrt(segSpeeds.reduce((x, y) => x + (y - mean) ** 2, 0) / segSpeeds.length);
      const endPos = list[e]!.center;
      let minDist = Infinity;
      let overshoot = false;
      for (let k = s; k <= e; k++) {
        const d = Math.hypot(list[k]!.center[0] - endPos[0], list[k]!.center[1] - endPos[1]);
        if (d < minDist - 0.5) minDist = d;
        else if (minDist < 1 && d > 3) overshoot = true;
      }
      // Overshoot also shows as approaching the end position closer than at the end (passing through it).
      const startPos = list[s - 1]!.center;
      const total = Math.hypot(endPos[0] - startPos[0], endPos[1] - startPos[1]);
      for (let k = s; k <= e && !overshoot; k++) {
        const fromStart = Math.hypot(list[k]!.center[0] - startPos[0], list[k]!.center[1] - startPos[1]);
        if (total > 4 && fromStart > total + 2) overshoot = true;
      }
      movements.push({
        start: list[s - 1]!.time,
        end: list[e]!.time,
        duration: list[e]!.time - list[s - 1]!.time,
        distance: segSpeeds.reduce((x, y) => x + y * dt, 0),
        peakSpeed: peak,
        startAbruptness: peak > 0 ? segSpeeds[0]! / peak : 0,
        endAbruptness: peak > 0 ? segSpeeds[segSpeeds.length - 1]! / peak : 0,
        speedVariation: mean > 0 ? sd / mean : 0,
        overshoot,
      });
    }
    // Opacity flips: large opacity reversals.
    let flips = 0;
    const flipTimes: number[] = [];
    let lastDir = 0;
    let anchor = list[0]?.opacity ?? 0;
    for (const sample of list) {
      const delta = sample.opacity - anchor;
      if (Math.abs(delta) >= 0.5) {
        const dir = Math.sign(delta);
        if (lastDir !== 0 && dir !== lastDir) {
          flips++;
          flipTimes.push(sample.time);
        }
        lastDir = dir;
        anchor = sample.opacity;
      }
    }
    let maxPerSecond = 0;
    for (const t of flipTimes) maxPerSecond = Math.max(maxPerSecond, flipTimes.filter((x) => x >= t && x < t + 1).length);
    const offscreen = list.filter((s) => s.center[0] + s.width / 2 < 0 || s.center[0] - s.width / 2 > width || s.center[1] + s.height / 2 < 0 || s.center[1] - s.height / 2 > height).length;
    const def = allLayerDefs.find((d) => d.layer.id === layerId);
    const easings = def ? [...new Set(Object.values(def.layer.tracks).flatMap((t) => t.keyframes.slice(0, -1).map((k) => easingName(k.easing))))] : [];
    const peak = Math.max(0, ...speeds);
    layers.push({
      layerId,
      visibleFrom: list[0]?.time ?? null,
      visibleTo: list[list.length - 1]?.time ?? null,
      totalDistance: speeds.reduce((x, y) => x + y * dt, 0),
      peakSpeed: peak,
      peakSpeedRelative: peak / diag,
      peakScaleRate: Math.max(0, ...scaleRates),
      movements,
      opacityFlips: flips,
      maxOpacityFlipsPerSecond: maxPerSecond,
      offscreenRatio: list.length ? offscreen / list.length : 0,
      easingsUsed: easings,
    });
  }

  const starts = layers.flatMap((l) => (l.movements[0] ? [{ layerId: l.layerId, t: l.movements[0].start }] : [])).sort((a, b) => a.t - b.t);
  const simultaneousStarts: MotionAnalysis['simultaneousStarts'] = [];
  for (let i = 0; i < starts.length; ) {
    const group = starts.filter((s) => Math.abs(s.t - starts[i]!.t) <= 1 / fps + 1e-6);
    if (group.length >= 3) simultaneousStarts.push({ time: starts[i]!.t, layerIds: group.map((g) => g.layerId) });
    i += Math.max(1, group.length);
  }
  const busy = layers.flatMap((l) => l.movements.map((m) => [m.start, m.end] as [number, number])).sort((a, b) => a[0] - b[0]);
  const idleSpans: MotionAnalysis['idleSpans'] = [];
  let cursor = 0;
  for (const [s, e] of busy) {
    if (s - cursor > 1) idleSpans.push({ start: cursor, end: s });
    cursor = Math.max(cursor, e);
  }
  if (info.duration - cursor > 1) idleSpans.push({ start: cursor, end: info.duration });
  return {
    target,
    fps,
    duration: info.duration,
    width,
    height,
    sampleStep: step,
    layers: layers.sort((a, b) => b.peakSpeed - a.peakSpeed),
    simultaneousStarts,
    idleSpans,
    timeToFirstMotion: busy[0]?.[0] ?? null,
  };
}

export interface PropertyInspection {
  property: string;
  keyframes: Array<{ id: string | null; time: number; value: unknown; easing: string }>;
  loop: string;
  modifiers: unknown[];
  samples: Array<{ time: number; value: unknown }>;
}

/** Keyframes plus sampled values of every animated property of a layer. */
export function inspectLayer(project: Project, compositionId: string, layerId: string, sampleTimes?: number[]): { layerId: string; type: string; inPoint: number; outPoint: number | null; parentId: string | null; properties: PropertyInspection[] } {
  const comp = project.compositions.find((c) => c.id === compositionId);
  if (!comp) throw new Error(`Composition "${compositionId}" not found`);
  const hit = findLayer(comp, layerId);
  if (!hit) throw new Error(`Layer "${layerId}" not found in ${compositionId}`);
  const layer = hit.layer;
  const times = sampleTimes ?? Array.from({ length: 11 }, (_, i) => Math.round(((comp.duration * i) / 10) * 1000) / 1000);
  const properties: PropertyInspection[] = Object.entries(layer.tracks).map(([property, track]) => ({
    property,
    keyframes: track.keyframes.map((k) => ({ id: k.id ?? null, time: k.time, value: k.value, easing: easingName(k.easing) })),
    loop: track.loop,
    modifiers: track.modifiers,
    samples: times.map((t) => {
      const v = evaluateLayerProperty(layer, property, t);
      return { time: t, value: typeof v === 'string' && v.length > 120 ? `${v.slice(0, 117)}...` : Array.isArray(v) ? v.map((x) => Math.round(x * 100) / 100) : typeof v === 'number' ? Math.round(v * 1000) / 1000 : v };
    }),
  }));
  return { layerId, type: layer.type, inPoint: layer.inPoint, outPoint: layer.outPoint, parentId: layer.parentId, properties };
}
