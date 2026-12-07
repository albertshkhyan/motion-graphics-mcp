import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { MgmError, findBinary, uniqueId, type Workspace } from '@motion-graphics-mcp/core';
import { probe } from '@motion-graphics-mcp/ffmpeg';
import { readFontInfo } from '@motion-graphics-mcp/animation-engine';
import { allLayers, AssetSchema, type Asset, type AssetKind, type Project } from '@motion-graphics-mcp/scene-schema';

export * from './procedural.js';

interface TypeInfo {
  kind: AssetKind;
  mime: string;
}

const EXTENSIONS: Record<string, TypeInfo> = {
  '.svg': { kind: 'svg', mime: 'image/svg+xml' },
  '.png': { kind: 'image', mime: 'image/png' },
  '.jpg': { kind: 'image', mime: 'image/jpeg' },
  '.jpeg': { kind: 'image', mime: 'image/jpeg' },
  '.webp': { kind: 'image', mime: 'image/webp' },
  '.gif': { kind: 'image', mime: 'image/gif' },
  '.mp4': { kind: 'video', mime: 'video/mp4' },
  '.mov': { kind: 'video', mime: 'video/quicktime' },
  '.webm': { kind: 'video', mime: 'video/webm' },
  '.wav': { kind: 'audio', mime: 'audio/wav' },
  '.mp3': { kind: 'audio', mime: 'audio/mpeg' },
  '.m4a': { kind: 'audio', mime: 'audio/mp4' },
  '.ogg': { kind: 'audio', mime: 'audio/ogg' },
  '.gltf': { kind: 'model3d', mime: 'model/gltf+json' },
  '.glb': { kind: 'model3d', mime: 'model/gltf-binary' },
  '.ttf': { kind: 'font', mime: 'font/ttf' },
  '.otf': { kind: 'font', mime: 'font/otf' },
};

export const SUPPORTED_EXTENSIONS = Object.keys(EXTENSIONS);

/** Signature check so a renamed file cannot masquerade as another type. */
function sniff(buf: Buffer, ext: string): boolean {
  const starts = (...bytes: number[]) => bytes.every((b, i) => buf[i] === b);
  const ascii = (offset: number, s: string) => buf.subarray(offset, offset + s.length).toString('latin1') === s;
  switch (ext) {
    case '.png':
      return starts(0x89, 0x50, 0x4e, 0x47);
    case '.jpg':
    case '.jpeg':
      return starts(0xff, 0xd8, 0xff);
    case '.gif':
      return ascii(0, 'GIF8');
    case '.webp':
      return ascii(0, 'RIFF') && ascii(8, 'WEBP');
    case '.wav':
      return ascii(0, 'RIFF') && ascii(8, 'WAVE');
    case '.glb':
      return ascii(0, 'glTF');
    case '.ttf':
      return starts(0x00, 0x01, 0x00, 0x00) || ascii(0, 'true');
    case '.otf':
      return ascii(0, 'OTTO');
    case '.svg':
      return /<svg[\s>]/i.test(buf.subarray(0, 4096).toString('utf8'));
    case '.gltf':
      return buf.subarray(0, 64).toString('utf8').trimStart().startsWith('{');
    default:
      return true; // containers (mp4/mov/webm/mp3/m4a/ogg) are validated by ffprobe
  }
}

