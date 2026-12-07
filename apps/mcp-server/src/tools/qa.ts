import fs from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { getComposition, MgmError, readRevision } from '@motion-graphics-mcp/core';
import { targetInfo } from '@motion-graphics-mcp/animation-engine';
import { detectAssetProblems } from '@motion-graphics-mcp/asset-manager';
import { audioLevels, extractVideoFrame, summarizeVideo } from '@motion-graphics-mcp/ffmpeg';
import { critique } from '@motion-graphics-mcp/motion-design';
import { findAudioInputs, getRenderer } from '@motion-graphics-mcp/renderers';
import { analyzeMotion, buildQaReport, compareImages, contactSheet, detectClipping, inspectLayer, qaReportMarkdown, readPngFile, validateTimeline } from '@motion-graphics-mcp/visual-qa';
import type { Project } from '@motion-graphics-mcp/scene-schema';
import { z } from 'zod';
import type { Session } from '../session.js';
import { compositionArg, defineTool, projectArg, targetArg, type ToolSpec } from '../toolkit.js';
import { verifyRender } from './render.js';

async function renderPng(project: Project, dir: string, target: string, frame: number, scale = 1, transparent?: boolean): Promise<{ data: Buffer; width: number; height: number; time: number; warnings: string[] }> {
  const info = targetInfo(project, target);
  const total = Math.max(1, Math.round(info.duration * info.fps));
  if (frame >= total) throw new MgmError('INVALID_INPUT', `Frame ${frame} is past the end (${total} frames, ${info.duration}s @ ${info.fps}fps)`);
  const r = await getRenderer().renderFrame({ project, projectDir: dir, target, frame, scale, format: 'png', ...(transparent !== undefined ? { transparent } : {}) });
  return { data: r.data, width: r.width, height: r.height, time: r.time, warnings: r.warnings };
}

function frameOf(project: Project, target: string, a: { frame?: number | undefined; time?: number | undefined }): number {
  const info = targetInfo(project, target);
  if (a.frame !== undefined) return a.frame;
  if (a.time !== undefined) return Math.min(Math.round(a.time * info.fps), Math.max(0, Math.round(info.duration * info.fps) - 1));
  throw new MgmError('INVALID_INPUT', 'Pass frame or time');
}

