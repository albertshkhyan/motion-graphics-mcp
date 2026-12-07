import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { toMgmError } from '@motion-graphics-mcp/core';
import { z } from 'zod';
import type { Session } from './session.js';
import { TOOLSET_META_KEY, type Toolset } from './toolsets.js';

/** Every tool returns the same structured envelope (also mirrored as JSON text for clients without structured output). */
export const ENVELOPE = {
  ok: z.boolean().describe('true on success'),
  data: z.unknown().optional().describe('Tool-specific result'),
  warnings: z.array(z.string()).optional().describe('Non-fatal issues the caller should know about'),
  error: z
    .object({ code: z.string(), message: z.string(), hint: z.string().optional(), details: z.unknown().optional() })
    .optional()
    .describe('Present when ok is false: machine-readable code, message and an actionable hint'),
};

export interface ToolOutput {
  data: unknown;
  warnings?: string[];
  images?: Array<{ data: Buffer; mime: 'image/png' }>;
  /** One-line human summary placed before the JSON payload. */
  summary?: string;
  /** Project directory for the activity log. */
  projectDir?: string | null;
}

export interface ToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/*
 * MCP annotation presets. When a hint is absent, the spec defaults to destructiveHint: true and
 * openWorldHint: true, so every tool states its hints explicitly. All tools are local: openWorldHint
 * is always false.
 */
/** Reads only: no project edit, no file written. */
export const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const satisfies ToolAnnotations;
/**
 * Writes a new project revision or new output files. Earlier revisions stay restorable, and existing
 * outputs are only replaced with an explicit overwrite: true, so the update is additive.
 */
export const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const satisfies ToolAnnotations;
/** Removes content. Restorable from history, but clients should confirm. */
export const REMOVES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const satisfies ToolAnnotations;

export interface ToolSpec<S extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: S;
  /** Required so a new tool cannot silently inherit the spec's destructive/open-world defaults. */
  annotations: ToolAnnotations;
  handler: (args: z.output<z.ZodObject<S>>, session: Session) => Promise<ToolOutput>;
}

export interface ToolCatalogEntry {
  name: string;
  title: string;
  description: string;
  category: Toolset;
}

function summarizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    const s = JSON.stringify(v);
    out[k] = s !== undefined && s.length > 200 ? `${s.slice(0, 200)}…` : v;
  }
  return out;
}

/** Register a tool, unless its group is disabled (--toolsets), in which case it is never offered to the client. */
export function defineTool<S extends z.ZodRawShape>(server: McpServer, session: Session, category: Toolset, spec: ToolSpec<S>): void {
  if (!session.toolsets.has(category)) return;
  session.toolCatalog.push({ name: spec.name, title: spec.title, description: spec.description, category });
  const handler = async (args: z.output<z.ZodObject<S>>): Promise<CallToolResult> => {
    const started = Date.now();
    try {
      const out = await spec.handler(args, session);
      const structured = { ok: true, data: out.data, ...(out.warnings?.length ? { warnings: out.warnings } : {}) };
      const content: CallToolResult['content'] = [{ type: 'text', text: `${out.summary ? out.summary + '\n' : ''}${JSON.stringify(structured, null, 2)}` }];
      for (const img of out.images ?? []) content.push({ type: 'image', data: img.data.toString('base64'), mimeType: img.mime });
      session.activity(out.projectDir ?? session.currentDir, { tool: spec.name, ok: true, ms: Date.now() - started, args: summarizeArgs(args as Record<string, unknown>) });
      session.logger.debug('tool ok', { tool: spec.name, ms: Date.now() - started });
      return { content, structuredContent: structured };
    } catch (err) {
      const e = toMgmError(err);
      const error = e.toJSON();
      session.activity(session.currentDir, { tool: spec.name, ok: false, ms: Date.now() - started, error: error.code, message: error.message });
      session.logger.warn('tool failed', { tool: spec.name, code: e.code, message: e.message });
      const structured = { ok: false, error };
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(structured, null, 2) }], structuredContent: structured };
    }
  };
  server.registerTool(
    spec.name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema: spec.input,
      outputSchema: ENVELOPE,
      annotations: { title: spec.title, openWorldHint: false, ...spec.annotations },
      _meta: { [TOOLSET_META_KEY]: category },
    },
    handler as never,
  );
}

// Shared input fragments ------------------------------------------------------

export const projectArg = z.string().optional().describe('Project directory (or its project.mgm.json). Defaults to the open project.');
export const compositionArg = z.string().optional().describe('Composition id. Defaults to the first scene\'s composition.');
export const targetArg = z.string().default('sequence').describe('"sequence" (all scenes with transitions) or a composition id');
export const confirmArg = z.boolean().optional().describe('Must be true to perform this destructive operation');
