import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkMigrationChain, compareVersions, migrateProject, MIGRATIONS, SCENE_SPEC_VERSION, type Migration } from '@motion-graphics-mcp/scene-schema';
import { ensureProjectDirs, loadProject, loadProjectDetailed, MgmError, newProject, readRevision, saveProject } from '@motion-graphics-mcp/core';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-migrate-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

// A made-up history: 0.8.0 renamed "title" to "name", 0.9.0 added "settings".
const chain: Migration[] = [
  { from: '0.8.0', to: '0.9.0', description: 'rename title to name', migrate: ({ title, ...doc }) => ({ ...doc, name: title }) },
  { from: '0.9.0', to: '1.0.0', description: 'add settings', migrate: (doc) => ({ ...doc, settings: { defaultRenderer: 'svg-raster' } }) },
];

describe('SceneSpec migrations', () => {
  it('leaves a current document untouched', () => {
    const doc = { specVersion: '1.0.0', name: 'x' };
    const r = migrateProject(doc, chain, '1.0.0');
    expect(r).toEqual({ ok: true, value: doc, from: null, applied: [] });
  });

  it('applies every step in order and sets the version, without mutating the input', () => {
    const doc = { specVersion: '0.8.0', title: 'Old' };
    const r = migrateProject(doc, chain, '1.0.0');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toEqual({ specVersion: '1.0.0', name: 'Old', settings: { defaultRenderer: 'svg-raster' } });
    expect(r.from).toBe('0.8.0');
    expect(r.applied).toHaveLength(2);
    expect(doc).toEqual({ specVersion: '0.8.0', title: 'Old' });
  });

  it('starts partway through the chain', () => {
    const r = migrateProject({ specVersion: '0.9.0', name: 'Mid' }, chain, '1.0.0');
    expect(r.ok && r.applied).toEqual(['0.9.0 → 1.0.0: add settings']);
  });

  it('refuses documents from a newer version, and old versions without an upgrade path', () => {
    expect(migrateProject({ specVersion: '1.2.0' }, chain, '1.0.0')).toMatchObject({ ok: false, reason: 'newer' });
    expect(migrateProject({ specVersion: '0.5.0' }, chain, '1.0.0')).toMatchObject({ ok: false, reason: 'unknown' });
    expect(migrateProject({ specVersion: 'banana' }, chain, '1.0.0')).toMatchObject({ ok: false, reason: 'unknown' });
  });

  it('compares versions numerically, not as strings', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0', '1.0.0')).toBeNull();
  });

  it('detects broken chains', () => {
    expect(checkMigrationChain(chain, '1.0.0')).toEqual([]);
    expect(checkMigrationChain([chain[0]!], '1.0.0')).toEqual(['The chain ends at 0.9.0, not at the current version 1.0.0']);
    expect(checkMigrationChain([chain[1]!, chain[0]!], '1.0.0')[0]).toMatch(/Gap after step 0/);
  });

  it('ships a sound chain that ends at the current version', () => {
    expect(checkMigrationChain(MIGRATIONS, SCENE_SPEC_VERSION)).toEqual([]);
  });
});

describe('project store and SceneSpec versions', () => {
  const dir = path.join(tmp, 'store');
  ensureProjectDirs(dir);
  saveProject(dir, newProject({ name: 'Versions' }), 'one');

  it('reports that a current file was not upgraded', () => {
    expect(loadProjectDetailed(dir)).toMatchObject({ migratedFrom: null, migrations: [] });
  });

  it('refuses a project written by a newer version with an actionable error', () => {
    const newer = path.join(tmp, 'newer');
    fs.mkdirSync(newer, { recursive: true });
    fs.writeFileSync(path.join(newer, 'project.mgm.json'), JSON.stringify({ ...loadProject(dir), specVersion: '99.0.0' }));
    let err: MgmError | null = null;
    try {
      loadProject(newer);
    } catch (e) {
      err = e as MgmError;
    }
    expect(err?.code).toBe('UNSUPPORTED_FEATURE');
    expect(err?.hint).toMatch(/Update motion-graphics-mcp/);
  });

  it('upgrades a 1.0.0 project: shape layers default to nonzero fill and auto morphing', () => {
    // A 1.0.0 file as written before fillRule and morph existed (a bundled example).
    const example = path.join(import.meta.dirname, '../../examples/svg-shape-morph');
    const raw = JSON.parse(fs.readFileSync(path.join(example, 'project.mgm.json'), 'utf8'));
    const v100 = path.join(tmp, 'v100');
    fs.mkdirSync(v100, { recursive: true });
    fs.writeFileSync(path.join(v100, 'project.mgm.json'), JSON.stringify({ ...raw, specVersion: '1.0.0' }));
    const loaded = loadProjectDetailed(v100);
    expect(loaded.migratedFrom).toBe('1.0.0');
    expect(loaded.project.specVersion).toBe(SCENE_SPEC_VERSION);
    const shapes = loaded.project.compositions.flatMap((c) => c.layers).filter((l) => l.type === 'shape');
    expect(shapes.length).toBeGreaterThan(0);
    for (const l of shapes) {
      if (l.type !== 'shape') continue;
      expect(l.fillRule).toBe('nonzero');
      if (l.shape.kind === 'path') expect(l.shape.morph).toBe('auto');
    }
  });

  it('upgrades a 1.1.0 project: compositions start with no slots', () => {
    const example = path.join(import.meta.dirname, '../../examples/bottom-nav-notch');
    const raw = JSON.parse(fs.readFileSync(path.join(example, 'project.mgm.json'), 'utf8'));
    const v110 = path.join(tmp, 'v110');
    fs.mkdirSync(v110, { recursive: true });
    fs.writeFileSync(path.join(v110, 'project.mgm.json'), JSON.stringify({ ...raw, specVersion: '1.1.0' }));
    const loaded = loadProjectDetailed(v110);
    expect(loaded.migratedFrom).toBe('1.1.0');
    expect(loaded.migrations).toEqual(['1.1.0 → 1.2.0: compositions gain slots (default none): values apps can change at runtime in exported Lottie files']);
    expect(loaded.project.compositions.every((c) => Array.isArray(c.slots) && c.slots.length === 0)).toBe(true);
  });

  it('runs history snapshots through the same upgrade path', () => {
    const snapshot = path.join(dir, '.mgm', 'history', 'r000001.json');
    const data = JSON.parse(fs.readFileSync(snapshot, 'utf8'));
    data.project.specVersion = '99.0.0';
    fs.writeFileSync(snapshot, JSON.stringify(data));
    expect(() => readRevision(dir, 1)).toThrow(/newer than this build supports/);
  });
});
