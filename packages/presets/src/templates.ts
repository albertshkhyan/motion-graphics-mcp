import { z } from 'zod';
import { addMarker, animateProperty, updateComposition, updateLayer } from '@motion-graphics-mcp/core';
import { ColorSchema, Vec2Schema } from '@motion-graphics-mcp/scene-schema';
import { animateCharacter, createCharacter } from './character.js';
import { add, animate, comp, definePreset, ICONS, kf, MORPH_SHAPES, PALETTE, type PresetDefinition, type PresetResult } from './helpers.js';

const at = z.number().min(0).default(0).describe('Start time (seconds)');
const center = (ctx: Parameters<PresetDefinition['apply']>[0]): [number, number] => {
  const c = comp(ctx);
  return [c.width / 2, c.height / 2];
};

// ---------------------------------------------------------------------------

export const logoReveal = definePreset({
  id: 'logo-reveal',
  name: 'Logo reveal',
  category: 'logo',
  kind: 'template',
  description: 'Ring draws on, the mark springs in with a morph from a circle, a particle burst and glow accent the hit, then the wordmark and tagline stagger in under a slow camera push.',
  principles: ['anticipation', 'follow-through', 'staging', 'secondary-action', 'staggering'],
  params: z.object({
    start: at,
    wordmark: z.string().min(1).max(40).default('NOVA'),
    tagline: z.string().max(80).default('Motion, by design'),
    primary: ColorSchema.default(PALETTE.violet),
    secondary: ColorSchema.default(PALETTE.cyan),
    textColor: ColorSchema.default(PALETTE.white),
    mark: z.enum(['star', 'hexagon', 'heart', 'drop', 'triangle']).default('star'),
    position: Vec2Schema.optional(),
  }),
  preview: { params: { wordmark: 'NOVA', tagline: 'Motion, by design' }, width: 1280, height: 720, duration: 3.5, background: PALETTE.ink },
  apply(ctx, p) {
    const c = comp(ctx);
    const [cx, cy] = p.position ?? center(ctx);
    const s = Math.min(c.width / 1920, c.height / 1080) * 1.5;
    const t = (x: number) => p.start + x;
    const ids: string[] = [];
    const markY = cy - 70 * s;
    const ring = add(ctx, { type: 'shape', name: 'Logo ring', shape: { kind: 'ellipse', width: 300 * s, height: 300 * s }, fill: null, stroke: { paint: p.secondary, width: 6 * s, trimEnd: 0 }, transform: { position: [cx, markY], rotation: -90 } });
    animate(ctx, ring.id, 'stroke.trimEnd', [kf(t(0), 0, 'easeInOutCubic'), kf(t(0.7), 1)]);
    animate(ctx, ring.id, 'transform.scale', [kf(t(0.6), [1, 1], 'easeOutCubic'), kf(t(1.1), [1.35, 1.35])]);
    animate(ctx, ring.id, 'opacity', [kf(t(0.7), 1, 'easeOutCubic'), kf(t(1.2), 0)]);
    ids.push(ring.id);
    const burst = add(ctx, { type: 'particles', name: 'Logo burst', inPoint: t(0.72), transform: { position: [cx, markY] }, emitter: { burst: 70, speed: [250 * s, 650 * s], lifetime: [0.5, 1.1], size: [4 * s, 10 * s], colors: [p.primary, p.secondary, '#ffffff'], gravity: [0, 120], drag: 2.2, shape: 'circle', seed: 11 } });
    ids.push(burst.id);
    const mark = add(ctx, { type: 'shape', name: 'Logo mark', shape: { kind: 'path', d: MORPH_SHAPES.circle! }, fill: { type: 'linearGradient', from: [-110, -110], to: [110, 110], stops: [{ offset: 0, color: p.primary }, { offset: 1, color: p.secondary }] }, transform: { position: [cx, markY], scale: [s * 0.9, s * 0.9] }, effects: [{ type: 'glow', radius: 30, color: p.primary, strength: 0.9 }] });
    animate(ctx, mark.id, 'transform.scale', [kf(t(0.35), [0, 0], { type: 'spring', stiffness: 190, damping: 13, mass: 1, velocity: 0 }), kf(t(1.25), [s * 0.9, s * 0.9])]);
    animate(ctx, mark.id, 'shape.d', [kf(t(0.55), MORPH_SHAPES.circle!, 'easeInOutBack'), kf(t(1.05), MORPH_SHAPES[p.mark]!)]);
    animate(ctx, mark.id, 'transform.rotation', [kf(t(0.35), -120, 'easeOutBack'), kf(t(1.2), 0)]);
    ids.push(mark.id);
    const word = add(ctx, { type: 'text', name: 'Wordmark', text: { content: p.wordmark, fontSize: 120 * s, fontWeight: 900, letterSpacing: 10 * s }, fill: p.textColor, transform: { position: [cx, cy + 150 * s] }, animators: [{ unit: 'char', start: t(1.0), duration: 0.55, stagger: 0.06, easing: 'easeOutBack', order: 'center', from: { opacity: 0, offset: [0, 70 * s], scale: 0.6 } }] });
    ids.push(word.id);
    if (p.tagline) {
      const tag = add(ctx, { type: 'text', name: 'Tagline', text: { content: p.tagline, fontSize: 40 * s, fontWeight: 400, letterSpacing: 2 * s }, fill: 'rgba(255,255,255,0.72)', transform: { position: [cx, cy + 250 * s] } });
      animate(ctx, tag.id, 'text.letterSpacing', [kf(t(1.5), 18 * s, 'easeOutCubic'), kf(t(2.6), 2 * s)]);
      animate(ctx, tag.id, 'opacity', [kf(t(1.5), 0, 'easeOutSine'), kf(t(2.1), 1)]);
      ids.push(tag.id);
    }
    animateProperty(ctx.project, ctx.compositionId, undefined, 'camera.zoom', [kf(p.start, 1, 'easeInOutSine'), kf(Math.min(c.duration, t(3.5)), 1.06)]);
    addMarker(ctx.project, ctx.compositionId, { time: t(0.72), label: 'logo-hit', kind: 'cue' });
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: ['Camera zoom 1 → 1.06 added to the composition.', 'Marker "logo-hit" placed on the impact frame for audio sync.'] };
  },
});

// ---------------------------------------------------------------------------

