import { findLayer, type Layer, type Paint, type Project, type SlotProperty } from '@motion-graphics-mcp/scene-schema';
import { SvgRasterRenderer } from '@motion-graphics-mcp/renderers';
import { parseColor } from '@motion-graphics-mcp/timeline';
import { compareRgba, decodePng } from '@motion-graphics-mcp/visual-qa';
import type { ExportedSlot, LottieExportReport } from './export.js';
import { MgmError } from '@motion-graphics-mcp/core';
import { skottieFonts, type SkottieFont } from './fonts.js';
import { gridPng } from './sheet.js';
import { SkottiePlayer } from './skottie.js';
import type { LottieAnimation } from './types.js';

export interface FrameComparison {
  frame: number;
  /** Share of pixels that differ beyond anti-aliasing (pixelmatch, threshold 0.1). */
  differentRatio: number;
  /** Mean absolute channel difference, 0..255. */
  meanAbsoluteError: number;
  /** dB; Infinity when identical. */
  psnr: number;
}

/** Pass criteria for one frame. Measured on the bundled examples, see the lottie package tests. */
export const VERIFY_THRESHOLDS = {
  differentRatio: 0.005,
  meanAbsoluteError: 1.5,
} as const;

export interface LottieVerification {
  player: string;
  reference: string;
  frames: FrameComparison[];
  worst: FrameComparison;
  passed: boolean;
  thresholds: typeof VERIFY_THRESHOLDS;
  /** Messages Skottie printed while loading the file. */
  playerWarnings: string[];
  /** PNG: reference | Lottie | difference, for the worst frame. */
  worstImage: Buffer;
}

function stripLayers(layers: Layer[], omittedLayers: Set<string>, droppedMasks: Set<string>): Layer[] {
  return layers.map((l) => {
    const out = { ...l, effects: [] } as Layer;
    if (omittedLayers.has(l.id)) out.visible = false;
    if (droppedMasks.has(l.id)) out.mask = null;
    if (out.type === 'group') out.children = stripLayers(out.children, omittedLayers, droppedMasks);
    return out;
  });
}

/**
 * The project as the Lottie file shows it: layers and effects the export omitted are removed (hidden
 * layers still parent others, as in Lottie). Rendering this copy is the fair reference for the file;
 * the omissions themselves are reported separately.
 */
export function referenceProject(project: Project, report: LottieExportReport): Project {
  const omittedLayers = new Set(report.omitted.filter((o) => o.scope === 'layer' && o.layerId).map((o) => o.layerId!));
  const droppedMasks = new Set(report.omitted.filter((o) => o.scope === 'mask' && o.layerId).map((o) => o.layerId!));
  return {
    ...project,
    compositions: project.compositions.map((c) => (c.id === report.composition ? { ...c, layers: stripLayers(c.layers, omittedLayers, droppedMasks), motionBlur: { ...c.motionBlur, enabled: false } } : c)),
  };
}

/** Frames spread evenly over the animation, first and last included. */
export function sampleFrames(frames: number, count: number): number[] {
  const last = Math.max(0, frames - 1);
  if (count <= 1) return [Math.floor(last / 2)];
  const out = new Set<number>();
  for (let i = 0; i < count; i++) out.add(Math.round((i * last) / (count - 1)));
  return [...out];
}

export interface SkottieComparison {
  frames: FrameComparison[];
  worst: FrameComparison;
  passed: boolean;
  thresholds: typeof VERIFY_THRESHOLDS;
  /** Messages Skottie printed while loading the file. */
  playerWarnings: string[];
  /** PNG: engine | Skottie | difference, for the worst frame. */
  worstImage: Buffer;
}

/**
 * Render frames of a composition with the engine and the same frames of a Lottie file with Skottie,
 * and compare them. Frames count from the start of both (Lottie frames from its in point). Skottie gets
 * the built-in fonts and the project's font assets, or `fonts` when given (pass extra files through skottieFonts).
 */
