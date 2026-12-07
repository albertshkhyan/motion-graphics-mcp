import path from 'node:path';
import { sceneTimeline } from '@motion-graphics-mcp/animation-engine';
import type { AudioInput } from '@motion-graphics-mcp/ffmpeg';
import type { Composition, Project } from '@motion-graphics-mcp/scene-schema';

export { availableEncoders, createEncoder, extractVideoFrame, ffmpegVersion, type FrameEncoder } from '@motion-graphics-mcp/ffmpeg';

function compAudio(project: Project, projectDir: string, comp: Composition, offset: number, sceneDuration: number): AudioInput[] {
  const out: AudioInput[] = [];
  for (const clip of comp.audio) {
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset) continue;
    const maxLen = Math.max(0, sceneDuration - clip.start);
    const sourceLen = asset.duration !== null ? Math.max(0, asset.duration - clip.sourceStart) : Infinity;
    const duration = Math.min(clip.duration ?? Infinity, maxLen, sourceLen);
    if (duration <= 0) continue;
    out.push({
      file: path.join(projectDir, asset.path),
      start: offset + clip.start,
      sourceStart: clip.sourceStart,
      duration: Number.isFinite(duration) ? duration : null,
      volume: clip.volume,
      fadeIn: clip.fadeIn,
      fadeOut: clip.fadeOut,
    });
  }
  return out;
}

/** Collect the audio clips audible in [rangeStart, rangeStart + rangeDuration) of a render target, re-based to the output start. */
export function findAudioInputs(project: Project, projectDir: string, target: string, rangeStart: number, rangeDuration: number): AudioInput[] {
  let inputs: AudioInput[];
  if (target === 'sequence') {
    inputs = sceneTimeline(project).flatMap((st) => compAudio(project, projectDir, st.composition, st.start, st.duration));
  } else {
    const comp = project.compositions.find((c) => c.id === target);
    inputs = comp ? compAudio(project, projectDir, comp, 0, comp.duration) : [];
  }
  const rangeEnd = rangeStart + rangeDuration;
  const out: AudioInput[] = [];
  for (const a of inputs) {
    const end = a.duration === null ? Infinity : a.start + a.duration;
    if (end <= rangeStart || a.start >= rangeEnd) continue;
    const skip = Math.max(0, rangeStart - a.start);
    out.push({
      ...a,
      start: Math.max(0, a.start - rangeStart),
      sourceStart: a.sourceStart + skip,
      duration: a.duration === null ? null : a.duration - skip,
      fadeIn: skip > 0 ? 0 : a.fadeIn,
    });
  }
  return out;
}