export const kineticTypography = definePreset({
  id: 'kinetic-typography',
  name: 'Kinetic typography',
  category: 'typography',
  kind: 'template',
  description: 'Lines of copy slam in word by word on a beat; each previous line is pushed up and dimmed, an accent bar draws under the key line, and the camera rolls slightly.',
  principles: ['staggering', 'exaggeration', 'visual-hierarchy', 'choreography', 'timing'],
  params: z.object({
    start: at,
    lines: z.array(z.string().min(1).max(40)).min(1).max(6).default(['MOTION', 'IS A', 'LANGUAGE']),
    beat: z.number().positive().default(0.8).describe('Seconds between lines'),
    colors: z.array(ColorSchema).min(1).default([PALETTE.white, PALETTE.amber, PALETTE.cyan]),
    accentLine: z.number().int().min(0).default(2).describe('Index of the line that gets the underline accent'),
    fontSize: z.number().positive().optional(),
  }),
  preview: { params: { lines: ['MOTION', 'IS A', 'LANGUAGE'] }, width: 1280, height: 720, duration: 3.6, background: '#101018' },
  apply(ctx, p) {
    const c = comp(ctx);
    const [cx, cy] = center(ctx);
    const base = p.fontSize ?? Math.min(c.width, c.height) * 0.2;
    const ids: string[] = [];
    const sizes = p.lines.map((_, i) => (i % 2 === 1 ? base * 0.62 : base));
    const heights = sizes.map((sz) => sz * 1.08);
    // y of line i once k lines (0..k-1) are on screen: the stack is re-centred on every beat.
    const yOf = (i: number, k: number) => {
      const total = heights.slice(0, k).reduce((a, b) => a + b, 0);
      const above = heights.slice(0, i).reduce((a, b) => a + b, 0);
      return cy - total / 2 + above + heights[i]! / 2;
    };
    p.lines.forEach((line, i) => {
      const t0 = p.start + i * p.beat;
      const size = sizes[i]!;
      const color = p.colors[i % p.colors.length]!;
      const layer = add(ctx, { type: 'text', name: `Line ${i + 1}`, text: { content: line, fontSize: size, fontWeight: 900, letterSpacing: size * 0.02 }, fill: color, inPoint: t0, transform: { position: [cx, yOf(i, i + 1)] }, animators: [{ unit: 'word', start: t0, duration: 0.42, stagger: 0.12, easing: 'easeOutExpo', from: { opacity: 0, scale: 2.6, rotation: -6 } }] });
      ids.push(layer.id);
      const pos = [kf(t0, [cx, yOf(i, i + 1)], 'hold')];
      const opacity = [kf(t0, 1, 'hold')];
      for (let j = i + 1; j < p.lines.length; j++) {
        const tj = p.start + j * p.beat;
        pos.push(kf(tj, [cx, yOf(i, j)], 'easeOutQuart'), kf(tj + 0.35, [cx, yOf(i, j + 1)], 'hold'));
        opacity.push(kf(tj, Math.max(0.35, 1 - (j - i - 1) * 0.3), 'easeOutCubic'), kf(tj + 0.35, Math.max(0.35, 1 - (j - i) * 0.3), 'hold'));
      }
      if (pos.length > 1) animate(ctx, layer.id, 'transform.position', pos);
      if (opacity.length > 1) animate(ctx, layer.id, 'opacity', opacity);
      if (i === p.accentLine) {
        const width = Math.min(c.width * 0.8, line.length * size * 0.62);
        // Parented to its line so it follows the stack as it re-centres.
        const bar = add(ctx, { type: 'shape', name: 'Accent bar', inPoint: t0 + 0.2, parentId: layer.id, shape: { kind: 'rect', width, height: Math.max(6, size * 0.07), cornerRadius: size * 0.035 }, fill: p.colors[(i + 1) % p.colors.length]!, transform: { position: [-width / 2, size * 0.6], anchor: [-width / 2, 0], scale: [0, 1] } });
        animate(ctx, bar.id, 'transform.scale', [kf(t0 + 0.2, [0, 1], 'easeOutExpo'), kf(t0 + 0.75, [1, 1])]);
        ids.push(bar.id);
      }
      addMarker(ctx.project, ctx.compositionId, { time: t0, label: `line-${i + 1}`, kind: 'beat' });
    });
    const end = p.start + p.lines.length * p.beat + 0.8;
    animateProperty(ctx.project, ctx.compositionId, undefined, 'camera.rotation', [kf(p.start, -1.5, 'easeInOutSine'), kf(end, 1.5)]);
    animateProperty(ctx.project, ctx.compositionId, undefined, 'camera.zoom', [kf(p.start, 1.04, 'easeInOutSine'), kf(end, 1)]);
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: ['Beat markers were added for each line (use synchronize_audio to align them to music).'] };
  },
});

// ---------------------------------------------------------------------------

export const animatedGradient = definePreset({
  id: 'animated-gradient',
  name: 'Animated gradient background',
  category: 'background',
  kind: 'template',
  description: 'Large blurred colour fields drifting with seamless procedural motion over a base gradient (screen blend).',
  principles: ['secondary-action', 'appeal'],
  params: z.object({ colors: z.array(ColorSchema).min(2).max(5).default([PALETTE.violet, PALETTE.cyan, PALETTE.pink]), base: ColorSchema.default('#0d0b1f'), speed: z.number().positive().default(0.12), blur: z.number().nonnegative().default(120), index: z.number().int().min(0).default(0) }),
  preview: { params: { speed: 0.3 }, width: 960, height: 540, duration: 4, background: '#0d0b1f' },
  apply(ctx, p) {
    const c = comp(ctx);
    const ids: string[] = [];
    const bg = add(ctx, { type: 'shape', name: 'Gradient base', shape: { kind: 'rect', width: c.width * 1.2, height: c.height * 1.2 }, fill: { type: 'linearGradient', from: [-c.width / 2, -c.height / 2], to: [c.width / 2, c.height / 2], stops: [{ offset: 0, color: p.base }, { offset: 1, color: p.colors[0]! }] }, transform: { position: [c.width / 2, c.height / 2] } }, { index: p.index });
    ids.push(bg.id);
    p.colors.forEach((color, i) => {
      const angle = (i / p.colors.length) * Math.PI * 2;
      const r = Math.min(c.width, c.height) * 0.28;
      const blob = add(ctx, { type: 'shape', name: `Color field ${i + 1}`, blendMode: 'screen', opacity: 0.75, shape: { kind: 'ellipse', width: c.width * 0.65, height: c.height * 0.75 }, fill: color, effects: [{ type: 'blur', radius: p.blur }], transform: { position: [c.width / 2 + Math.cos(angle) * r, c.height / 2 + Math.sin(angle) * r] } }, { index: p.index + 1 + i });
      animateProperty(ctx.project, ctx.compositionId, blob.id, 'transform.position', [], { modifiers: [{ type: 'wiggle', frequency: p.speed, amplitude: Math.min(c.width, c.height) * 0.35, seed: 17 + i * 13, octaves: 2 }] });
      animateProperty(ctx.project, ctx.compositionId, blob.id, 'transform.scale', [], { modifiers: [{ type: 'oscillate', frequency: p.speed * 0.8, amplitude: 0.12, phase: i, axis: 'both' }] });
      ids.push(blob.id);
    });
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: [] };
  },
});

// ---------------------------------------------------------------------------

export const particleExplosion = definePreset({
  id: 'particle-explosion',
  name: 'Particle explosion',
  category: 'particles',
  kind: 'template',
  description: 'Flash core, expanding shockwave ring and a two-layer particle burst (sparks + debris) with gravity and drag.',
  principles: ['anticipation', 'secondary-action', 'timing'],
  params: z.object({ start: at, position: Vec2Schema.optional(), colors: z.array(ColorSchema).min(1).default([PALETTE.amber, PALETTE.pink, '#ffffff']), power: z.number().positive().default(1), seed: z.number().int().default(5) }),
  preview: { params: { start: 0.3 }, width: 960, height: 540, duration: 2.5, background: '#0a0a14' },
  apply(ctx, p) {
    const [cx, cy] = p.position ?? center(ctx);
    const t = p.start;
    const k = p.power;
    const ids: string[] = [];
    const charge = add(ctx, { type: 'shape', name: 'Charge', shape: { kind: 'ellipse', width: 40, height: 40 }, fill: p.colors[0]!, outPoint: t + 0.05, transform: { position: [cx, cy] }, effects: [{ type: 'glow', radius: 24, color: p.colors[0]!, strength: 1.5 }] });
    animate(ctx, charge.id, 'transform.scale', [kf(Math.max(0, t - 0.35), [0.2, 0.2], 'easeInCubic'), kf(t, [1.4, 1.4])]);
    ids.push(charge.id);
    const flash = add(ctx, { type: 'shape', name: 'Flash', inPoint: t, outPoint: t + 0.5, shape: { kind: 'ellipse', width: 220 * k, height: 220 * k }, fill: '#ffffff', transform: { position: [cx, cy] }, effects: [{ type: 'blur', radius: 30 }] });
    animate(ctx, flash.id, 'transform.scale', [kf(t, [0.3, 0.3], 'easeOutExpo'), kf(t + 0.35, [1.6, 1.6])]);
    animate(ctx, flash.id, 'opacity', [kf(t, 1, 'easeOutCubic'), kf(t + 0.45, 0)]);
    ids.push(flash.id);
    const ring = add(ctx, { type: 'shape', name: 'Shockwave', inPoint: t, outPoint: t + 0.9, shape: { kind: 'ellipse', width: 200, height: 200 }, fill: null, stroke: { paint: p.colors[1 % p.colors.length]!, width: 14 }, transform: { position: [cx, cy] } });
    animate(ctx, ring.id, 'transform.scale', [kf(t, [0.2, 0.2], 'easeOutCubic'), kf(t + 0.8, [3.2 * k, 3.2 * k])]);
    animate(ctx, ring.id, 'stroke.width', [kf(t, 18, 'easeOutCubic'), kf(t + 0.8, 1)]);
    animate(ctx, ring.id, 'opacity', [kf(t + 0.3, 1, 'easeInCubic'), kf(t + 0.85, 0)]);
    ids.push(ring.id);
    ids.push(add(ctx, { type: 'particles', name: 'Sparks', inPoint: t, transform: { position: [cx, cy] }, emitter: { burst: Math.round(140 * k), speed: [500 * k, 1300 * k], lifetime: [0.35, 0.9], size: [3, 6], sizeEnd: 0.1, drag: 3, gravity: [0, 200], colors: p.colors, shape: 'line', seed: p.seed } }).id);
    ids.push(add(ctx, { type: 'particles', name: 'Debris', inPoint: t + 0.02, transform: { position: [cx, cy] }, emitter: { burst: Math.round(50 * k), speed: [200 * k, 600 * k], lifetime: [0.9, 1.8], size: [8, 18], sizeEnd: 0.3, drag: 1.2, gravity: [0, 900], spin: [-400, 400], colors: p.colors, shape: 'triangle', seed: p.seed + 1 } }).id);
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: [] };
  },
});

