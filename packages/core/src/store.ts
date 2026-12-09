import fs from 'node:fs';
import path from 'node:path';
import { migrateProject, parseProject, SCENE_SPEC_VERSION, type Project } from '@motion-graphics-mcp/scene-schema';
import { MgmError } from './errors.js';

export const PROJECT_FILE = 'project.mgm.json';
export const META_DIR = '.mgm';
const HISTORY_LIMIT = 200;

export interface HistoryEntry {
  revision: number;
  message: string;
  timestamp: string;
  file: string;
}

export function projectFile(dir: string): string {
  return path.join(dir, PROJECT_FILE);
}

export function isProjectDir(dir: string): boolean {
  return fs.existsSync(projectFile(dir));
}

export interface LoadedProject {
  project: Project;
  /** The file's SceneSpec version when it was upgraded on load, otherwise null. */
  migratedFrom: string | null;
  /** Upgrade steps applied on load (empty when the file was current). */
  migrations: string[];
}

/** Read, migrate and validate a project from disk. */
export function loadProject(dir: string): Project {
  return loadProjectDetailed(dir).project;
}

/**
 * Like loadProject, and also reports whether the file was upgraded from an older SceneSpec version.
 * The upgrade happens in memory; the file is rewritten in the current version on the next save.
 */
export function loadProjectDetailed(dir: string): LoadedProject {
  const file = projectFile(dir);
  if (!fs.existsSync(file)) {
    throw new MgmError('NOT_FOUND', `No ${PROJECT_FILE} in ${dir}`, { hint: 'Call create_project first, or pass the directory that contains project.mgm.json.' });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new MgmError('INVALID_INPUT', `${file} is not valid JSON`, { cause: err, hint: 'Restore a previous revision with restore_project_revision.' });
  }
  const { value, from, applied } = migrateOrThrow(raw, file);
  const parsed = parseProject(value);
  if (!parsed.ok) {
    throw new MgmError('INVALID_INPUT', `${file} does not match SceneSpec ${SCENE_SPEC_VERSION}`, { details: parsed.issues.slice(0, 30) });
  }
  return { project: parsed.project, migratedFrom: from, migrations: applied };
}

/** Upgrade a raw document to the current SceneSpec version, or throw an actionable error. */
function migrateOrThrow(raw: unknown, source: string): { value: unknown; from: string | null; applied: string[] } {
  const result = migrateProject(raw);
  if (!result.ok) {
    throw new MgmError('UNSUPPORTED_FEATURE', `${source}: ${result.message}`, {
      hint: result.reason === 'newer' ? 'Update motion-graphics-mcp to open this project.' : `Supported: SceneSpec ${SCENE_SPEC_VERSION} and the versions it can upgrade from.`,
      details: { specVersion: result.version, supported: SCENE_SPEC_VERSION },
    });
  }
  return result;
}

function atomicWrite(file: string, data: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data, 'utf8');
  fs.renameSync(tmp, file);
}

/** Revision of the project file currently on disk, or null when it is missing or unreadable. */
function diskRevision(file: string): number | null {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { revision?: unknown };
    return typeof raw.revision === 'number' ? raw.revision : null;
  } catch {
    return null;
  }
}

/**
 * Persist a project. Every save bumps the revision and stores a snapshot in .mgm/history,
 * making all edits non-destructive (any revision can be restored).
 *
 * Optimistic concurrency: `project.revision` must equal the revision on disk. If another process
 * (the CLI, a studio, a second server) saved in between, nothing is written and a CONFLICT is thrown,
 * so its edit is never silently overwritten.
 */
export function saveProject(dir: string, project: Project, message: string, now: () => Date = () => new Date()): Project {
  const parsed = parseProject(project);
  if (!parsed.ok) {
    throw new MgmError('INVALID_INPUT', 'Refusing to save an invalid project', { details: parsed.issues.slice(0, 30) });
  }
  const onDisk = diskRevision(projectFile(dir));
  if (onDisk !== null && onDisk !== project.revision) {
    throw new MgmError('CONFLICT', `The project changed on disk: it is at revision ${onDisk}, but this edit was based on revision ${project.revision}`, {
      hint: 'Another process saved the project in the meantime. Nothing was written: repeat the edit to apply it to the latest revision.',
      details: { diskRevision: onDisk, baseRevision: project.revision },
    });
  }
  const next: Project = { ...parsed.project, revision: project.revision + 1, updatedAt: now().toISOString() };
  const json = JSON.stringify(next, null, 2) + '\n';
  atomicWrite(projectFile(dir), json);
  const histDir = path.join(dir, META_DIR, 'history');
  const histFile = path.join(histDir, `r${String(next.revision).padStart(6, '0')}.json`);
  atomicWrite(histFile, JSON.stringify({ revision: next.revision, message, timestamp: next.updatedAt, project: next }));
  pruneHistory(histDir);
  return next;
}

function pruneHistory(histDir: string): void {
  const files = fs.readdirSync(histDir).filter((f) => /^r\d+\.json$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - HISTORY_LIMIT))) fs.rmSync(path.join(histDir, f), { force: true });
}

export function listHistory(dir: string): HistoryEntry[] {
  const histDir = path.join(dir, META_DIR, 'history');
  if (!fs.existsSync(histDir)) return [];
  return fs
    .readdirSync(histDir)
    .filter((f) => /^r\d+\.json$/.test(f))
    .sort()
    .map((f) => {
      const data = JSON.parse(fs.readFileSync(path.join(histDir, f), 'utf8')) as { revision: number; message: string; timestamp: string };
      return { revision: data.revision, message: data.message, timestamp: data.timestamp, file: f };
    });
}

export function readRevision(dir: string, revision: number): Project {
  const file = path.join(dir, META_DIR, 'history', `r${String(revision).padStart(6, '0')}.json`);
  if (!fs.existsSync(file)) throw new MgmError('NOT_FOUND', `Revision ${revision} not found`, { hint: 'Use get_project_status to list available revisions.' });
  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { project: unknown };
  // History snapshots keep the SceneSpec version they were saved with, so old revisions are upgraded too.
  const parsed = parseProject(migrateOrThrow(data.project, `Revision ${revision}`).value);
  if (!parsed.ok) throw new MgmError('INVALID_INPUT', `Revision ${revision} is corrupted`, { details: parsed.issues });
  return parsed.project;
}

export const ACTIVITY_FILE = 'activity.jsonl';
export const ACTIVITY_ROTATED_FILE = 'activity.1.jsonl';
/** The activity log is rotated once it reaches this size, keeping one previous file. */
export const ACTIVITY_MAX_BYTES = 5 * 1024 * 1024;

/** Append a structured activity record (consumed by the studio's activity log). */
export function appendActivity(dir: string, entry: Record<string, unknown>, maxBytes: number = ACTIVITY_MAX_BYTES): void {
  const file = path.join(dir, META_DIR, ACTIVITY_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    // No log yet.
  }
  if (size >= maxBytes) fs.renameSync(file, path.join(dir, META_DIR, ACTIVITY_ROTATED_FILE));
  fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
}

export function ensureProjectDirs(dir: string): void {
  for (const sub of ['assets', 'renders', 'reports', path.join(META_DIR, 'history'), path.join(META_DIR, 'cache')]) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
}