export async function compareWithSkottie(input: { project: Project; projectDir: string; compositionId: string; animation: unknown; fps: number; frames: number[]; prepare?: (player: SkottiePlayer) => void; fonts?: SkottieFont[] }): Promise<SkottieComparison> {
  // Skottie gets the fonts the engine has: the built-in ones and the project's font assets.
  const player = await SkottiePlayer.open(input.animation as object, { fonts: input.fonts ?? skottieFonts({ project: input.project, projectDir: input.projectDir }) });
  const renderer = new SvgRasterRenderer();
  const results: FrameComparison[] = [];
  let worst: { cmp: FrameComparison; ref: Buffer; lot: Buffer; diff: Buffer; width: number; height: number } | null = null;
  try {
    input.prepare?.(player);
    for (const frame of input.frames) {
      const ref = await renderer.rasterAt({ project: input.project, projectDir: input.projectDir, target: input.compositionId, time: frame / input.fps, fps: input.fps, motionBlur: false });
      const lot = player.renderFrame(frame, ref.width, ref.height);
      const c = compareRgba(ref.rgba, lot, ref.width, ref.height);
      const cmp: FrameComparison = { frame, differentRatio: c.differentRatio, meanAbsoluteError: c.meanAbsoluteError, psnr: c.psnr };
      results.push(cmp);
      if (!worst || cmp.differentRatio > worst.cmp.differentRatio || (cmp.differentRatio === worst.cmp.differentRatio && cmp.meanAbsoluteError > worst.cmp.meanAbsoluteError)) {
        worst = { cmp, ref: ref.rgba, lot, diff: decodePng(c.diffPng).data, width: ref.width, height: ref.height };
      }
    }
  } finally {
    player.dispose();
  }
  if (!worst) throw new MgmError('INVALID_INPUT', 'No frames to compare');
  const w = worst;
  return {
    frames: results,
    worst: w.cmp,
    passed: results.every((r) => r.differentRatio <= VERIFY_THRESHOLDS.differentRatio && r.meanAbsoluteError <= VERIFY_THRESHOLDS.meanAbsoluteError),
    thresholds: VERIFY_THRESHOLDS,
    playerWarnings: player.warnings,
    worstImage: gridPng([w.ref, w.lot, w.diff].map((rgba) => ({ rgba, width: w.width, height: w.height })), 480, 3).png,
  };
}

/**
 * Render frames of the exported file with Skottie and compare them with the engine's own render of
 * the same composition (omitted features removed). Disagreement means the export is wrong.
 */
export async function verifyLottie(input: { project: Project; projectDir: string; animation: LottieAnimation; report: LottieExportReport; frames?: number[]; samples?: number }): Promise<LottieVerification> {
  const { animation, report } = input;
  const cmp = await compareWithSkottie({
    project: referenceProject(input.project, report),
    projectDir: input.projectDir,
    compositionId: report.composition,
    animation,
    fps: report.fps,
    frames: input.frames ?? sampleFrames(report.frames, input.samples ?? 8),
  });
  return {
    player: 'Skottie (canvaskit-wasm 0.42.0)',
    reference: 'svg-raster render of the same composition, without the omitted features',
    ...cmp,
  };
}

export interface SlotProbe {
  slot: string;
  /** The value set in Skottie (Lottie units) and, converted, on every target in a copy of the project. */
  probe: number | number[] | string;
  frame: number;
  /** False when Skottie found no slot of that id and type in the file. */
  found: boolean;
  passed: boolean;
  /** False when the probe value does not change the engine's frame (target invisible at that frame, or a symmetric shape): the probe then proves nothing. */
  changed: boolean;
  comparison: FrameComparison;
  /** PNG: reference | Lottie | difference. */
  image: Buffer;
}

const PROBE_COLORS: number[][] = [[1, 0, 1], [0, 1, 0], [1, 0, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1]];

/** A value clearly different from the default, so that a slot wired to the wrong property shows. */
export function slotProbeValue(kind: ExportedSlot['kind'], value: number | number[] | string): number | number[] | string {
  if (kind === 'text') {
    // Each word reversed: other glyph positions, but nearly the same word widths, so text in a box wraps the same way.
    const text = String(value);
    return text.trim() ? text.split('\n').map((line) => line.split(' ').map((w) => [...w].reverse().join('')).join(' ')).join('\n') : 'Probe';
  }
  const v = Array.isArray(value) ? value : [Number(value)];
  switch (kind) {
    case 'color': {
      const far = [...PROBE_COLORS].sort((a, b) => b.reduce((s, x, i) => s + Math.abs(x - v[i]!), 0) - a.reduce((s, x, i) => s + Math.abs(x - v[i]!), 0))[0]!;
      return [...far, 1];
    }
    case 'opacity':
      return v[0]! >= 50 ? v[0]! - 40 : v[0]! + 40;
    case 'strokeWidth':
      return v[0]! + 6;
    case 'rotation':
      return v[0]! + 45;
    case 'position':
      return [v[0]! + 24, v[1]! + 16];
    case 'scale':
      return v.map((x) => (x === 0 ? 50 : x * 0.7));
  }
  return value;
}

/** A copy of the file whose text slot holds `text` (every document of the slot). */
function withTextSlot(animation: unknown, id: string, text: string): unknown {
  const copy = structuredClone(animation) as { slots?: Record<string, { p?: { k?: Array<{ s?: { t?: string } }> } }> };
  for (const key of copy.slots?.[id]?.p?.k ?? []) if (key.s) key.s.t = text.replace(/\n/g, '\r');
  return copy;
}