export function sha256File(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

interface Metadata {
  width: number | null;
  height: number | null;
  duration: number | null;
  extra: Record<string, unknown>;
}

function svgSize(file: string): Metadata {
  const text = fs.readFileSync(file, 'utf8');
  const r = new Resvg(text, { font: { loadSystemFonts: false } });
  return { width: r.width, height: r.height, duration: null, extra: {} };
}

async function mediaMetadata(file: string, kind: AssetKind): Promise<Metadata> {
  if (!findBinary('ffprobe')) {
    throw new MgmError('DEPENDENCY_MISSING', 'ffprobe is required to import raster/video/audio assets', { hint: 'Install FFmpeg (it includes ffprobe).' });
  }
  const p = await probe(file);
  const v = p.streams.find((s) => s.codec_type === 'video');
  const a = p.streams.find((s) => s.codec_type === 'audio');
  if (kind === 'audio' && !a) throw new MgmError('INVALID_INPUT', `${path.basename(file)} has no audio stream`);
  if ((kind === 'video' || kind === 'image') && !v) throw new MgmError('INVALID_INPUT', `${path.basename(file)} has no image/video stream`);
  const duration = p.format.duration ? Number(p.format.duration) : null;
  return {
    width: v?.width ?? null,
    height: v?.height ?? null,
    duration: kind === 'image' ? null : duration,
    extra: { codec: v?.codec_name ?? a?.codec_name ?? null, ...(a ? { sampleRate: Number(a.sample_rate), channels: a.channels } : {}) },
  };
}

function gltfMetadata(file: string, ext: string): Metadata {
  if (ext === '.gltf') {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as { asset?: { version?: string }; meshes?: unknown[]; animations?: unknown[]; buffers?: Array<{ uri?: string }> };
    if (!json.asset?.version) throw new MgmError('INVALID_INPUT', 'Not a glTF file: missing asset.version');
    const external = (json.buffers ?? []).map((b) => b.uri).filter((u): u is string => !!u && !u.startsWith('data:'));
    return { width: null, height: null, duration: null, extra: { gltfVersion: json.asset.version, meshes: json.meshes?.length ?? 0, animations: json.animations?.length ?? 0, externalBuffers: external } };
  }
  const buf = fs.readFileSync(file);
  const version = buf.readUInt32LE(4);
  const length = buf.readUInt32LE(8);
  if (length !== buf.length) throw new MgmError('INVALID_INPUT', `GLB length header (${length}) does not match file size (${buf.length}); file is truncated or corrupted`);
  return { width: null, height: null, duration: null, extra: { gltfVersion: String(version) } };
}

function fontMetadata(file: string): Metadata {
  const info = readFontInfo(file);
  return { width: null, height: null, duration: null, extra: { fontFamily: info.family, fontWeight: info.weight } };
}

async function readMetadata(file: string, info: TypeInfo, ext: string): Promise<Metadata> {
  switch (info.kind) {
    case 'svg':
      return svgSize(file);
    case 'image':
    case 'video':
    case 'audio':
      return mediaMetadata(file, info.kind);
    case 'model3d':
      return gltfMetadata(file, ext);
    case 'font':
      return fontMetadata(file);
  }
}

export interface ImportOptions {
  /** Source file (must be inside an authorized workspace root). */
  source: string;
  name?: string;
  id?: string;
  license?: { id?: string; attribution?: string | null; url?: string | null };
  /** Where the asset originally came from (URL or description) if different from the local path. */
  origin?: string;
  now?: Date;
}

/** Copy a file into the project's assets folder, verify it, record hash, metadata and license. */
export async function importAsset(ws: Workspace, projectDir: string, project: Project, options: ImportOptions): Promise<Asset> {
  const source = ws.resolve(options.source);
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new MgmError('NOT_FOUND', `File not found: ${options.source}`);
  const ext = path.extname(source).toLowerCase();
  const info = EXTENSIONS[ext];
  if (!info) throw new MgmError('INVALID_INPUT', `Unsupported asset type "${ext}"`, { hint: `Supported: ${SUPPORTED_EXTENSIONS.join(', ')}` });
  const size = fs.statSync(source).size;
  if (size > 2 * 1024 * 1024 * 1024) throw new MgmError('INVALID_INPUT', 'Assets larger than 2 GiB are not supported');
  const head = Buffer.alloc(Math.min(size, 8192));
  const fd = fs.openSync(source, 'r');
  fs.readSync(fd, head, 0, head.length, 0);
  fs.closeSync(fd);
  if (!sniff(head, ext)) throw new MgmError('INVALID_INPUT', `${path.basename(source)} does not look like a valid ${ext} file (signature mismatch)`, { hint: 'The file may be corrupted or have the wrong extension.' });

  const taken = new Set(project.assets.map((a) => a.id));
  const id = options.id ?? uniqueId(options.name ?? path.basename(source, ext), taken);
  if (taken.has(id) && options.id) throw new MgmError('CONFLICT', `Asset id "${id}" already exists`);
  const relDir = path.join('assets', info.kind);
  const rel = path.join(relDir, `${id}${ext}`);
  const dest = path.join(projectDir, rel);
  fs.mkdirSync(path.join(projectDir, relDir), { recursive: true });
  fs.copyFileSync(source, dest);
  try {
    const meta = await readMetadata(dest, info, ext);
    const asset = AssetSchema.parse({
      id,
      name: options.name ?? path.basename(source),
      kind: info.kind,
      path: rel.split(path.sep).join('/'),
      mime: info.mime,
      bytes: size,
      sha256: sha256File(dest),
      width: meta.width,
      height: meta.height,
      duration: meta.duration,
      source: { type: 'imported', origin: options.origin ?? source, tool: null, prompt: null },
      license: { id: options.license?.id ?? 'unknown', attribution: options.license?.attribution ?? null, url: options.license?.url ?? null },
      createdAt: (options.now ?? new Date()).toISOString(),
      metadata: meta.extra,
    });
    project.assets.push(asset);
    return asset;
  } catch (err) {
    fs.rmSync(dest, { force: true });
    throw err;
  }
}

/** Register a file already written inside the project (procedural / exporter output). */
export function registerGeneratedAsset(projectDir: string, project: Project, init: { id: string; name: string; relPath: string; kind: AssetKind; mime: string; width: number | null; height: number | null; tool: string; prompt?: string | null; license?: string; now?: Date; metadata?: Record<string, unknown> }): Asset {
  const abs = path.join(projectDir, init.relPath);
  const asset = AssetSchema.parse({
    id: init.id,
    name: init.name,
    kind: init.kind,
    path: init.relPath.split(path.sep).join('/'),
    mime: init.mime,
    bytes: fs.statSync(abs).size,
    sha256: sha256File(abs),
    width: init.width,
    height: init.height,
    duration: null,
    source: { type: 'procedural', origin: null, tool: init.tool, prompt: init.prompt ?? null },
    license: { id: init.license ?? 'CC0-1.0', attribution: null, url: null },
    createdAt: (init.now ?? new Date()).toISOString(),
    metadata: init.metadata ?? {},
  });
  const existing = project.assets.findIndex((a) => a.id === asset.id);
  if (existing >= 0) project.assets[existing] = asset;
  else project.assets.push(asset);
  return asset;
}

export interface AssetProblem {
  assetId: string | null;
  severity: 'error' | 'warning';
  code: 'missing-file' | 'hash-mismatch' | 'corrupted' | 'unreferenced' | 'dangling-reference' | 'unknown-license' | 'outside-project';
  message: string;
  location?: string;
}

/** Detect missing, modified, corrupted or unlicensed assets, and layer references to unknown assets. */
export async function detectAssetProblems(projectDir: string, project: Project, options: { deep?: boolean } = {}): Promise<AssetProblem[]> {
  const problems: AssetProblem[] = [];
  const referenced = new Set<string>();
  for (const comp of project.compositions) {
    for (const layer of allLayers(comp)) {
      if (layer.type === 'image' || layer.type === 'video') {
        referenced.add(layer.assetId);
        if (!project.assets.some((a) => a.id === layer.assetId)) {
          problems.push({ assetId: layer.assetId, severity: 'error', code: 'dangling-reference', message: `Layer "${layer.id}" references unknown asset "${layer.assetId}"`, location: `${comp.id}/${layer.id}` });
        }
      }
    }
    for (const clip of comp.audio) {
      referenced.add(clip.assetId);
      if (!project.assets.some((a) => a.id === clip.assetId)) {
        problems.push({ assetId: clip.assetId, severity: 'error', code: 'dangling-reference', message: `Audio clip "${clip.id}" references unknown asset "${clip.assetId}"`, location: `${comp.id}/audio/${clip.id}` });
      }
    }
  }
  for (const asset of project.assets) {
    const abs = path.resolve(projectDir, asset.path);
    const rel = path.relative(projectDir, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      problems.push({ assetId: asset.id, severity: 'error', code: 'outside-project', message: `Asset path "${asset.path}" escapes the project directory` });
      continue;
    }
    if (!fs.existsSync(abs)) {
      problems.push({ assetId: asset.id, severity: 'error', code: 'missing-file', message: `File ${asset.path} is missing` });
      continue;
    }
    if (sha256File(abs) !== asset.sha256) {
      problems.push({ assetId: asset.id, severity: 'warning', code: 'hash-mismatch', message: `File ${asset.path} changed since import (sha256 differs)` });
    }
    if (options.deep !== false) {
      const ext = path.extname(abs).toLowerCase();
      const info = EXTENSIONS[ext];
      try {
        if (info) await readMetadata(abs, info, ext);
        if (info?.kind === 'svg') new Resvg(fs.readFileSync(abs, 'utf8'), { font: { loadSystemFonts: false } }).render();
      } catch (err) {
        problems.push({ assetId: asset.id, severity: 'error', code: 'corrupted', message: `File ${asset.path} cannot be decoded: ${(err as Error).message}` });
      }
    }
    if (asset.source.type === 'imported' && asset.license.id === 'unknown') {
      problems.push({ assetId: asset.id, severity: 'warning', code: 'unknown-license', message: `License of "${asset.id}" is unknown; record it before publishing (update_asset_license)` });
    }
    if (!referenced.has(asset.id) && asset.kind !== 'font') {
      problems.push({ assetId: asset.id, severity: 'warning', code: 'unreferenced', message: `Asset "${asset.id}" is not used by any layer or audio clip` });
    }
  }
  return problems;
}

/** Markdown attribution list for every asset (and the built-in font). */
export function attributionReport(project: Project): string {
  const lines = ['# Asset attribution', '', '| Asset | Kind | Source | License | Attribution |', '| --- | --- | --- | --- | --- |'];
  for (const a of project.assets) {
    const source = a.source.type === 'imported' ? `imported (${a.source.origin ? path.basename(a.source.origin) : 'unknown'})` : `${a.source.type} by ${a.source.tool ?? 'unknown tool'}`;
    lines.push(`| ${a.name} (\`${a.id}\`) | ${a.kind} | ${source} | ${a.license.id} | ${a.license.attribution ?? ''} |`);
  }
  lines.push('| Poppins (built-in font) | font | bundled | OFL-1.1 | Copyright 2020 The Poppins Project Authors |');
  return lines.join('\n') + '\n';
}
export * from './audio.js';
