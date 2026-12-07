import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Resvg, renderAsync, type ResvgRenderOptions } from '@resvg/resvg-js';
import { createEngineContext, evaluateTarget, targetInfo, walkNodes, type FrameTree } from '@motion-graphics-mcp/animation-engine';
import { MgmError } from '@motion-graphics-mcp/core';
import { createEncoder, extractVideoFrame, ffmpegVersion, findAudioInputs, availableEncoders, type FrameEncoder } from './ffmpeg-bridge.js';
import {
  checkCompatibility,
  type FeatureSupport,
  type Feature,
  type OutputFormat,
  type RenderFrameRequest,
  type RenderFrameResult,
  type Renderer,
  type RendererCapabilities,
  type RendererStatus,
  type RenderProgress,
  type RenderVideoRequest,
  type RenderVideoResult,
} from '@motion-graphics-mcp/renderer-sdk';
import { frameToSvg } from './serialize.js';
import { clearFrameFiles, frameFileName } from '../frame-files.js';

const RESVG_OPTIONS: ResvgRenderOptions = {
  fitTo: { mode: 'original' },
  font: { loadSystemFonts: false },
  shapeRendering: 2,
  imageRendering: 0,
  logLevel: 'off',
};

const full: FeatureSupport = { level: 'full' };

const FEATURES: Record<Feature, FeatureSupport> = {
  shapes: full,
  text: { level: 'full', notes: 'Rendered as glyph outlines from registered fonts (deterministic).' },
  images: full,
  'svg-images': full,
  'video-layers': { level: 'partial', notes: 'Frames are extracted with FFmpeg per output frame (slow); the clip\'s own audio is not mixed.' },
  gradients: full,
  strokes: full,
  'trim-paths': full,
  'shape-morphing': full,
  'motion-paths': full,
  masks: full,
  'group-clipping': full,
  'blend-modes': full,
  blur: full,
  'drop-shadow': full,
  glow: full,
  'motion-blur': { level: 'full', notes: 'Temporal supersampling (true sub-frame accumulation).' },
  particles: full,
  'nested-compositions': full,
  'camera-2d': full,
  transitions: full,
  'sprite-sheets': full,
  'text-animators': full,
  'procedural-modifiers': full,
  audio: { level: 'full', notes: 'Mixed by FFmpeg into mp4/webm/mov outputs.' },
  transparency: full,
};

export const SVG_RASTER_CAPABILITIES: RendererCapabilities = {
  id: 'svg-raster',
  name: 'SVG Raster (resvg + FFmpeg)',
  description: 'Evaluates the SceneSpec into SVG per frame, rasterises it with resvg (Rust, no browser) and encodes with FFmpeg. Deterministic and cross-platform.',
  dimensions: '2d',
  deterministic: true,
  features: FEATURES,
  formats: ['mp4', 'webm', 'mov', 'gif', 'png-sequence', 'png', 'svg'],
  maxWidth: 8192,
  maxHeight: 8192,
  maxFps: 120,
  requires: ['ffmpeg (video formats)', 'ffprobe (verification)'],
  license: 'resvg-js: MPL-2.0; FFmpeg: LGPL/GPL (external binary)',
};

/** Convert resvg's premultiplied RGBA into straight alpha (in place). */
export function unpremultiply(px: Buffer): Buffer {
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3]!;
    if (a === 255 || a === 0) continue;
    px[i] = Math.min(255, Math.round((px[i]! * 255) / a));
    px[i + 1] = Math.min(255, Math.round((px[i + 1]! * 255) / a));
    px[i + 2] = Math.min(255, Math.round((px[i + 2]! * 255) / a));
  }
  return px;
}

async function resolveVideoFrames(frame: FrameTree, scale: number, signal?: AbortSignal): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  const jobs: Array<Promise<void>> = [];
  walkNodes(frame.root, (node) => {
    if (node.kind === 'video') {
      jobs.push(
        extractVideoFrame(node.file, node.sourceTime, Math.max(2, node.width * scale), Math.max(2, node.height * scale), signal).then((png) => {
          out.set(node.key, png);
        }),
      );
    }
  });
  await Promise.all(jobs);
  return out;
}

export interface RasterFrame {
  /** Straight-alpha RGBA pixels. */
  rgba: Buffer;
  width: number;
  height: number;
  warnings: string[];
}

/**
 * resvg's native renderAsync only accepts its own napi AbortSignal type (a Node AbortSignal throws
 * InvalidArg), so cancellation is checked before each rasterisation instead.
 */
