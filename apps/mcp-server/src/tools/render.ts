import fs from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MgmError } from '@motion-graphics-mcp/core';
import { targetInfo } from '@motion-graphics-mcp/animation-engine';
import { countFrames, summarizeVideo, type VideoSummary } from '@motion-graphics-mcp/ffmpeg';
import { getRenderer, listFrameFiles } from '@motion-graphics-mcp/renderers';
import { FORMAT_INFO, OUTPUT_FORMATS, type OutputFormat, type RenderProgress, type RenderVideoResult } from '@motion-graphics-mcp/renderer-sdk';
import { contactSheet } from '@motion-graphics-mcp/visual-qa';
import { EXPORT_KINDS, exportProject } from '@motion-graphics-mcp/exporters';
import { attributionReport } from '@motion-graphics-mcp/asset-manager';
import type { Project } from '@motion-graphics-mcp/scene-schema';
import { z } from 'zod';
import type { Session } from '../session.js';
import { defineTool, projectArg, READ_ONLY, REMOVES, targetArg, WRITES, type ToolSpec } from '../toolkit.js';

export interface Verification {
  ok: boolean;
  problems: string[];
  probe: VideoSummary | null;
  decodedFrames: number | null;
  expected: { width: number; height: number; fps: number; frames: number };
  files?: number;
}

/** Verify a finished render with ffprobe (dimensions, fps, decoded frame count) or by counting PNGs. */
export async function verifyRender(result: RenderVideoResult): Promise<Verification> {
  const expected = { width: result.width, height: result.height, fps: result.fps, frames: result.frames };
  const problems: string[] = [];
  if (result.format === 'png-sequence') {
    const files = listFrameFiles(result.output, 'png').length;
    if (files !== result.frames) problems.push(`Expected ${result.frames} frame PNGs, found ${files}`);
    return { ok: problems.length === 0, problems, probe: null, decodedFrames: files, expected, files };
  }
  const probe = await summarizeVideo(result.output);
  const decodedFrames = await countFrames(result.output);
  if (probe.width !== result.width || probe.height !== result.height) problems.push(`Size ${probe.width}x${probe.height} ≠ expected ${result.width}x${result.height}`);
  if (result.format !== 'gif' && probe.fps !== null && Math.abs(probe.fps - result.fps) > 0.01) problems.push(`fps ${probe.fps} ≠ expected ${result.fps}`);
  if (decodedFrames !== result.frames) problems.push(`Decoded ${decodedFrames} frames, expected ${result.frames}`);
  if (FORMAT_INFO[result.format].alpha && result.compatibility.featuresUsed.some((f) => f.feature === 'transparency') && !probe.hasAlpha) problems.push('Output has no alpha channel although the composition is transparent');
  return { ok: problems.length === 0, problems, probe, decodedFrames, expected };
}

function defaultOutput(dir: string, project: Project, target: string, format: OutputFormat): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const base = `${target === 'sequence' ? project.id : target}-r${project.revision}-${stamp}`;
  return path.join(dir, 'renders', format === 'png-sequence' ? base : `${base}.${format}`);
}

