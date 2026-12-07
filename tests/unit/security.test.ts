import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { findBinary, MgmError, runProcess, Workspace, loadProject, saveProject, newProject, listHistory, readRevision, ensureProjectDirs } from '@motion-graphics-mcp/core';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-sec-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('workspace sandbox', () => {
  const root = path.join(tmp, 'root');
  const ws = new Workspace([root]);
  const code = (fn: () => unknown) => {
    try {
      fn();
      return null;
    } catch (e) {
      return (e as MgmError).code;
    }
  };

  it('resolves relative paths inside the root', () => {
    expect(ws.resolve('a/b.json')).toBe(path.join(fs.realpathSync(root), 'a/b.json'));
  });

  it('rejects traversal, absolute escapes and null bytes', () => {
    expect(code(() => ws.resolve('../outside'))).toBe('PATH_OUTSIDE_WORKSPACE');
    expect(code(() => ws.resolve('a/../../outside'))).toBe('PATH_OUTSIDE_WORKSPACE');
    expect(code(() => ws.resolve('/etc/passwd'))).toBe('PATH_OUTSIDE_WORKSPACE');
    expect(code(() => ws.resolve('ok\0.txt'))).toBe('INVALID_INPUT');
  });

  it('rejects symlinks that point outside the root', () => {
    const outside = path.join(tmp, 'secret');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'x.txt'), 'secret');
    fs.symlinkSync(outside, path.join(root, 'link'));
    expect(code(() => ws.resolve('link/x.txt'))).toBe('PATH_OUTSIDE_WORKSPACE');
    expect(code(() => ws.resolve('link/new-file.txt'))).toBe('PATH_OUTSIDE_WORKSPACE');
  });

  it('resolveInside keeps paths within a project directory', () => {
    const proj = path.join(root, 'proj');
    fs.mkdirSync(proj, { recursive: true });
    expect(code(() => ws.resolveInside(proj, '../other/file'))).toBe('PATH_OUTSIDE_WORKSPACE');
    expect(fs.realpathSync(path.dirname(path.dirname(ws.resolveInside(proj, 'assets/a.png'))))).toBe(fs.realpathSync(proj));
  });
});

describe('subprocess allowlist', () => {
  it('refuses executables that are not allowlisted, even through a cast', () => {
    expect(() => findBinary('rm' as never)).toThrow(/allowlist/);
    expect(() => findBinary('sh' as never)).toThrow(/allowlist/);
  });

  it('passes arguments without a shell (metacharacters are inert)', async () => {
    const marker = path.join(tmp, 'pwned');
    const r = await runProcess('ffprobe', ['-v', 'error', `; touch ${marker}`], { timeoutMs: 20_000 });
    expect(r.code).not.toBe(0);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('enforces timeouts', async () => {
    const started = Date.now();
    await expect(runProcess('ffmpeg', ['-hide_banner', '-f', 'lavfi', '-i', 'anullsrc', '-f', 'null', '-'], { timeoutMs: 400 })).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

describe('project store (non-destructive history)', () => {
  it('saves revisions, lists history and restores earlier states', () => {
    const dir = path.join(tmp, 'store');
    ensureProjectDirs(dir);
    const p = newProject({ name: 'Store' });
    saveProject(dir, p, 'one');
    const loaded = loadProject(dir);
    loaded.description = 'changed';
    saveProject(dir, loaded, 'two');
    const hist = listHistory(dir);
    expect(hist.map((h) => h.revision)).toEqual([1, 2]);
    expect(readRevision(dir, 1).description).toBe('');
    expect(loadProject(dir).description).toBe('changed');
    expect(loadProject(dir).revision).toBe(2);
  });

  it('refuses to load an invalid project file with a precise error', () => {
    const dir = path.join(tmp, 'bad');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'project.mgm.json'), JSON.stringify({ specVersion: '1.0.0', name: 5 }));
    expect(() => loadProject(dir)).toThrow();
  });
});
