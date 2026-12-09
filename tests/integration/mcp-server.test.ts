import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { blockyFont } from '../fixtures/blocky-font.js';

// End-to-end: spawn the built server binary and talk MCP over stdio, like Claude Code or Cursor do.
const repo = path.resolve(import.meta.dirname, '../..');
const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-mcp-'));
let client: Client;
let stderr = '';

type Envelope = { ok: boolean; data?: any; warnings?: string[]; error?: { code: string; message: string; hint?: string } };
async function call(name: string, args: Record<string, unknown> = {}): Promise<Envelope & { images: number; isError: boolean }> {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
  const content = r.content as Array<{ type: string }>;
  return { ...(r.structuredContent as Envelope), images: content.filter((c) => c.type === 'image').length, isError: !!r.isError };
}

beforeAll(async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(repo, 'apps/mcp-server/dist/index.js'), '--root', ws], stderr: 'pipe', env: { ...process.env, MGM_LOG_LEVEL: 'debug' } as Record<string, string> });
  transport.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
  client = new Client({ name: 'integration-test', version: '0' });
  await client.connect(transport);
});

afterAll(async () => {
  await client?.close();
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('MCP server over stdio', () => {
  it('lists every tool with an input schema, output schema and description', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const required of ['create_project', 'open_project', 'inspect_project', 'save_project', 'duplicate_project', 'get_project_status', 'create_scene', 'update_scene', 'duplicate_scene', 'remove_scene', 'set_scene_transition', 'add_layer', 'update_layer', 'remove_layer', 'group_layers', 'set_layer_parent', 'reorder_layers', 'add_keyframe', 'update_keyframe', 'remove_keyframe', 'set_easing', 'create_motion_path', 'morph_shape', 'apply_animation_preset', 'create_particle_system', 'animate_character', 'animate_text', 'synchronize_audio', 'preview_scene', 'render_frame', 'render_frame_range', 'render_video', 'get_render_progress', 'cancel_render', 'generate_contact_sheet', 'export_project', 'capture_frame', 'compare_frames', 'inspect_animation', 'detect_clipping', 'detect_missing_assets', 'validate_timeline', 'analyze_motion', 'generate_qa_report', 'list_renderers', 'list_capabilities', 'list_presets', 'get_renderer_status', 'check_dependencies', 'get_export_compatibility', 'list_motion_principles']) {
      expect(names, required).toContain(required);
    }
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeGreaterThan(20);
      expect(t.inputSchema.type).toBe('object');
      expect(t.outputSchema?.type).toBe('object');
    }
  });

  it('annotates every tool explicitly (local, and destructive only where content is removed)', async () => {
    const { tools } = await client.listTools();
    const removes = new Set(['remove_layer', 'remove_scene', 'remove_keyframe', 'remove_slot', 'cancel_render']);
    for (const t of tools) {
      const a = t.annotations;
      expect(a, t.name).toBeTruthy();
      expect(typeof a!.readOnlyHint, t.name).toBe('boolean');
      expect(a!.openWorldHint, t.name).toBe(false);
      if (!a!.readOnlyHint) expect(a!.destructiveHint, t.name).toBe(removes.has(t.name));
      else expect(removes.has(t.name), t.name).toBe(false);
    }
    // Tools that can write a file are not read-only.
    for (const writer of ['capture_frame', 'preview_scene', 'render_frame', 'render_video', 'export_project', 'generate_qa_report']) {
      expect(tools.find((t) => t.name === writer)?.annotations?.readOnlyHint, writer).toBe(false);
    }
  });

  it('creates a project, builds and animates a scene, renders a verified MP4 with a preview', async () => {
    expect((await call('create_project', { name: 'Integration', width: 320, height: 180, fps: 24, duration: 1 })).ok).toBe(true);
    const shape = await call('add_layer', { type: 'shape', layer: { id: 'dot', shape: { kind: 'ellipse', width: 40, height: 40 }, fill: '#22d3ee' } });
    expect(shape.data.transform.position).toEqual([160, 90]);
    expect((await call('animate_property', { layerId: 'dot', property: 'transform.position', keyframes: [{ time: 0, value: [40, 90] }, { time: 0.9, value: [280, 90] }] })).ok).toBe(true);
    expect((await call('set_easing', { layerId: 'dot', property: 'transform.position', all: true, easing: { type: 'spring', stiffness: 180, damping: 12, mass: 1, velocity: 0 } })).ok).toBe(true);
    expect((await call('apply_animation_preset', { presetId: 'fade-in', layerId: 'dot' })).ok).toBe(true);

    const preview = await call('preview_scene', { count: 4 });
    expect(preview.ok).toBe(true);
    expect(preview.images).toBe(1);

    const render = await call('render_video', { format: 'mp4' });
    expect(render.ok).toBe(true);
    expect(render.images).toBe(1);
    expect(render.data.verification.ok).toBe(true);
    expect(render.data.verification.decodedFrames).toBe(24);
    expect(render.data.verification.probe.codec).toBe('h264');
    expect(fs.existsSync(render.data.output)).toBe(true);
    expect(fs.existsSync(render.data.preview)).toBe(true);

    // Refuses to overwrite without explicit permission.
    const again = await call('render_video', { format: 'mp4', output: render.data.output });
    expect(again.error?.code).toBe('CONFIRMATION_REQUIRED');
  });

  it('overwrites a png-sequence into an existing folder without deleting other files', async () => {
    const folder = path.join(ws, 'frames-out');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'keep me');
    const r = await call('render_video', { format: 'png-sequence', output: 'frames-out', overwrite: true, preview: false, scale: 0.25 });
    expect(r.ok).toBe(true);
    expect(r.data.verification.ok).toBe(true);
    expect(fs.readFileSync(path.join(folder, 'notes.txt'), 'utf8')).toBe('keep me');
  });

  it('runs async renders as jobs with progress', async () => {
    const started = await call('render_video', { format: 'webm', wait: false, scale: 0.5 });
    expect(started.data.jobId).toBeTruthy();
    let status = '';
    for (let i = 0; i < 200 && !['completed', 'failed', 'cancelled'].includes(status); i++) {
      status = (await call('get_render_progress', { jobId: started.data.jobId })).data.status;
      if (status !== 'completed') await new Promise((r) => setTimeout(r, 100));
    }
    expect(status).toBe('completed');
    const job = await call('get_render_progress', { jobId: started.data.jobId });
    expect(job.data.result.verification.ok).toBe(true);
  });

  it('keeps edits non-destructive and requires confirmation for destructive tools', async () => {
    const before = (await call('inspect_project')).data.revision;
    const refused = await call('remove_layer', { layerId: 'dot' });
    expect(refused.isError).toBe(true);
    expect(refused.error?.code).toBe('CONFIRMATION_REQUIRED');
    expect((await call('remove_layer', { layerId: 'dot', confirm: true })).ok).toBe(true);
    const restored = await call('restore_project_revision', { revision: before });
    expect(restored.ok).toBe(true);
    expect(JSON.stringify(restored.data.compositions[0].layers)).toContain('"dot"');
  });

  it('returns structured, actionable errors', async () => {
    const outside = await call('open_project', { project: '../../' });
    expect(outside.error?.code).toBe('PATH_OUTSIDE_WORKSPACE');
    expect(outside.error?.hint).toMatch(/--root/);
    const badLayer = await call('add_keyframe', { layerId: 'nope', property: 'opacity', time: 0, value: 1 });
    expect(badLayer.error?.code).toBe('NOT_FOUND');
    expect(badLayer.error?.hint).toMatch(/dot/);
    const badPreset = await call('apply_animation_preset', { presetId: 'does-not-exist' });
    expect(badPreset.error?.hint).toMatch(/logo-reveal/);
    const planned = await call('get_renderer_status', { renderer: 'blender' });
    expect(planned.error?.code).toBe('UNSUPPORTED_FEATURE');
  });

  it('runs QA and reports compatibility for React Native targets honestly', async () => {
    expect((await call('validate_timeline')).data.ok).toBe(true);
    const qa = await call('generate_qa_report');
    expect(qa.data.score).toBeGreaterThan(0);
    expect(fs.existsSync(qa.data.markdown)).toBe(true);
    const compat = await call('get_export_compatibility');
    const rn = compat.data.platforms.find((p: { platform: string }) => p.platform === 'react-native-reanimated');
    expect(rn).toBeTruthy();
    expect(rn.exporterAvailable).toBe(false);
  });

  it('exports Lottie, validates, previews and imports it, matching Skottie both ways', async () => {
    const lottie = await call('export_lottie', { target: 'sequence', verifyFrames: 4 });
    expect(lottie.ok, JSON.stringify(lottie.error)).toBe(true);
    expect(fs.existsSync(lottie.data.file)).toBe(true);
    expect(lottie.data.validation.valid).toBe(true);
    expect(lottie.data.validation.warningCount).toBe(0);
    expect(lottie.data.verification.passed).toBe(true);
    expect(lottie.images).toBe(1);
    // A second export to the same file needs overwrite.
    expect((await call('export_lottie', { target: 'sequence', verify: false })).error?.code).toBe('CONFIRMATION_REQUIRED');

    const checked = await call('validate_lottie', { file: lottie.data.file });
    expect(checked.data.validation.valid).toBe(true);
    expect(checked.data.player).toMatchObject({ loads: true, width: 320, height: 180, fps: 24 });

    const preview = await call('preview_lottie', { file: lottie.data.file, count: 3 });
    expect(preview.ok).toBe(true);
    expect(preview.data.frames).toHaveLength(3);
    expect(preview.images).toBe(1);

    // Import the exported file back as an editable project; it must match Skottie playing the file.
    const imported = await call('import_lottie', { file: lottie.data.file, dir: 'imported-lottie', verifyFrames: 4 });
    expect(imported.ok, JSON.stringify(imported.error)).toBe(true);
    expect(imported.data.verification.passed, JSON.stringify(imported.data.verification?.worst)).toBe(true);
    expect(imported.data.layerCount).toBeGreaterThan(0);
    expect(imported.images).toBe(1);
    expect(fs.existsSync(path.join(ws, 'imported-lottie', 'project.mgm.json'))).toBe(true);
    expect((await call('import_lottie', { file: lottie.data.file, dir: 'imported-lottie', verify: false })).error?.code).toBe('CONFLICT');
    const added = await call('import_lottie', { file: lottie.data.file, project: 'imported-lottie', addScene: true, verify: false });
    expect(added.ok, JSON.stringify(added.error)).toBe(true);
    expect(added.data.composition).not.toBe(imported.data.composition);
    const reopened = await call('inspect_project', { project: 'imported-lottie' });
    expect(reopened.data.scenes).toHaveLength(2);

    // External images are read next to the file, inside the workspace only.
    const extDir = path.join(ws, 'lottie-with-image');
    fs.mkdirSync(path.join(extDir, 'images'), { recursive: true });
    const { PNG } = await import('pngjs');
    const png = new PNG({ width: 8, height: 8 });
    png.data.fill(200);
    fs.writeFileSync(path.join(extDir, 'images', 'dot.png'), PNG.sync.write(png));
    const withImage = {
      v: '5.7.4', fr: 24, ip: 0, op: 24, w: 64, h: 64, nm: 'with image', ddd: 0,
      assets: [{ id: 'image_0', w: 8, h: 8, u: 'images/', p: 'dot.png', e: 0 }, { id: 'image_1', w: 8, h: 8, u: '../../', p: 'outside.png', e: 0 }],
      layers: [
        { ddd: 0, ind: 1, ty: 2, nm: 'dot', refId: 'image_0', ks: { a: { a: 0, k: [4, 4] }, p: { a: 0, k: [32, 32] }, s: { a: 0, k: [400, 400] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }, ip: 0, op: 24, st: 0 },
        { ddd: 0, ind: 2, ty: 2, nm: 'escape', refId: 'image_1', ks: { a: { a: 0, k: [0, 0] }, p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }, ip: 0, op: 24, st: 0 },
      ],
    };
    fs.writeFileSync(path.join(extDir, 'anim.json'), JSON.stringify(withImage));
    const img = await call('import_lottie', { file: path.join(extDir, 'anim.json'), dir: 'imported-image', verifyFrames: 2 });
    expect(img.ok, JSON.stringify(img.error)).toBe(true);
    expect(img.data.images).toHaveLength(1);
    expect(fs.existsSync(path.join(ws, 'imported-image', img.data.images[0].path))).toBe(true);
    expect(img.data.omitted.map((n: { feature: string }) => n.feature)).toEqual(['images']);

    expect((await call('validate_lottie', { file: '/etc/hosts' })).error?.code).toBe('PATH_OUTSIDE_WORKSPACE');
    const notJson = path.join(ws, 'not-lottie.json');
    fs.writeFileSync(notJson, '{ nope');
    expect((await call('validate_lottie', { file: notJson })).error?.code).toBe('INVALID_INPUT');
  });

  it('never writes logs to stdout (MCP channel stays clean) and logs to stderr', () => {
    expect(stderr).toMatch(/"msg":"ready"/);
  });

  it('makes values editable as Lottie slots, and checks each slot in Skottie', async () => {
    const project = 'slots-project';
    expect((await call('create_project', { name: 'Slots', dir: project, width: 200, height: 120, fps: 24, duration: 1, background: 'transparent' })).ok).toBe(true);
    expect((await call('add_layer', { project, type: 'shape', layer: { id: 'chip', shape: { kind: 'rect', width: 120, height: 60 }, fill: '#7c3aed' } })).ok).toBe(true);

    // A slot that cannot be exported is refused, and nothing is saved.
    const bad = await call('set_slot', { project, id: 'brand', targets: [{ layerId: 'nope', property: 'fill' }] });
    expect(bad.error?.code).toBe('INVALID_INPUT');
    expect((await call('inspect_project', { project })).data.compositions[0].slots).toBeUndefined();

    const set = await call('set_slot', { project, id: 'brand', label: 'Brand colour', targets: [{ layerId: 'chip', property: 'fill' }] });
    expect(set.ok, JSON.stringify(set.error)).toBe(true);
    expect(set.data.replaced).toBe(false);
    expect((await call('inspect_project', { project })).data.compositions[0].slots).toEqual([{ id: 'brand', label: 'Brand colour', targets: [{ layerId: 'chip', property: 'fill' }] }]);

    const lottie = await call('export_lottie', { project, target: 'sequence', verifyFrames: 2 });
    expect(lottie.ok, JSON.stringify(lottie.error)).toBe(true);
    expect(lottie.data.slots).toEqual([expect.objectContaining({ id: 'brand', type: 'color', properties: 1 })]);
    expect(lottie.data.validation.warningCount).toBe(0);
    expect(lottie.data.verification.passed).toBe(true);
    expect(lottie.data.verification.slots).toEqual([expect.objectContaining({ slot: 'brand', found: true, passed: true, changed: true })]);
    expect(JSON.parse(fs.readFileSync(lottie.data.file, 'utf8')).slots.brand.p.k).toEqual([0.4863, 0.2275, 0.9294, 1]);

    // The file lists its slots, and importing it keeps the slot editable (probed in Skottie again).
    const checked = await call('validate_lottie', { file: lottie.data.file });
    expect(checked.data.slots).toEqual([{ id: 'brand', type: 'color', properties: 1, inTable: true, value: { a: 0, k: [0.4863, 0.2275, 0.9294, 1] } }]);
    const imported = await call('import_lottie', { file: lottie.data.file, dir: 'slots-imported', verifyFrames: 2 });
    expect(imported.ok, JSON.stringify(imported.error)).toBe(true);
    expect(imported.data.slots).toEqual([expect.objectContaining({ id: 'brand', editable: true, kind: 'color', type: 'color' })]);
    expect(imported.data.verification.passed).toBe(true);
    expect(imported.data.verification.slots).toEqual([expect.objectContaining({ slot: 'brand', found: true, passed: true, changed: true })]);

    expect((await call('remove_slot', { project, id: 'brand' })).error?.code).toBe('CONFIRMATION_REQUIRED');
    expect((await call('remove_slot', { project, id: 'brand', confirm: true })).ok).toBe(true);
    expect((await call('remove_slot', { project, id: 'brand', confirm: true })).error?.code).toBe('NOT_FOUND');
  });

  it('gives Skottie fonts for text layers, and says which font serves each of the file\'s fonts', async () => {
    const st = (k: unknown) => ({ a: 0, k });
    const text = {
      v: '5.12.0', fr: 30, ip: 0, op: 30, w: 400, h: 200, ddd: 0, assets: [],
      fonts: { list: [{ fName: 'B', fFamily: 'Blocky', fStyle: 'Regular', ascent: 75 }] },
      layers: [{ ty: 5, nm: 'Title', ind: 1, ip: 0, op: 30, st: 0, sr: 1, ddd: 0, ks: { p: st([20, 120]), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100) }, t: { d: { k: [{ s: { s: 64, f: 'B', t: 'Hello', j: 0, tr: 0, lh: 76.8, ls: 0, fc: [0, 0, 0] }, t: 0 }] }, p: {}, m: { g: 1, a: st([0, 0]) }, a: [] } }],
    };
    fs.mkdirSync(path.join(ws, 'fonts-check'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'fonts-check/text.json'), JSON.stringify(text));
    fs.writeFileSync(path.join(ws, 'fonts-check/Blocky.otf'), blockyFont());

    const without = await call('validate_lottie', { file: 'fonts-check/text.json' });
    expect(without.data.fonts).toEqual([{ name: 'B', family: 'Blocky', style: 'Regular', font: null, exactWeight: false }]);
    expect(without.warnings).toEqual([expect.stringMatching(/Font "Blocky" Regular \(B\) is not supplied/)]);
    const withFont = await call('validate_lottie', { file: 'fonts-check/text.json', fonts: ['fonts-check/Blocky.otf'] });
    expect(withFont.data.fonts[0]).toMatchObject({ font: { family: 'Blocky', weight: 400, origin: 'supplied' }, exactWeight: true });
    expect(withFont.warnings ?? []).toEqual([]);

    const preview = await call('preview_lottie', { file: 'fonts-check/text.json', count: 1, fonts: ['fonts-check/Blocky.otf'] });
    expect(preview.ok).toBe(true);
    expect(preview.images).toBe(1);
    expect(preview.data.fonts[0].font.family).toBe('Blocky');
    expect((await call('preview_lottie', { file: 'fonts-check/text.json', count: 1, fonts: ['fonts-check/missing.ttf'] })).error?.code).toBe('NOT_FOUND');

    // Importing the text: the font it uses becomes a font asset, a font it doesn't use is left out.
    fs.writeFileSync(path.join(ws, 'fonts-check/Other.ttf'), fs.readFileSync(path.join(repo, 'packages/animation-engine/fonts/Poppins-Regular.ttf')));
    const imported = await call('import_lottie', { file: 'fonts-check/text.json', dir: 'text-imported', fonts: ['fonts-check/Blocky.otf', 'fonts-check/Other.ttf'], verifyFrames: 2 });
    expect(imported.ok, JSON.stringify(imported.error)).toBe(true);
    expect(imported.data.fonts).toEqual([{ name: 'B', family: 'Blocky', style: 'Regular', weight: 400, available: true }]);
    expect(imported.data.fontAssets).toEqual([expect.objectContaining({ family: 'Blocky', weight: 400 })]);
    expect(imported.warnings).toEqual([expect.stringMatching(/no text in the file uses their family: Other.ttf \(Poppins\)/)]);
    expect(imported.data.verification.passed).toBe(true);
    const saved = fs.readFileSync(path.join(ws, 'text-imported/project.mgm.json'), 'utf8');
    expect(saved).toMatch(/"fontFamily": ?"Blocky"/);
    expect(saved).toMatch(/"kind": ?"font"/);

    // Native text export from a project: the text stays text, its slot is checked, the font to ship is named.
    const project = 'native-text';
    expect((await call('create_project', { name: 'Native', dir: project, width: 400, height: 200, fps: 24, duration: 1, background: '#ffffff' })).ok).toBe(true);
    expect((await call('add_layer', { project, type: 'text', layer: { id: 'title', text: { content: 'Hello', fontSize: 48 }, fill: '#111111', transform: { position: [200, 100] } } })).ok).toBe(true);
    expect((await call('set_slot', { project, id: 'headline', targets: [{ layerId: 'title', property: 'text.content' }] })).ok).toBe(true);
    const outlines = await call('export_lottie', { project, target: 'sequence', verify: false });
    expect(outlines.data.text).toBe('outlines');
    expect(outlines.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/text slots need native text/)]));
    const native = await call('export_lottie', { project, target: 'sequence', text: 'native', verifyFrames: 2, overwrite: true });
    expect(native.ok, JSON.stringify(native.error)).toBe(true);
    expect(native.data.text).toBe('native');
    expect(native.data.fonts).toEqual([expect.objectContaining({ family: 'Poppins', style: 'Bold', file: 'Poppins-Bold.ttf', origin: 'built-in', layers: ['title'] })]);
    expect(native.warnings).toEqual([expect.stringMatching(/the app must ship Poppins Bold \(Poppins-Bold.ttf\)/)]);
    expect(native.data.validation.warningCount).toBe(0);
    expect(native.data.verification.passed).toBe(true);
    expect(native.data.verification.slots).toEqual([expect.objectContaining({ slot: 'headline', found: true, passed: true, changed: true })]);
  });
});