async function rasterize(svg: string, signal?: AbortSignal) {
  if (signal?.aborted) throw new MgmError('CANCELLED', 'Render cancelled');
  return renderAsync(svg, RESVG_OPTIONS);
}

export class SvgRasterRenderer implements Renderer {
  readonly id = 'svg-raster';

  capabilities(): RendererCapabilities {
    return SVG_RASTER_CAPABILITIES;
  }

  async status(): Promise<RendererStatus> {
    const [ffmpeg, ffprobe] = await Promise.all([ffmpegVersion('ffmpeg'), ffmpegVersion('ffprobe')]);
    const encoders = await availableEncoders();
    const problems: string[] = [];
    const availableFormats: OutputFormat[] = ['png', 'svg', 'png-sequence'];
    if (ffmpeg) {
      if (encoders.has('libx264')) availableFormats.push('mp4');
      else problems.push('FFmpeg lacks libx264: mp4 unavailable');
      if (encoders.has('libvpx-vp9')) availableFormats.push('webm');
      else problems.push('FFmpeg lacks libvpx-vp9: webm unavailable');
      if (encoders.has('prores_ks')) availableFormats.push('mov');
      if (encoders.has('gif')) availableFormats.push('gif');
    } else problems.push('FFmpeg not found: only png/svg/png-sequence output is available');
    if (!ffprobe) problems.push('FFprobe not found: renders cannot be verified');
    return {
      id: this.id,
      available: true,
      availableFormats,
      dependencies: [
        { name: 'resvg-js', found: true, version: '2.x (bundled)', path: null },
        { name: 'ffmpeg', found: !!ffmpeg, version: ffmpeg, path: null, ...(ffmpeg ? {} : { hint: 'brew install ffmpeg / apt install ffmpeg / winget install Gyan.FFmpeg' }) },
        { name: 'ffprobe', found: !!ffprobe, version: ffprobe, path: null },
      ],
      problems,
    };
  }

  /** Evaluate + serialise a frame at an exact time (seconds). */
  async frameSvg(req: { project: RenderFrameRequest['project']; projectDir: string; target: string; time: number; centerTime?: number; scale?: number; transparent?: boolean; signal?: AbortSignal }): Promise<{ svg: string; tree: FrameTree }> {
    const ctx = createEngineContext(req.project, req.projectDir);
    const tree = evaluateTarget(ctx, req.target, req.time, req.centerTime === undefined ? {} : { centerTime: req.centerTime });
    const scale = req.scale ?? 1;
    const videoFrames = await resolveVideoFrames(tree, scale, req.signal);
    return { svg: frameToSvg(tree, { scale, transparent: req.transparent ?? false, videoFrames }), tree };
  }

  /** Rasterise a frame at a time, applying motion blur when the composition enables it. */
  async rasterAt(req: { project: RenderFrameRequest['project']; projectDir: string; target: string; time: number; fps: number; scale?: number; transparent?: boolean; motionBlur?: boolean; signal?: AbortSignal }): Promise<RasterFrame> {
    const blur = req.motionBlur === false ? null : motionBlurSettings(req.project, req.target);
    if (!blur) {
      const { svg, tree } = await this.frameSvg(req);
      const img = await rasterize(svg, req.signal);
      return { rgba: unpremultiply(Buffer.from(img.pixels)), width: img.width, height: img.height, warnings: tree.warnings };
    }
    // Temporal supersampling: average premultiplied sub-frames across the shutter interval.
    const shutter = (blur.shutterAngle / 360) / req.fps;
    let acc: Float32Array | null = null;
    let width = 0;
    let height = 0;
    const warnings = new Set<string>();
    for (let s = 0; s < blur.samples; s++) {
      const offset = blur.samples === 1 ? 0 : -shutter / 2 + (shutter * s) / (blur.samples - 1);
      const { svg, tree } = await this.frameSvg({ ...req, time: Math.max(0, req.time + offset), centerTime: req.time });
      tree.warnings.forEach((w) => warnings.add(w));
      const img = await rasterize(svg, req.signal);
      const px = img.pixels;
      if (!acc) {
        acc = new Float32Array(px.length);
        width = img.width;
        height = img.height;
      }
      for (let i = 0; i < px.length; i++) acc[i]! += px[i]!;
    }
    const out = Buffer.alloc(acc!.length);
    for (let i = 0; i < acc!.length; i++) out[i] = Math.round(acc![i]! / blur.samples);
    return { rgba: unpremultiply(out), width, height, warnings: [...warnings] };
  }

