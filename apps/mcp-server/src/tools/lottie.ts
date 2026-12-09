import fs from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MgmError } from '@motion-graphics-mcp/core';
import { exportLottie, gridPng, sampleFrames, SkottiePlayer, validateLottie, verifyLottie, type BakedProperty, type LottieValidation } from '@motion-graphics-mcp/lottie';
import { z } from 'zod';
import type { Session } from '../session.js';
import { defineTool, projectArg, READ_ONLY, targetArg, WRITES, type ToolSpec } from '../toolkit.js';

/** Lottie files larger than this are refused (a typical UI animation is well under 1 MB). */
const MAX_LOTTIE_BYTES = 50 * 1024 * 1024;

function readLottieFile(session: Session, input: string): { file: string; text: string; json: unknown } {
  const file = session.workspace.resolve(input);
  if (!fs.existsSync(file)) throw new MgmError('NOT_FOUND', `No file at ${input}`);
  const size = fs.statSync(file).size;
  if (size > MAX_LOTTIE_BYTES) throw new MgmError('INVALID_INPUT', `${input} is ${(size / 1048576).toFixed(1)} MB; the limit is ${MAX_LOTTIE_BYTES / 1048576} MB`);
  const text = fs.readFileSync(file, 'utf8');
  try {
    return { file, text, json: JSON.parse(text) };
  } catch (err) {
    throw new MgmError('INVALID_INPUT', `${input} is not JSON: ${(err as Error).message}`, { hint: 'Pass a Lottie .json file (dotLottie .lottie archives are not supported yet).' });
  }
}

/** Keep the validation payload short: counts plus the first issues. */
function validationSummary(v: LottieValidation, limit = 20) {
  return {
    spec: v.spec,
    valid: v.valid,
    errorCount: v.errors.length,
    warningCount: v.warnings.length,
    errors: v.errors.slice(0, limit),
    warnings: v.warnings.slice(0, limit),
    playerExtensions: v.extensions,
  };
}

/** Group per-frame samples by layer and reason; per-glyph text animator samples collapse into one entry. */
function sampledSummary(sampled: BakedProperty[]) {
  const out = new Map<string, { layerId: string | null; reason: string; properties: string[] }>();
  for (const s of sampled) {
    const property = /^glyph \d+ /.test(s.property) ? 'text animators (per glyph)' : s.property;
    const key = `${s.layerId}|${s.reason}`;
    const entry = out.get(key) ?? { layerId: s.layerId, reason: s.reason, properties: [] };
    if (!entry.properties.includes(property)) entry.properties.push(property);
    out.set(key, entry);
  }
  return [...out.values()];
}

