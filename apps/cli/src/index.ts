#!/usr/bin/env node
/**
 * mgm: command-line companion to the MCP server. Same engine, same project format: useful for CI,
 * scripted renders and checking an installation (mgm doctor).
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ALLOWED_BINARIES, addLayer, ensureProjectDirs, findBinary, installHint, isProjectDir, loadProject, MgmError, newProject, saveProject, toMgmError } from '@motion-graphics-mcp/core';
import { sceneSpecJsonSchema } from '@motion-graphics-mcp/scene-schema';
import { getRenderer } from '@motion-graphics-mcp/renderers';
import { OUTPUT_FORMATS, type OutputFormat } from '@motion-graphics-mcp/renderer-sdk';
import { countFrames, summarizeVideo } from '@motion-graphics-mcp/ffmpeg';
import { analyzeMotion, buildQaReport, contactSheet, detectClipping, qaReportMarkdown, validateTimeline } from '@motion-graphics-mcp/visual-qa';
import { detectAssetProblems } from '@motion-graphics-mcp/asset-manager';
import { critique } from '@motion-graphics-mcp/motion-design';
import { applyPreset, getPreset, listPresets } from '@motion-graphics-mcp/presets';
import { targetInfo } from '@motion-graphics-mcp/animation-engine';

const VERSION = '0.1.0';
const HELP = `mgm ${VERSION}: motion graphics engine CLI

Commands:
  doctor                         Check Node, FFmpeg/FFprobe, encoders and optional tools
  init <dir> [--name N] [--width W --height H --fps F --duration S] [--background C] [--template PRESET [--params JSON]]
  validate [dir]                 Validate the timeline (exit code 1 on errors)
  preview [dir] [--target T] [--count N] [--out file.png]
  render [dir] [--target T] [--format mp4|webm|mov|gif|png-sequence] [--out path] [--scale S] [--quality draft|standard|high] [--overwrite]
  qa [dir] [--target T]          Write a scored QA report (Markdown + JSON + contact sheet) to reports/
  presets [--json]               List animation presets and templates
  schema                         Print the SceneSpec JSON Schema

[dir] defaults to the current directory. Targets: "sequence" (default) or a composition id.`;

const out = (s: string) => process.stdout.write(s + '\n');

function projectDir(arg: string | undefined): string {
  const dir = path.resolve(arg ?? '.');
  if (!isProjectDir(dir)) throw new MgmError('NOT_FOUND', `No project.mgm.json in ${dir}`, { hint: 'Run "mgm init <dir>" or pass the project directory.' });
  return dir;
}

async function doctor(): Promise<number> {
  out(`node ${process.version} (${process.platform}-${process.arch})`);
  let missingRequired = false;
  for (const name of ALLOWED_BINARIES) {
    const p = findBinary(name);
    const required = name === 'ffmpeg' || name === 'ffprobe';
    if (!p && required) missingRequired = true;
    out(`${p ? '✓' : required ? '✗' : '·'} ${name.padEnd(9)} ${p ?? `not found${required ? ' (required for video)' : ' (optional)'} → ${installHint(name)}`}`);
  }
  const status = await getRenderer().status();
  out(`renderer svg-raster: formats ${status.availableFormats.join(', ')}`);
  for (const p of status.problems) out(`  ! ${p}`);
  return missingRequired ? 1 : 0;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      width: { type: 'string' },
      height: { type: 'string' },
      fps: { type: 'string' },
      duration: { type: 'string' },
      background: { type: 'string' },
      template: { type: 'string' },
      params: { type: 'string' },
      target: { type: 'string', default: 'sequence' },
      format: { type: 'string', default: 'mp4' },
      out: { type: 'string' },
      scale: { type: 'string' },
      quality: { type: 'string', default: 'standard' },
      count: { type: 'string', default: '12' },
      overwrite: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const [cmd, arg] = positionals;
  if (values.version) return (out(VERSION), 0);
  if (!cmd || values.help) return (out(HELP), cmd ? 0 : 1);
  const num = (v: string | undefined, name: string) => {
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new MgmError('INVALID_INPUT', `--${name} must be a number`);
    return n;
  };

  switch (cmd) {
    case 'doctor':
      return doctor();
    case 'schema':
      out(JSON.stringify(sceneSpecJsonSchema(), null, 2));
      return 0;
    case 'presets': {
      const list = listPresets();
      if (values.json) out(JSON.stringify(list, null, 2));
      else for (const p of list) out(`${p.id.padEnd(30)} ${p.kind.padEnd(9)} ${p.category.padEnd(12)} ${p.description}`);
      return 0;
    }
    case 'init': {
      if (!arg) throw new MgmError('INVALID_INPUT', 'Usage: mgm init <dir>');
      const dir = path.resolve(arg);
      if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new MgmError('CONFLICT', `${dir} is not empty`);
      const comp: Record<string, unknown> = {};
      for (const k of ['width', 'height', 'fps', 'duration'] as const) {
        const n = num(values[k], k);
        if (n !== undefined) comp[k] = n;
      }
      if (values.background) comp.background = values.background;
      const project = newProject({ name: values.name ?? path.basename(dir), composition: comp });
      if (values.template) {
        const preset = getPreset(values.template);
        const compositionId = project.compositions[0]!.id;
        let layerId: string | undefined;
        if (preset.kind === 'layer' && preset.preview.subject) layerId = addLayer(project, compositionId, structuredClone(preset.preview.subject)).id;
        applyPreset({ project, compositionId }, preset.id, values.params ? JSON.parse(values.params) : {}, layerId);
      }
      ensureProjectDirs(dir);
      saveProject(dir, project, values.template ? `init from ${values.template}` : 'init');
      out(`Created ${dir}`);
      return 0;
    }
    case 'validate': {
      const dir = projectDir(arg);
      const issues = validateTimeline(loadProject(dir));
      for (const i of issues) out(`${i.severity.padEnd(7)} ${i.code.padEnd(22)} ${i.location}: ${i.message}${i.fix ? ` (fix: ${i.fix})` : ''}`);
      const errors = issues.filter((i) => i.severity === 'error').length;
      out(errors ? `${errors} error(s)` : `OK (${issues.length} non-blocking notes)`);
      return errors ? 1 : 0;
    }
    case 'preview': {
      const dir = projectDir(arg);
      const project = loadProject(dir);
      const sheet = await contactSheet(project, dir, { target: values.target!, count: num(values.count, 'count') ?? 12 });
      const file = path.resolve(values.out ?? path.join(dir, 'renders', 'previews', `${values.target}-r${project.revision}.png`));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, sheet.png);
      out(file);
      return 0;
    }
    case 'render': {
      const dir = projectDir(arg);
      const project = loadProject(dir);
      const format = values.format as OutputFormat;
      if (!OUTPUT_FORMATS.includes(format) || format === 'png' || format === 'svg') throw new MgmError('INVALID_INPUT', `Unsupported format ${format}`);
      const info = targetInfo(project, values.target!);
      const output = path.resolve(values.out ?? path.join(dir, 'renders', `${values.target === 'sequence' ? project.id : values.target}-r${project.revision}${format === 'png-sequence' ? '' : '.' + format}`));
      if (fs.existsSync(output) && !values.overwrite) throw new MgmError('CONFIRMATION_REQUIRED', `${output} exists`, { hint: 'Pass --overwrite.' });
      fs.mkdirSync(path.dirname(output), { recursive: true });
      const ctrl = new AbortController();
      process.once('SIGINT', () => ctrl.abort());
      let last = 0;
      const scale = num(values.scale, 'scale');
      const r = await getRenderer().renderVideo(
        { project, projectDir: dir, target: values.target!, format, output, quality: values.quality as 'standard', ...(scale ? { scale } : {}) },
        (p) => {
          if (process.stderr.isTTY && Date.now() - last > 200) {
            last = Date.now();
            process.stderr.write(`\r${p.phase} ${p.framesDone}/${p.framesTotal}${p.eta !== null ? ` eta ${p.eta.toFixed(1)}s` : ''}   `);
          }
        },
        ctrl.signal,
      );
      if (process.stderr.isTTY) process.stderr.write('\n');
      for (const w of r.warnings) out(`warning: ${w}`);
      if (format !== 'png-sequence') {
        const probe = await summarizeVideo(output);
        const frames = await countFrames(output);
        const ok = frames === r.frames && probe.width === r.width && probe.height === r.height;
        out(`${output}\n${r.width}x${r.height} @ ${info.fps}fps, ${frames}/${r.frames} frames, ${probe.codec}, ${(probe.sizeBytes / 1024).toFixed(0)} KiB, ${(r.elapsedMs / 1000).toFixed(1)}s — verification ${ok ? 'passed' : 'FAILED'}`);
        return ok ? 0 : 1;
      }
      out(`${output} (${r.frames} PNG frames)`);
      return 0;
    }
    case 'qa': {
      const dir = projectDir(arg);
      const project = loadProject(dir);
      const target = values.target!;
      const motion = analyzeMotion(project, dir, target);
      const clipping = detectClipping(project, dir, target);
      const sheet = await contactSheet(project, dir, { target, count: 12, columns: 4, thumbWidth: 320 });
      const base = path.join(dir, 'reports', `qa-${target}-r${project.revision}`);
      fs.mkdirSync(path.dirname(base), { recursive: true });
      fs.writeFileSync(`${base}.png`, sheet.png);
      const report = buildQaReport({ project: project.name, target, timeline: validateTimeline(project), assets: await detectAssetProblems(dir, project, { deep: true }), clipping, motion, recommendations: critique(project, motion, clipping), contactSheet: path.basename(`${base}.png`), renderVerification: null });
      fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
      fs.writeFileSync(`${base}.md`, qaReportMarkdown(report));
      out(`score ${report.score}/100 — ${report.summary.errors} errors, ${report.summary.warnings} warnings, ${report.summary.recommendations} recommendations\n${base}.md`);
      return report.summary.errors ? 1 : 0;
    }
    default:
      throw new MgmError('INVALID_INPUT', `Unknown command "${cmd}"`, { hint: 'Run mgm --help' });
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    const e = toMgmError(err);
    process.stderr.write(`error [${e.code}]: ${e.message}${e.hint ? `\nhint: ${e.hint}` : ''}\n`);
    process.exit(2);
  },
);
