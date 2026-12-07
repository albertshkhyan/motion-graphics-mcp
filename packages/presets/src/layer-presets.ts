import { z } from 'zod';
import { EasingSchema, type TextAnimator } from '@motion-graphics-mcp/scene-schema';
import { updateLayer } from '@motion-graphics-mcp/core';
import { animate, basePosition, baseScale, kf, layerOf, definePreset, type PresetDefinition } from './helpers.js';

const timing = {
  start: z.number().min(0).default(0).describe('Start time in seconds'),
  duration: z.number().positive().default(0.6).describe('Duration in seconds'),
};

const subjectShape = { type: 'shape' as const, name: 'Card', shape: { kind: 'rect' as const, width: 360, height: 220, cornerRadius: 32 }, fill: { type: 'linearGradient' as const, from: [-180, -110] as [number, number], to: [180, 110] as [number, number], stops: [{ offset: 0, color: '#7c3aed' }, { offset: 1, color: '#22d3ee' }] }, transform: { position: [480, 270] as [number, number] } };
const subjectText = (content: string) => ({ type: 'text' as const, name: 'Headline', text: { content, fontSize: 88, fontWeight: 900 }, fill: '#ffffff', transform: { position: [480, 270] as [number, number] } });
const preview = (params: Record<string, unknown>, subject: Record<string, unknown> = subjectShape, duration = 2) => ({ params, width: 960, height: 540, duration, background: '#0b0b12', subject: subject as never });

