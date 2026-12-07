#!/usr/bin/env node
// Renders every preset's preview (contact sheet PNG + small MP4) into packages/presets/previews/.
// Usage: npm run build && node scripts/build-preset-previews.mjs [presetId ...]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = await import(path.join(root, 'packages/core/dist/index.js'));
const presets = await import(path.join(root, 'packages/presets/dist/index.js'));
const { SvgRasterRenderer } = await import(path.join(root, 'packages/renderers/dist/index.js'));
const qa = await import(path.join(root, 'packages/visual-qa/dist/index.js'));

const outDir = path.join(root, 'packages/presets/previews');
fs.mkdirSync(outDir, { recursive: true });
const only = process.argv.slice(2);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-previews-'));
const renderer = new SvgRasterRenderer();
const results = [];

for (const preset of presets.PRESETS) {
  if (only.length && !only.includes(preset.id)) continue;
  const { width, height, duration, background, subject, params } = preset.preview;
  const project = core.newProject({ name: `preview-${preset.id}`, composition: { name: 'Preview', width, height, fps: 30, duration, background } });
  const compositionId = project.compositions[0].id;
  let layerId;
  if (preset.kind === 'layer') {
    layerId = core.addLayer(project, compositionId, structuredClone(subject)).id;
  }
  const result = presets.applyPreset({ project, compositionId }, preset.id, params, layerId);
  const dir = path.join(work, preset.id);
  fs.mkdirSync(dir, { recursive: true });
  const saved = core.saveProject(dir, project, `preview ${preset.id}`);
  const sheet = await qa.contactSheet(saved, dir, { target: compositionId, count: 8, thumbWidth: width >= height ? 300 : 170, columns: width >= height ? 4 : 8 });
  fs.writeFileSync(path.join(outDir, `${preset.id}.png`), sheet.png);
  const video = await renderer.renderVideo({ project: saved, projectDir: dir, target: compositionId, format: 'mp4', output: path.join(outDir, `${preset.id}.mp4`), scale: width >= height ? 0.5 : 0.45, quality: 'standard' });
  results.push({ id: preset.id, frames: video.frames, ms: video.elapsedMs, layers: result.createdLayerIds.length, warnings: [...video.warnings, ...sheet.warnings] });
  console.log(`${preset.id.padEnd(30)} ${String(video.frames).padStart(4)} frames  ${String(video.elapsedMs).padStart(6)} ms  ${video.warnings.length ? 'warnings: ' + video.warnings.join(' | ') : ''}`);
}
fs.rmSync(work, { recursive: true, force: true });
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(results, null, 2) + '\n');
