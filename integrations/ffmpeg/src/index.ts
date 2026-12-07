import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { findBinary, MgmError, runProcess, spawnSafe } from '@motion-graphics-mcp/core';

export interface ProbeStream {
  index: number;
  codec_type: 'video' | 'audio' | 'subtitle' | 'data';
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  nb_frames?: string;
  duration?: string;
  sample_rate?: string;
  channels?: number;
  tags?: Record<string, string>;
}

export interface ProbeResult {
  format: { format_name: string; duration?: string; size?: string; bit_rate?: string; nb_streams: number };
  streams: ProbeStream[];
}

export async function ffmpegVersion(name: 'ffmpeg' | 'ffprobe' = 'ffmpeg'): Promise<string | null> {
  if (!findBinary(name)) return null;
  const r = await runProcess(name, ['-version'], { timeoutMs: 10_000 });
  const m = /version\s+(\S+)/.exec(r.stdout.toString('utf8'));
  return m?.[1] ?? 'unknown';
}

let encoderCache: Set<string> | undefined;
/** Encoders compiled into the local FFmpeg build. */
export async function availableEncoders(): Promise<Set<string>> {
  if (encoderCache) return encoderCache;
  if (!findBinary('ffmpeg')) return new Set();
  const r = await runProcess('ffmpeg', ['-hide_banner', '-encoders'], { timeoutMs: 15_000 });
  const set = new Set<string>();
  for (const line of r.stdout.toString('utf8').split('\n')) {
    const m = /^\s[VAS][A-Z.]{5}\s+(\S+)/.exec(line);
    if (m?.[1]) set.add(m[1]);
  }
  encoderCache = set;
  return set;
}

export async function probe(file: string, timeoutMs = 30_000): Promise<ProbeResult> {
  const r = await runProcess('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs });
  if (r.code !== 0) {
    throw new MgmError('INVALID_INPUT', `ffprobe could not read "${path.basename(file)}": ${r.stderr.trim().split('\n').slice(-1)[0] ?? 'unknown error'}`, {
      hint: 'The file may be corrupted or in an unsupported format.',
    });
  }
  return JSON.parse(r.stdout.toString('utf8')) as ProbeResult;
}

export function parseRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [n, d] = rate.split('/').map(Number);
  if (!n || !d) return null;
  return n / d;
}

export interface VideoSummary {
  file: string;
  container: string;
  codec: string | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  frames: number | null;
  duration: number | null;
  pixelFormat: string | null;
  hasAlpha: boolean;
  audioCodec: string | null;
  sizeBytes: number;
}

/** Summarise a rendered file via ffprobe (used to verify every render). */
export async function summarizeVideo(file: string): Promise<VideoSummary> {
  const p = await probe(file);
  const v = p.streams.find((s) => s.codec_type === 'video');
  const a = p.streams.find((s) => s.codec_type === 'audio');
  const pix = v?.pix_fmt ?? null;
  const alphaTag = v?.tags?.alpha_mode === '1' || v?.tags?.ALPHA_MODE === '1';
  return {
    file,
    container: p.format.format_name,
    codec: v?.codec_name ?? null,
    width: v?.width ?? null,
    height: v?.height ?? null,
    fps: parseRate(v?.avg_frame_rate) ?? parseRate(v?.r_frame_rate),
    frames: v?.nb_frames ? Number(v.nb_frames) : null,
    duration: p.format.duration ? Number(p.format.duration) : v?.duration ? Number(v.duration) : null,
    pixelFormat: pix,
    // VP9 stores alpha in a side channel flagged by the ALPHA_MODE tag; other codecs expose it in pix_fmt.
    hasAlpha: alphaTag || (pix !== null && /^(yuva|rgba|bgra|argb|abgr|ya|gbrap)/.test(pix)),
    audioCodec: a?.codec_name ?? null,
    sizeBytes: fs.statSync(file).size,
  };
}

