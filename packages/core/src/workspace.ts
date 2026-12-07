import fs from 'node:fs';
import path from 'node:path';
import { MgmError } from './errors.js';

/**
 * Filesystem sandbox. Every path supplied by a client is resolved against the allowed roots,
 * symlinks are resolved, and access outside the roots is rejected.
 */
export class Workspace {
  readonly roots: string[];

  constructor(roots: string[]) {
    if (roots.length === 0) throw new MgmError('INVALID_INPUT', 'At least one workspace root is required');
    this.roots = roots.map((r) => {
      const abs = path.resolve(r);
      fs.mkdirSync(abs, { recursive: true });
      return fs.realpathSync.native(abs);
    });
  }

  get primaryRoot(): string {
    return this.roots[0]!;
  }

  /** Resolve a client-supplied path (absolute, or relative to the primary root) and assert it is inside a root. */
  resolve(input: string, relativeTo?: string): string {
    if (typeof input !== 'string' || input.length === 0) throw new MgmError('INVALID_INPUT', 'Path must be a non-empty string');
    if (input.includes('\0')) throw new MgmError('INVALID_INPUT', 'Path contains a null byte');
    const base = relativeTo ?? this.primaryRoot;
    const abs = path.resolve(base, input);
    const real = realpathOfNearestExisting(abs);
    if (!this.roots.some((root) => isInside(real, root))) {
      throw new MgmError('PATH_OUTSIDE_WORKSPACE', `Path "${input}" resolves outside the authorized workspace`, {
        hint: `Allowed roots: ${this.roots.join(', ')}. Start the server with --root <dir> (or MGM_WORKSPACE) to authorize another directory.`,
      });
    }
    return abs;
  }

  /** Resolve a path that must stay inside a specific directory (e.g. a project folder). */
  resolveInside(dir: string, input: string): string {
    const abs = this.resolve(input, dir);
    const real = realpathOfNearestExisting(abs);
    if (!isInside(real, realpathOfNearestExisting(dir))) {
      throw new MgmError('PATH_OUTSIDE_WORKSPACE', `Path "${input}" escapes the project directory`, {
        hint: 'Use a path relative to the project directory without ".." segments.',
      });
    }
    return abs;
  }

  contains(p: string): boolean {
    try {
      this.resolve(p);
      return true;
    } catch {
      return false;
    }
  }
}

export function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** realpath of the longest existing prefix, re-joined with the non-existing remainder. */
export function realpathOfNearestExisting(abs: string): string {
  let current = abs;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = fs.realpathSync.native(current);
      return path.join(real, ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return abs;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}
