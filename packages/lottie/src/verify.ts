import type { Layer, Project } from '@motion-graphics-mcp/scene-schema';
import { SvgRasterRenderer } from '@motion-graphics-mcp/renderers';
import { compareRgba, decodePng } from '@motion-graphics-mcp/visual-qa';
import type { LottieExportReport } from './export.js';
import { MgmError } from '@motion-graphics-mcp/core';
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
 * and compare them. Frames count from the start of both (Lottie frames from its in point).
 */
export async function compareWithSkottie(input: { project: Project; projectDir: string; compositionId: string; animation: unknown; fps: number; frames: number[] }): Promise<SkottieComparison> {
  const player = await SkottiePlayer.open(input.animation as object);
  const renderer = new SvgRasterRenderer();
  const results: FrameComparison[] = [];
  let worst: { cmp: FrameComparison; ref: Buffer; lot: Buffer; diff: Buffer; width: number; height: number } | null = null;
  try {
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
