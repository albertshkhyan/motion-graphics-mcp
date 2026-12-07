import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { addLayer, animateProperty, ensureProjectDirs, newProject, saveProject, runProcess } from '@motion-graphics-mcp/core';
import { createEngineContext, evaluateComposition, morphPath, parsePath, prepareMorph, computeLayerBounds } from '@motion-graphics-mcp/animation-engine';
import { SvgRasterRenderer, SVG_RASTER_CAPABILITIES } from '@motion-graphics-mcp/renderers';
import { checkCompatibility } from '@motion-graphics-mcp/renderer-sdk';
import { decodePng } from '@motion-graphics-mcp/visual-qa';
import { detectBeats } from '@motion-graphics-mcp/asset-manager';
import { exportEasing } from '@motion-graphics-mcp/exporters';
import { MORPH_SHAPES, PRESETS, applyPreset } from '@motion-graphics-mcp/presets';
import { validateTimeline } from '@motion-graphics-mcp/visual-qa';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-engine-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('path morphing', () => {
  it('normalises paths with different point counts to identical command structure', () => {
    const [a, b] = prepareMorph(MORPH_SHAPES.circle!, MORPH_SHAPES.star!);
    expect(a.length).toBe(b.length);
    a.forEach((sp, i) => expect(sp.segs.length).toBe(b[i]!.segs.length));
    const mid = morphPath(MORPH_SHAPES.circle!, MORPH_SHAPES.star!, 0.5);
    expect(parsePath(mid).length).toBe(a.length);
  });

  it('returns the exact endpoints at t=0 and t=1', () => {
    expect(morphPath(MORPH_SHAPES.square!, MORPH_SHAPES.heart!, 0)).toBe(MORPH_SHAPES.square);
    expect(morphPath(MORPH_SHAPES.square!, MORPH_SHAPES.heart!, 1)).toBe(MORPH_SHAPES.heart);
  });
});

describe('svg-raster renderer', () => {
  const dir = path.join(tmp, 'r');
  ensureProjectDirs(dir);
  const p = newProject({ name: 'R', composition: { width: 200, height: 100, fps: 10, duration: 1, background: '#000000' } });
  const box = addLayer(p, undefined, { type: 'shape', shape: { kind: 'rect', width: 60, height: 60 }, fill: '#ff0000', transform: { position: [100, 50] } });
  animateProperty(p, undefined, box.id, 'transform.position', [{ time: 0, value: [40, 50], easing: 'linear' }, { time: 0.9, value: [160, 50] }]);
  const project = saveProject(dir, p, 'test');
  const r = new SvgRasterRenderer();

  it('is deterministic: the same frame renders to identical bytes', async () => {
    const a = await r.renderFrame({ project, projectDir: dir, target: 'sequence', frame: 4 });
    const b = await r.renderFrame({ project, projectDir: dir, target: 'sequence', frame: 4 });
    expect(Buffer.compare(a.data, b.data)).toBe(0);
  });

  it('draws the animated layer where the timeline says it is', async () => {
    const f = await r.renderFrame({ project, projectDir: dir, target: 'sequence', frame: 0 });
    const img = decodePng(f.data);
    const px = (x: number, y: number) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3)];
    expect(px(40, 50)).toEqual([255, 0, 0]);
    expect(px(160, 50)).toEqual([0, 0, 0]);
    const tree = evaluateComposition(createEngineContext(project, dir), project.compositions[0]!.id, 0.9);
    const bounds = computeLayerBounds(tree).find((b) => b.layerId === box.id)!;
    expect((bounds.bbox.minX + bounds.bbox.maxX) / 2).toBeCloseTo(160, 3);
  });

  it('renders and verifies a short MP4 (decoded frame count = expected)', async () => {
    const out = path.join(dir, 'renders', 't.mp4');
    const res = await r.renderVideo({ project, projectDir: dir, target: 'sequence', format: 'mp4', output: out });
    expect(res.frames).toBe(10);
    const probe = await runProcess('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,height', '-of', 'csv=p=0', out]);
    expect(probe.stdout.toString().trim()).toBe('200,100,10');
  });

  it('reports partial support honestly instead of silently downgrading', () => {
    const q = structuredClone(project);
    q.compositions[0]!.background = 'transparent';
    const rep = checkCompatibility(q, 'sequence', SVG_RASTER_CAPABILITIES, 'mp4');
    expect(rep.issues.some((i) => i.feature === 'transparency' && i.severity === 'warning')).toBe(true);
    q.compositions[0]!.background = 'rgba(0, 0, 0, 0.5)';
    expect(checkCompatibility(q, 'sequence', SVG_RASTER_CAPABILITIES, 'mp4').issues.some((i) => i.feature === 'transparency')).toBe(true);
    q.compositions[0]!.background = '#000000ff';
    expect(checkCompatibility(q, 'sequence', SVG_RASTER_CAPABILITIES, 'mp4').issues.some((i) => i.feature === 'transparency')).toBe(false);
    const gif = checkCompatibility(project, 'sequence', { ...SVG_RASTER_CAPABILITIES, formats: ['mp4'] }, 'gif');
    expect(gif.compatible).toBe(false);
  });
});

describe('presets', () => {
  it('every preset applies to a fresh composition and produces a valid timeline', () => {
    for (const preset of PRESETS) {
      const p = newProject({ name: preset.id, composition: { width: preset.preview.width, height: preset.preview.height, duration: preset.preview.duration } });
      const compositionId = p.compositions[0]!.id;
      const layerId = preset.kind === 'layer' ? addLayer(p, compositionId, structuredClone(preset.preview.subject!)).id : undefined;
      applyPreset({ project: p, compositionId }, preset.id, preset.preview.params, layerId);
      const errors = validateTimeline(p).filter((i) => i.severity === 'error');
      expect(errors, preset.id).toEqual([]);
    }
  });

  it('rejects invalid preset parameters with the parameter path', () => {
    const p = newProject({ name: 'x' });
    expect(() => applyPreset({ project: p, compositionId: p.compositions[0]!.id }, 'kinetic-typography', { lines: 'not-an-array' })).toThrow(/lines/);
  });
});

describe('easing export', () => {
  it('maps easings to CSS/Reanimated with measured error and flags non-exact mappings', () => {
    expect(exportEasing('linear', 500)).toMatchObject({ css: 'linear', exact: true });
    const cubic = exportEasing('easeOutCubic', 500);
    expect(cubic.css).toMatch(/^cubic-bezier/);
    expect(cubic.maxError!).toBeLessThan(0.03);
    expect(exportEasing('easeOutBounce', 500).css).toBeNull();
    expect(exportEasing({ type: 'spring', stiffness: 100, damping: 10, mass: 1, velocity: 0 }, 500).exact).toBe(false);
  });
});

describe('beat detection', () => {
  it('finds the onsets and tempo of a 120 BPM click track', async () => {
    const wav = path.join(tmp, 'clicks.wav');
    // 4 s of 1 kHz clicks (20 ms) every 0.5 s on a quiet noise floor.
    await runProcess('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,0.5),0.02),0.8*sin(2*PI*1000*t),0.003*random(0))':s=22050:d=4", wav], { timeoutMs: 30_000 });
    const beats = await detectBeats(wav);
    expect(beats.bpm).not.toBeNull();
    expect(Math.abs(beats.bpm! - 120)).toBeLessThanOrEqual(2);
    expect(beats.onsets.length).toBeGreaterThanOrEqual(7);
    for (const t of beats.onsets) expect(Math.abs(t / 0.5 - Math.round(t / 0.5))).toBeLessThan(0.1);
  });
});
