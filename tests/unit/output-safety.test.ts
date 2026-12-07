import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { addLayer, ensureProjectDirs, newProject, saveProject } from '@motion-graphics-mcp/core';
import { clearFrameFiles, frameFileName, listFrameFiles, SvgRasterRenderer } from '@motion-graphics-mcp/renderers';
import { exportProject } from '@motion-graphics-mcp/exporters';

// Frame sequences may be written into an existing folder chosen by the user. Replacing or cleaning up
// a sequence must only ever touch frame_NNNNNN.<ext> files, never other files or the folder itself.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-output-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const dir = path.join(tmp, 'project');
ensureProjectDirs(dir);
const draft = newProject({ name: 'Out', composition: { width: 64, height: 64, fps: 10, duration: 0.5, background: '#000000' } });
addLayer(draft, undefined, { type: 'shape', shape: { kind: 'rect', width: 20, height: 20 }, fill: '#ff0000' });
const project = saveProject(dir, draft, 'test');
const renderer = new SvgRasterRenderer();

/** A folder holding an unrelated file plus a stale frame from an earlier, longer render. */
function folderWithStaleFrame(name: string): string {
  const out = path.join(tmp, name);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'notes.txt'), 'keep me');
  fs.writeFileSync(path.join(out, 'frame_000099.png'), 'stale');
  return out;
}

describe('frame file helpers', () => {
  it('only matches and removes frame_NNNNNN files of the given type', () => {
    const out = path.join(tmp, 'helpers');
    fs.mkdirSync(out, { recursive: true });
    for (const f of ['frame_000000.png', 'frame_000001.png', 'frame_000000.svg', 'frame_1.png', 'my-frame_000000.png', 'notes.txt']) fs.writeFileSync(path.join(out, f), '');
    expect(frameFileName(7)).toBe('frame_000007.png');
    expect(listFrameFiles(out, 'png').map((f) => path.basename(f))).toEqual(['frame_000000.png', 'frame_000001.png']);
    expect(clearFrameFiles(out, 'png')).toBe(2);
    expect(fs.readdirSync(out).sort()).toEqual(['frame_000000.svg', 'frame_1.png', 'my-frame_000000.png', 'notes.txt']);
    expect(listFrameFiles(path.join(tmp, 'does-not-exist'))).toEqual([]);
  });
});

describe('png-sequence output into an existing folder', () => {
  it('replaces the previous frames and keeps every other file', async () => {
    const out = folderWithStaleFrame('existing');
    const r = await renderer.renderVideo({ project, projectDir: dir, target: 'sequence', format: 'png-sequence', output: out });
    expect(r.frames).toBe(5);
    expect(fs.readFileSync(path.join(out, 'notes.txt'), 'utf8')).toBe('keep me');
    expect(listFrameFiles(out).map((f) => path.basename(f))).toEqual([0, 1, 2, 3, 4].map((n) => frameFileName(n)));
  });

  it('on cancel removes only the frames it wrote and keeps the folder', async () => {
    const out = folderWithStaleFrame('cancelled');
    const ctrl = new AbortController();
    const run = renderer.renderVideo({ project, projectDir: dir, target: 'sequence', format: 'png-sequence', output: out, concurrency: 1 }, (p) => {
      if (p.phase === 'rendering' && p.framesDone >= 2) ctrl.abort();
    }, ctrl.signal);
    await expect(run).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(fs.readdirSync(out)).toEqual(['notes.txt']);
  });

  it('on cancel removes a folder it created itself', async () => {
    const out = path.join(tmp, 'created-by-render');
    const ctrl = new AbortController();
    const run = renderer.renderVideo({ project, projectDir: dir, target: 'sequence', format: 'png-sequence', output: out, concurrency: 1 }, (p) => {
      if (p.phase === 'rendering' && p.framesDone >= 2) ctrl.abort();
    }, ctrl.signal);
    await expect(run).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(fs.existsSync(out)).toBe(false);
  });
});

describe('frame exports into an existing folder', () => {
  it('png-sequence lists only the frames of this export', async () => {
    const out = folderWithStaleFrame('export-png');
    const r = await exportProject(project, dir, { kind: 'png-sequence', target: 'sequence', outputDir: out }, () => '');
    expect(r.files.map((f) => path.basename(f))).toEqual([0, 1, 2, 3, 4].map((n) => frameFileName(n)));
    expect(fs.existsSync(path.join(out, 'notes.txt'))).toBe(true);
  });

  it('svg-frames replaces earlier SVG frames and keeps other files', async () => {
    const out = path.join(tmp, 'export-svg');
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'notes.txt'), 'keep me');
    fs.writeFileSync(path.join(out, 'frame_000099.svg'), 'stale');
    const r = await exportProject(project, dir, { kind: 'svg-frames', target: 'sequence', outputDir: out, endFrame: 1 }, () => '');
    expect(r.files.map((f) => path.basename(f))).toEqual(['frame_000000.svg', 'frame_000001.svg']);
    expect(fs.readdirSync(out).sort()).toEqual(['frame_000000.svg', 'frame_000001.svg', 'notes.txt']);
  });
});
