import { decodeAudioMono } from '@motion-graphics-mcp/ffmpeg';

export interface BeatAnalysis {
  /** Onset times in seconds. */
  onsets: number[];
  /** Estimated tempo from the median inter-onset interval (null if fewer than 4 onsets). */
  bpm: number | null;
  duration: number;
  /** RMS envelope (dBFS) sampled every hopSeconds, for visualisation. */
  envelope: number[];
  hopSeconds: number;
}

/**
 * Onset detection on the log-energy flux with an adaptive (median + k·MAD) threshold.
 * Works well for percussive material; sustained pads produce few onsets by design.
 */
export async function detectBeats(file: string, options: { sensitivity?: number; minGap?: number; maxSeconds?: number } = {}): Promise<BeatAnalysis> {
  const sr = 8000;
  const pcm = await decodeAudioMono(file, sr, options.maxSeconds ?? 600);
  return detectBeatsFromPcm(pcm, sr, options);
}

export function detectBeatsFromPcm(pcm: Float32Array, sr: number, options: { sensitivity?: number; minGap?: number } = {}): BeatAnalysis {
  const hop = Math.round(sr * 0.01);
  const win = hop * 4;
  const frames = Math.max(0, Math.floor((pcm.length - win) / hop) + 1);
  const energy = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const off = f * hop;
    for (let i = 0; i < win; i++) {
      const v = pcm[off + i]!;
      sum += v * v;
    }
    energy[f] = 10 * Math.log10(sum / win + 1e-10);
  }
  const flux = new Float64Array(frames);
  for (let f = 1; f < frames; f++) flux[f] = Math.max(0, energy[f]! - energy[f - 1]!);
  const k = 3.5 - Math.min(3, Math.max(0, (options.sensitivity ?? 0.5) * 3));
  const radius = 50; // ±0.5 s window for the adaptive threshold
  const minGapFrames = Math.round((options.minGap ?? 0.12) / 0.01);
  const onsets: number[] = [];
  let last = -Infinity;
  for (let f = 1; f < frames - 1; f++) {
    const lo = Math.max(0, f - radius);
    const hi = Math.min(frames, f + radius);
    const windowVals = Array.from(flux.subarray(lo, hi)).sort((a, b) => a - b);
    const median = windowVals[Math.floor(windowVals.length / 2)] ?? 0;
    const mad = windowVals.map((v) => Math.abs(v - median)).sort((a, b) => a - b)[Math.floor(windowVals.length / 2)] ?? 0;
    const threshold = median + k * Math.max(mad, 0.5);
    const isPeak = flux[f]! > threshold && flux[f]! >= flux[f - 1]! && flux[f]! >= flux[f + 1]! && energy[f]! > -50;
    if (isPeak && f - last >= minGapFrames) {
      onsets.push(Math.round(f * 0.01 * 1000) / 1000);
      last = f;
    }
  }
  let bpm: number | null = null;
  if (onsets.length >= 4) {
    const iois = onsets.slice(1).map((t, i) => t - onsets[i]!).filter((d) => d > 0.2 && d < 2).sort((a, b) => a - b);
    const med = iois[Math.floor(iois.length / 2)];
    if (med) {
      bpm = 60 / med;
      while (bpm < 70) bpm *= 2;
      while (bpm > 180) bpm /= 2;
      bpm = Math.round(bpm * 10) / 10;
    }
  }
  const envelope: number[] = [];
  for (let f = 0; f < frames; f += 5) envelope.push(Math.round(energy[f]! * 10) / 10);
  return { onsets, bpm, duration: pcm.length / sr, envelope, hopSeconds: 0.05 };
}
