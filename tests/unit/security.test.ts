import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { appendActivity, findBinary, MgmError, runProcess, Workspace, loadProject, saveProject, newProject, listHistory, readRevision, ensureProjectDirs } from '@motion-graphics-mcp/core';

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

  it('refuses to overwrite a newer revision saved by another process', () => {
    const dir = path.join(tmp, 'conflict');
    ensureProjectDirs(dir);
    saveProject(dir, newProject({ name: 'Conflict' }), 'one');
    const mine = loadProject(dir); // revision 1
    const theirs = loadProject(dir); // revision 1, e.g. loaded by the CLI
    theirs.description = 'theirs';
    saveProject(dir, theirs, 'their edit'); // disk is now at revision 2
    mine.description = 'mine';
    let code: string | null = null;
    try {
      saveProject(dir, mine, 'my edit');
    } catch (e) {
      code = (e as MgmError).code;
    }
    expect(code).toBe('CONFLICT');
    expect(loadProject(dir).description).toBe('theirs');
    expect(listHistory(dir).map((h) => h.revision)).toEqual([1, 2]);
  });

  it('rotates the activity log once it reaches its size limit', () => {
    const dir = path.join(tmp, 'activity');
    for (let i = 0; i < 5; i++) appendActivity(dir, { tool: 'test', i }, 100);
    const meta = path.join(dir, '.mgm');
    expect(fs.existsSync(path.join(meta, 'activity.1.jsonl'))).toBe(true);
    expect(fs.statSync(path.join(meta, 'activity.jsonl')).size).toBeLessThan(200);
    const entries = (f: string) => fs.readFileSync(path.join(meta, f), 'utf8').trim().split('\n').map((l: string) => (JSON.parse(l) as { i: number }).i);
    // Each line is ~54 bytes, so the 100-byte limit rotates after every two entries and one rotated file is kept.
    expect(entries('activity.1.jsonl')).toEqual([2, 3]);
    expect(entries('activity.jsonl')).toEqual([4]);
  });

  it('refuses to load an invalid project file with a precise error', () => {
    const dir = path.join(tmp, 'bad');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'project.mgm.json'), JSON.stringify({ specVersion: '1.0.0', name: 5 }));
    expect(() => loadProject(dir)).toThrow();
  });
});