/** Count decoded frames exactly (slower than metadata, but authoritative). */
export async function countFrames(file: string): Promise<number> {
  const r = await runProcess('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'default=nokey=1:noprint_wrappers=1', file], { timeoutMs: 120_000 });
  return Number(r.stdout.toString('utf8').trim());
}

// ---------------------------------------------------------------------------
// encoding
// ---------------------------------------------------------------------------

export type VideoFormat = 'mp4' | 'webm' | 'mov' | 'gif';

export interface AudioInput {
  file: string;
  /** Output time at which the clip starts (seconds). */
  start: number;
  sourceStart: number;
  duration: number | null;
  volume: number;
  fadeIn: number;
  fadeOut: number;
}

export interface EncoderOptions {
  width: number;
  height: number;
  fps: number;
  format: VideoFormat;
  output: string;
  quality: 'draft' | 'standard' | 'high';
  audio: AudioInput[];
  /** Total output duration, used to bound audio. */
  duration: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function videoArgs(format: VideoFormat, quality: EncoderOptions['quality']): string[] {
  const crf = { draft: 28, standard: 20, high: 16 }[quality];
  switch (format) {
    case 'mp4':
      return ['-c:v', 'libx264', '-preset', quality === 'draft' ? 'veryfast' : 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
    case 'webm':
      return ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf + 12), '-pix_fmt', 'yuva420p', '-row-mt', '1', '-deadline', quality === 'draft' ? 'realtime' : 'good', '-auto-alt-ref', '0'];
    case 'mov':
      return ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0'];
    case 'gif':
      return [];
  }
}

const REQUIRED_ENCODER: Record<VideoFormat, string> = { mp4: 'libx264', webm: 'libvpx-vp9', mov: 'prores_ks', gif: 'gif' };

/** Build the complete FFmpeg argument list (exported for tests and for the CLI's --dry-run). */
export function buildEncodeArgs(o: EncoderOptions): string[] {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-r', String(o.fps), '-i', 'pipe:0'];
  const withAudio = o.format !== 'gif' && o.audio.length > 0;
  if (withAudio) {
    for (const a of o.audio) {
      args.push('-ss', a.sourceStart.toFixed(3));
      if (a.duration !== null) args.push('-t', a.duration.toFixed(3));
      args.push('-i', a.file);
    }
  }
  const filters: string[] = [];
  if (o.format === 'gif') {
    filters.push('[0:v]split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a[vout]');
  }
  if (withAudio) {
    const labels: string[] = [];
    o.audio.forEach((a, i) => {
      const chain: string[] = [];
      const clipLen = a.duration;
      if (a.fadeIn > 0) chain.push(`afade=t=in:st=0:d=${a.fadeIn.toFixed(3)}`);
      if (a.fadeOut > 0 && clipLen !== null) chain.push(`afade=t=out:st=${Math.max(0, clipLen - a.fadeOut).toFixed(3)}:d=${a.fadeOut.toFixed(3)}`);
      chain.push(`volume=${a.volume.toFixed(3)}`);
      const delayMs = Math.round(a.start * 1000);
      if (delayMs > 0) chain.push(`adelay=${delayMs}:all=1`);
      filters.push(`[${i + 1}:a]${chain.join(',')}[a${i}]`);
      labels.push(`[a${i}]`);
    });
    filters.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0,atrim=0:${o.duration.toFixed(3)}[aout]`);
  }
  if (filters.length) args.push('-filter_complex', filters.join(';'));
  args.push('-map', o.format === 'gif' ? '[vout]' : '0:v');
  if (withAudio) args.push('-map', '[aout]', '-c:a', o.format === 'webm' ? 'libopus' : o.format === 'mov' ? 'pcm_s16le' : 'aac', '-b:a', '192k');
  args.push(...videoArgs(o.format, o.quality));
  if (o.format === 'gif') args.push('-loop', '0');
  args.push('-frames:v', String(Math.max(1, Math.round(o.duration * o.fps))));
  args.push(o.output);
  return args;
}

export interface FrameEncoder {
  /** Write one RGBA frame (straight alpha). Resolves when the pipe accepts more data. */
  write(rgba: Buffer): Promise<void>;
  finish(): Promise<void>;
  abort(): void;
}

/** Stream raw RGBA frames into FFmpeg over stdin (no shell, no temp frame files). */
export async function createEncoder(o: EncoderOptions): Promise<FrameEncoder> {
  const encoders = await availableEncoders();
  const needed = REQUIRED_ENCODER[o.format];
  if (!encoders.has(needed)) {
    throw new MgmError('DEPENDENCY_MISSING', `Your FFmpeg build lacks the "${needed}" encoder required for ${o.format}`, { hint: 'Install a full FFmpeg build (e.g. `brew install ffmpeg`) or choose another format.' });
  }
  fs.mkdirSync(path.dirname(o.output), { recursive: true });
  const args = buildEncodeArgs(o);
  const child: ChildProcess = spawnSafe('ffmpeg', args);
  let stderr = '';
  child.stderr?.on('data', (d: Buffer) => {
    if (stderr.length < 200_000) stderr += d.toString('utf8');
  });
  const exited = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve(code));
  });
  let failed: Error | null = null;
  child.stdin?.on('error', (e) => {
    failed = e;
  });
  let aborted = false;
  const timer = o.timeoutMs
    ? setTimeout(() => {
        aborted = true;
        child.kill('SIGKILL');
      }, o.timeoutMs)
    : undefined;
  const onAbort = () => {
    aborted = true;
    child.kill('SIGKILL');
  };
  o.signal?.addEventListener('abort', onAbort, { once: true });
  const cleanup = () => {
    if (timer) clearTimeout(timer);
    o.signal?.removeEventListener('abort', onAbort);
  };
  return {
    async write(rgba) {
      if (aborted) throw new MgmError(o.signal?.aborted ? 'CANCELLED' : 'TIMEOUT', 'Encoding was stopped');
      if (failed) throw new MgmError('RENDER_FAILED', `FFmpeg stopped accepting frames: ${stderr.trim() || failed.message}`);
      const ok = child.stdin!.write(rgba);
      if (!ok) await new Promise<void>((resolve) => child.stdin!.once('drain', resolve));
    },
    async finish() {
      child.stdin!.end();
      const code = await exited;
      cleanup();
      if (aborted) {
        fs.rmSync(o.output, { force: true });
        throw new MgmError(o.signal?.aborted ? 'CANCELLED' : 'TIMEOUT', o.signal?.aborted ? 'Render cancelled' : `Render exceeded ${o.timeoutMs}ms`);
      }
      if (code !== 0) {
        fs.rmSync(o.output, { force: true });
        throw new MgmError('RENDER_FAILED', `FFmpeg exited with code ${code}: ${stderr.trim().slice(-2000)}`);
      }
    },
    abort() {
      aborted = true;
      child.kill('SIGKILL');
      cleanup();
      fs.rmSync(o.output, { force: true });
    },
  };
}

// ---------------------------------------------------------------------------
// decoding helpers
// ---------------------------------------------------------------------------

/** Decode an audio file to mono float32 PCM. */
export async function decodeAudioMono(file: string, sampleRate = 8000, maxSeconds = 600): Promise<Float32Array> {
  const r = await runProcess('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-t', String(maxSeconds), '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1'], { timeoutMs: 120_000, maxOutputBytes: sampleRate * 4 * maxSeconds + 1024 });
  if (r.code !== 0) throw new MgmError('INVALID_INPUT', `Could not decode audio: ${r.stderr.trim()}`);
  const buf = r.stdout;
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength - (buf.byteLength % 4)));
}

/** Extract a single video frame as PNG at a source time, scaled to the requested size. */
export async function extractVideoFrame(file: string, time: number, width: number, height: number, signal?: AbortSignal): Promise<Buffer> {
  const r = await runProcess(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, time).toFixed(4), '-i', file, '-frames:v', '1', '-vf', `scale=${Math.round(width)}:${Math.round(height)}`, '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'],
    { timeoutMs: 60_000, ...(signal ? { signal } : {}) },
  );
  if (r.code !== 0 || r.stdout.length === 0) throw new MgmError('RENDER_FAILED', `Could not extract frame at ${time}s from ${path.basename(file)}: ${r.stderr.trim()}`);
  return r.stdout;
}

/** Peak and mean volume (dBFS) via the volumedetect filter. */
export async function audioLevels(file: string): Promise<{ maxVolumeDb: number | null; meanVolumeDb: number | null }> {
  const r = await runProcess('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { timeoutMs: 120_000 });
  const max = /max_volume:\s*(-?[\d.]+) dB/.exec(r.stderr);
  const mean = /mean_volume:\s*(-?[\d.]+) dB/.exec(r.stderr);
  return { maxVolumeDb: max?.[1] ? Number(max[1]) : null, meanVolumeDb: mean?.[1] ? Number(mean[1]) : null };
}
