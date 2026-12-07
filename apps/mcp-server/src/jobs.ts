import { randomUUID } from 'node:crypto';
import { toMgmError, type Logger } from '@motion-graphics-mcp/core';
import type { RenderProgress } from '@motion-graphics-mcp/renderer-sdk';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface RenderJob<R = unknown> {
  id: string;
  label: string;
  status: JobStatus;
  progress: RenderProgress | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  result: R | null;
  error: { code: string; message: string; hint?: string } | null;
  projectDir: string;
}

interface InternalJob extends RenderJob {
  controller: AbortController;
  run: (signal: AbortSignal, onProgress: (p: RenderProgress) => void) => Promise<unknown>;
  done: Promise<void>;
  resolveDone: () => void;
}

/** In-process render queue with cancellation and bounded concurrency. */
export class RenderJobManager {
  private jobs = new Map<string, InternalJob>();
  private running = 0;

  constructor(
    private logger: Logger,
    private maxConcurrent: number,
  ) {}

  start<R>(label: string, projectDir: string, run: (signal: AbortSignal, onProgress: (p: RenderProgress) => void) => Promise<R>): RenderJob<R> {
    let resolveDone!: () => void;
    const job: InternalJob = {
      id: randomUUID().slice(0, 8),
      label,
      status: 'queued',
      progress: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
      projectDir,
      controller: new AbortController(),
      run,
      done: new Promise<void>((r) => (resolveDone = r)),
      resolveDone: () => resolveDone(),
    };
    this.jobs.set(job.id, job);
    this.pump();
    return this.view(job) as RenderJob<R>;
  }

  private pump(): void {
    for (const job of this.jobs.values()) {
      if (this.running >= this.maxConcurrent) return;
      if (job.status !== 'queued') continue;
      this.running++;
      job.status = 'running';
      job.startedAt = new Date().toISOString();
      this.logger.info('render job started', { job: job.id, label: job.label });
      job
        .run(job.controller.signal, (p) => {
          job.progress = p;
        })
        .then((result) => {
          job.result = result;
          job.status = 'completed';
        })
        .catch((err: unknown) => {
          const e = toMgmError(err);
          job.status = job.controller.signal.aborted || e.code === 'CANCELLED' ? 'cancelled' : 'failed';
          job.error = { code: e.code, message: e.message, ...(e.hint ? { hint: e.hint } : {}) };
          this.logger.warn('render job ended', { job: job.id, status: job.status, error: e.message });
        })
        .finally(() => {
          job.finishedAt = new Date().toISOString();
          this.running--;
          job.resolveDone();
          this.pump();
        });
    }
  }

  get(id: string): RenderJob | undefined {
    const job = this.jobs.get(id);
    return job ? this.view(job) : undefined;
  }

  list(): RenderJob[] {
    return [...this.jobs.values()].map((j) => this.view(j));
  }

  async wait(id: string): Promise<RenderJob | undefined> {
    const job = this.jobs.get(id);
    if (!job) return undefined;
    await job.done;
    return this.view(job);
  }

  cancel(id: string): RenderJob | undefined {
    const job = this.jobs.get(id);
    if (!job) return undefined;
    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.finishedAt = new Date().toISOString();
      job.resolveDone();
    } else if (job.status === 'running') job.controller.abort();
    return this.view(job);
  }

  cancelAll(): void {
    for (const job of this.jobs.values()) if (job.status === 'running' || job.status === 'queued') this.cancel(job.id);
  }

  private view(job: InternalJob): RenderJob {
    const { controller: _c, run: _r, done: _d, resolveDone: _rd, ...rest } = job;
    return { ...rest };
  }
}
