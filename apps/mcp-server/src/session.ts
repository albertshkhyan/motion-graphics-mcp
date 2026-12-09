import fs from 'node:fs';
import path from 'node:path';
import { appendActivity, isProjectDir, loadProject, MgmError, PROJECT_FILE, saveProject, type Logger, type Workspace } from '@motion-graphics-mcp/core';
import type { Project } from '@motion-graphics-mcp/scene-schema';
import { RenderJobManager } from './jobs.js';
import type { ToolCatalogEntry } from './toolkit.js';
import { TOOLSETS, type Toolset } from './toolsets.js';

/** Server-wide state: authorized workspace, the currently open project and render jobs. */
export class Session {
  currentDir: string | null = null;
  readonly jobs: RenderJobManager;
  /** Tool groups this server offers (--toolsets). */
  readonly toolsets: ReadonlySet<Toolset>;
  /** Tools registered on this server, in registration order. */
  readonly toolCatalog: ToolCatalogEntry[] = [];
  private locks = new Map<string, Promise<unknown>>();

  constructor(
    readonly workspace: Workspace,
    readonly logger: Logger,
    readonly options: { renderTimeoutMs: number; maxConcurrentRenders: number; toolsets?: ReadonlySet<Toolset> },
  ) {
    this.jobs = new RenderJobManager(logger, options.maxConcurrentRenders);
    this.toolsets = options.toolsets ?? new Set(TOOLSETS);
  }

  /** Resolve a project directory from an explicit path (dir or project.mgm.json) or the open project. */
  projectDir(input?: string): string {
    if (input) {
      let abs = this.workspace.resolve(input);
      if (path.basename(abs) === PROJECT_FILE) abs = path.dirname(abs);
      if (!isProjectDir(abs)) throw new MgmError('NOT_FOUND', `No project found at ${input}`, { hint: 'Pass the directory containing project.mgm.json, or call create_project.' });
      return abs;
    }
    if (!this.currentDir) throw new MgmError('NO_PROJECT_OPEN', 'No project is open', { hint: 'Call create_project or open_project first, or pass "project" explicitly.' });
    return this.currentDir;
  }

  load(input?: string): { dir: string; project: Project } {
    const dir = this.projectDir(input);
    return { dir, project: loadProject(dir) };
  }

  /** Serialise mutations per project directory so concurrent tool calls cannot lose edits. */
  private async withLock<T>(dir: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(dir) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => (release = r));
    this.locks.set(dir, prev.then(() => next));
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(dir) === next) this.locks.delete(dir);
    }
  }

  /**
   * Load → apply → validate → save as a new revision. The previous revision stays in history,
   * so every edit is non-destructive.
   */
  async mutate<T>(input: string | undefined, message: string, fn: (draft: Project, dir: string) => T | Promise<T>): Promise<{ result: T; project: Project; dir: string }> {
    const dir = this.projectDir(input);
    return this.withLock(dir, async () => {
      const draft = structuredClone(loadProject(dir));
      const result = await fn(draft, dir);
      const project = saveProject(dir, draft, message);
      return { result, project, dir };
    });
  }

  activity(dir: string | null, entry: Record<string, unknown>): void {
    if (!dir) return;
    try {
      appendActivity(dir, entry);
    } catch (err) {
      this.logger.warn('could not write activity log', { error: (err as Error).message });
    }
  }

  /** Resolve an output path inside the workspace, refusing to overwrite unless allowed. */
  outputPath(input: string | undefined, fallback: string, overwrite: boolean | undefined): string {
    const abs = input ? this.workspace.resolve(input) : fallback;
    if (fs.existsSync(abs) && !overwrite) {
      throw new MgmError('CONFIRMATION_REQUIRED', `Output ${abs} already exists`, { hint: 'Pass overwrite: true to replace it, or choose another output path.' });
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    return abs;
  }
}
