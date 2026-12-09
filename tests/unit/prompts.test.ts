import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createLogger } from '@motion-graphics-mcp/core';
import { createServer, loadSkill, SKILLS_DIR } from '@motion-graphics-mcp/mcp-server';

const repo = path.resolve(import.meta.dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-prompts-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const logger = createLogger({ level: 'error' });

async function connect(toolsets?: string[]) {
  const { server } = createServer({ roots: [tmp], logger, ...(toolsets ? { toolsets } : {}) });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'prompts-test', version: '0' });
  await client.connect(clientSide);
  return client;
}

function text(r: { messages: Array<{ role: string; content: { type: string; text?: string } }> }): string {
  expect(r.messages).toHaveLength(1);
  expect(r.messages[0]!.role).toBe('user');
  return r.messages[0]!.content.text!;
}

describe('skills', () => {
  it('reads the skill files of the repository, front matter apart from the body', () => {
    expect(SKILLS_DIR).toBe(path.join(repo, 'skills'));
    for (const name of ['motion-design', 'lottie-export']) {
      const skill = loadSkill(name)!;
      expect(skill.name).toBe(name);
      expect(skill.description.length).toBeGreaterThan(50);
      expect(skill.body.startsWith('# ')).toBe(true);
      expect(skill.body).not.toMatch(/^name: /m);
    }
    expect(loadSkill('no-such-skill')).toBeNull();
  });

  it('names only tools the server has', async () => {
    const client = await connect();
    const tools = new Set((await client.listTools()).tools.map((t) => t.name));
    for (const name of ['motion-design', 'lottie-export']) {
      const mentioned = [...loadSkill(name)!.body.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]!);
      const unknown = mentioned.filter((m) => !tools.has(m));
      expect(unknown, name).toEqual([]);
    }
    await client.close();
  });

  it('ships trigger evals that never send one prompt to both skills', () => {
    type Case = { query: string; should_trigger: boolean; reason: string };
    const triggers = new Map<string, Set<string>>();
    for (const name of ['motion-design', 'lottie-export']) {
      const dir = path.join(SKILLS_DIR, name, 'evals');
      expect(fs.existsSync(path.join(dir, 'output-rubric.md')), name).toBe(true);
      const cases = JSON.parse(fs.readFileSync(path.join(dir, 'trigger-prompts.json'), 'utf8')) as Case[];
      for (const c of cases) {
        expect(Object.keys(c).sort(), name).toEqual(['query', 'reason', 'should_trigger']);
        expect(typeof c.should_trigger, c.query).toBe('boolean');
        expect(c.query.length * c.reason.length, c.query).toBeGreaterThan(0);
      }
      expect(new Set(cases.map((c) => c.query)).size, `${name}: duplicate queries`).toBe(cases.length);
      expect(cases.some((c) => c.should_trigger) && cases.some((c) => !c.should_trigger), name).toBe(true);
      for (const c of cases) if (c.should_trigger) triggers.set(c.query, new Set([...(triggers.get(c.query) ?? []), name]));
    }
    const both = [...triggers].filter(([, skills]) => skills.size > 1).map(([q]) => q);
    expect(both).toEqual([]);
  });
});

describe('prompts', () => {
  it('offers each skill as a prompt with its description', async () => {
    const client = await connect();
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(['lottie-export', 'motion-design']);
    const lottie = prompts.find((p) => p.name === 'lottie-export')!;
    expect(lottie.description).toBe(loadSkill('lottie-export')!.description);
    expect(lottie.arguments?.map((a) => [a.name, a.required ?? false])).toEqual([
      ['project', false],
      ['target', false],
    ]);
    await client.close();
  });

  it('returns the guide alone, or the guide followed by the request', async () => {
    const client = await connect();
    const body = loadSkill('lottie-export')!.body;
    expect(text(await client.getPrompt({ name: 'lottie-export' }))).toBe(body);

    const full = text(await client.getPrompt({ name: 'lottie-export', arguments: { project: 'demo', target: 'main' } }));
    expect(full.startsWith(body)).toBe(true);
    expect(full).toMatch(/export composition "main" of the project at demo to Lottie/);

    const noTarget = text(await client.getPrompt({ name: 'lottie-export', arguments: { project: 'demo' } }));
    expect(noTarget).toMatch(/the main composition \(find its id with inspect_project\)/);

    const brief = text(await client.getPrompt({ name: 'motion-design', arguments: { brief: 'a 3 s logo reveal' } }));
    expect(brief).toMatch(/make this: a 3 s logo reveal$/);
    await client.close();
  });

  it('leaves out the Lottie guide when the lottie toolset is off', async () => {
    const client = await connect(['render']);
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(['motion-design']);
    expect(client.getInstructions()).toMatch(/tools and prompts of the .*lottie.* groups are not available/);
    await client.close();
  });
});
