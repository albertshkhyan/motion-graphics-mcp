import fs from 'node:fs';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): Logger;
}

/**
 * Structured JSON-lines logger. It writes to stderr (or a file) and NEVER to stdout,
 * because stdout carries the MCP stdio transport.
 */
export function createLogger(options: { level?: LogLevel; file?: string; bindings?: Record<string, unknown> } = {}): Logger {
  const level = options.level ?? ((process.env.MGM_LOG_LEVEL as LogLevel | undefined) ?? 'info');
  const min = ORDER[level] ?? ORDER.info;
  const sink = options.file ? fs.createWriteStream(options.file, { flags: 'a' }) : process.stderr;
  const bindings = options.bindings ?? {};
  const write = (lvl: LogLevel, msg: string, data?: Record<string, unknown>) => {
    if (ORDER[lvl] < min) return;
    const line = JSON.stringify({ ts: new Date().toISOString(), level: lvl, msg, ...bindings, ...data });
    sink.write(line + '\n');
  };
  const logger: Logger = {
    debug: (m, d) => write('debug', m, d),
    info: (m, d) => write('info', m, d),
    warn: (m, d) => write('warn', m, d),
    error: (m, d) => write('error', m, d),
    child: (b) => createLogger({ level, ...(options.file ? { file: options.file } : {}), bindings: { ...bindings, ...b } }),
  };
  return logger;
}

export const silentLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => silentLogger,
};