export function registerRenderTools(server: McpServer, session: Session): void {
  const T = <S extends z.ZodRawShape>(spec: ToolSpec<S>) => defineTool(server, session, 'render', spec);

  const renderVideoInput = {
    project: projectArg,
    target: targetArg,
    format: z.enum(OUTPUT_FORMATS.filter((f) => f !== 'png' && f !== 'svg') as [OutputFormat, ...OutputFormat[]]).default('mp4'),
    output: z.string().optional().describe('Output path inside the workspace (default: <project>/renders/<name>-r<revision>-<time>.<ext>)'),
    overwrite: z.boolean().optional().describe('Required to replace an existing output file'),
    startFrame: z.number().int().min(0).optional(),
    endFrame: z.number().int().min(0).optional().describe('Inclusive'),
    scale: z.number().positive().max(4).optional().describe('Output scale, e.g. 0.5 for a half-size draft'),
    quality: z.enum(['draft', 'standard', 'high']).default('standard'),
    includeAudio: z.boolean().default(true),
    renderer: z.string().default('svg-raster'),
    wait: z.boolean().default(true).describe('Wait for completion (default). false returns a jobId immediately: poll get_render_progress.'),
    preview: z.boolean().default(true).describe('Attach a contact sheet of the rendered range'),
  };

  async function startRender(a: z.output<z.ZodObject<typeof renderVideoInput>>, s: Session) {
    const { dir, project } = s.load(a.project);
    const renderer = getRenderer(a.renderer);
    const status = await renderer.status();
    if (!status.availableFormats.includes(a.format)) {
      throw new MgmError('DEPENDENCY_MISSING', `Format ${a.format} is not available: ${status.problems.join('; ') || 'renderer cannot produce it'}`, { hint: `Available now: ${status.availableFormats.join(', ')}. Run check_dependencies.` });
    }
    const info = targetInfo(project, a.target);
    // For png-sequence an existing output folder is not removed: the renderer replaces its frame files only.
    const output = s.outputPath(a.output, defaultOutput(dir, project, a.target, a.format), a.overwrite);
    const label = `${a.format} ${a.target} (${info.width}x${info.height}@${info.fps})`;
    const job = s.jobs.start(label, dir, async (signal, onProgress: (p: RenderProgress) => void) => {
      const result = await renderer.renderVideo(
        {
          project,
          projectDir: dir,
          target: a.target,
          format: a.format,
          output,
          quality: a.quality,
          includeAudio: a.includeAudio,
          timeoutMs: s.options.renderTimeoutMs,
          ...(a.startFrame !== undefined ? { startFrame: a.startFrame } : {}),
          ...(a.endFrame !== undefined ? { endFrame: a.endFrame } : {}),
          ...(a.scale !== undefined ? { scale: a.scale } : {}),
        },
        onProgress,
        signal,
      );
      onProgress({ phase: 'verifying', framesDone: result.frames, framesTotal: result.frames, elapsed: result.elapsedMs / 1000, eta: 0 });
      const verification = await verifyRender(result);
      let previewFile: string | null = null;
      if (a.preview) {
        const start = a.startFrame ?? 0;
        const end = Math.min(a.endFrame ?? result.frames + start - 1, start + result.frames - 1);
        const n = Math.min(12, result.frames);
        const frames = Array.from({ length: n }, (_, i) => Math.round(start + (i * (end - start)) / Math.max(1, n - 1)));
        const sheet = await contactSheet(project, dir, { target: a.target, frames, columns: 4, thumbWidth: 320 });
        previewFile = (a.format === 'png-sequence' ? output : output.replace(/\.[^.]+$/, '')) + '.contact.png';
        fs.writeFileSync(previewFile, sheet.png);
      }
      return { ...result, revision: project.revision, verification, preview: previewFile };
    });
    return { job, dir, output };
  }

  T({
    name: 'render_video',
    title: 'Render video',
    description:
      'Render the sequence or a composition to mp4 (H.264), webm (VP9, alpha), mov (ProRes 4444, alpha), gif or a png-sequence. Unsupported features fail with alternatives (never silently downgraded). Every render is verified with ffprobe (size, fps, decoded frame count) and returns a contact-sheet preview.',
    input: renderVideoInput,
    annotations: WRITES,
    handler: async (a, s) => {
      const { job, dir, output } = await startRender(a, s);
      if (!a.wait) return { data: { jobId: job.id, status: job.status, output }, summary: `Render job ${job.id} started`, projectDir: dir };
      const done = await s.jobs.wait(job.id);
      if (!done || done.status !== 'completed') {
        const e = done?.error;
        throw new MgmError((e?.code as never) ?? 'RENDER_FAILED', e?.message ?? `Render ${done?.status ?? 'lost'}`, e?.hint ? { hint: e.hint } : {});
      }
      const r = done.result as RenderVideoResult & { verification: Verification; preview: string | null };
      const images = r.preview ? [{ data: fs.readFileSync(r.preview), mime: 'image/png' as const }] : [];
      const warnings = [...r.warnings, ...r.verification.problems.map((p) => `verification: ${p}`)];
      return {
        data: { jobId: job.id, ...r, compatibility: { compatible: r.compatibility.compatible, issues: r.compatibility.issues } },
        warnings,
        images,
        summary: `Rendered ${r.frames} frames to ${r.output} in ${(r.elapsedMs / 1000).toFixed(1)}s — verification ${r.verification.ok ? 'passed' : 'FAILED'}`,
        projectDir: dir,
      };
    },
  });

  T({
    name: 'render_frame_range',
    title: 'Render frame range',
    description: 'Render a range of frames as a PNG sequence (default) or short video clip. Same verification as render_video.',
    input: { ...renderVideoInput, format: z.enum(['png-sequence', 'mp4', 'webm', 'gif', 'mov']).default('png-sequence'), startFrame: z.number().int().min(0), endFrame: z.number().int().min(0) },
    annotations: WRITES,
    handler: async (a, s) => {
      if (a.endFrame < a.startFrame) throw new MgmError('INVALID_INPUT', 'endFrame must be ≥ startFrame');
      const { job, dir } = await startRender(a, s);
      if (!a.wait) return { data: { jobId: job.id, status: job.status }, projectDir: dir };
      const done = await s.jobs.wait(job.id);
      if (!done || done.status !== 'completed') throw new MgmError('RENDER_FAILED', done?.error?.message ?? 'Render failed', done?.error?.hint ? { hint: done.error.hint } : {});
      const r = done.result as RenderVideoResult & { verification: Verification; preview: string | null };
      return { data: { jobId: job.id, ...r, compatibility: undefined }, warnings: [...r.warnings, ...r.verification.problems], ...(r.preview ? { images: [{ data: fs.readFileSync(r.preview), mime: 'image/png' as const }] } : {}), projectDir: dir };
    },
  });

  T({
    name: 'get_render_progress',
    title: 'Render progress',
    description: 'Status, progress (frames done, ETA) and result of a render job. Omit jobId to list all jobs of this server session.',
    input: { jobId: z.string().optional() },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      if (!a.jobId) return { data: s.jobs.list() };
      const job = s.jobs.get(a.jobId);
      if (!job) throw new MgmError('NOT_FOUND', `Render job "${a.jobId}" not found`, { hint: 'Jobs live in the server process, which keeps the 100 most recent finished ones; call get_render_progress without jobId to list them.' });
      return { data: job, projectDir: job.projectDir };
    },
  });

  T({
    name: 'cancel_render',
    title: 'Cancel render',
    description: 'Cancel a queued or running render job. Partial output files are removed.',
    input: { jobId: z.string() },
    annotations: REMOVES,
    handler: async (a, s) => {
      const job = s.jobs.cancel(a.jobId);
      if (!job) throw new MgmError('NOT_FOUND', `Render job "${a.jobId}" not found`);
      const final = job.status === 'running' ? await s.jobs.wait(a.jobId) : job;
      return { data: final, projectDir: job.projectDir };
    },
  });

  T({
    name: 'preview_scene',
    title: 'Preview scene',
    description: 'Fast visual preview without encoding video: a labelled contact sheet of evenly spaced frames (default 8) returned as an image and saved under renders/previews/.',
    input: { project: projectArg, target: targetArg, count: z.number().int().min(1).max(48).default(8), columns: z.number().int().min(1).max(12).default(4), thumbWidth: z.number().int().min(64).max(1024).default(360) },
    annotations: WRITES,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const sheet = await contactSheet(project, dir, { target: a.target, count: a.count, columns: a.columns, thumbWidth: a.thumbWidth });
      const file = path.join(dir, 'renders', 'previews', `${a.target}-r${project.revision}.png`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, sheet.png);
      return { data: { file, frames: sheet.frames, width: sheet.width, height: sheet.height }, warnings: sheet.warnings, images: [{ data: sheet.png, mime: 'image/png' }], projectDir: dir };
    },
  });

  T({
    name: 'generate_contact_sheet',
    title: 'Generate contact sheet',
    description: 'Render chosen frames (explicit list or evenly spaced count) into one labelled PNG grid at a given path.',
    input: {
      project: projectArg,
      target: targetArg,
      frames: z.array(z.number().int().min(0)).max(64).optional(),
      count: z.number().int().min(1).max(64).default(12),
      columns: z.number().int().min(1).max(12).default(4),
      thumbWidth: z.number().int().min(64).max(1024).default(320),
      output: z.string().optional(),
      overwrite: z.boolean().optional(),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const sheet = await contactSheet(project, dir, { target: a.target, count: a.count, columns: a.columns, thumbWidth: a.thumbWidth, ...(a.frames ? { frames: a.frames } : {}) });
      const file = s.outputPath(a.output, path.join(dir, 'reports', `contact-${a.target}-r${project.revision}.png`), a.overwrite ?? !a.output);
      fs.writeFileSync(file, sheet.png);
      return { data: { file, frames: sheet.frames, width: sheet.width, height: sheet.height }, warnings: sheet.warnings, images: [{ data: sheet.png, mime: 'image/png' }], projectDir: dir };
    },
  });

  T({
    name: 'export_project',
    title: 'Export project',
    description: `Export project data: ${EXPORT_KINDS.join(', ')}. bundle = portable folder (SceneSpec + assets + attribution); timing-spec = JSON of every keyframe with CSS/Reanimated easing equivalents and measured error; svg-frames / png-sequence = per-frame files; sprite-sheet = PNG grid + JSON atlas; attribution = license/credits markdown.`,
    input: {
      project: projectArg,
      kind: z.enum(EXPORT_KINDS),
      target: targetArg,
      output: z.string().optional().describe('Output directory (default <project>/exports/<kind>-r<revision>)'),
      overwrite: z.boolean().optional(),
      startFrame: z.number().int().min(0).optional(),
      endFrame: z.number().int().min(0).optional(),
      step: z.number().int().min(1).optional(),
      scale: z.number().positive().max(4).optional(),
      columns: z.number().int().min(1).max(64).optional(),
      transparent: z.boolean().optional(),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const outputDir = s.outputPath(a.output, path.join(dir, 'exports', `${a.kind}-${a.target}-r${project.revision}`), a.overwrite);
      const { project: _p, output: _o, overwrite: _w, ...opts } = a;
      const result = await exportProject(project, dir, { ...opts, outputDir } as never, attributionReport);
      return { data: { ...result, outputDir, files: result.files.length > 40 ? [...result.files.slice(0, 40), `… ${result.files.length - 40} more`] : result.files }, projectDir: dir };
    },
  });
}
