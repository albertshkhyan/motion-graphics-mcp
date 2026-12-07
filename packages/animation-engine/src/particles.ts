import type { ParticleEmitter } from '@motion-graphics-mcp/scene-schema';
import { hash01 } from '@motion-graphics-mcp/timeline';
import { ellipsePath, polygonPath, rectPath, starPath } from './geometry.js';
import { multiply, rotate, scale, translate } from './matrix.js';
import type { PathNode } from './render-tree.js';

export const MAX_PARTICLES = 5000;

const unitShapes: Record<ParticleEmitter['shape'], string> = {
  circle: ellipsePath(1, 1),
  square: rectPath(1, 1, 0),
  triangle: polygonPath(3, 0.6),
  star: starPath(5, 0.25, 0.6),
  line: rectPath(1, 0.18, 0.09),
};

/**
 * Stateless particle evaluation: every particle's state is computed analytically from its
 * emission time, so any frame can be rendered independently and results are deterministic.
 */
export function evaluateParticles(emitter: ParticleEmitter, localTime: number, keyPrefix: string): PathNode[] {
  const nodes: PathNode[] = [];
  if (localTime < 0) return nodes;
  const emitWindow = emitter.emitDuration ?? Infinity;
  const continuous = emitter.rate > 0 ? Math.min(Math.floor(Math.min(localTime, emitWindow) * emitter.rate) + 1, MAX_PARTICLES) : 0;
  const total = Math.min(emitter.burst + continuous, MAX_PARTICLES);
  const r = (i: number, ch: number) => hash01(emitter.seed * 131 + ch, i);
  const range = (rg: [number, number], v: number) => rg[0] + (rg[1] - rg[0]) * v;
  const k = emitter.drag;
  for (let i = 0; i < total; i++) {
    const emitTime = i < emitter.burst ? 0 : (i - emitter.burst) / emitter.rate;
    const age = localTime - emitTime;
    const life = range(emitter.lifetime, r(i, 1));
    if (age < 0 || age >= life) continue;
    const angle = (range(emitter.angle, r(i, 2)) * Math.PI) / 180;
    const speed = range(emitter.speed, r(i, 3));
    let ox = 0;
    let oy = 0;
    if (emitter.area.kind === 'circle') {
      const a = r(i, 4) * Math.PI * 2;
      const rad = Math.sqrt(r(i, 5)) * emitter.area.radius;
      ox = Math.cos(a) * rad;
      oy = Math.sin(a) * rad;
    } else if (emitter.area.kind === 'line') {
      ox = (r(i, 4) - 0.5) * emitter.area.length;
    }
    const vx = Math.cos(angle) * speed;
    const vy = Math.sin(angle) * speed;
    const [gx, gy] = emitter.gravity;
    let x: number;
    let y: number;
    if (k > 1e-6) {
      const e = 1 - Math.exp(-k * age);
      x = ox + (vx * e) / k + (gx / k) * (age - e / k);
      y = oy + (vy * e) / k + (gy / k) * (age - e / k);
    } else {
      x = ox + vx * age + 0.5 * gx * age * age;
      y = oy + vy * age + 0.5 * gy * age * age;
    }
    const lifeT = age / life;
    const baseSize = range(emitter.size, r(i, 6));
    const size = baseSize * (1 + (emitter.sizeEnd - 1) * lifeT);
    if (size <= 0.01) continue;
    const spinDeg = range(emitter.spin, r(i, 7)) * age;
    const orient = emitter.shape === 'line' ? (Math.atan2(vy + gy * age, vx + gx * age) * 180) / Math.PI : spinDeg;
    const sx = emitter.shape === 'line' ? size * 3 : size;
    const color = emitter.colors[Math.floor(r(i, 8) * emitter.colors.length)] ?? '#ffffff';
    const opacity = emitter.fadeOut ? Math.max(0, 1 - lifeT * lifeT) : 1;
    nodes.push({
      kind: 'path',
      key: `${keyPrefix}-p${i}`,
      matrix: multiply(multiply(translate(x, y), rotate(orient)), scale(sx, size)),
      opacity,
      blend: 'normal',
      effects: [],
      d: unitShapes[emitter.shape],
      fill: color,
      stroke: null,
      fillRule: 'nonzero',
    });
  }
  return nodes;
}