/** Set a slot's probe value (Lottie units) on one target layer, in engine units. */
function applyProbe(layer: Layer, property: SlotProperty, kind: ExportedSlot['kind'], probe: number | number[] | string): void {
  if (kind === 'text') {
    if (layer.type === 'text') layer.text.content = String(probe);
    return;
  }
  const v = Array.isArray(probe) ? probe : [Number(probe)];
  switch (kind) {
    case 'color': {
      if (layer.type !== 'shape' && layer.type !== 'text') return;
      // The slot carries RGB; the paint's alpha stays (it is the fill's or stroke's opacity in Lottie).
      const rgba = (current: Paint | null | undefined) => `rgba(${Math.round(v[0]! * 255)}, ${Math.round(v[1]! * 255)}, ${Math.round(v[2]! * 255)}, ${typeof current === 'string' ? parseColor(current)[3] : 1})`;
      if (property === 'fill') layer.fill = rgba(layer.fill);
      else if (layer.stroke) layer.stroke.paint = rgba(layer.stroke.paint);
      return;
    }
    case 'opacity':
      layer.opacity = v[0]! / 100;
      return;
    case 'strokeWidth':
      if ((layer.type === 'shape' || layer.type === 'text') && layer.stroke) layer.stroke.width = v[0]!;
      return;
    case 'rotation':
      layer.transform.rotation = v[0]!;
      return;
    case 'position':
      layer.transform.position = [v[0]!, v[1]!];
      return;
    case 'scale':
      layer.transform.scale = [v[0]! / 100, v[1]! / 100];
  }
}

/**
 * Check that every slot reaches the right properties: set a probe value in Skottie (as an app would) and
 * on the slot's targets in a copy of the project, and compare one frame where the first target is visible.
 */
export async function verifySlots(input: { project: Project; projectDir: string; animation: LottieAnimation; report: LottieExportReport }): Promise<SlotProbe[]> {
  const { report } = input;
  return probeSlots({ project: referenceProject(input.project, report), projectDir: input.projectDir, compositionId: report.composition, animation: input.animation, fps: report.fps, frames: report.frames, slots: report.slots });
}

/** A slot to probe: its Lottie value type and default (Lottie units) and the SceneSpec properties it drives. */
export type ProbedSlot = Pick<ExportedSlot, 'id' | 'kind' | 'type' | 'default' | 'targets'>;

/**
 * For each slot, set a probe value in Skottie (as an app would) and on the slot's targets in a copy of
 * the project, then compare one frame where the first target shows. A pass means the file's slot drives
 * exactly the properties the project says it does. `project` is the reference the file should match.
 */
export async function probeSlots(input: { project: Project; projectDir: string; compositionId: string; animation: unknown; fps: number; frames: number; slots: ProbedSlot[]; fonts?: SkottieFont[] }): Promise<SlotProbe[]> {
  const fonts = input.fonts ?? skottieFonts({ project: input.project, projectDir: input.projectDir });
  const base = input.project;
  const comp = base.compositions.find((c) => c.id === input.compositionId)!;
  const renderer = new SvgRasterRenderer();
  const out: SlotProbe[] = [];
  for (const slot of input.slots) {
    const probe = slotProbeValue(slot.kind, slot.default);
    const copy = structuredClone(base);
    const copyComp = copy.compositions.find((c) => c.id === input.compositionId)!;
    for (const t of slot.targets) {
      const layer = findLayer(copyComp, t.layerId)?.layer;
      if (layer) applyProbe(layer, t.property, slot.kind, probe);
    }
    const first = findLayer(comp, slot.targets[0]!.layerId)?.layer;
    const from = first?.inPoint ?? 0;
    const to = first?.outPoint ?? input.frames / input.fps;
    const frame = Math.min(input.frames - 1, Math.max(0, Math.floor(((from + to) / 2) * input.fps)));
    let found = false;
    // Skottie (canvaskit 0.42) applies text slots given with the file but does not redraw after setTextSlot,
    // so a text probe goes into the slots table, as an app or a theme supplies it at load.
    const animation = slot.type === 'text' ? withTextSlot(input.animation, slot.id, String(probe)) : input.animation;
    const cmp = await compareWithSkottie({
      project: copy,
      projectDir: input.projectDir,
      compositionId: input.compositionId,
      animation,
      fps: input.fps,
      frames: [frame],
      fonts,
      prepare: (player) => {
        found = slot.type === 'text' ? player.slotIds().text.includes(slot.id) : player.setSlot(slot.type, slot.id, probe as number | number[]);
      },
    });
    const request = { projectDir: input.projectDir, target: input.compositionId, time: frame / input.fps, fps: input.fps, motionBlur: false };
    const before = await renderer.rasterAt({ project: base, ...request });
    const after = await renderer.rasterAt({ project: copy, ...request });
    const moved = compareRgba(before.rgba, after.rgba, before.width, before.height);
    out.push({ slot: slot.id, probe, frame, found, passed: found && cmp.passed, changed: moved.differentRatio > 0 || moved.meanAbsoluteError > 0, comparison: cmp.worst, image: cmp.worstImage });
  }
  return out;
}
