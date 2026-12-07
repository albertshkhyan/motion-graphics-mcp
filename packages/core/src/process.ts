import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MgmError } from './errors.js';

/** External binaries the system is allowed to execute. Nothing else can be spawned. */
export const ALLOWED_BINARIES = ['ffmpeg', 'ffprobe', 'blender', 'manim', 'inkscape'] as const;
export type AllowedBinary = (typeof ALLOWED_BINARIES)[number];

const ENV_OVERRIDES: Record<AllowedBinary, string> = {
  ffmpeg: 'MGM_FFMPEG_PATH',
  ffprobe: 'MGM_FFPROBE_PATH',
  blender: 'MGM_BLENDER_PATH',
  manim: 'MGM_MANIM_PATH',
  inkscape: 'MGM_INKSCAPE_PATH',
};

const resolvedCache = new Map<AllowedBinary, string | null>();

/** Locate an allowed binary on PATH (or via its MGM_*_PATH override). Returns null when absent. */
export function findBinary(name: AllowedBinary): string | null {
  // The type only protects typed callers; enforce the allowlist at runtime too (JS callers, casts).
  if (!(ALLOWED_BINARIES as readonly string[]).includes(name)) {
    throw new MgmError('INVALID_INPUT', `Executable "${String(name)}" is not on the allowlist`, { hint: `Allowed: ${ALLOWED_BINARIES.join(', ')}` });
  }
  if (resolvedCache.has(name)) return resolvedCache.get(name)!;
  const override = process.env[ENV_OVERRIDES[name]];
  let found: string | null = null;
  if (override && isExecutable(override)) found = path.resolve(override);
  else {
    const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      if (!dir) continue;
      for (const ext of exts) {
        const candidate = path.join(dir, name + ext.toLowerCase());
        const candidateUpper = path.join(dir, name + ext);
        if (isExecutable(candidate)) {
          found = candidate;
          break;
        }
        if (isExecutable(candidateUpper)) {
          found = candidateUpper;
          break;
        }
      }
      if (found) break;
    }
  }
  resolvedCache.set(name, found);
  return found;
}

export function clearBinaryCache(): void {
  resolvedCache.clear();
}

function isExecutable(p: string): boolean {
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return false;
    if (process.platform === 'win32') return true;
    fs.accessSync(p, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function requireBinary(name: AllowedBinary): string {
  const bin = findBinary(name);
  if (!bin) {
    throw new MgmError('DEPENDENCY_MISSING', `Required binary "${name}" was not found`, {
      hint: installHint(name),
    });
  }
  return bin;
}

export function installHint(name: AllowedBinary): string {
  const hints: Record<AllowedBinary, string> = {
    ffmpeg: 'Install FFmpeg (macOS: `brew install ffmpeg`; Debian/Ubuntu: `sudo apt install ffmpeg`; Windows: `winget install Gyan.FFmpeg`) or set MGM_FFMPEG_PATH.',
    ffprobe: 'FFprobe ships with FFmpeg. Install FFmpeg or set MGM_FFPROBE_PATH.',
    blender: 'Install Blender from https://www.blender.org/download/ or set MGM_BLENDER_PATH.',
    manim: 'Install Manim Community (`pip install manim`) or set MGM_MANIM_PATH.',
    inkscape: 'Install Inkscape from https://inkscape.org/ or set MGM_INKSCAPE_PATH.',
  };
  return hints[name];
}

export interface RunOptions {
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Cap captured stdout/stderr to protect memory. */
  maxOutputBytes?: number;
  stdinData?: Buffer | string;
}

export interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: Buffer;
  stderr: string;
  durationMs: number;
}

/** Spawn an allowed binary with an argument array (never through a shell). */
export function spawnSafe(name: AllowedBinary, args: string[], options: { cwd?: string } = {}): ChildProcess {
  const bin = requireBinary(name);
  for (const a of args) {
    if (typeof a !== 'string' || a.includes('\0')) throw new MgmError('INVALID_INPUT', 'Invalid subprocess argument');
  }
  return spawn(bin, args, {
    cwd: options.cwd,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, AV_LOG_FORCE_NOCOLOR: '1' },
  });
}

/** Run an allowed binary to completion with timeout, cancellation and bounded output capture. */
export function runProcess(name: AllowedBinary, args: string[], options: RunOptions = {}): Promise<RunResult> {
  const started = Date.now();
  const maxOut = options.maxOutputBytes ?? 64 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnSafe(name, args, options.cwd === undefined ? {} : { cwd: options.cwd });
    } catch (err) {
      reject(err);
      return;
    }
    const out: Buffer[] = [];
    let outBytes = 0;
    let err = '';
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    child.stdout?.on('data', (d: Buffer) => {
      if (outBytes < maxOut) {
        out.push(d);
        outBytes += d.length;
      }
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (err.length < 1_000_000) err += d.toString('utf8');
    });
    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, options.timeoutMs)
      : undefined;
    const onAbort = () => {
      cancelled = true;
      child.kill('SIGKILL');
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(new MgmError('IO_ERROR', `Failed to run ${name}: ${e.message}`, { cause: e }));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (timedOut) return reject(new MgmError('TIMEOUT', `${name} exceeded ${options.timeoutMs}ms`, { hint: 'Increase the timeout or reduce the work (shorter range, lower resolution).' }));
      if (cancelled) return reject(new MgmError('CANCELLED', `${name} was cancelled`));
      resolve({ code, signal, stdout: Buffer.concat(out), stderr: err, durationMs: Date.now() - started });
    });
    if (options.stdinData !== undefined) child.stdin?.end(options.stdinData);
    else child.stdin?.end();
  });
}
