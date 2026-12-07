import { describe, expect, it } from 'vitest';
import { createLogger } from '@motion-graphics-mcp/core';
import { RenderJobManager } from '@motion-graphics-mcp/mcp-server';

const logger = createLogger({ level: 'error' });

describe('render job manager', () => {
  it('keeps only the most recent finished jobs', async () => {
    const jobs = new RenderJobManager(logger, 1, 3);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const job = jobs.start(`job ${i}`, '/tmp', async () => i);
      ids.push(job.id);
      await jobs.wait(job.id);
    }
    expect(jobs.list().map((j) => j.id)).toEqual(ids.slice(2));
    expect(jobs.get(ids[0]!)).toBeUndefined();
    expect(jobs.get(ids[4]!)?.result).toBe(4);
  });

  it('never drops queued or running jobs', async () => {
    const jobs = new RenderJobManager(logger, 1, 0);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const running = jobs.start('running', '/tmp', () => gate);
    const queued = jobs.start('queued', '/tmp', async () => 'done');
    expect(jobs.get(running.id)?.status).toBe('running');
    expect(jobs.get(queued.id)?.status).toBe('queued');
    release();
    await jobs.wait(queued.id);
    // maxFinished = 0: both are dropped once finished.
    expect(jobs.list()).toEqual([]);
  });
});
