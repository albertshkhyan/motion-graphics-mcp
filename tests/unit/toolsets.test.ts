import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createLogger } from '@motion-graphics-mcp/core';
import { createServer, parseToolsets, TOOLSET_META_KEY, TOOLSETS } from '@motion-graphics-mcp/mcp-server';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-toolsets-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
const logger = createLogger({ level: 'error' });

/** Start a server in-process with the given toolsets and connect a client to it. */
async function connect(toolsets?: string[]) {
  const { server } = createServer({ roots: [tmp], logger, ...(toolsets ? { toolsets } : {}) });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'toolsets-test', version: '0' });
  await client.connect(clientSide);
  return client;
}

describe('parseToolsets', () => {
  it('enables everything by default or with "all"', () => {
    expect([...parseToolsets(undefined)]).toEqual([...TOOLSETS]);
    expect([...parseToolsets([])]).toEqual([...TOOLSETS]);
    expect([...parseToolsets(['render', 'all'])]).toEqual([...TOOLSETS]);
  });

  it('accepts comma-separated and repeated values, and always keeps project', () => {
    expect([...parseToolsets(['render, qa', 'layer'])].sort()).toEqual(['layer', 'project', 'qa', 'render']);
  });

  it('rejects unknown names instead of silently hiding tools', () => {
    expect(() => parseToolsets(['render,rendr'])).toThrow(/Unknown toolset: rendr/);
  });
});

describe('server with toolsets', () => {
  it('offers every tool by default, each tagged with its toolset', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(68);
    for (const t of tools) expect(TOOLSETS, t.name).toContain(t._meta?.[TOOLSET_META_KEY]);
    expect(client.getInstructions()).not.toMatch(/--toolsets/);
    await client.close();
  });

  it('offers only the chosen groups and says which are switched off', async () => {
    const client = await connect(['render']);
    const { tools } = await client.listTools();
    expect(new Set(tools.map((t) => t._meta?.[TOOLSET_META_KEY]))).toEqual(new Set(['project', 'render']));
    expect(tools.map((t) => t.name)).toContain('render_video');
    expect(tools.map((t) => t.name)).not.toContain('add_layer');
    expect(client.getInstructions()).toMatch(/layer, animation, assets, qa, lottie, utilities groups are not available/);
    // A disabled tool is not callable.
    const r = await client.callTool({ name: 'add_layer', arguments: {} });
    expect(r.isError).toBe(true);
    await client.close();
  });

  it('list_capabilities reports the catalog of this server only', async () => {
    const client = await connect(['utilities']);
    const r = await client.callTool({ name: 'list_capabilities', arguments: {} });
    const data = (r.structuredContent as { data: { tools: Array<{ category: string }>; toolsets: { enabled: string[]; disabled: string[] } } }).data;
    expect(data.toolsets.enabled).toEqual(['project', 'utilities']);
    expect(new Set(data.tools.map((t) => t.category))).toEqual(new Set(['project', 'utilities']));
    await client.close();
  });
});