export const fadeIn = definePreset({
  id: 'fade-in',
  name: 'Fade in',
  category: 'entrance',
  kind: 'layer',
  description: 'Opacity 0 → 1 with ease-out.',
  principles: ['slow-in-slow-out'],
  params: z.object({ ...timing, easing: EasingSchema.default('easeOutCubic') }),
  preview: preview({ start: 0.2, duration: 0.8 }),
  apply(ctx, p, layerId) {
    animate(ctx, layerId!, 'opacity', [kf(p.start, 0, p.easing), kf(p.start + p.duration, 1)]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const fadeOut = definePreset({
  id: 'fade-out',
  name: 'Fade out',
  category: 'exit',
  kind: 'layer',
  description: 'Opacity 1 → 0 with ease-in (exits accelerate away).',
  principles: ['slow-in-slow-out'],
  params: z.object({ ...timing, easing: EasingSchema.default('easeInCubic') }),
  preview: preview({ start: 0.8, duration: 0.8 }),
  apply(ctx, p, layerId) {
    animate(ctx, layerId!, 'opacity', [kf(p.start, 1, p.easing), kf(p.start + p.duration, 0)]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const slideIn = definePreset({
  id: 'slide-in',
  name: 'Slide in',
  category: 'entrance',
  kind: 'layer',
  description: 'Slides from an offset into the current position while fading in; decelerates into place.',
  principles: ['slow-in-slow-out', 'staging'],
  params: z.object({ ...timing, direction: z.enum(['left', 'right', 'up', 'down']).default('up'), distance: z.number().positive().default(120), easing: EasingSchema.default('easeOutQuart') }),
  preview: preview({ start: 0.2, duration: 0.7, direction: 'up', distance: 160 }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    const [x, y] = basePosition(layer);
    const off = { left: [-p.distance, 0], right: [p.distance, 0], up: [0, p.distance], down: [0, -p.distance] }[p.direction] as [number, number];
    animate(ctx, layerId!, 'transform.position', [kf(p.start, [x + off[0], y + off[1]], p.easing), kf(p.start + p.duration, [x, y])]);
    animate(ctx, layerId!, 'opacity', [kf(p.start, 0, 'easeOutCubic'), kf(p.start + p.duration * 0.6, 1)]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const popIn = definePreset({
  id: 'pop-in',
  name: 'Pop in (overshoot)',
  category: 'entrance',
  kind: 'layer',
  description: 'Scales from 0 with a spring overshoot and settle: lively follow-through for icons, badges and buttons.',
  principles: ['follow-through', 'exaggeration'],
  params: z.object({ ...timing, stiffness: z.number().positive().default(220), damping: z.number().positive().default(14) }),
  preview: preview({ start: 0.2, duration: 0.9 }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    const s = baseScale(layer);
    animate(ctx, layerId!, 'transform.scale', [kf(p.start, [0, 0], { type: 'spring', stiffness: p.stiffness, damping: p.damping, mass: 1, velocity: 0 }), kf(p.start + p.duration, s)]);
    animate(ctx, layerId!, 'opacity', [kf(p.start, 0, 'linear'), kf(p.start + Math.min(0.15, p.duration / 3), 1)]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const bounceIn = definePreset({
  id: 'bounce-in',
  name: 'Drop and bounce (squash & stretch)',
  category: 'entrance',
  kind: 'layer',
  description: 'Drops from above, stretches while falling, squashes on impact and settles. Volume is preserved (sx·sy≈1).',
  principles: ['squash-stretch', 'follow-through', 'timing'],
  params: z.object({ ...timing, duration: z.number().positive().default(1.1), height: z.number().positive().default(400) }),
  preview: preview({ start: 0.1, duration: 1.2, height: 380 }, { type: 'shape', name: 'Ball', shape: { kind: 'ellipse', width: 140, height: 140 }, fill: '#f43f5e', transform: { position: [480, 380], anchor: [0, 70] } }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    const [x, y] = basePosition(layer);
    const d = p.duration;
    const t = (u: number) => p.start + d * u;
    animate(ctx, layerId!, 'transform.position', [kf(t(0), [x, y - p.height], 'easeInQuad'), kf(t(0.42), [x, y], 'easeOutQuad'), kf(t(0.62), [x, y - p.height * 0.18], 'easeInQuad'), kf(t(0.78), [x, y], 'easeOutQuad'), kf(t(0.88), [x, y - p.height * 0.04], 'easeInQuad'), kf(t(0.95), [x, y])]);
    animate(ctx, layerId!, 'transform.scale', [kf(t(0), [0.9, 1.12], 'easeInQuad'), kf(t(0.4), [0.86, 1.18], 'linear'), kf(t(0.45), [1.3, 0.72], 'easeOutQuad'), kf(t(0.55), [0.94, 1.08], 'easeInOutQuad'), kf(t(0.78), [1.12, 0.88], 'easeOutQuad'), kf(t(0.86), [0.98, 1.02], 'easeInOutQuad'), kf(t(1), [1, 1])]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: ['Set the layer anchor to its bottom edge (e.g. [0, height/2]) so squash happens against the ground.'] };
  },
});

export const spinIn = definePreset({
  id: 'spin-in',
  name: 'Spin in',
  category: 'entrance',
  kind: 'layer',
  description: 'Rotates and scales into place with a back-out ease.',
  principles: ['anticipation', 'follow-through'],
  params: z.object({ ...timing, duration: z.number().positive().default(0.8), turns: z.number().default(0.5) }),
  preview: preview({ start: 0.2, duration: 0.9 }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    animate(ctx, layerId!, 'transform.rotation', [kf(p.start, layer.transform.rotation - p.turns * 360, 'easeOutBack'), kf(p.start + p.duration, layer.transform.rotation)]);
    animate(ctx, layerId!, 'transform.scale', [kf(p.start, [0.2, 0.2], 'easeOutBack'), kf(p.start + p.duration, baseScale(layer))]);
    animate(ctx, layerId!, 'opacity', [kf(p.start, 0, 'linear'), kf(p.start + p.duration * 0.3, 1)]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const floatLoop = definePreset({
  id: 'float-loop',
  name: 'Float (idle loop)',
  category: 'loop',
  kind: 'layer',
  description: 'Gentle vertical bob and slight rotation using procedural oscillators (no keyframes to manage).',
  principles: ['secondary-action', 'appeal'],
  params: z.object({ amplitude: z.number().default(12), frequency: z.number().positive().default(0.5), rotation: z.number().default(2) }),
  preview: preview({ amplitude: 18, frequency: 0.8 }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    animate(ctx, layerId!, 'transform.position', [], { modifiers: [{ type: 'oscillate', frequency: p.frequency, amplitude: p.amplitude, phase: 0, axis: 'y' }], mode: 'merge' });
    if (p.rotation) animate(ctx, layerId!, 'transform.rotation', [], { modifiers: [{ type: 'oscillate', frequency: p.frequency / 2, amplitude: p.rotation, phase: 1.2, axis: 'both' }], mode: 'merge' });
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const pulseLoop = definePreset({
  id: 'pulse-loop',
  name: 'Pulse (breathing loop)',
  category: 'emphasis',
  kind: 'layer',
  description: 'Looping scale pulse for calls to action; keep it subtle (≤ 6%).',
  principles: ['secondary-action', 'ui-accessibility'],
  params: z.object({ start: z.number().min(0).default(0), period: z.number().positive().default(1.2), amount: z.number().min(0).max(0.5).default(0.06) }),
  preview: preview({ start: 0, period: 1 }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    const [sx, sy] = baseScale(layer);
    const k = 1 + p.amount;
    animate(ctx, layerId!, 'transform.scale', [kf(p.start, [sx, sy], 'easeInOutSine'), kf(p.start + p.period / 2, [sx * k, sy * k], 'easeInOutSine'), kf(p.start + p.period, [sx, sy])], { loop: 'cycle' });
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const wiggle = definePreset({
  id: 'wiggle',
  name: 'Wiggle',
  category: 'emphasis',
  kind: 'layer',
  description: 'Seeded noise on position/rotation for handheld or nervous energy.',
  principles: ['secondary-action'],
  params: z.object({ frequency: z.number().positive().default(3), amplitude: z.number().nonnegative().default(10), rotation: z.number().nonnegative().default(3), seed: z.number().int().default(1) }),
  preview: preview({ frequency: 4, amplitude: 14 }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    animate(ctx, layerId!, 'transform.position', [], { modifiers: [{ type: 'wiggle', frequency: p.frequency, amplitude: p.amplitude, seed: p.seed, octaves: 2 }], mode: 'merge' });
    if (p.rotation > 0) animate(ctx, layerId!, 'transform.rotation', [], { modifiers: [{ type: 'wiggle', frequency: p.frequency, amplitude: p.rotation, seed: p.seed + 11, octaves: 1 }], mode: 'merge' });
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const drawOn = definePreset({
  id: 'draw-on',
  name: 'Draw on (stroke trim)',
  category: 'entrance',
  kind: 'layer',
  targets: ['shape', 'text'],
  description: 'Animates the stroke trim from 0 to 1 so the outline draws itself; optionally fades the fill in afterwards.',
  principles: ['staging', 'slow-in-slow-out'],
  params: z.object({ ...timing, duration: z.number().positive().default(1.2), fillAfter: z.boolean().default(false) }),
  preview: preview({ start: 0.1, duration: 1.4 }, { type: 'shape', name: 'Star', shape: { kind: 'star', points: 5, innerRadius: 70, outerRadius: 170 }, fill: null, stroke: { paint: '#22d3ee', width: 10 }, transform: { position: [480, 280] } }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    if (!('stroke' in layer) || !layer.stroke) {
      updateLayer(ctx.project, ctx.compositionId, layerId!, { stroke: { paint: '#ffffff', width: 6 } });
    }
    animate(ctx, layerId!, 'stroke.trimEnd', [kf(p.start, 0, 'easeInOutCubic'), kf(p.start + p.duration, 1)]);
    const notes: string[] = [];
    if (p.fillAfter && 'fill' in layer && typeof layer.fill === 'string') {
      const fill = layer.fill;
      animate(ctx, layerId!, 'fill', [kf(p.start + p.duration * 0.8, 'transparent', 'easeOutCubic'), kf(p.start + p.duration * 1.2, fill)]);
    } else if (p.fillAfter) notes.push('fillAfter only applies to solid fills.');
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes };
  },
});

function setAnimators(ctx: Parameters<PresetDefinition['apply']>[0], layerId: string, animators: Array<Partial<TextAnimator>>): void {
  const layer = layerOf(ctx, layerId);
  if (layer.type !== 'text') throw new Error(`Layer "${layerId}" is a ${layer.type} layer; this preset needs a text layer`);
  updateLayer(ctx.project, ctx.compositionId, layerId, { animators: [...layer.animators, ...animators] });
}

export const textRise = definePreset({
  id: 'text-rise',
  name: 'Text rise (per character)',
  category: 'text',
  kind: 'layer',
  targets: ['text'],
  description: 'Characters rise and fade in with a stagger and soft overshoot.',
  principles: ['staggering', 'follow-through'],
  params: z.object({ start: z.number().min(0).default(0), duration: z.number().positive().default(0.6), stagger: z.number().nonnegative().default(0.035), offset: z.number().default(60), order: z.enum(['forward', 'reverse', 'center', 'edges', 'random']).default('forward') }),
  preview: preview({ start: 0.2 }, subjectText('Rise up')),
  apply(ctx, p, layerId) {
    setAnimators(ctx, layerId!, [{ unit: 'char', direction: 'in', start: p.start, duration: p.duration, stagger: p.stagger, order: p.order, easing: 'easeOutBack', from: { opacity: 0, offset: [0, p.offset] } }]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const textSlam = definePreset({
  id: 'text-slam',
  name: 'Kinetic slam (per word)',
  category: 'typography',
  kind: 'layer',
  targets: ['text'],
  description: 'Words slam in from oversized scale with an expo ease: bold kinetic typography.',
  principles: ['exaggeration', 'staggering', 'timing'],
  params: z.object({ start: z.number().min(0).default(0), duration: z.number().positive().default(0.45), stagger: z.number().nonnegative().default(0.18), fromScale: z.number().positive().default(2.4) }),
  preview: preview({ start: 0.2 }, subjectText('BIG BOLD IDEAS')),
  apply(ctx, p, layerId) {
    setAnimators(ctx, layerId!, [{ unit: 'word', direction: 'in', start: p.start, duration: p.duration, stagger: p.stagger, easing: 'easeOutExpo', from: { opacity: 0, scale: p.fromScale, rotation: -4 } }]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const typewriter = definePreset({
  id: 'typewriter',
  name: 'Typewriter',
  category: 'text',
  kind: 'layer',
  targets: ['text'],
  description: 'Characters appear one by one with no easing (stepped), like typing.',
  principles: ['timing'],
  params: z.object({ start: z.number().min(0).default(0), charsPerSecond: z.number().positive().default(18) }),
  preview: preview({ start: 0.2, charsPerSecond: 14 }, { ...subjectText('Hello, world_'), text: { content: 'Hello, world_', fontSize: 72, fontWeight: 600 } }),
  apply(ctx, p, layerId) {
    const step = 1 / p.charsPerSecond;
    setAnimators(ctx, layerId!, [{ unit: 'char', direction: 'in', start: p.start, duration: step / 4, stagger: step, easing: 'linear', from: { opacity: 0 } }]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const textTracking = definePreset({
  id: 'text-tracking-in',
  name: 'Cinematic tracking in',
  category: 'cinematic',
  kind: 'layer',
  targets: ['text'],
  description: 'Letter spacing tightens from wide to normal while fading in: a classic film-title move.',
  principles: ['slow-in-slow-out', 'staging'],
  params: z.object({ start: z.number().min(0).default(0), duration: z.number().positive().default(2.5), fromSpacing: z.number().default(40) }),
  preview: preview({ start: 0.1, duration: 1.8 }, { ...subjectText('AURORA'), text: { content: 'AURORA', fontSize: 96, fontWeight: 600 } }),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    if (layer.type !== 'text') throw new Error('text-tracking-in needs a text layer');
    animate(ctx, layerId!, 'text.letterSpacing', [kf(p.start, p.fromSpacing, 'easeOutCubic'), kf(p.start + p.duration, layer.text.letterSpacing)]);
    animate(ctx, layerId!, 'opacity', [kf(p.start, 0, 'easeOutSine'), kf(p.start + p.duration * 0.5, 1)]);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: [] };
  },
});

export const glitch = definePreset({
  id: 'glitch',
  name: 'Glitch jitter',
  category: 'emphasis',
  kind: 'layer',
  description: 'Short bursts of stepped horizontal jitter and skewed scale. Flicker is limited to ≤ 3 flashes per second (WCAG 2.3.1).',
  principles: ['exaggeration', 'flashing'],
  params: z.object({ start: z.number().min(0).default(0), bursts: z.number().int().min(1).max(6).default(2), interval: z.number().positive().default(0.7), intensity: z.number().positive().default(18), seed: z.number().int().default(3) }),
  preview: preview({ start: 0.3, bursts: 2 }, subjectText('GLITCH')),
  apply(ctx, p, layerId) {
    const layer = layerOf(ctx, layerId!);
    const [x, y] = basePosition(layer);
    const [sx, sy] = baseScale(layer);
    const pos = [kf(0, [x, y], 'hold')];
    const scl = [kf(0, [sx, sy], 'hold')];
    let seed = p.seed;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed % 1000) / 1000;
    };
    for (let b = 0; b < p.bursts; b++) {
      const t0 = p.start + b * Math.max(p.interval, 0.34);
      for (let i = 0; i < 4; i++) {
        const t = t0 + i * (1 / 24);
        pos.push(kf(t, [x + (rnd() - 0.5) * 2 * p.intensity, y + (rnd() - 0.5) * p.intensity * 0.3], 'hold'));
        scl.push(kf(t, [sx * (1 + (rnd() - 0.5) * 0.12), sy], 'hold'));
      }
      pos.push(kf(t0 + 4 / 24, [x, y], 'hold'));
      scl.push(kf(t0 + 4 / 24, [sx, sy], 'hold'));
    }
    animate(ctx, layerId!, 'transform.position', pos);
    animate(ctx, layerId!, 'transform.scale', scl);
    return { createdLayerIds: [], modifiedLayerIds: [layerId!], notes: ['For an RGB-split look use the glitch-title template.'] };
  },
});

export const LAYER_PRESETS: PresetDefinition[] = [fadeIn, fadeOut, slideIn, popIn, bounceIn, spinIn, floatLoop, pulseLoop, wiggle, drawOn, textRise, textSlam, typewriter, textTracking, glitch];
