#!/usr/bin/env node
// Generates docs/tools.md from the running server's tool list (names, descriptions, input schemas).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { registeredTools } = await import(path.join(root, 'apps/mcp-server/dist/toolkit.js'));
const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-docs-'));
const client = new Client({ name: 'gen-tool-docs', version: '0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'apps/mcp-server/dist/index.js'), '--root', ws], stderr: 'ignore' }));
const { tools } = await client.listTools();
await client.close();
fs.rmSync(ws, { recursive: true, force: true });

// registeredTools in this process is empty (the server ran in a child); recover categories from module order.
const { createServer } = await import(path.join(root, 'apps/mcp-server/dist/server.js'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mgm-docs-'));
createServer({ roots: [tmp], logger: { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } } });
fs.rmSync(tmp, { recursive: true, force: true });
const category = new Map(registeredTools.map((t) => [t.name, t.category]));

const order = ['project', 'layer', 'animation', 'assets', 'render', 'qa', 'utilities'];
const titles = { project: 'Project, scenes & compositions', layer: 'Layers', animation: 'Animation', assets: 'Assets', render: 'Preview, render & export', qa: 'Visual QA', utilities: 'Utilities & capabilities' };
const out = ['# Tool reference', '', `Generated from the server (${tools.length} tools) by \`node scripts/gen-tool-docs.mjs\`. Every tool returns the envelope \`{ ok, data?, warnings?, error?: { code, message, hint?, details? } }\` as structured content, mirrored as JSON text; tools that produce pictures also return PNG image content.`, ''];
for (const cat of order) {
  const list = tools.filter((t) => category.get(t.name) === cat);
  out.push(`## ${titles[cat]}`, '');
  for (const t of list) {
    const props = Object.entries(t.inputSchema.properties ?? {});
    const req = new Set(t.inputSchema.required ?? []);
    const destructive = t.annotations?.destructiveHint ? ('confirm' in (t.inputSchema.properties ?? {}) ? '**destructive: requires `confirm: true`**' : '**destructive**') : null;
    const flags = [t.annotations?.readOnlyHint ? 'read-only' : null, destructive].filter(Boolean);
    out.push(`### \`${t.name}\``, '', t.description, '');
    if (flags.length) out.push(`_${flags.join(' · ')}_`, '');
    if (props.length) {
      out.push('| Parameter | Type | Description |', '| --- | --- | --- |');
      for (const [name, s] of props) {
        const type = s.enum ? s.enum.map((e) => `\`${e}\``).join(' \\| ') : s.type ?? (s.anyOf ? 'union' : 'object');
        out.push(`| \`${name}\`${req.has(name) ? '' : '?'} | ${type}${s.default !== undefined ? ` (default \`${JSON.stringify(s.default)}\`)` : ''} | ${(s.description ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`);
      }
      out.push('');
    }
  }
}
fs.writeFileSync(path.join(root, 'docs/tools.md'), out.join('\n') + '\n');
console.log(`docs/tools.md: ${tools.length} tools`);
