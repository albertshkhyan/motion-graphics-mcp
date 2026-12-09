import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { CanvasKit, ManagedSkottieAnimation } from 'canvaskit-wasm';
import { MgmError } from '@motion-graphics-mcp/core';
import type { SkottieFont } from './fonts.js';

const require = createRequire(import.meta.url);

let loading: Promise<CanvasKit> | null = null;
/** Messages CanvasKit printed (Skottie parse warnings). Kept off stdout, which carries the MCP protocol. */
const messages: string[] = [];

function note(text: string): void {
  if (messages.length < 200) messages.push(text);
}

/** Load CanvasKit (Skia compiled to WebAssembly, with Skottie) once per process. */
export function loadCanvasKit(): Promise<CanvasKit> {
  if (!loading) {
    loading = (async () => {
      const entry = require.resolve('canvaskit-wasm/full');
      const dir = path.dirname(entry);
      const init = require(entry) as (opts: Record<string, unknown>) => Promise<CanvasKit>;
      // Emscripten prints with console.log by default; stdout is the MCP channel, so capture it.
      return init({ locateFile: (file: string) => path.join(dir, file), print: note, printErr: note });
    })().catch((err: unknown) => {
      loading = null;
      throw new MgmError('DEPENDENCY_MISSING', `Could not load CanvasKit/Skottie: ${(err as Error).message}`, { hint: 'Reinstall dependencies (npm ci); canvaskit-wasm ships the Skottie player.' });
    });
  }
  return loading;
}

export interface SkottieInfo {
  width: number;
  height: number;
  fps: number;
  /** Seconds. */
  duration: number;
  /** Frame count (op − ip). */
  frames: number;
}

/** A Lottie animation loaded into Skottie, Skia's Lottie player (the renderer behind Chrome and Android tools). */
export class SkottiePlayer {
  private constructor(
    private readonly ck: CanvasKit,
    private readonly anim: ManagedSkottieAnimation,
    readonly info: SkottieInfo,
    readonly warnings: string[],
  ) {}

  /**
   * Load a Lottie file. Native text layers draw only with `fonts` (font bytes; Skottie matches each
   * file font's family and style against the fonts' own names, and draws nothing without any).
   */
  static async open(json: string | object, options: { fonts?: Array<Pick<SkottieFont, 'data'>> } = {}): Promise<SkottiePlayer> {
    const ck = await loadCanvasKit();
    const text = typeof json === 'string' ? json : JSON.stringify(json);
    const before = messages.length;
    const fonts = options.fonts ?? [];
    // Skottie reads every asset it is given as a possible font; the keys only have to be unique.
    const assets = fonts.length ? Object.fromEntries(fonts.map((f, i) => [`__mgm_font_${i}`, f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength) as ArrayBuffer])) : undefined;
    const anim = ck.MakeManagedAnimation(text, assets);
    if (!anim) {
      throw new MgmError('INVALID_INPUT', 'Skottie could not load this Lottie file', { hint: 'Run validate_lottie to find schema errors.', details: messages.slice(before) });
    }
    const size = anim.size();
    const fps = anim.fps();
    const duration = anim.duration();
    const info: SkottieInfo = { width: Math.round(size[0]!), height: Math.round(size[1]!), fps, duration, frames: Math.round(duration * fps) };
    return new SkottiePlayer(ck, anim, info, messages.slice(before));
  }

  static async openFile(file: string, options: { fonts?: Array<Pick<SkottieFont, 'data'>> } = {}): Promise<SkottiePlayer> {
    return SkottiePlayer.open(fs.readFileSync(file, 'utf8'), options);
  }

  /** Render a frame (relative to the in point) to straight-alpha RGBA. */
  renderFrame(frame: number, width = this.info.width, height = this.info.height): Buffer {
    const ck = this.ck;
    const surface = ck.MakeSurface(width, height);
    if (!surface) throw new MgmError('RENDER_FAILED', `Could not create a ${width}x${height} Skia surface`);
    try {
      const canvas = surface.getCanvas();
      canvas.clear(ck.TRANSPARENT);
      this.anim.seekFrame(frame);
      this.anim.render(canvas, ck.LTRBRect(0, 0, width, height));
      surface.flush();
      const image = surface.makeImageSnapshot();
      try {
        const px = image.readPixels(0, 0, { width, height, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB });
        if (!px) throw new MgmError('RENDER_FAILED', 'Skottie returned no pixels');
        return Buffer.from(px as Uint8Array);
      } finally {
        image.delete();
      }
    } finally {
      surface.delete();
    }
  }

  /** Slot ids the file declares, by Lottie value type. */
  slotIds(): { color: string[]; scalar: string[]; vec2: string[]; image: string[]; text: string[] } {
    const info = this.anim.getSlotInfo();
    return { color: info.colorSlotIDs, scalar: info.scalarSlotIDs, vec2: info.vec2SlotIDs, image: info.imageSlotIDs, text: info.textSlotIDs };
  }

  /** Change a slot's value, as an app would. Colours are [r, g, b] or [r, g, b, a] in 0..1; text is the string. False when the file has no such slot. */
  setSlot(type: 'color' | 'scalar' | 'vec2' | 'text', id: string, value: number | number[] | string): boolean {
    if (type === 'text') {
      // Keep the document's font, size and layout; change only the string. Note: canvaskit 0.42 stores the new
      // value but does not redraw with it; a text slot given in the file's slots table is drawn.
      const current = this.anim.getTextSlot(id);
      if (!current) return false;
      return this.anim.setTextSlot(id, { ...current, text: String(value) });
    }
    if (type === 'scalar') return this.anim.setScalarSlot(id, value as number);
    const v = value as number[];
    if (type === 'vec2') return this.anim.setVec2Slot(id, [v[0]!, v[1]!]);
    return this.anim.setColorSlot(id, this.ck.Color4f(v[0]!, v[1]!, v[2]!, v[3] ?? 1));
  }

  dispose(): void {
    this.anim.delete();
  }
}
