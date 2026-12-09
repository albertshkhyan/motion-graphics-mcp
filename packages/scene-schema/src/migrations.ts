import { SCENE_SPEC_VERSION } from './project.js';

/**
 * One upgrade step of a SceneSpec document, from exactly `from` to exactly `to`.
 * `migrate` receives a deep copy of the raw (not yet validated) document and returns the upgraded
 * document; `specVersion` is set to `to` afterwards, so a step does not need to set it.
 */
export interface Migration {
  from: string;
  to: string;
  description: string;
  migrate: (doc: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * The upgrade chain, oldest first. Each step's `to` is the next step's `from`, and the last `to` is
 * SCENE_SPEC_VERSION. When the schema changes: bump SCENE_SPEC_VERSION, append a step here, and add a
 * fixture test that loads a document of the previous version.
 *
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    from: '1.0.0',
    to: '1.1.0',
    description: 'shape layers gain fillRule (default "nonzero") and path shapes gain morph (default "auto"); the defaults keep 1.0.0 behaviour',
    migrate: (doc) => doc,
  },
  {
    from: '1.1.0',
    to: '1.2.0',
    description: 'compositions gain slots (default none): values apps can change at runtime in exported Lottie files',
    migrate: (doc) => doc,
  },
];

export type MigrationResult =
  | { ok: true; value: unknown; from: string | null; applied: string[] }
  | { ok: false; reason: 'newer' | 'unknown'; version: string; message: string };

function parseVersion(v: string): [number, number, number] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Negative when a < b, positive when a > b, 0 when equal. Null when either is not MAJOR.MINOR.PATCH. */
export function compareVersions(a: string, b: string): number | null {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  return 0;
}

/**
 * Bring a raw SceneSpec document up to `current` by applying migrations in order. The input is never
 * mutated. Documents without a string specVersion are passed through untouched, so schema validation
 * reports them precisely.
 */
export function migrateProject(raw: unknown, migrations: readonly Migration[] = MIGRATIONS, current: string = SCENE_SPEC_VERSION): MigrationResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: true, value: raw, from: null, applied: [] };
  const version = (raw as { specVersion?: unknown }).specVersion;
  if (typeof version !== 'string' || version === current) return { ok: true, value: raw, from: null, applied: [] };

  const cmp = compareVersions(version, current);
  if (cmp !== null && cmp > 0) {
    return { ok: false, reason: 'newer', version, message: `The project uses SceneSpec ${version}, which is newer than this build supports (${current}). It was written by a newer version of motion-graphics-mcp.` };
  }

  let doc = structuredClone(raw) as Record<string, unknown>;
  let at = version;
  const applied: string[] = [];
  for (let guard = 0; at !== current; guard++) {
    const step = migrations.find((m) => m.from === at);
    if (!step || guard >= migrations.length) {
      return { ok: false, reason: 'unknown', version, message: `There is no upgrade path from SceneSpec ${version} to ${current}.` };
    }
    doc = { ...step.migrate(doc), specVersion: step.to };
    applied.push(`${step.from} → ${step.to}: ${step.description}`);
    at = step.to;
  }
  return { ok: true, value: doc, from: version, applied };
}

/** Problems with a migration chain (gaps, wrong order, wrong end point). Empty when the chain is sound. */
export function checkMigrationChain(migrations: readonly Migration[] = MIGRATIONS, current: string = SCENE_SPEC_VERSION): string[] {
  const problems: string[] = [];
  migrations.forEach((m, i) => {
    if (compareVersions(m.from, m.to) === null) problems.push(`Step ${i} (${m.from} → ${m.to}) is not MAJOR.MINOR.PATCH`);
    else if (compareVersions(m.from, m.to)! >= 0) problems.push(`Step ${i} (${m.from} → ${m.to}) does not move forward`);
    const next = migrations[i + 1];
    if (next && next.from !== m.to) problems.push(`Gap after step ${i}: ${m.to} is followed by a step from ${next.from}`);
  });
  const last = migrations.at(-1);
  if (last && last.to !== current) problems.push(`The chain ends at ${last.to}, not at the current version ${current}`);
  return problems;
}
