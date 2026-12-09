#!/usr/bin/env node
import path from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createLogger, MgmError, type LogLevel } from '@motion-graphics-mcp/core';
import { createServer, SERVER_VERSION, TOOLSETS } from './server.js';

const HELP = `motion-graphics-mcp ${SERVER_VERSION}: MCP server (stdio) for local motion graphics.

Usage: motion-graphics-mcp [--root <dir>]... [--toolsets <list>] [--log-file <file>] [--log-level debug|info|warn|error]

  --root <dir>        Authorized workspace root (repeatable). Default: $MGM_WORKSPACE or the current directory.
                      All file reads/writes are confined to these roots.
  --toolsets <list>   Tool groups to offer, comma-separated (repeatable): ${TOOLSETS.join(', ')}, or all.
                      Fewer groups means fewer tool schemas in the agent's context. "project" is always on.
                      Default: $MGM_TOOLSETS or all.
  --log-file <file>   Write JSON logs to a file instead of stderr (stdout is reserved for MCP).
  --log-level <lvl>   Default: $MGM_LOG_LEVEL or info.

Environment: MGM_WORKSPACE (path-delimited roots), MGM_TOOLSETS, MGM_RENDER_TIMEOUT_MS, MGM_MAX_CONCURRENT_RENDERS,
MGM_FFMPEG_PATH / MGM_FFPROBE_PATH (explicit binaries).`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { root: { type: 'string', multiple: true }, toolsets: { type: 'string', multiple: true }, 'log-file': { type: 'string' }, 'log-level': { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
    allowPositionals: false,
  });
  if (values.help) {
    process.stderr.write(HELP + '\n');
    return;
  }
  if (values.version) {
    process.stderr.write(SERVER_VERSION + '\n');
    return;
  }
  const roots = values.root?.length ? values.root : process.env.MGM_WORKSPACE ? process.env.MGM_WORKSPACE.split(path.delimiter).filter(Boolean) : [process.cwd()];
  const logger = createLogger({
    ...(values['log-level'] ? { level: values['log-level'] as LogLevel } : {}),
    ...(values['log-file'] ? { file: path.resolve(values['log-file']) } : {}),
    bindings: { svc: 'motion-graphics-mcp' },
  });
  const num = (v: string | undefined) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
  const timeout = num(process.env.MGM_RENDER_TIMEOUT_MS);
  const conc = num(process.env.MGM_MAX_CONCURRENT_RENDERS);
  const toolsets = values.toolsets?.length ? values.toolsets : process.env.MGM_TOOLSETS ? [process.env.MGM_TOOLSETS] : undefined;
  const { server, session } = createServer({ roots, logger, ...(timeout ? { renderTimeoutMs: timeout } : {}), ...(conc ? { maxConcurrentRenders: conc } : {}), ...(toolsets ? { toolsets } : {}) });
  const shutdown = async (signal: string) => {
    logger.info('shutting down', { signal });
    session.jobs.cancelAll();
    await server.close().catch(() => undefined);
    process.exit(0);
  };
  // A stray rejection must not take down the stdio session (and every client tool call with it).
  process.on('unhandledRejection', (reason) => logger.error('unhandled rejection', { error: reason instanceof Error ? reason.stack ?? reason.message : String(reason) }));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.stdin.on('close', () => void shutdown('stdin closed'));
  await server.connect(new StdioServerTransport());
  logger.info('ready', { roots: session.workspace.roots, version: SERVER_VERSION, toolsets: [...session.toolsets], tools: session.toolCatalog.length });
}

main().catch((err: unknown) => {
  // Configuration errors (bad --toolsets, unusable --root) get their message and hint; anything else its stack.
  const message = err instanceof MgmError ? `${err.message}${err.hint ? `\n${err.hint}` : ''}` : ((err as Error).stack ?? String(err));
  process.stderr.write(`motion-graphics-mcp failed to start: ${message}\n`);
  process.exit(1);
});