  async renderFrame(req: RenderFrameRequest): Promise<RenderFrameResult> {
    const info = targetInfo(req.project, req.target);
    const total = Math.max(1, Math.round(info.duration * info.fps));
    if (req.frame < 0 || req.frame >= total) {
      throw new MgmError('INVALID_INPUT', `Frame ${req.frame} is outside 0..${total - 1}`, { hint: `The target is ${info.duration}s at ${info.fps} fps.` });
    }
    const time = req.frame / info.fps;
    const scale = clampScale(req.scale);
    if (req.format === 'svg') {
      const { svg, tree } = await this.frameSvg({ ...req, time, scale });
      return { data: Buffer.from(svg, 'utf8'), mime: 'image/svg+xml', width: Math.round(info.width * scale), height: Math.round(info.height * scale), frame: req.frame, time, warnings: tree.warnings };
    }
    const blur = motionBlurSettings(req.project, req.target);
    if (!blur) {
      const { svg, tree } = await this.frameSvg({ ...req, time, scale });
      const img = new Resvg(svg, RESVG_OPTIONS).render();
      return { data: img.asPng(), mime: 'image/png', width: img.width, height: img.height, frame: req.frame, time, warnings: tree.warnings };
    }
    const raster = await this.rasterAt({ ...req, time, fps: info.fps, scale });
    return { data: encodePng(raster), mime: 'image/png', width: raster.width, height: raster.height, frame: req.frame, time, warnings: raster.warnings };
  }

  async renderVideo(req: RenderVideoRequest, onProgress?: (p: RenderProgress) => void, signal?: AbortSignal): Promise<RenderVideoResult> {
    const started = Date.now();
    const info = targetInfo(req.project, req.target);
    const compatibility = checkCompatibility(req.project, req.target, this.capabilities(), req.format);
    if (!compatibility.compatible) {
      throw new MgmError('UNSUPPORTED_FEATURE', `Cannot render with svg-raster as ${req.format}`, { details: compatibility.issues.filter((i) => i.severity === 'error') });
    }
    if (req.format === 'png' || req.format === 'svg') {
      throw new MgmError('INVALID_INPUT', `Use render_frame for single ${req.format} frames`);
    }
    const scale = clampScale(req.scale);
    const width = evenize(info.width * scale, req.format);
    const height = evenize(info.height * scale, req.format);
    const total = Math.max(1, Math.round(info.duration * info.fps));
    const startFrame = Math.max(0, req.startFrame ?? 0);
    const endFrame = Math.min(total - 1, req.endFrame ?? total - 1);
    if (endFrame < startFrame) throw new MgmError('INVALID_INPUT', `Empty frame range ${startFrame}..${endFrame}`);
    const frameCount = endFrame - startFrame + 1;
    const duration = frameCount / info.fps;
    const warnings = new Set<string>(compatibility.issues.filter((i) => i.severity === 'warning').map((i) => i.message));
    const report = (phase: RenderProgress['phase'], done: number) => {
      const elapsed = (Date.now() - started) / 1000;
      onProgress?.({ phase, framesDone: done, framesTotal: frameCount, elapsed, eta: done > 0 ? (elapsed / done) * (frameCount - done) : null });
    };
    report('preparing', 0);

    let encoder: FrameEncoder | null = null;
    let seqDir: string | null = null;
    let seqDirCreated = false;
    const framesWritten: string[] = [];
    if (req.format === 'png-sequence') {
      seqDir = req.output;
      seqDirCreated = !fs.existsSync(seqDir);
      fs.mkdirSync(seqDir, { recursive: true });
      // The output may be an existing folder (callers gate that with overwrite). Replace the previous
      // sequence by removing its frame files only: any other file in the folder is left alone.
      clearFrameFiles(seqDir, 'png');
    } else {
      const audio = req.includeAudio === false ? [] : findAudioInputs(req.project, req.projectDir, req.target, startFrame / info.fps, duration);
      encoder = await createEncoder({
        width,
        height,
        fps: info.fps,
        format: req.format,
        output: req.output,
        quality: req.quality ?? 'standard',
        audio,
        duration,
        ...(req.timeoutMs ? { timeoutMs: req.timeoutMs } : {}),
        ...(signal ? { signal } : {}),
      });
    }

    const concurrency = Math.max(1, Math.min(req.concurrency ?? Math.max(1, os.availableParallelism() - 1), 16));
    const deadline = req.timeoutMs ? started + req.timeoutMs : Infinity;
    const renderOne = (i: number) =>
      this.rasterAt({ project: req.project, projectDir: req.projectDir, target: req.target, time: (startFrame + i) / info.fps, fps: info.fps, scale, ...(signal ? { signal } : {}) });
    try {
      // Ordered pipeline: up to `concurrency` frames rasterise in parallel; frames are written in order.
      const inflight = new Map<number, Promise<RasterFrame>>();
      let next = 0;
      const pump = () => {
        while (next < frameCount && inflight.size < concurrency) {
          const p = renderOne(next);
          // Frames rendered ahead may reject before they are awaited; keep that from becoming an unhandled rejection.
          p.catch(() => undefined);
          inflight.set(next, p);
          next++;
        }
      };
      pump();
      for (let i = 0; i < frameCount; i++) {
        if (signal?.aborted) throw new MgmError('CANCELLED', 'Render cancelled');
        if (Date.now() > deadline) throw new MgmError('TIMEOUT', `Render exceeded ${req.timeoutMs}ms`, { hint: 'Increase timeoutMs, lower the scale, or render a shorter frame range.' });
        const frame = await inflight.get(i)!;
        inflight.delete(i);
        pump();
        frame.warnings.forEach((w) => warnings.add(w));
        let rgba = frame.rgba;
        if (frame.width !== width || frame.height !== height) rgba = cropOrPad(rgba, frame.width, frame.height, width, height);
        if (encoder) await encoder.write(rgba);
        else {
          const file = path.join(seqDir!, frameFileName(startFrame + i, 'png'));
          fs.writeFileSync(file, encodePng({ rgba, width, height }));
          framesWritten.push(file);
        }
        report('rendering', i + 1);
      }
      report('encoding', frameCount);
      if (encoder) await encoder.finish();
    } catch (err) {
      encoder?.abort();
      if (seqDir) {
        // Remove the partial sequence: only the frames this render wrote, and the folder only if this
        // render created it and it is now empty. Never delete a folder recursively.
        for (const f of framesWritten) fs.rmSync(f, { force: true });
        if (seqDirCreated && fs.readdirSync(seqDir).length === 0) fs.rmdirSync(seqDir);
      }
      throw err;
    }
    report('done', frameCount);
    return { output: req.output, format: req.format, width, height, fps: info.fps, frames: frameCount, duration, elapsedMs: Date.now() - started, warnings: [...warnings], compatibility };
  }
}

