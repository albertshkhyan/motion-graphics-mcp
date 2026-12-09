import { pngFromRgba } from '@motion-graphics-mcp/renderers';

export interface RgbaImage {
  rgba: Buffer;
  width: number;
  height: number;
}

/** Nearest-neighbour downscale, so images returned inline stay small. */
export function downscale(img: RgbaImage, maxWidth: number): RgbaImage {
  const { rgba, width, height } = img;
  if (width <= maxWidth) return img;
  const s = maxWidth / width;
  const w = Math.max(1, Math.round(width * s));
  const h = Math.max(1, Math.round(height * s));
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(height - 1, Math.floor(y / s));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(width - 1, Math.floor(x / s));
      rgba.copy(out, (y * w + x) * 4, (sy * width + sx) * 4, (sy * width + sx) * 4 + 4);
    }
  }
  return { rgba: out, width: w, height: h };
}

/** Composite straight-alpha pixels over a light checkerboard so transparency is visible. */
function overChecker(img: RgbaImage): RgbaImage {
  const out = Buffer.alloc(img.rgba.length);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const bg = ((x >> 3) + (y >> 3)) % 2 ? 204 : 255;
      const a = img.rgba[i + 3]! / 255;
      for (let c = 0; c < 3; c++) out[i + c] = Math.round(img.rgba[i + c]! * a + bg * (1 - a));
      out[i + 3] = 255;
    }
  }
  return { rgba: out, width: img.width, height: img.height };
}

/** Images in a grid (all the same size after scaling to `cellWidth`), as a PNG. */
export function gridPng(images: RgbaImage[], cellWidth: number, columns: number, checker = false): { png: Buffer; width: number; height: number } {
  const gap = 8;
  const cells = images.map((img) => downscale(checker ? overChecker(img) : img, cellWidth));
  const cw = cells[0]!.width;
  const chh = cells[0]!.height;
  const cols = Math.max(1, Math.min(columns, cells.length));
  const rows = Math.ceil(cells.length / cols);
  const w = cols * cw + (cols - 1) * gap;
  const h = rows * chh + (rows - 1) * gap;
  const out = Buffer.alloc(w * h * 4, 255);
  cells.forEach((c, i) => {
    const x0 = (i % cols) * (cw + gap);
    const y0 = Math.floor(i / cols) * (chh + gap);
    for (let y = 0; y < Math.min(c.height, chh); y++) c.rgba.copy(out, ((y0 + y) * w + x0) * 4, y * c.width * 4, y * c.width * 4 + Math.min(c.width, cw) * 4);
  });
  return { png: pngFromRgba(out, w, h), width: w, height: h };
}
