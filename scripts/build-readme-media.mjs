#!/usr/bin/env node
// Builds the animated GIFs shown in the README from the example renders:
// - docs/media/<example>.gif: each example's MP4, downscaled;
// - docs/media/lottie-vs-video.gif: an example's MP4 next to its Lottie export played by Skottie.
//
// Usage: npm run build && npm run examples && node scripts/build-readme-media.mjs
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const core = await import(path.join(root, 'packages/core/dist/index.js'));
const lottie = await import(path.join(root, 'packages/lottie/dist/index.js'));

const outDir = path.join(root, 'docs/media');
fs.mkdirSync(outDir, { recursive: true });
const ffmpeg = process.env.MGM_FFMPEG_PATH || 'ffmpeg';

/** GIF encoding: a palette per file, diff-based so static areas stay stable and small. */
const PALETTE = 'split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle';

const EXAMPLES = [
  { name: 'kinetic-typography', width: 600, fps: 20 },
  { name: 'logo-reveal', width: 600, fps: 15 },
  { name: 'svg-shape-morph', width: 640, fps: 24 },
  { name: 'bottom-nav-notch', width: 270, fps: 25 },
  { name: 'character-from-phone', width: 270, fps: 20 },
];

function run(args, input) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { input, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr?.toString()}`);
}

function kib(file) {
  return `${(fs.statSync(file).size / 1024).toFixed(0)} KiB`;
}

for (const ex of EXAMPLES) {
  const mp4 = path.join(root, 'examples', ex.name, 'renders', `${ex.name}.mp4`);
  const gif = path.join(outDir, `${ex.name}.gif`);
  run(['-i', mp4, '-filter_complex', `fps=${ex.fps},scale=${ex.width}:-2:flags=lanczos,${PALETTE}`, '-loop', '0', gif]);
  console.log(`${path.relative(root, gif)}  ${kib(gif)}`);
}

// Side by side: the engine's MP4 (left) and the exported Lottie rendered by Skottie (right).
{
  const name = 'bottom-nav-notch';
  const dir = path.join(root, 'examples', name);
  const project = core.loadProject(dir);
  const { animation, report } = lottie.exportLottie(project, dir);
  const lottieBytes = JSON.stringify(animation).length;
  const player = await lottie.SkottiePlayer.open(animation);
  const fps = 25;
  const w = 270;
  const h = Math.round((report.height / report.width) * w / 2) * 2;
  const count = Math.floor(report.durationSeconds * fps);
  const frames = [];
  for (let i = 0; i < count; i++) {
    const rgba = player.renderFrame(Math.min(report.frames - 1, Math.round((i / fps) * report.fps)), w, h);
    // Composite on black, as the video is.
    for (let p = 0; p < rgba.length; p += 4) {
      const a = rgba[p + 3] / 255;
      rgba[p] = Math.round(rgba[p] * a);
      rgba[p + 1] = Math.round(rgba[p + 1] * a);
      rgba[p + 2] = Math.round(rgba[p + 2] * a);
      rgba[p + 3] = 255;
    }
    frames.push(rgba);
  }
  player.dispose();
  const gif = path.join(outDir, 'lottie-vs-video.gif');
  const mp4 = path.join(dir, 'renders', `${name}.mp4`);
  const proc = spawn(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', mp4,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0',
    '-filter_complex', `[0:v]fps=${fps},scale=${w}:${h}:flags=lanczos,pad=${w + 12}:${h}:0:0:white[l];[1:v]format=rgb24[r];[l][r]hstack=inputs=2,${PALETTE}`,
    '-frames:v', String(count), '-loop', '0', gif,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (const f of frames) if (!proc.stdin.write(f)) await new Promise((r) => proc.stdin.once('drain', r));
  proc.stdin.end();
  const code = await new Promise((r) => proc.on('close', r));
  if (code !== 0) throw new Error('ffmpeg failed on the side-by-side GIF');
  console.log(`${path.relative(root, gif)}  ${kib(gif)}  (Lottie JSON ${(lottieBytes / 1024).toFixed(1)} KiB, MP4 ${kib(mp4)})`);
}