// ---------------------------------------------------------------------------

export const liquidBlob = definePreset({
  id: 'liquid-blob',
  name: 'Liquid blob loop',
  category: 'shape',
  kind: 'template',
  description: 'An organic blob that continuously morphs between seeded shapes with a soft glow: a seamless loop.',
  principles: ['appeal', 'secondary-action'],
  params: z.object({ position: Vec2Schema.optional(), size: z.number().positive().default(1.6), colors: z.tuple([ColorSchema, ColorSchema]).default([PALETTE.pink, PALETTE.violet]), period: z.number().positive().default(3), seed: z.number().int().default(4) }),
  preview: { params: { period: 2.4 }, width: 960, height: 540, duration: 4.8, background: PALETTE.ink },
  apply(ctx, p) {
    const [cx, cy] = p.position ?? center(ctx);
    let seed = p.seed;
    const rnd = () => {
      seed = (seed * 48271) % 2147483647;
      return (seed % 10000) / 10000;
    };
    const blobPath = () => {
      const n = 6;
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const r = 85 + rnd() * 30;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      // Catmull-Rom → cubic Bézier for a smooth closed curve
      let d = `M${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`;
      for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n]!;
        const p1 = pts[i]!;
        const p2 = pts[(i + 1) % n]!;
        const p3 = pts[(i + 2) % n]!;
        const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
        const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
        d += ` C${c1[0]!.toFixed(1)} ${c1[1]!.toFixed(1)} ${c2[0]!.toFixed(1)} ${c2[1]!.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
      }
      return `${d} Z`;
    };
    const shapes = [blobPath(), blobPath(), blobPath()];
    const blob = add(ctx, { type: 'shape', name: 'Liquid blob', shape: { kind: 'path', d: shapes[0]! }, fill: { type: 'radialGradient', center: [-30, -40], radius: 160, stops: [{ offset: 0, color: p.colors[0] }, { offset: 1, color: p.colors[1] }] }, transform: { position: [cx, cy], scale: [p.size, p.size] }, effects: [{ type: 'glow', radius: 40, color: p.colors[1], strength: 0.7 }] });
    const q = p.period / 3;
    animate(ctx, blob.id, 'shape.d', [kf(0, shapes[0]!, 'easeInOutSine'), kf(q, shapes[1]!, 'easeInOutSine'), kf(2 * q, shapes[2]!, 'easeInOutSine'), kf(p.period, shapes[0]!)], { loop: 'cycle' });
    animate(ctx, blob.id, 'transform.rotation', [kf(0, 0, 'linear'), kf(p.period, 360)], { loop: 'cycle' });
    return { createdLayerIds: [blob.id], modifiedLayerIds: [], notes: [] };
  },
});

// ---------------------------------------------------------------------------

export const shapeMorphLoop = definePreset({
  id: 'shape-morph-loop',
  name: 'Shape morph sequence',
  category: 'shape',
  kind: 'template',
  description: 'A shape morphs through a sequence (e.g. circle → star → heart → square) with spring timing, colour shifts and a delayed outline echo (overlapping action).',
  principles: ['follow-through', 'squash-stretch', 'timing'],
  params: z.object({ start: at, shapes: z.array(z.enum(['circle', 'square', 'star', 'heart', 'triangle', 'hexagon', 'blob', 'drop'])).min(2).default(['circle', 'star', 'heart', 'square', 'circle']), colors: z.array(ColorSchema).min(1).default([PALETTE.cyan, PALETTE.amber, PALETTE.pink, PALETTE.violet, PALETTE.cyan]), step: z.number().positive().default(0.9), size: z.number().positive().default(1.4), position: Vec2Schema.optional() }),
  preview: { params: {}, width: 960, height: 540, duration: 4, background: '#0e0e1a' },
  apply(ctx, p) {
    const [cx, cy] = p.position ?? center(ctx);
    const morph = 0.55;
    const spring = { type: 'spring' as const, stiffness: 170, damping: 15, mass: 1, velocity: 0 };
    const T = (i: number) => p.start + i * p.step;
    // Shape i is fully formed at T(i); the morph from shape i-1 happens during [T(i) - morph, T(i)].
    const morphKeys = (delay: number) => {
      const out: ReturnType<typeof kf>[] = [];
      p.shapes.forEach((sh, i) => {
        out.push(kf(T(i) + delay, MORPH_SHAPES[sh]!, 'linear'));
        if (i < p.shapes.length - 1) out.push(kf(T(i + 1) - morph + delay, MORPH_SHAPES[sh]!, spring));
      });
      return out;
    };
    const echo = add(ctx, { type: 'shape', name: 'Morph echo', shape: { kind: 'path', d: MORPH_SHAPES[p.shapes[0]!]! }, fill: null, stroke: { paint: 'rgba(255,255,255,0.35)', width: 4 }, transform: { position: [cx, cy], scale: [p.size * 1.18, p.size * 1.18] } });
    animate(ctx, echo.id, 'shape.d', morphKeys(0.12));
    const shape = add(ctx, { type: 'shape', name: 'Morph shape', shape: { kind: 'path', d: MORPH_SHAPES[p.shapes[0]!]! }, fill: p.colors[0]!, transform: { position: [cx, cy], scale: [p.size, p.size] }, effects: [{ type: 'dropShadow', offset: [0, 18], blur: 30, color: 'rgba(0,0,0,0.45)' }] });
    animate(ctx, shape.id, 'shape.d', morphKeys(0));
    const color = (i: number) => p.colors[i % p.colors.length]!;
    const fills = [kf(T(0), color(0), 'linear')];
    for (let i = 1; i < p.shapes.length; i++) fills.push(kf(T(i) - morph, color(i - 1), 'easeInOutCubic'), kf(T(i), color(i), 'linear'));
    animate(ctx, shape.id, 'fill', fills);
    const sq: ReturnType<typeof kf>[] = [];
    p.shapes.forEach((_, i) => {
      if (i === 0) return;
      const tm = p.start + i * p.step - morph;
      sq.push(kf(tm, [p.size, p.size], 'easeOutQuad'), kf(tm + morph * 0.35, [p.size * 1.12, p.size * 0.9], 'easeInOutQuad'), kf(tm + morph, [p.size, p.size], 'easeOutBack'));
    });
    if (sq.length) animate(ctx, shape.id, 'transform.scale', sq);
    animate(ctx, shape.id, 'transform.rotation', [kf(p.start, 0, 'easeInOutCubic'), kf(p.start + p.shapes.length * p.step, 180)]);
    animate(ctx, echo.id, 'transform.rotation', [kf(p.start + 0.12, 0, 'easeInOutCubic'), kf(p.start + p.shapes.length * p.step + 0.12, 180)]);
    return { createdLayerIds: [echo.id, shape.id], modifiedLayerIds: [], notes: [] };
  },
});

// ---------------------------------------------------------------------------

export const parallax = definePreset({
  id: 'parallax-layers',
  name: 'Parallax landscape',
  category: 'background',
  kind: 'template',
  description: 'Layered hills, stars and a moon move at different speeds as the camera pans: depth from motion alone.',
  principles: ['cinematic-composition', 'secondary-action'],
  params: z.object({ start: at, duration: z.number().positive().default(5), distance: z.number().positive().default(400), colors: z.array(ColorSchema).min(3).default(['#1e1b4b', '#312e81', '#4c1d95', '#7c3aed']) }),
  preview: { params: { duration: 4 }, width: 960, height: 540, duration: 4, background: '#0b0a1f' },
  apply(ctx, p) {
    const c = comp(ctx);
    const ids: string[] = [];
    const W = c.width + p.distance * 2;
    const hill = (i: number) => {
      const baseY = c.height * (0.55 + i * 0.12);
      const amp = 60 - i * 10;
      let d = `M${-W / 2} ${c.height}`;
      for (let x = -W / 2; x <= W / 2; x += 40) d += ` L${x} ${(baseY + Math.sin(x / (180 + i * 60) + i * 1.7) * amp - c.height / 2).toFixed(1)}`;
      return `${d} L${W / 2} ${c.height} Z`;
    };
    const stars = add(ctx, { type: 'particles', name: 'Stars', transform: { position: [c.width / 2, c.height * 0.3] }, emitter: { burst: 120, rate: 0, speed: [0, 0], lifetime: [999, 999], gravity: [0, 0], drag: 0, size: [1.5, 3.5], sizeEnd: 1, area: { kind: 'circle', radius: c.width * 0.75 }, colors: ['#ffffff', '#c7d2fe'], fadeOut: false, seed: 3 } });
    ids.push(stars.id);
    const moon = add(ctx, { type: 'shape', name: 'Moon', shape: { kind: 'ellipse', width: 140, height: 140 }, fill: '#fde68a', transform: { position: [c.width * 0.72, c.height * 0.25] }, effects: [{ type: 'glow', radius: 50, color: '#fde68a', strength: 0.8 }] });
    ids.push(moon.id);
    const depths = [0.15, 0.35, 0.6, 1];
    const layers = [{ id: stars.id, depth: 0.05 }, { id: moon.id, depth: 0.1 }];
    for (let i = 0; i < p.colors.length; i++) {
      const h = add(ctx, { type: 'shape', name: `Hills ${i + 1}`, shape: { kind: 'path', d: hill(i) }, fill: p.colors[i]!, transform: { position: [c.width / 2, c.height / 2] } });
      ids.push(h.id);
      layers.push({ id: h.id, depth: depths[i] ?? 1 });
    }
    for (const l of layers) {
      const base = ctx.project.compositions.find((x) => x.id === ctx.compositionId)!;
      const layer = base.layers.find((x) => x.id === l.id)!;
      const [x, y] = layer.transform.position;
      animate(ctx, l.id, 'transform.position', [kf(p.start, [x + (p.distance * l.depth) / 2, y], 'easeInOutSine'), kf(p.start + p.duration, [x - (p.distance * l.depth) / 2, y])]);
    }
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: ['Foreground layers move furthest; adjust depth by editing position keyframes.'] };
  },
});

// ---------------------------------------------------------------------------

export const glitchTitle = definePreset({
  id: 'glitch-title',
  name: 'Glitch title (RGB split)',
  category: 'typography',
  kind: 'template',
  description: 'Title with red/cyan channel copies in screen blend that jitter apart in short stepped bursts; flicker stays within WCAG flash limits.',
  principles: ['exaggeration', 'flashing'],
  params: z.object({ start: at, text: z.string().min(1).max(40).default('SYSTEM ERROR'), fontSize: z.number().positive().optional(), color: ColorSchema.default('#ffffff'), bursts: z.number().int().min(1).max(6).default(3), interval: z.number().positive().default(0.8), seed: z.number().int().default(9) }),
  preview: { params: { start: 0.2 }, width: 960, height: 540, duration: 3, background: '#07070c' },
  apply(ctx, p) {
    const c = comp(ctx);
    const [cx, cy] = center(ctx);
    const size = p.fontSize ?? Math.min(c.width / (p.text.length * 0.7), c.height * 0.22);
    const ids: string[] = [];
    let seed = p.seed;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed % 1000) / 1000 - 0.5;
    };
    const channel = (name: string, color: string, sign: number) => {
      const layer = add(ctx, { type: 'text', name, blendMode: 'screen', text: { content: p.text, fontSize: size, fontWeight: 900 }, fill: color, transform: { position: [cx, cy] } });
      const keys = [kf(0, [cx, cy], 'hold')];
      for (let b = 0; b < p.bursts; b++) {
        const t0 = p.start + b * Math.max(p.interval, 0.34);
        for (let i = 0; i < 5; i++) keys.push(kf(t0 + i / 30, [cx + sign * (8 + Math.abs(rnd()) * 30), cy + rnd() * 10], 'hold'));
        keys.push(kf(t0 + 5 / 30, [cx + sign * 3, cy], 'hold'));
      }
      animate(ctx, layer.id, 'transform.position', keys);
      ids.push(layer.id);
    };
    channel('Glitch red', '#ff2a55', -1);
    channel('Glitch cyan', '#00f0ff', 1);
    const main = add(ctx, { type: 'text', name: 'Glitch title', text: { content: p.text, fontSize: size, fontWeight: 900 }, fill: p.color, transform: { position: [cx, cy] } });
    const keys = [kf(0, [1, 1], 'hold')];
    for (let b = 0; b < p.bursts; b++) {
      const t0 = p.start + b * Math.max(p.interval, 0.34);
      keys.push(kf(t0, [1 + Math.abs(rnd()) * 0.1, 1], 'hold'), kf(t0 + 2 / 30, [1, 1 + Math.abs(rnd()) * 0.08], 'hold'), kf(t0 + 4 / 30, [1, 1], 'hold'));
    }
    animate(ctx, main.id, 'transform.scale', keys);
    ids.push(main.id);
    // Scanline slice bar.
    const bar = add(ctx, { type: 'shape', name: 'Glitch slice', shape: { kind: 'rect', width: c.width, height: size * 0.12 }, fill: 'rgba(255,255,255,0.14)', blendMode: 'overlay', transform: { position: [cx, cy] } });
    animate(ctx, bar.id, 'transform.position', [kf(0, [cx, cy - size], 'linear'), kf(c.duration, [cx, cy + size])]);
    ids.push(bar.id);
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: [] };
  },
});

// ---------------------------------------------------------------------------

export const cinematicIntro = definePreset({
  id: 'cinematic-intro',
  name: 'Cinematic intro',
  category: 'cinematic',
  kind: 'template',
  description: 'Letterbox bars slide in, a title fades in with tracking-in, light leaks drift, and the camera slowly pushes in.',
  principles: ['cinematic-composition', 'slow-in-slow-out', 'staging'],
  params: z.object({ start: at, title: z.string().min(1).max(60).default('THE LAST LIGHT'), subtitle: z.string().max(80).default('A film by Studio North'), accent: ColorSchema.default('#f59e0b'), duration: z.number().positive().default(5) }),
  preview: { params: { duration: 4 }, width: 1280, height: 720, duration: 4, background: '#050505' },
  apply(ctx, p) {
    const c = comp(ctx);
    const [cx, cy] = center(ctx);
    const ids: string[] = [];
    const leak = add(ctx, { type: 'shape', name: 'Light leak', blendMode: 'screen', opacity: 0.55, shape: { kind: 'ellipse', width: c.width * 0.9, height: c.height * 0.6 }, fill: { type: 'radialGradient', center: [0, 0], radius: c.width * 0.45, stops: [{ offset: 0, color: p.accent }, { offset: 1, color: 'rgba(0,0,0,0)' }] }, transform: { position: [c.width * 0.2, c.height * 0.3] } });
    animate(ctx, leak.id, 'transform.position', [kf(p.start, [c.width * 0.15, c.height * 0.25], 'easeInOutSine'), kf(p.start + p.duration, [c.width * 0.65, c.height * 0.4])]);
    animate(ctx, leak.id, 'opacity', [kf(p.start, 0, 'easeInOutSine'), kf(p.start + p.duration * 0.4, 0.55, 'easeInOutSine'), kf(p.start + p.duration, 0.2)]);
    ids.push(leak.id);
    const title = add(ctx, { type: 'text', name: 'Film title', text: { content: p.title, fontSize: c.height * 0.1, fontWeight: 600, letterSpacing: c.height * 0.012 }, fill: '#f5f5f4', transform: { position: [cx, cy - c.height * 0.02] } });
    animate(ctx, title.id, 'text.letterSpacing', [kf(p.start + 0.6, c.height * 0.06, 'easeOutCubic'), kf(p.start + p.duration * 0.85, c.height * 0.012)]);
    animate(ctx, title.id, 'opacity', [kf(p.start + 0.6, 0, 'easeOutSine'), kf(p.start + 1.8, 1)]);
    animate(ctx, title.id, 'effects.blur.radius', [kf(p.start + 0.6, 18, 'easeOutCubic'), kf(p.start + 1.8, 0)]);
    updateLayer(ctx.project, ctx.compositionId, title.id, { effects: [{ type: 'blur', radius: 0 }] });
    ids.push(title.id);
    if (p.subtitle) {
      const sub = add(ctx, { type: 'text', name: 'Film subtitle', text: { content: p.subtitle.toUpperCase(), fontSize: c.height * 0.028, fontWeight: 400, letterSpacing: c.height * 0.008 }, fill: 'rgba(245,245,244,0.7)', transform: { position: [cx, cy + c.height * 0.09] } });
      animate(ctx, sub.id, 'opacity', [kf(p.start + 1.6, 0, 'easeOutSine'), kf(p.start + 2.6, 1)]);
      ids.push(sub.id);
    }
    const barH = c.height * 0.12;
    for (const [name, sign] of [['Letterbox top', -1], ['Letterbox bottom', 1]] as const) {
      const bar = add(ctx, { type: 'shape', name, shape: { kind: 'rect', width: c.width * 1.3, height: barH * 2 }, fill: '#000000', transform: { position: [cx, sign < 0 ? -barH : c.height + barH] } });
      animate(ctx, bar.id, 'transform.position', [kf(p.start, [cx, sign < 0 ? -barH : c.height + barH], 'easeInOutCubic'), kf(p.start + 1, [cx, sign < 0 ? 0 : c.height])]);
      ids.push(bar.id);
    }
    animateProperty(ctx.project, ctx.compositionId, undefined, 'camera.zoom', [kf(p.start, 1, 'linear'), kf(p.start + p.duration, 1.05)]);
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: ['Letterbox bars are layers, not a frame crop, so they remain editable.'] };
  },
});

// ---------------------------------------------------------------------------

export const socialAd = definePreset({
  id: 'social-ad',
  name: 'Social media ad (vertical)',
  category: 'social',
  kind: 'template',
  description: 'Vertical ad layout: hook headline slams in, product card rises with a soft shadow, price badge pops, CTA button pulses. Best at 1080×1920.',
  principles: ['visual-hierarchy', 'staggering', 'follow-through', 'storytelling'],
  params: z.object({ start: at, headline: z.string().max(40).default('NEW DROP'), product: z.string().max(40).default('Aero Runner'), price: z.string().max(12).default('$129'), cta: z.string().max(24).default('Shop now'), primary: ColorSchema.default(PALETTE.pink), secondary: ColorSchema.default(PALETTE.amber) }),
  preview: { params: {}, width: 540, height: 960, duration: 4, background: '#111827' },
  apply(ctx, p) {
    const c = comp(ctx);
    const u = c.width / 1080;
    const cx = c.width / 2;
    const ids: string[] = [];
    const t = (x: number) => p.start + x;
    const head = add(ctx, { type: 'text', name: 'Ad headline', text: { content: p.headline, fontSize: 170 * u, fontWeight: 900 }, fill: '#ffffff', transform: { position: [cx, c.height * 0.15] }, animators: [{ unit: 'word', start: t(0.1), duration: 0.45, stagger: 0.15, easing: 'easeOutExpo', from: { opacity: 0, scale: 2.4 } }] });
    ids.push(head.id);
    const card = add(ctx, { type: 'shape', name: 'Product card', shape: { kind: 'rect', width: 820 * u, height: 900 * u, cornerRadius: 64 * u }, fill: { type: 'linearGradient', from: [0, -450 * u], to: [0, 450 * u], stops: [{ offset: 0, color: p.primary }, { offset: 1, color: p.secondary }] }, effects: [{ type: 'dropShadow', offset: [0, 40 * u], blur: 80 * u, color: 'rgba(0,0,0,0.45)' }], transform: { position: [cx, c.height * 0.5] } });
    animate(ctx, card.id, 'transform.position', [kf(t(0.5), [cx, c.height * 0.5 + 300 * u], 'easeOutQuart'), kf(t(1.2), [cx, c.height * 0.5])]);
    animate(ctx, card.id, 'opacity', [kf(t(0.5), 0, 'easeOutCubic'), kf(t(0.8), 1)]);
    ids.push(card.id);
    const name = add(ctx, { type: 'text', name: 'Product name', text: { content: p.product, fontSize: 90 * u, fontWeight: 700 }, fill: '#ffffff', transform: { position: [cx, c.height * 0.5] }, animators: [{ unit: 'char', start: t(1.0), duration: 0.5, stagger: 0.03, easing: 'easeOutBack', from: { opacity: 0, offset: [0, 50 * u] } }] });
    ids.push(name.id);
    const badge = add(ctx, { type: 'shape', name: 'Price badge', shape: { kind: 'star', points: 12, innerRadius: 105 * u, outerRadius: 125 * u }, fill: '#ffffff', transform: { position: [cx + 330 * u, c.height * 0.5 - 400 * u], rotation: -12 } });
    const badgeText = add(ctx, { type: 'text', name: 'Price', text: { content: p.price, fontSize: 62 * u, fontWeight: 900 }, fill: p.primary, parentId: badge.id, transform: { position: [0, 0] } });
    animate(ctx, badge.id, 'transform.scale', [kf(t(1.5), [0, 0], { type: 'spring', stiffness: 260, damping: 12, mass: 1, velocity: 0 }), kf(t(2.2), [1, 1])]);
    animate(ctx, badge.id, 'transform.rotation', [kf(t(1.5), -90, 'easeOutBack'), kf(t(2.2), -12)]);
    ids.push(badge.id, badgeText.id);
    const btn = add(ctx, { type: 'group', name: 'CTA', transform: { position: [cx, c.height * 0.86] } });
    add(ctx, { type: 'shape', name: 'CTA button', shape: { kind: 'rect', width: 640 * u, height: 150 * u, cornerRadius: 75 * u }, fill: '#ffffff' }, { groupId: btn.id });
    add(ctx, { type: 'text', name: 'CTA label', text: { content: p.cta, fontSize: 64 * u, fontWeight: 700 }, fill: '#111827' }, { groupId: btn.id });
    animate(ctx, btn.id, 'transform.position', [kf(t(1.9), [cx, c.height + 150 * u], 'easeOutBack'), kf(t(2.5), [cx, c.height * 0.86])]);
    animate(ctx, btn.id, 'transform.scale', [kf(t(2.7), [1, 1], 'easeInOutSine'), kf(t(3.2), [1.06, 1.06], 'easeInOutSine'), kf(t(3.7), [1, 1])], { loop: 'cycle' });
    ids.push(btn.id);
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: [] };
  },
});

// ---------------------------------------------------------------------------

export const explainerSteps = definePreset({
  id: 'explainer-steps',
  name: 'Explainer steps',
  category: 'explainer',
  kind: 'template',
  description: 'Numbered steps appear one by one: a connector line draws on, numbered circles pop, labels slide in.',
  principles: ['staging', 'staggering', 'storytelling'],
  params: z.object({ start: at, steps: z.array(z.string().min(1).max(40)).min(2).max(6).default(['Describe the idea', 'Generate a scene', 'Review the render', 'Ship it']), interval: z.number().positive().default(0.7), accent: ColorSchema.default(PALETTE.indigo) }),
  preview: { params: {}, width: 1280, height: 720, duration: 4.2, background: '#0f172a' },
  apply(ctx, p) {
    const c = comp(ctx);
    const ids: string[] = [];
    const x0 = c.width * 0.18;
    const top = c.height * 0.2;
    const gap = (c.height * 0.6) / (p.steps.length - 1);
    const line = add(ctx, { type: 'shape', name: 'Connector', shape: { kind: 'path', d: `M0 0 L0 ${gap * (p.steps.length - 1)}` }, fill: null, stroke: { paint: 'rgba(255,255,255,0.25)', width: 6, trimEnd: 0 }, transform: { position: [x0, top] } });
    animate(ctx, line.id, 'stroke.trimEnd', [kf(p.start, 0, 'easeInOutCubic'), kf(p.start + p.interval * (p.steps.length - 1) + 0.3, 1)]);
    ids.push(line.id);
    const r = Math.min(48, gap * 0.35);
    p.steps.forEach((label, i) => {
      const t0 = p.start + i * p.interval;
      const y = top + i * gap;
      const dot = add(ctx, { type: 'shape', name: `Step ${i + 1} dot`, shape: { kind: 'ellipse', width: r * 2, height: r * 2 }, fill: p.accent, transform: { position: [x0, y] } });
      animate(ctx, dot.id, 'transform.scale', [kf(t0, [0, 0], { type: 'spring', stiffness: 240, damping: 14, mass: 1, velocity: 0 }), kf(t0 + 0.6, [1, 1])]);
      const num = add(ctx, { type: 'text', name: `Step ${i + 1} number`, text: { content: String(i + 1), fontSize: r * 1.1, fontWeight: 700 }, fill: '#ffffff', parentId: dot.id, transform: { position: [0, 0] } });
      const text = add(ctx, { type: 'text', name: `Step ${i + 1} label`, text: { content: label, fontSize: r * 1.05, fontWeight: 600, align: 'left' }, fill: '#e2e8f0', transform: { position: [x0 + r * 2, y] } });
      animate(ctx, text.id, 'transform.position', [kf(t0 + 0.12, [x0 + r * 2 + 60, y], 'easeOutQuart'), kf(t0 + 0.6, [x0 + r * 2, y])]);
      animate(ctx, text.id, 'opacity', [kf(t0 + 0.12, 0, 'easeOutCubic'), kf(t0 + 0.45, 1)]);
      ids.push(dot.id, num.id, text.id);
    });
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: [] };
  },
});

// ---------------------------------------------------------------------------

export const bottomNavNotch = definePreset({
  id: 'ui-bottom-nav-notch',
  name: 'Floating bottom navigation with animated notch',
  category: 'ui',
  kind: 'template',
  description: 'A floating tab bar whose notch (an inverted alpha mask) slides to the active tab; the active bubble dips through the notch on an arc with overshoot, icons swap and the label fades. Targets React Native implementation (see get_export_compatibility).',
  principles: ['follow-through', 'arcs', 'ui-accessibility', 'timing'],
  params: z.object({
    start: at,
    icons: z.array(z.enum(['home', 'search', 'heart', 'user', 'bell', 'plus'])).min(2).max(5).default(['home', 'search', 'heart', 'user']),
    sequence: z.array(z.number().int().min(0)).min(1).default([0, 2, 1, 3, 0]).describe('Active tab indices in order'),
    hold: z.number().positive().default(0.9).describe('Seconds each tab stays active'),
    move: z.number().positive().default(0.45).describe('Notch travel duration (UI timing 300–500 ms)'),
    barColor: ColorSchema.default('#ffffff'),
    accent: ColorSchema.default(PALETTE.violet),
    iconColor: ColorSchema.default('#94a3b8'),
    screenColor: ColorSchema.default('#eef0f6'),
  }),
  preview: { params: {}, width: 540, height: 960, duration: 4.6, background: '#eef0f6' },
  apply(ctx, p) {
    const c = comp(ctx);
    const u = c.width / 540;
    const ids: string[] = [];
    const barW = c.width - 48 * u;
    const barH = 84 * u;
    const barY = c.height - 80 * u;
    const cx = c.width / 2;
    const n = p.icons.length;
    const slotW = barW / n;
    const slotX = (i: number) => cx - barW / 2 + slotW * (i + 0.5);
    const bubbleR = 30 * u;
    const notchR = 42 * u;
    const restY = barY - barH / 2 - 4 * u;
    const seq = p.sequence.map((i) => Math.min(i, n - 1));

    // Screen content placeholders (cards) for context.
    for (let i = 0; i < 3; i++) {
      const card = add(ctx, { type: 'shape', name: `Content card ${i + 1}`, shape: { kind: 'rect', width: c.width - 64 * u, height: 150 * u, cornerRadius: 24 * u }, fill: '#ffffff', transform: { position: [cx, 170 * u + i * 185 * u] }, effects: [{ type: 'dropShadow', offset: [0, 6 * u], blur: 18 * u, color: 'rgba(15,23,42,0.08)' }] });
      ids.push(card.id);
    }
    // Notch matte (circle) and the bar it cuts.
    const notch = add(ctx, { type: 'shape', name: 'Notch matte', shape: { kind: 'ellipse', width: notchR * 2, height: notchR * 2 }, fill: '#000000', transform: { position: [slotX(seq[0]!), restY] } });
    const bar = add(ctx, { type: 'shape', name: 'Nav bar', shape: { kind: 'rect', width: barW, height: barH, cornerRadius: barH / 2 }, fill: p.barColor, transform: { position: [cx, barY] }, mask: { layerId: notch.id, mode: 'alpha', invert: true }, effects: [{ type: 'dropShadow', offset: [0, 10 * u], blur: 28 * u, color: 'rgba(15,23,42,0.18)' }] });
    ids.push(notch.id, bar.id);
    // Inactive icons in the bar.
    const iconLayers = p.icons.map((name, i) => {
      const icon = ICONS[name]!;
      const layer = add(ctx, { type: 'shape', name: `Icon ${name}`, shape: { kind: 'path', d: icon.d }, fill: null, stroke: { paint: p.iconColor, width: 2.4, lineCap: 'round', lineJoin: 'round' }, transform: { position: [slotX(i), barY + 2 * u], scale: [u * 1.15, u * 1.15] } });
      ids.push(layer.id);
      return layer;
    });
    // Active bubble with its own icon (swaps per tab).
    const bubble = add(ctx, { type: 'group', name: 'Active bubble', transform: { position: [slotX(seq[0]!), restY] } });
    add(ctx, { type: 'shape', name: 'Bubble', shape: { kind: 'ellipse', width: bubbleR * 2, height: bubbleR * 2 }, fill: p.accent, effects: [{ type: 'dropShadow', offset: [0, 8 * u], blur: 18 * u, color: 'rgba(124,58,237,0.45)' }] }, { groupId: bubble.id });
    const activeIcons = p.icons.map((name, i) => add(ctx, { type: 'shape', name: `Active ${name}`, opacity: i === seq[0] ? 1 : 0, shape: { kind: 'path', d: ICONS[name]!.d }, fill: null, stroke: { paint: '#ffffff', width: 2.4, lineCap: 'round', lineJoin: 'round' }, transform: { scale: [u * 1.15, u * 1.15] } }, { groupId: bubble.id }));
    ids.push(bubble.id);

    const notchKeys = [kf(p.start, [slotX(seq[0]!), restY], 'hold')];
    const bubbleKeys = [kf(p.start, [slotX(seq[0]!), restY], 'hold')];
    const bubbleScale = [kf(p.start, [1, 1], 'hold')];
    const iconOpacity = new Map<string, ReturnType<typeof kf>[]>(iconLayers.map((l, i) => [l.id, [kf(p.start, i === seq[0] ? 0 : 1, 'hold')]]));
    const activeOpacity = new Map<string, ReturnType<typeof kf>[]>(activeIcons.map((l, i) => [l.id, [kf(p.start, i === seq[0] ? 1 : 0, 'hold')]]));
    for (let k = 1; k < seq.length; k++) {
      const from = seq[k - 1]!;
      const to = seq[k]!;
      const t0 = p.start + k * p.hold;
      const t1 = t0 + p.move;
      const mid = (slotX(from) + slotX(to)) / 2;
      notchKeys.push(kf(t0, [slotX(from), restY], 'easeInOutBack'), kf(t1, [slotX(to), restY], 'hold'));
      // Bubble dips into the bar on an arc, then pops back up with overshoot.
      bubbleKeys.push(kf(t0, [slotX(from), restY], 'easeInOutSine'), kf(t0 + p.move * 0.5, [mid, restY + 26 * u], 'easeOutBack'), kf(t1, [slotX(to), restY], 'hold'));
      bubbleScale.push(kf(t0, [1, 1], 'easeInQuad'), kf(t0 + p.move * 0.5, [1.12, 0.86], 'easeOutBack'), kf(t1, [1, 1], 'hold'));
      iconLayers.forEach((l, i) => {
        const keys = iconOpacity.get(l.id)!;
        if (i === from) keys.push(kf(t0 + p.move * 0.3, 0, 'easeOutCubic'), kf(t1, 1, 'hold'));
        if (i === to) keys.push(kf(t0, 1, 'easeOutCubic'), kf(t0 + p.move * 0.5, 0, 'hold'));
      });
      activeIcons.forEach((l, i) => {
        const keys = activeOpacity.get(l.id)!;
        if (i === from) keys.push(kf(t0, 1, 'easeOutCubic'), kf(t0 + p.move * 0.4, 0, 'hold'));
        if (i === to) keys.push(kf(t0 + p.move * 0.45, 0, 'easeOutCubic'), kf(t1, 1, 'hold'));
      });
      addMarker(ctx.project, ctx.compositionId, { time: t0, label: `tab-${to}`, kind: 'event' });
    }
    animate(ctx, notch.id, 'transform.position', notchKeys);
    animate(ctx, bubble.id, 'transform.position', bubbleKeys);
    animate(ctx, bubble.id, 'transform.scale', bubbleScale);
    for (const [id, keys] of iconOpacity) if (keys.length > 1) animate(ctx, id, 'opacity', keys);
    for (const [id, keys] of activeOpacity) if (keys.length > 1) animate(ctx, id, 'opacity', keys);
    updateComposition(ctx.project, ctx.compositionId, { background: p.screenColor });
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: ['The notch is an inverted alpha mask of a circle on the bar; in React Native implement it with Skia (Path.MakeFromOp difference) or an SVG mask.', 'Tab change events are marked as "event" markers for timing specs.'] };
  },
});

// ---------------------------------------------------------------------------

export const characterMascot = definePreset({
  id: 'character-mascot',
  name: 'Character mascot (rigged)',
  category: 'character',
  kind: 'template',
  description: 'Creates a rigged vector mascot (body, eyes with parented pupils, arms with shoulder pivots, antenna, mouth) ready for animate_character, with an entrance, idle, blink and wave.',
  principles: ['squash-stretch', 'secondary-action', 'appeal', 'follow-through'],
  params: z.object({ start: at, position: Vec2Schema.optional(), scale: z.number().positive().default(1), bodyColor: ColorSchema.default(PALETTE.violet), bodyColor2: ColorSchema.default('#a78bfa'), accentColor: ColorSchema.default(PALETTE.amber), animate: z.boolean().default(true) }),
  preview: { params: {}, width: 960, height: 720, duration: 3.5, background: '#13112a' },
  apply(ctx, p) {
    const c = comp(ctx);
    const pos: [number, number] = p.position ?? [c.width / 2, c.height * 0.85];
    const { groupId } = createCharacter(ctx, { name: 'Mascot', position: pos, scale: p.scale * Math.min(c.width, c.height) / 720, bodyColor: p.bodyColor, bodyColor2: p.bodyColor2, accentColor: p.accentColor });
    if (p.animate) {
      animateCharacter(ctx, groupId, 'jump', { start: p.start + 0.2, height: 140 * (c.height / 720) });
      animateCharacter(ctx, groupId, 'idle', { start: p.start + 1.2 });
      animateCharacter(ctx, groupId, 'blink', { times: [p.start + 1.3, p.start + 2.9] });
      animateCharacter(ctx, groupId, 'wave', { start: p.start + 1.5, cycles: 2 });
      animateCharacter(ctx, groupId, 'happy', { start: p.start + 1.4 });
    }
    return { createdLayerIds: [groupId], modifiedLayerIds: [], notes: ['Use animate_character with characterId "' + groupId + '" for blink/wave/idle/jump/look/emerge/happy.'] };
  },
});

// ---------------------------------------------------------------------------

export const characterFromPhone = definePreset({
  id: 'character-emerge-from-phone',
  name: 'Character emerging from a phone screen',
  category: 'character',
  kind: 'template',
  description: 'A phone with a glowing screen; a rigged mascot rises out of the display (hidden by the bezel below the screen top via a custom matte), stretches on the way out, lands with follow-through, sparkles burst, then it looks around, blinks and waves.',
  principles: ['squash-stretch', 'anticipation', 'follow-through', 'secondary-action', 'staging'],
  params: z.object({ start: at, bodyColor: ColorSchema.default(PALETTE.violet), screenColors: z.tuple([ColorSchema, ColorSchema]).default(['#22d3ee', '#6366f1']) }),
  preview: { params: {}, width: 720, height: 1280, duration: 5, background: '#0d0b1f' },
  apply(ctx, p) {
    const c = comp(ctx);
    const u = Math.min(c.width / 720, c.height / 1280);
    const cx = c.width / 2;
    const phoneW = 420 * u;
    const phoneH = 820 * u;
    const phoneY = c.height * 0.62;
    const screenW = phoneW - 36 * u;
    const screenH = phoneH - 44 * u;
    const screenTop = phoneY - screenH / 2;
    const screenBottom = phoneY + screenH / 2;
    const ids: string[] = [];
    const t = (x: number) => p.start + x;

    const glow = add(ctx, { type: 'shape', name: 'Screen glow', shape: { kind: 'ellipse', width: phoneW * 1.5, height: phoneH * 0.9 }, fill: { type: 'radialGradient', center: [0, 0], radius: phoneW * 0.8, stops: [{ offset: 0, color: p.screenColors[1] }, { offset: 1, color: 'rgba(0,0,0,0)' }] }, opacity: 0.5, transform: { position: [cx, phoneY] } });
    animate(ctx, glow.id, 'opacity', [kf(t(0), 0.25, 'easeInOutSine'), kf(t(1.0), 0.75, 'easeOutCubic'), kf(t(1.6), 0.45)]);
    ids.push(glow.id);
    const phone = add(ctx, { type: 'shape', name: 'Phone body', shape: { kind: 'rect', width: phoneW, height: phoneH, cornerRadius: 64 * u }, fill: '#1f2937', stroke: { paint: '#4b5563', width: 4 * u }, transform: { position: [cx, phoneY] }, effects: [{ type: 'dropShadow', offset: [0, 30 * u], blur: 60 * u, color: 'rgba(0,0,0,0.5)' }] });
    ids.push(phone.id);
    const screen = add(ctx, { type: 'shape', name: 'Phone screen', shape: { kind: 'rect', width: screenW, height: screenH, cornerRadius: 48 * u }, fill: { type: 'linearGradient', from: [0, -screenH / 2], to: [0, screenH / 2], stops: [{ offset: 0, color: p.screenColors[0] }, { offset: 1, color: p.screenColors[1] }] }, transform: { position: [cx, phoneY] } });
    animate(ctx, screen.id, 'opacity', [kf(t(0), 0.6, 'easeOutCubic'), kf(t(0.5), 1)]);
    ids.push(screen.id);
    const island = add(ctx, { type: 'shape', name: 'Dynamic island', shape: { kind: 'rect', width: 110 * u, height: 32 * u, cornerRadius: 16 * u }, fill: '#000000', transform: { position: [cx, screenTop + 30 * u] } });
    ids.push(island.id);
    // Ripple on the screen where the character breaks through.
    const ripple = add(ctx, { type: 'shape', name: 'Screen ripple', inPoint: t(0.45), outPoint: t(1.6), shape: { kind: 'ellipse', width: 200 * u, height: 60 * u }, fill: null, stroke: { paint: 'rgba(255,255,255,0.8)', width: 5 * u }, transform: { position: [cx, screenTop + 120 * u] } });
    animate(ctx, ripple.id, 'transform.scale', [kf(t(0.45), [0.3, 0.3], 'easeOutCubic'), kf(t(1.5), [2.2, 2.2])]);
    animate(ctx, ripple.id, 'opacity', [kf(t(0.45), 1, 'easeInCubic'), kf(t(1.5), 0)]);
    ids.push(ripple.id);
    // Matte: the screen area plus everything above the screen's top edge.
    const big = c.width * 4;
    const sl = cx - screenW / 2;
    const sr = cx + screenW / 2;
    const matte = add(ctx, { type: 'shape', name: 'Emerge matte', shape: { kind: 'path', d: `M${sl} ${screenBottom - 30 * u} L${sr} ${screenBottom - 30 * u} L${sr} ${screenTop + 40 * u} L${big} ${screenTop + 40 * u} L${big} ${-big} L${-big} ${-big} L${-big} ${screenTop + 40 * u} L${sl} ${screenTop + 40 * u} Z` }, fill: '#ffffff' });
    ids.push(matte.id);
    const character = createCharacter(ctx, { name: 'Phone buddy', position: [cx, screenBottom + 40 * u], scale: 1.05 * u, bodyColor: p.bodyColor, bodyColor2: '#c4b5fd', accentColor: PALETTE.amber });
    updateLayer(ctx.project, ctx.compositionId, character.groupId, { mask: { layerId: matte.id, mode: 'alpha', invert: false } });
    animateCharacter(ctx, character.groupId, 'emerge', { start: t(0.4), from: [cx, screenBottom + 60 * u], to: [cx, screenTop + 20 * u], duration: 1.1 });
    animateCharacter(ctx, character.groupId, 'idle', { start: t(1.6) });
    animateCharacter(ctx, character.groupId, 'look', { start: t(1.7), direction: [-1, -0.2], hold: 0.5 });
    animateCharacter(ctx, character.groupId, 'look', { start: t(2.6), direction: [1, -0.2], hold: 0.4 });
    animateCharacter(ctx, character.groupId, 'blink', { times: [t(1.55), t(3.4)] });
    animateCharacter(ctx, character.groupId, 'happy', { start: t(3.2) });
    animateCharacter(ctx, character.groupId, 'wave', { start: t(3.3), cycles: 3 });
    ids.push(character.groupId);
    const sparkles = add(ctx, { type: 'particles', name: 'Sparkles', inPoint: t(1.0), transform: { position: [cx, screenTop + 40 * u] }, emitter: { burst: 40, speed: [150 * u, 420 * u], angle: [200, 340], lifetime: [0.6, 1.2], size: [6 * u, 14 * u], sizeEnd: 0, gravity: [0, 300], drag: 1.5, colors: ['#ffffff', PALETTE.amber, p.screenColors[0]], shape: 'star', seed: 21 } });
    ids.push(sparkles.id);
    addMarker(ctx.project, ctx.compositionId, { time: t(1.0), label: 'break-out', kind: 'cue' });
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: ['The character is masked by "Emerge matte" (screen ∪ area above the screen), so the bezel hides it until it rises out of the display.'] };
  },
});

// ---------------------------------------------------------------------------

export const liquidWipe = definePreset({
  id: 'liquid-wipe',
  name: 'Liquid wipe transition',
  category: 'transition',
  kind: 'template',
  description: 'A wavy liquid edge sweeps up and covers the frame, then drains away: use between two halves of a composition or over a scene cut.',
  principles: ['storytelling', 'slow-in-slow-out'],
  params: z.object({ start: at, duration: z.number().positive().default(1.2), color: ColorSchema.default(PALETTE.violet), color2: ColorSchema.default(PALETTE.cyan) }),
  preview: { params: { start: 0.3 }, width: 960, height: 540, duration: 2, background: '#0b0b12' },
  apply(ctx, p) {
    const c = comp(ctx);
    const wave = (phase: number, level: number) => {
      const top = c.height * level;
      let d = `M${-20} ${c.height + 20}`;
      for (let x = -20; x <= c.width + 20; x += c.width / 24) d += ` L${x.toFixed(1)} ${(top + Math.sin(x / (c.width / 5) + phase) * c.height * 0.05).toFixed(1)}`;
      return `${d} L${c.width + 20} ${c.height + 20} Z`;
    };
    const ids: string[] = [];
    const layers = [
      { name: 'Liquid back', color: p.color2, delay: 0 },
      { name: 'Liquid front', color: p.color, delay: 0.08 },
    ];
    for (const l of layers) {
      const t0 = p.start + l.delay;
      const half = p.duration / 2;
      const layer = add(ctx, { type: 'shape', name: l.name, inPoint: t0, outPoint: t0 + p.duration + 0.05, shape: { kind: 'path', d: wave(0, 1.15) }, fill: l.color });
      animate(ctx, layer.id, 'shape.d', [kf(t0, wave(0, 1.15), 'easeInOutCubic'), kf(t0 + half, wave(2.4, -0.15), 'easeInOutCubic'), kf(t0 + p.duration, wave(4.8, 1.15))]);
      ids.push(layer.id);
    }
    addMarker(ctx.project, ctx.compositionId, { time: p.start + p.duration / 2, label: 'wipe-covered', kind: 'cue' });
    return { createdLayerIds: ids, modifiedLayerIds: [], notes: ['Swap content at the "wipe-covered" marker (frame fully covered).'] };
  },
});

export const TEMPLATE_PRESETS: PresetDefinition[] = [logoReveal, kineticTypography, animatedGradient, particleExplosion, liquidBlob, shapeMorphLoop, parallax, glitchTitle, cinematicIntro, socialAd, explainerSteps, bottomNavNotch, characterMascot, characterFromPhone, liquidWipe];
export type { PresetResult };
