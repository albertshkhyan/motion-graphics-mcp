#!/usr/bin/env node
// Builds the five acceptance examples by driving the MCP server over stdio, exactly as an agent
// would: every step below is an MCP tool call. Each example ends with an MP4 render that the
// server verifies with ffprobe, a contact sheet, and a QA report.
//
// Usage: npm run build && node scripts/build-examples.mjs [example ...]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const examplesDir = path.join(root, 'examples');
fs.mkdirSync(examplesDir, { recursive: true });
const only = process.argv.slice(2);

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(root, 'apps/mcp-server/dist/index.js'), '--root', examplesDir],
  env: { ...process.env, MGM_LOG_LEVEL: 'warn' },
  stderr: 'inherit',
});
const client = new Client({ name: 'build-examples', version: '0.1.0' });
await client.connect(transport);

const log = [];
async function call(name, args = {}) {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 15 * 60_000 });
  const s = r.structuredContent;
  log.push({ tool: name, ok: !r.isError });
  if (r.isError) throw new Error(`${name} failed: ${JSON.stringify(s.error)}`);
  for (const w of s.warnings ?? []) console.log(`    warning (${name}): ${w}`);
  return s.data;
}

function findLayer(layers, pred) {
  for (const l of layers) {
    if (pred(l)) return l;
    if (l.type === 'group') {
      const hit = findLayer(l.children, pred);
      if (hit) return hit;
    }
  }
  return null;
}

async function fresh(dir, args) {
  fs.rmSync(path.join(examplesDir, dir), { recursive: true, force: true });
  return call('create_project', { dir, ...args });
}

const EXAMPLES = {
  // 1 — Kinetic typography: template for the staggered word stack, plus a per-character tagline
  //     animator, a slow camera push-in and an end marker.
  async 'kinetic-typography'() {
    await fresh('kinetic-typography', { name: 'Kinetic Typography', width: 1920, height: 1080, fps: 30, duration: 5, background: '#0b0b12' });
    await call('apply_animation_preset', { presetId: 'kinetic-typography', params: { lines: ['IDEAS', 'IN', 'MOTION'], beat: 0.55, fontSize: 190 } });
    await call('animate_text', { content: 'local-first · deterministic · editable', style: { fontSize: 44, fontWeight: 600, letterSpacing: 2 }, fill: '#a5b4fc', position: [960, 960], animator: { unit: 'char', start: 2.4, stagger: 0.025, duration: 0.45, from: { opacity: 0, offset: [0, 24] }, easing: 'easeOutCubic' } });
    await call('animate_property', { property: 'camera.zoom', keyframes: [{ time: 0, value: 1, easing: 'easeInOutSine' }, { time: 5, value: 1.06 }] });
    await call('add_marker', { time: 4.5, label: 'end card', kind: 'cue' });
    return { target: 'sequence' };
  },

  // 2 — Floating bottom navigation with an animated notch (portrait mobile).
  async 'bottom-nav-notch'() {
    await fresh('bottom-nav-notch', { name: 'Bottom Nav Notch', width: 1080, height: 1920, fps: 60, duration: 4.6, background: '#e9e7f5' });
    await call('apply_animation_preset', { presetId: 'ui-bottom-nav-notch', params: { sequence: [0, 2, 4, 1], accent: '#7c3aed' } });
    return { target: 'sequence', scale: 0.5 };
  },

  // 3 — Character emerging from a mobile screen, then waving, blinking and idling.
  async 'character-from-phone'() {
    await fresh('character-from-phone', { name: 'Character From Phone', width: 1080, height: 1920, fps: 30, duration: 6, background: '#0f172a' });
    await call('apply_animation_preset', { presetId: 'character-emerge-from-phone', params: { bodyColor: '#22c55e' } });
    const comp = await call('inspect_project', { compositionId: 'main' });
    const character = findLayer(comp.layers, (l) => l.type === 'group' && l.metadata?.rig);
    if (!character) throw new Error('template did not create a rigged character');
    await call('animate_character', { action: 'wave', groupId: character.id, params: { start: 3.0, cycles: 3 } });
    await call('animate_character', { action: 'blink', groupId: character.id, params: { times: [2.6, 4.9] } });
    await call('animate_character', { action: 'happy', groupId: character.id, params: { start: 4.3 } });
    return { target: 'sequence', scale: 0.5 };
  },

  // 4 — Logo reveal over a procedurally generated background (recorded as a procedural CC0 asset).
  async 'logo-reveal'() {
    await fresh('logo-reveal', { name: 'Logo Reveal', width: 1920, height: 1080, fps: 30, duration: 4.5, background: '#07070c' });
    const bg = await call('generate_procedural_asset', { generator: 'gradient-mesh', name: 'Backdrop', params: { width: 1920, height: 1080, colors: ['#0b0b1a', '#1e1b4b', '#0e7490', '#312e81'], seed: 4 } });
    const bgLayer = await call('add_layer', { type: 'image', index: 0, layer: { name: 'Backdrop', assetId: bg.id, width: 1920, height: 1080, opacity: 0 } });
    await call('animate_property', { layerId: bgLayer.id, property: 'opacity', keyframes: [{ time: 0, value: 0, easing: 'easeOutSine' }, { time: 1.2, value: 0.85 }] });
    await call('animate_property', { layerId: bgLayer.id, property: 'transform.scale', keyframes: [{ time: 0, value: [1.08, 1.08], easing: 'easeOutCubic' }, { time: 4.5, value: [1, 1] }] });
    await call('apply_animation_preset', { presetId: 'logo-reveal', params: { wordmark: 'LUMEN', tagline: 'motion graphics, locally', start: 0.3 } });
    return { target: 'sequence' };
  },

  // 5 — SVG shape morphing built from low-level tools only (no template): a shape layer morphed
  //     through built-in and custom paths with spring easing, colour + rotation tracks, a label.
  async 'svg-shape-morph'() {
    await fresh('svg-shape-morph', { name: 'SVG Shape Morph', width: 1280, height: 720, fps: 60, duration: 5, background: '#111827' });
    const shape = await call('add_layer', { type: 'shape', layer: { name: 'Morph', shape: { kind: 'ellipse', width: 300, height: 300 }, fill: '#f43f5e', effects: [{ type: 'dropShadow', offset: [0, 18], blur: 30, color: 'rgba(0,0,0,0.45)' }] } });
    const spring = { type: 'spring', stiffness: 170, damping: 14, mass: 1, velocity: 0 };
    const custom = 'M0 -150 C60 -60 150 -40 150 0 C150 60 60 80 0 150 C-60 80 -150 60 -150 0 C-150 -40 -60 -60 0 -150 Z';
    await call('morph_shape', { layerId: shape.id, easing: spring, steps: [
      { time: 0.4, shape: 'circle', scale: 1.5 },
      { time: 1.3, shape: 'star', scale: 1.4 },
      { time: 2.2, shape: 'heart', scale: 1.4 },
      { time: 3.1, shape: custom },
      { time: 4.0, shape: 'hexagon', scale: 1.4 },
    ] });
    await call('animate_property', { layerId: shape.id, property: 'fill', keyframes: [
      { time: 0.4, value: '#f43f5e', easing: 'easeInOutSine' }, { time: 1.3, value: '#f59e0b', easing: 'easeInOutSine' }, { time: 2.2, value: '#ec4899', easing: 'easeInOutSine' }, { time: 3.1, value: '#22d3ee', easing: 'easeInOutSine' }, { time: 4.0, value: '#8b5cf6' },
    ] });
    await call('animate_property', { layerId: shape.id, property: 'transform.rotation', keyframes: [{ time: 0.4, value: 0, easing: 'easeInOutCubic' }, { time: 4.0, value: 180 }] });
    await call('apply_animation_preset', { presetId: 'pop-in', layerId: shape.id, params: { start: 0 } });
    const label = await call('animate_text', { content: 'circle · star · heart · custom · hexagon', style: { fontSize: 30, fontWeight: 600 }, fill: '#cbd5e1', position: [640, 640], animator: { unit: 'word', start: 0.6, stagger: 0.12, from: { opacity: 0, offset: [0, 20] } } });
    void label;
    return { target: 'sequence' };
  },
};

