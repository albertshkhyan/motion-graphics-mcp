import { MgmError } from '@motion-graphics-mcp/core';
import type { Renderer } from '@motion-graphics-mcp/renderer-sdk';
import { SvgRasterRenderer } from './svg-raster/renderer.js';

export { SvgRasterRenderer, SVG_RASTER_CAPABILITIES, encodePng, pngFromRgba, unpremultiply, type RasterFrame } from './svg-raster/renderer.js';
export { frameToSvg, fileDataUri } from './svg-raster/serialize.js';
export { findAudioInputs } from './svg-raster/ffmpeg-bridge.js';
export { clearFrameFiles, frameFileName, isFrameFile, listFrameFiles, type FrameFileExt } from './frame-files.js';

/**
 * Adapters that are designed but not yet implemented. They are reported by list_renderers so
 * agents can plan, but they are never offered as render targets (no fake renderers).
 */
export const PLANNED_RENDERERS = [
  { id: 'motion-canvas', phase: 3, reason: 'Motion Canvas renders inside a browser via its Vite editor; a headless adapter needs a Puppeteer harness. Upstream has had no stable release since 3.17.2 (Dec 2024). See docs/adr/0002-renderer-strategy.md.' },
  { id: 'remotion', phase: 3, reason: 'Optional adapter; Remotion has a source-available license that requires a paid company license for some organisations, so it must stay opt-in.' },
  { id: 'blender', phase: 3, reason: '3D adapter via Blender\'s Python API (bpy) executed with `blender --background --python`.' },
  { id: 'manim', phase: 3, reason: 'Scientific/mathematical animation adapter via Manim Community.' },
] as const;

const registry = new Map<string, Renderer>();

function ensureDefaults(): void {
  if (!registry.has('svg-raster')) registry.set('svg-raster', new SvgRasterRenderer());
}

export function registerRenderer(renderer: Renderer): void {
  registry.set(renderer.id, renderer);
}

export function listRenderers(): Renderer[] {
  ensureDefaults();
  return [...registry.values()];
}

export function getRenderer(id = 'svg-raster'): Renderer {
  ensureDefaults();
  const r = registry.get(id);
  if (!r) {
    const planned = PLANNED_RENDERERS.find((p) => p.id === id);
    throw new MgmError(planned ? 'UNSUPPORTED_FEATURE' : 'NOT_FOUND', planned ? `Renderer "${id}" is planned for phase ${planned.phase} and is not available yet` : `Unknown renderer "${id}"`, {
      hint: `Available renderers: ${[...registry.keys()].join(', ')}`,
    });
  }
  return r;
}