export function registerQaTools(server: McpServer, session: Session): void {
  const T = <S extends z.ZodRawShape>(spec: ToolSpec<S>) => defineTool(server, session, 'qa', spec);
  const frameSel = { frame: z.number().int().min(0).optional(), time: z.number().min(0).optional().describe('Seconds; used when frame is omitted') };

  T({
    name: 'render_frame',
    title: 'Render frame',
    description: 'Render one frame from the SceneSpec as PNG (returned as an image) or SVG source. Optionally save it to a file.',
    input: { project: projectArg, target: targetArg, ...frameSel, scale: z.number().positive().max(4).default(1), format: z.enum(['png', 'svg']).default('png'), transparent: z.boolean().optional(), output: z.string().optional(), overwrite: z.boolean().optional() },
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const frame = frameOf(project, a.target, a);
      const r = await getRenderer().renderFrame({ project, projectDir: dir, target: a.target, frame, scale: a.scale, format: a.format, ...(a.transparent !== undefined ? { transparent: a.transparent } : {}) });
      let file: string | null = null;
      if (a.output) {
        file = s.outputPath(a.output, '', a.overwrite);
        fs.writeFileSync(file, r.data);
      }
      return {
        data: { frame, time: r.time, width: r.width, height: r.height, mime: r.mime, file, ...(r.mime === 'image/svg+xml' && !file ? { svg: r.data.toString('utf8') } : {}) },
        warnings: r.warnings,
        ...(r.mime === 'image/png' ? { images: [{ data: r.data, mime: 'image/png' as const }] } : {}),
        projectDir: dir,
      };
    },
  });

  T({
    name: 'capture_frame',
    title: 'Capture frame from render',
    description: 'Decode a frame from a RENDERED video file with FFmpeg (checks the actual output, not the spec). Returns the PNG image; optionally saves it.',
    input: { file: z.string().describe('Rendered video path inside the workspace'), time: z.number().min(0), width: z.number().int().min(16).max(4096).optional(), output: z.string().optional(), overwrite: z.boolean().optional() },
    annotations: { readOnlyHint: true },
    handler: async (a, s) => {
      const file = s.workspace.resolve(a.file);
      if (!fs.existsSync(file)) throw new MgmError('NOT_FOUND', `File ${a.file} not found`);
      const info = await summarizeVideo(file);
      if (!info.width || !info.height) throw new MgmError('INVALID_INPUT', `${a.file} has no video stream`);
      if (info.duration !== null && a.time > info.duration) throw new MgmError('INVALID_INPUT', `time ${a.time}s is past the end (${info.duration.toFixed(3)}s)`);
      const w = a.width ?? info.width;
      const h = Math.round((info.height * w) / info.width / 2) * 2;
      const png = await extractVideoFrame(file, a.time, w, h);
      let saved: string | null = null;
      if (a.output) {
        saved = s.outputPath(a.output, '', a.overwrite);
        fs.writeFileSync(saved, png);
      }
      return { data: { file, time: a.time, width: w, height: h, saved, video: info }, images: [{ data: png, mime: 'image/png' }] };
    },
  });

  T({
    name: 'compare_frames',
    title: 'Compare frames',
    description:
      'Pixel-compare two images: two PNG files (a.file/b.file), two frames of the project (a.frame/b.frame), or the same frame across two revisions (a.revision/b.revision). Returns changed-pixel ratio, mean absolute error, PSNR and a diff image.',
    input: {
      project: projectArg,
      target: targetArg,
      a: z.object({ file: z.string().optional(), frame: z.number().int().min(0).optional(), time: z.number().min(0).optional(), revision: z.number().int().min(1).optional() }),
      b: z.object({ file: z.string().optional(), frame: z.number().int().min(0).optional(), time: z.number().min(0).optional(), revision: z.number().int().min(1).optional() }),
      threshold: z.number().min(0).max(1).default(0.1).describe('Per-pixel colour distance threshold (pixelmatch)'),
      scale: z.number().positive().max(2).default(0.5),
    },
    annotations: { readOnlyHint: true },
    handler: async (args, s) => {
      const load = async (side: typeof args.a, other: typeof args.a): Promise<Buffer> => {
        if (side.file) {
          const f = s.workspace.resolve(side.file);
          return readPngFile(f);
        }
        const { dir, project: current } = s.load(args.project);
        const project = side.revision ? readRevision(dir, side.revision) : current;
        const frame = frameOf(project, args.target, side.frame !== undefined || side.time !== undefined ? side : other);
        return (await renderPng(project, dir, args.target, frame, args.scale)).data;
      };
      const [pa, pb] = await Promise.all([load(args.a, args.b), load(args.b, args.a)]);
      const cmp = compareImages(pa, pb, args.threshold);
      const { diffPng, ...stats } = cmp;
      return { data: { ...stats, psnr: Number.isFinite(stats.psnr) ? stats.psnr : 'identical' }, images: [{ data: diffPng, mime: 'image/png' }] };
    },
  });

  T({
    name: 'inspect_animation',
    title: 'Inspect animation',
    description: 'Show every keyframe, easing, loop, modifier and sampled values of a layer\'s animated properties at chosen times (default: 11 evenly spaced samples).',
    input: { project: projectArg, compositionId: compositionArg, layerId: z.string(), times: z.array(z.number().min(0)).max(200).optional() },
    annotations: { readOnlyHint: true },
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const comp = getComposition(project, a.compositionId);
      return { data: inspectLayer(project, comp.id, a.layerId, a.times), projectDir: dir };
    },
  });

  T({
    name: 'detect_clipping',
    title: 'Detect clipping',
    description: 'Find layers cut off by the frame edge, visible layers fully off-screen, and text outside the title-safe area (by evaluating world bounds every frame). Optionally checks audio peaks of a rendered file for clipping (> -0.1 dBFS).',
    input: { project: projectArg, target: targetArg, safeArea: z.number().min(0).max(0.3).default(0.05), persistFrames: z.number().int().min(0).default(3), renderedFile: z.string().optional().describe('Also check audio levels of this rendered file') },
    annotations: { readOnlyHint: true },
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const findings = detectClipping(project, dir, a.target, { safeArea: a.safeArea, persistFrames: a.persistFrames });
      let audio: unknown = null;
      const warnings: string[] = [];
      if (a.renderedFile) {
        const f = s.workspace.resolve(a.renderedFile);
        const levels = await audioLevels(f);
        audio = levels;
        if (levels.maxVolumeDb !== null && levels.maxVolumeDb > -0.1) warnings.push(`Audio peaks at ${levels.maxVolumeDb} dBFS: likely clipping; lower clip volume`);
      } else if (findAudioInputs(project, dir, a.target, 0, targetInfo(project, a.target).duration).length) warnings.push('Audio is present; pass renderedFile to check audio peak levels in the rendered output');
      return { data: { findings, audio }, warnings, projectDir: dir };
    },
  });

  T({
    name: 'detect_missing_assets',
    title: 'Detect asset problems',
    description: 'Check assets: missing files, hash mismatch (modified outside the tool), corrupted files, unknown licenses, unreferenced assets, and layers referencing unknown assets.',
    input: { project: projectArg, deep: z.boolean().default(true).describe('Re-hash files and re-read metadata') },
    annotations: { readOnlyHint: true },
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const problems = await detectAssetProblems(dir, project, { deep: a.deep });
      return { data: { ok: !problems.some((p) => p.severity === 'error'), problems }, projectDir: dir };
    },
  });

  T({
    name: 'validate_timeline',
    title: 'Validate timeline',
    description: 'Static validation: schema, duplicate ids, broken parent/mask/asset/composition references, cycles, keyframes outside the composition, value types, empty tracks, scene/transition timing.',
    input: { project: projectArg },
    annotations: { readOnlyHint: true },
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const issues = validateTimeline(project);
      return { data: { ok: !issues.some((i) => i.severity === 'error'), issues }, projectDir: dir };
    },
  });

  T({
    name: 'analyze_motion',
    title: 'Analyze motion',
    description: 'Measure motion: movement segments per layer (distance, peak speed, abruptness of start/stop, speed variation, overshoot), opacity pops, simultaneous starts, idle spans and time to first motion.',
    input: { project: projectArg, target: targetArg, layerIds: z.array(z.string()).optional() },
    annotations: { readOnlyHint: true },
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      return { data: analyzeMotion(project, dir, a.target, a.layerIds ? { layerIds: a.layerIds } : {}), projectDir: dir };
    },
  });

  T({
    name: 'critique_animation',
    title: 'Critique animation',
    description: 'Motion-design critique grounded in measurements: easing, anticipation, follow-through, staging, timing, readability (text on screen long enough, contrast), flashing (WCAG 2.3.1), reduced-motion support. Each recommendation names the principle and, when possible, a concrete tool call that applies the fix.',
    input: { project: projectArg, target: targetArg },
    annotations: { readOnlyHint: true },
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const analysis = analyzeMotion(project, dir, a.target);
      const clipping = detectClipping(project, dir, a.target);
      const recs = critique(project, analysis, clipping);
      return { data: { recommendations: recs, measured: { layers: analysis.layers.length, simultaneousStarts: analysis.simultaneousStarts, timeToFirstMotion: analysis.timeToFirstMotion } }, summary: `${recs.length} recommendations`, projectDir: dir };
    },
  });

  T({
    name: 'generate_qa_report',
    title: 'Generate QA report',
    description: 'Run all QA checks (timeline, assets, clipping, motion analysis, critique), render a contact sheet, optionally verify a rendered file with ffprobe, and write a scored Markdown + JSON report to reports/.',
    input: { project: projectArg, target: targetArg, renderedFile: z.string().optional().describe('Verify this rendered video too') },
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const timeline = validateTimeline(project);
      const assets = await detectAssetProblems(dir, project, { deep: true });
      const clipping = detectClipping(project, dir, a.target);
      const motion = analyzeMotion(project, dir, a.target);
      const recommendations = critique(project, motion, clipping);
      const sheet = await contactSheet(project, dir, { target: a.target, count: 12, columns: 4, thumbWidth: 320 });
      const base = path.join(dir, 'reports', `qa-${a.target}-r${project.revision}`);
      fs.mkdirSync(path.dirname(base), { recursive: true });
      fs.writeFileSync(`${base}.png`, sheet.png);
      let renderVerification: unknown = null;
      if (a.renderedFile) {
        const f = s.workspace.resolve(a.renderedFile);
        const probe = await summarizeVideo(f);
        const info = targetInfo(project, a.target);
        renderVerification = probe;
        if (probe.width && probe.height) {
          renderVerification = await verifyRender({
            output: f,
            format: (path.extname(f).slice(1) as 'mp4') || 'mp4',
            width: probe.width,
            height: probe.height,
            fps: info.fps,
            frames: Math.round((probe.duration ?? info.duration) * info.fps),
            duration: probe.duration ?? info.duration,
            elapsedMs: 0,
            warnings: [],
            compatibility: { renderer: 'svg-raster', format: 'mp4', compatible: true, issues: [], featuresUsed: [] },
          });
        }
      }
      // Reports are shareable files: store the render path relative to the project, not the machine.
      const rel = (f: string) => path.relative(dir, f).split(path.sep).join('/');
      if (renderVerification && typeof renderVerification === 'object' && 'file' in renderVerification) (renderVerification as { file: string }).file = rel((renderVerification as { file: string }).file);
      const probe = (renderVerification as { probe?: { file: string } | null } | null)?.probe;
      if (probe) probe.file = rel(probe.file);
      const report = buildQaReport({ project: project.name, target: a.target, timeline, assets, clipping, motion, recommendations, contactSheet: path.basename(`${base}.png`), renderVerification });
      fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
      fs.writeFileSync(`${base}.md`, qaReportMarkdown(report));
      return {
        data: { score: report.score, summary: report.summary, markdown: `${base}.md`, json: `${base}.json`, contactSheet: `${base}.png`, topRecommendations: recommendations.slice(0, 8) },
        images: [{ data: sheet.png, mime: 'image/png' }],
        summary: `QA score ${report.score}/100 (${report.summary.errors} errors, ${report.summary.warnings} warnings)`,
        projectDir: dir,
      };
    },
  });
}