const results = [];
for (const [name, build] of Object.entries(EXAMPLES)) {
  if (only.length && !only.includes(name)) continue;
  console.log(`\n▶ ${name}`);
  const started = Date.now();
  const { target, scale } = await build();
  const dir = path.join(examplesDir, name);
  await call('validate_timeline', { project: dir });
  const preview = await call('preview_scene', { project: dir, target, count: 8 });
  const output = path.join(dir, 'renders', `${name}.mp4`);
  const render = await call('render_video', { project: dir, target, format: 'mp4', output, overwrite: true, quality: 'high', ...(scale ? { scale } : {}) });
  const qa = await call('generate_qa_report', { project: dir, target, renderedFile: output });
  // Copy the sheet next to the video under a stable name for the README.
  fs.copyFileSync(render.preview, path.join(dir, 'renders', `${name}.contact.png`));
  if (render.preview !== path.join(dir, 'renders', `${name}.contact.png`)) fs.rmSync(render.preview, { force: true });
  const v = render.verification;
  results.push({ name, output: path.relative(root, output), width: render.width, height: render.height, fps: render.fps, frames: render.frames, decodedFrames: v.decodedFrames, codec: v.probe?.codec, sizeKiB: Math.round((v.probe?.sizeBytes ?? 0) / 1024), renderSeconds: +(render.elapsedMs / 1000).toFixed(2), verified: v.ok, qaScore: qa.score, totalSeconds: +((Date.now() - started) / 1000).toFixed(1), previewFrames: preview.frames.length });
  console.log(`  ${render.width}x${render.height}@${render.fps} ${v.decodedFrames}/${render.frames} frames ${v.probe?.codec} ${(render.elapsedMs / 1000).toFixed(1)}s verified=${v.ok} qa=${qa.score}`);
}
await client.close();
const resultsFile = path.join(examplesDir, 'results.json');
const previous = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')).results ?? [] : [];
const merged = [...previous.filter((r) => !results.some((x) => x.name === r.name)), ...results].sort((a, b) => Object.keys(EXAMPLES).indexOf(a.name) - Object.keys(EXAMPLES).indexOf(b.name));
fs.writeFileSync(resultsFile, JSON.stringify({ generatedAt: new Date().toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`, results: merged }, null, 2) + '\n');
console.log(`\n${results.filter((r) => r.verified).length}/${results.length} examples verified; ${log.length} tool calls`);
process.exit(results.every((r) => r.verified) ? 0 : 1);
