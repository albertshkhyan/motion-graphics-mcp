import fs from 'node:fs';
import path from 'node:path';

/**
 * Frame sequences are written as frame_NNNNNN.<ext> into an output directory that may also hold
 * unrelated files (an existing folder chosen by the user). Code that replaces or cleans up a
 * sequence must only ever touch files that match this pattern, never the directory itself.
 */
export type FrameFileExt = 'png' | 'svg';

const FRAME_FILE_RE: Record<FrameFileExt, RegExp> = {
  png: /^frame_\d{6}\.png$/,
  svg: /^frame_\d{6}\.svg$/,
};

export function frameFileName(frame: number, ext: FrameFileExt = 'png'): string {
  return `frame_${String(frame).padStart(6, '0')}.${ext}`;
}

export function isFrameFile(name: string, ext: FrameFileExt = 'png'): boolean {
  return FRAME_FILE_RE[ext].test(name);
}

/** Absolute paths of the frame files in `dir`, sorted by frame number. Empty when `dir` does not exist. */
export function listFrameFiles(dir: string, ext: FrameFileExt = 'png'): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => isFrameFile(f, ext))
    .sort()
    .map((f) => path.join(dir, f));
}

/** Delete the frame files in `dir` (and nothing else). Returns how many were removed. */
export function clearFrameFiles(dir: string, ext: FrameFileExt = 'png'): number {
  const files = listFrameFiles(dir, ext);
  for (const f of files) fs.rmSync(f, { force: true });
  return files.length;
}
