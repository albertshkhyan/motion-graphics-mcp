export * from './easing.js';
export * from './color.js';
export * from './random.js';
export * from './track.js';

/** Convert seconds to an integer frame index (deterministic rounding). */
export function timeToFrame(time: number, fps: number): number {
  return Math.round(time * fps + 1e-9);
}

export function frameToTime(frame: number, fps: number): number {
  return frame / fps;
}

export function frameCount(duration: number, fps: number): number {
  return Math.max(1, Math.round(duration * fps));
}