function motionBlurSettings(project: RenderFrameRequest['project'], target: string): { shutterAngle: number; samples: number } | null {
  if (target === 'sequence') {
    // Sequence: honour motion blur when every scene composition enables it with the same settings.
    const comps = project.scenes.map((s) => project.compositions.find((c) => c.id === s.compositionId)).filter((c) => !!c);
    const mb = comps[0]?.motionBlur;
    if (mb?.enabled && comps.every((c) => c.motionBlur.enabled)) return { shutterAngle: mb.shutterAngle, samples: mb.samples };
    return null;
  }
  const comp = project.compositions.find((c) => c.id === target);
  return comp?.motionBlur.enabled ? { shutterAngle: comp.motionBlur.shutterAngle, samples: comp.motionBlur.samples } : null;
}

function clampScale(scale: number | undefined): number {
  const s = scale ?? 1;
  if (!(s > 0) || s > 4) throw new MgmError('INVALID_INPUT', `scale must be in (0, 4], got ${s}`);
  return s;
}

function evenize(v: number, format: OutputFormat): number {
  const r = Math.max(2, Math.round(v));
  return format === 'mp4' || format === 'webm' || format === 'mov' ? r - (r % 2) : r;
}

function cropOrPad(src: Buffer, sw: number, sh: number, dw: number, dh: number): Buffer {
  const out = Buffer.alloc(dw * dh * 4);
  const w = Math.min(sw, dw);
  for (let y = 0; y < Math.min(sh, dh); y++) src.copy(out, y * dw * 4, y * sw * 4, y * sw * 4 + w * 4);
  return out;
}

/** Encode straight-alpha RGBA pixels as PNG. */
export function encodePng(frame: { rgba: Buffer; width: number; height: number }): Buffer {
  return pngFromRgba(frame.rgba, frame.width, frame.height);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Minimal PNG encoder (RGBA8, filter 0). */
export function pngFromRgba(rgba: Buffer, width: number, height: number): Buffer {
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([header, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}