export function registerLottieTools(server: McpServer, session: Session): void {
  const T = <S extends z.ZodRawShape>(spec: ToolSpec<S>) => defineTool(server, session, 'lottie', spec);

  T({
    name: 'export_lottie',
    title: 'Export Lottie',
    description:
      'Export one composition to Lottie JSON (bodymovin 5.12 / Lottie 1.0) for lottie-web, lottie-ios/android, lottie-react-native and Skottie. Exports shapes, paths and morphs, fills, strokes, gradients, trim paths, dashes, transforms and parenting, groups (with clip and opacity), track mattes (alpha/luma, inverted), blend modes, text as glyph outlines (text animators included), camera, motion paths, loops and modifiers. Easings become cubic-bezier keyframes within a measured tolerance; what has no Lottie equivalent (springs that need too many pieces, bounce, colour blending, loops) is sampled per frame. Images, video, particles, nested compositions, effects (blur, shadow, glow) and motion blur are not exported: the report lists every omission per layer. The file is checked against the official Lottie schema, and with verify (default) frames are rendered with Skottie and compared with the engine; the worst frame comes back as an image (reference | Lottie | difference).',
    input: {
      project: projectArg,
      target: targetArg.describe('Composition id, or "sequence" when the project has a single scene'),
      output: z.string().optional().describe('Output .json path inside the workspace (default <project>/exports/<target>-r<revision>.json)'),
      overwrite: z.boolean().optional().describe('Required to replace an existing file'),
      verify: z.boolean().default(true).describe('Render frames with Skottie and compare them with the engine'),
      verifyFrames: z.number().int().min(1).max(60).default(8).describe('Frames compared, spread evenly over the animation'),
      pretty: z.boolean().default(false).describe('Indent the JSON (larger file)'),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const { animation, report } = exportLottie(project, dir, { target: a.target });
      const validation = validateLottie(animation);
      const name = `${a.target === 'sequence' ? report.composition : a.target}-r${project.revision}.json`;
      const file = s.outputPath(a.output, path.join(dir, 'exports', name), a.overwrite);
      const text = JSON.stringify(animation, null, a.pretty ? 2 : undefined);
      fs.writeFileSync(file, text);
      const warnings: string[] = [];
      if (!validation.valid) warnings.push(`The file has ${validation.errors.length} schema error(s); some players may reject it.`);
      for (const o of report.omitted) warnings.push(`Not exported${o.layerId ? ` (${o.layerId})` : ''}: ${o.detail}`);
      for (const o of report.approximated) warnings.push(`Approximated${o.layerId ? ` (${o.layerId})` : ''}: ${o.detail}`);
      let verification: unknown = null;
      const images: Array<{ data: Buffer; mime: 'image/png' }> = [];
      if (a.verify) {
        const v = await verifyLottie({ project, projectDir: dir, animation, report, samples: a.verifyFrames });
        verification = { passed: v.passed, player: v.player, reference: v.reference, thresholds: v.thresholds, worst: v.worst, frames: v.frames, playerWarnings: v.playerWarnings };
        images.push({ data: v.worstImage, mime: 'image/png' });
        if (!v.passed) warnings.push(`Skottie and the engine disagree beyond the thresholds (worst frame ${v.worst.frame}: ${(v.worst.differentRatio * 100).toFixed(2)}% of pixels). The image shows reference | Lottie | difference.`);
      }
      const omittedLayers = report.omitted.filter((o) => o.scope === 'layer').length;
      return {
        summary: `Lottie ${report.width}x${report.height} @${report.fps}fps, ${report.frames} frames, ${(text.length / 1024).toFixed(1)} KB → ${file}${omittedLayers ? ` (${omittedLayers} layer(s) omitted)` : ''}`,
        data: {
          file,
          bytes: text.length,
          composition: report.composition,
          width: report.width,
          height: report.height,
          fps: report.fps,
          frames: report.frames,
          durationSeconds: report.durationSeconds,
          layers: report.layers,
          keyframes: report.keyframes,
          omitted: report.omitted,
          approximated: report.approximated,
          sampled: sampledSummary(report.sampled),
          validation: validationSummary(validation),
          verification,
        },
        warnings,
        images,
        projectDir: dir,
      };
    },
  });

  T({
    name: 'validate_lottie',
    title: 'Validate Lottie',
    description:
      'Check a Lottie JSON file against the official Lottie 1.0 JSON schema (lottie-specs) and load it in Skottie. Returns schema errors and warnings with JSON paths and spec links, the bodymovin extensions it relies on, and size, frame rate and duration. Works on any Lottie file in the workspace, not only exported ones.',
    input: {
      file: z.string().describe('Path to a Lottie .json file inside the workspace'),
    },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { file, text, json } = readLottieFile(s, a.file);
      const validation = validateLottie(json);
      let player: unknown;
      try {
        const p = await SkottiePlayer.open(text);
        player = { loads: true, ...p.info, warnings: p.warnings };
        p.dispose();
      } catch (err) {
        player = { loads: false, error: (err as Error).message };
      }
      const warnings = validation.valid ? [] : [`${validation.errors.length} schema error(s)`];
      return { summary: `${validation.valid ? 'Valid' : 'Invalid'} Lottie (${validation.errors.length} errors, ${validation.warnings.length} warnings): ${file}`, data: { file, bytes: text.length, validation: validationSummary(validation, 50), player }, warnings };
    },
  });

  T({
    name: 'preview_lottie',
    title: 'Preview Lottie',
    description:
      'Render frames of a Lottie JSON file with Skottie (Skia\'s Lottie player) and return them as one contact-sheet image, so you can see what a Lottie file actually shows. Transparent areas appear as a checkerboard. Works on any Lottie file in the workspace.',
    input: {
      file: z.string().describe('Path to a Lottie .json file inside the workspace'),
      frames: z.array(z.number().int().min(0)).max(16).optional().describe('Frame numbers to render (default: evenly spaced)'),
      count: z.number().int().min(1).max(16).default(6).describe('Number of evenly spaced frames when frames is not given'),
      thumbWidth: z.number().int().min(64).max(1280).default(360),
      columns: z.number().int().min(1).max(8).default(3),
    },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { file, text } = readLottieFile(s, a.file);
      const player = await SkottiePlayer.open(text);
      try {
        const { width, height, frames: total } = player.info;
        if (width < 1 || height < 1 || width * height > 8192 * 8192) throw new MgmError('INVALID_INPUT', `Unsupported Lottie size ${width}x${height}`);
        const frames = (a.frames ?? sampleFrames(total, a.count)).map((f) => Math.min(f, Math.max(0, total - 1)));
        const images = frames.map((f) => ({ rgba: player.renderFrame(f), width, height }));
        const sheet = gridPng(images, Math.min(a.thumbWidth, width), a.columns, true);
        return {
          summary: `${frames.length} frame(s) of ${file} (${width}x${height}, ${player.info.fps} fps, ${total} frames)`,
          data: { file, ...player.info, frames, sheet: { width: sheet.width, height: sheet.height }, playerWarnings: player.warnings },
          images: [{ data: sheet.png, mime: 'image/png' }],
        };
      } finally {
        player.dispose();
      }
    },
  });
}
