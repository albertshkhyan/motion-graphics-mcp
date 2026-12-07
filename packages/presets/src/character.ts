import { z } from 'zod';
import { MgmError, setLayerParent, updateLayer, type LayerInput } from '@motion-graphics-mcp/core';
import { Vec2Schema, type GroupLayer } from '@motion-graphics-mcp/scene-schema';
import { add, animate, basePosition, kf, layerOf, type PresetContext } from './helpers.js';

export const RIG_ROLES = ['body', 'belly', 'eyeL', 'eyeR', 'pupilL', 'pupilR', 'mouth', 'armL', 'armR', 'antenna', 'cheekL', 'cheekR'] as const;
export type RigRole = (typeof RIG_ROLES)[number];
export type Rig = Partial<Record<RigRole, string>>;

export const CharacterOptionsSchema = z.object({
  name: z.string().default('Mascot'),
  position: Vec2Schema.default([0, 0]),
  scale: z.number().positive().default(1),
  bodyColor: z.string().default('#7c3aed'),
  bodyColor2: z.string().default('#a78bfa'),
  accentColor: z.string().default('#fbbf24'),
  inPoint: z.number().min(0).default(0),
});

const MOUTH_SMILE = 'M-26 -6 C-14 8 14 8 26 -6';
const MOUTH_HAPPY = 'M-30 -10 C-18 18 18 18 30 -10';

/**
 * Build a rigged vector character from shapes. The group's origin is at the character's feet,
 * so scaling the group squashes and stretches against the ground. Parts are listed in
 * group.metadata.rig for animate_character.
 */
export function createCharacter(ctx: PresetContext, raw: z.input<typeof CharacterOptionsSchema>, options: { groupId?: string; index?: number } = {}): { groupId: string; rig: Rig } {
  const o = CharacterOptionsSchema.parse(raw);
  const s = o.scale;
  const group = add(ctx, { type: 'group', name: o.name, inPoint: o.inPoint, transform: { position: o.position, scale: [s, s] } }, options) as GroupLayer;
  const g = group.id;
  const part = (input: LayerInput) => add(ctx, input, { groupId: g }).id;
  const rig: Rig = {};
  rig.armL = part({ type: 'shape', name: `${o.name} arm L`, shape: { kind: 'rect', width: 30, height: 96, cornerRadius: 15 }, fill: o.bodyColor, transform: { position: [-118, -150], anchor: [0, -38], rotation: 28 } });
  rig.armR = part({ type: 'shape', name: `${o.name} arm R`, shape: { kind: 'rect', width: 30, height: 96, cornerRadius: 15 }, fill: o.bodyColor, transform: { position: [118, -150], anchor: [0, -38], rotation: -28 } });
  rig.antenna = part({ type: 'shape', name: `${o.name} antenna`, shape: { kind: 'path', d: 'M0 0 C6 -20 -6 -40 0 -62' }, fill: null, stroke: { paint: o.bodyColor, width: 8 }, transform: { position: [0, -282] } });
  part({ type: 'shape', name: `${o.name} antenna tip`, shape: { kind: 'ellipse', width: 30, height: 30 }, fill: o.accentColor, parentId: rig.antenna, transform: { position: [0, -66] }, effects: [{ type: 'glow', radius: 18, color: o.accentColor, strength: 1.2 }] });
  rig.body = part({
    type: 'shape',
    name: `${o.name} body`,
    shape: { kind: 'path', d: 'M0 -280 C88 -280 132 -210 132 -120 C132 -40 100 0 0 0 C-100 0 -132 -40 -132 -120 C-132 -210 -88 -280 0 -280 Z' },
    fill: { type: 'linearGradient', from: [0, -280], to: [0, 0], stops: [{ offset: 0, color: o.bodyColor2 }, { offset: 1, color: o.bodyColor }] },
  });
  rig.belly = part({ type: 'shape', name: `${o.name} belly`, shape: { kind: 'ellipse', width: 150, height: 110 }, fill: 'rgba(255,255,255,0.18)', transform: { position: [0, -62] } });
  rig.eyeL = part({ type: 'shape', name: `${o.name} eye L`, shape: { kind: 'ellipse', width: 62, height: 74 }, fill: '#ffffff', transform: { position: [-44, -178] } });
  rig.eyeR = part({ type: 'shape', name: `${o.name} eye R`, shape: { kind: 'ellipse', width: 62, height: 74 }, fill: '#ffffff', transform: { position: [44, -178] } });
  rig.pupilL = part({ type: 'shape', name: `${o.name} pupil L`, shape: { kind: 'ellipse', width: 28, height: 34 }, fill: '#16112b', transform: { position: [4, 6] } });
  rig.pupilR = part({ type: 'shape', name: `${o.name} pupil R`, shape: { kind: 'ellipse', width: 28, height: 34 }, fill: '#16112b', transform: { position: [4, 6] } });
  setLayerParent(ctx.project, ctx.compositionId, rig.pupilL, rig.eyeL);
  setLayerParent(ctx.project, ctx.compositionId, rig.pupilR, rig.eyeR);
  rig.cheekL = part({ type: 'shape', name: `${o.name} cheek L`, shape: { kind: 'ellipse', width: 30, height: 16 }, fill: 'rgba(244,63,94,0.55)', transform: { position: [-78, -122] } });
  rig.cheekR = part({ type: 'shape', name: `${o.name} cheek R`, shape: { kind: 'ellipse', width: 30, height: 16 }, fill: 'rgba(244,63,94,0.55)', transform: { position: [78, -122] } });
  rig.mouth = part({ type: 'shape', name: `${o.name} mouth`, shape: { kind: 'path', d: MOUTH_SMILE }, fill: null, stroke: { paint: '#16112b', width: 8 }, transform: { position: [0, -112] } });
  updateLayer(ctx.project, ctx.compositionId, g, { metadata: { rig, kind: 'character', version: 1 } });
  return { groupId: g, rig };
}

export function readRig(ctx: PresetContext, groupId: string): Rig {
  const layer = layerOf(ctx, groupId);
  const rig = layer.metadata.rig as Rig | undefined;
  if (layer.type !== 'group' || !rig) {
    throw new MgmError('INVALID_INPUT', `Layer "${groupId}" is not a rigged character`, { hint: 'Create one with apply_animation_preset("character-mascot") or add metadata.rig to a group mapping roles to child layer ids.' });
  }
  return rig;
}

export const CHARACTER_ACTIONS = {
  blink: z.object({ times: z.array(z.number().min(0)).min(1), duration: z.number().positive().default(0.16) }),
  wave: z.object({ start: z.number().min(0).default(0), cycles: z.number().int().min(1).max(8).default(3), arm: z.enum(['left', 'right']).default('right'), period: z.number().positive().default(0.36) }),
  idle: z.object({ start: z.number().min(0).default(0), period: z.number().positive().default(1.6), amount: z.number().min(0).max(0.2).default(0.025) }),
  jump: z.object({ start: z.number().min(0).default(0), height: z.number().positive().default(160), duration: z.number().positive().default(0.9) }),
  look: z.object({ start: z.number().min(0).default(0), direction: Vec2Schema.default([1, 0]), duration: z.number().positive().default(0.25), hold: z.number().nonnegative().default(0.8) }),
  emerge: z.object({ start: z.number().min(0).default(0), from: Vec2Schema, to: Vec2Schema, duration: z.number().positive().default(0.9) }),
  happy: z.object({ start: z.number().min(0).default(0), duration: z.number().positive().default(0.3) }),
} as const;
export type CharacterAction = keyof typeof CHARACTER_ACTIONS;

function need(rig: Rig, role: RigRole): string {
  const id = rig[role];
  if (!id) throw new MgmError('INVALID_INPUT', `Character rig has no "${role}" part`);
  return id;
}

/** Apply a named action to a rigged character by writing keyframes onto its parts. */
export function animateCharacter(ctx: PresetContext, groupId: string, action: CharacterAction, rawParams: unknown): { modifiedLayerIds: string[] } {
  const rig = readRig(ctx, groupId);
  const schema = CHARACTER_ACTIONS[action];
  if (!schema) throw new MgmError('INVALID_INPUT', `Unknown character action "${String(action)}"`, { hint: `Actions: ${Object.keys(CHARACTER_ACTIONS).join(', ')}` });
  const parsed = schema.safeParse(rawParams ?? {});
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid ${action} params: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const modified: string[] = [];
  switch (action) {
    case 'blink': {
      const p = parsed.data as z.output<typeof CHARACTER_ACTIONS.blink>;
      for (const eye of [need(rig, 'eyeL'), need(rig, 'eyeR')]) {
        const keys = p.times.flatMap((t) => [kf(t, [1, 1], 'easeInQuad'), kf(t + p.duration * 0.45, [1.05, 0.08], 'easeOutQuad'), kf(t + p.duration, [1, 1])]);
        animate(ctx, eye, 'transform.scale', keys);
        modified.push(eye);
      }
      break;
    }
    case 'wave': {
      const p = parsed.data as z.output<typeof CHARACTER_ACTIONS.wave>;
      const arm = need(rig, p.arm === 'right' ? 'armR' : 'armL');
      const sign = p.arm === 'right' ? -1 : 1;
      const rest = layerOf(ctx, arm).transform.rotation;
      const keys = [kf(p.start, rest, 'easeOutBack'), kf(p.start + 0.25, sign * 150, 'easeInOutSine')];
      for (let i = 0; i < p.cycles; i++) {
        keys.push(kf(p.start + 0.25 + (i + 0.5) * p.period, sign * 115, 'easeInOutSine'));
        keys.push(kf(p.start + 0.25 + (i + 1) * p.period, sign * 150, 'easeInOutSine'));
      }
      keys.push(kf(p.start + 0.25 + p.cycles * p.period + 0.35, rest));
      keys[keys.length - 2]!.easing = 'easeInOutCubic';
      animate(ctx, arm, 'transform.rotation', keys);
      modified.push(arm);
      break;
    }
    case 'idle': {
      const p = parsed.data as z.output<typeof CHARACTER_ACTIONS.idle>;
      const body = need(rig, 'body');
      animate(ctx, body, 'transform.scale', [kf(p.start, [1, 1], 'easeInOutSine'), kf(p.start + p.period / 2, [1 + p.amount, 1 - p.amount], 'easeInOutSine'), kf(p.start + p.period, [1, 1])], { loop: 'cycle' });
      modified.push(body);
      if (rig.antenna) {
        animate(ctx, rig.antenna, 'transform.rotation', [], { modifiers: [{ type: 'oscillate', frequency: 1 / p.period, amplitude: 6, phase: 0.8, axis: 'both' }] });
        modified.push(rig.antenna);
      }
      break;
    }
    case 'jump': {
      const p = parsed.data as z.output<typeof CHARACTER_ACTIONS.jump>;
      const [x, y] = basePosition(layerOf(ctx, groupId));
      const s = layerOf(ctx, groupId).transform.scale;
      const d = p.duration;
      const t = (u: number) => p.start + d * u;
      animate(ctx, groupId, 'transform.position', [kf(t(0), [x, y], 'hold'), kf(t(0.18), [x, y], 'easeOutQuad'), kf(t(0.5), [x, y - p.height], 'easeInQuad'), kf(t(0.8), [x, y])]);
      animate(ctx, groupId, 'transform.scale', [kf(t(0), [s[0], s[1]], 'easeOutQuad'), kf(t(0.16), [s[0] * 1.18, s[1] * 0.82], 'easeOutQuad'), kf(t(0.3), [s[0] * 0.86, s[1] * 1.16], 'easeInOutQuad'), kf(t(0.5), [s[0], s[1]], 'easeInQuad'), kf(t(0.8), [s[0] * 0.9, s[1] * 1.1], 'linear'), kf(t(0.86), [s[0] * 1.2, s[1] * 0.8], 'easeOutBack'), kf(t(1), [s[0], s[1]])]);
      modified.push(groupId);
      break;
    }
    case 'look': {
      const p = parsed.data as z.output<typeof CHARACTER_ACTIONS.look>;
      const len = Math.hypot(p.direction[0], p.direction[1]) || 1;
      const off: [number, number] = [(p.direction[0] / len) * 13, (p.direction[1] / len) * 13];
      for (const pupil of [need(rig, 'pupilL'), need(rig, 'pupilR')]) {
        const [x, y] = basePosition(layerOf(ctx, pupil));
        animate(ctx, pupil, 'transform.position', [kf(p.start, [x, y], 'easeOutCubic'), kf(p.start + p.duration, [x + off[0], y + off[1]], 'hold'), kf(p.start + p.duration + p.hold, [x + off[0], y + off[1]], 'easeInOutCubic'), kf(p.start + p.duration * 2 + p.hold, [x, y])]);
        modified.push(pupil);
      }
      break;
    }
    case 'emerge': {
      const p = parsed.data as z.output<typeof CHARACTER_ACTIONS.emerge>;
      const s = layerOf(ctx, groupId).transform.scale;
      animate(ctx, groupId, 'transform.position', [kf(p.start, p.from, { type: 'spring', stiffness: 120, damping: 11, mass: 1, velocity: 0 }), kf(p.start + p.duration, p.to)]);
      animate(ctx, groupId, 'transform.scale', [kf(p.start, [s[0] * 0.8, s[1] * 1.2], 'easeOutQuad'), kf(p.start + p.duration * 0.45, [s[0] * 1.08, s[1] * 0.93], 'easeInOutSine'), kf(p.start + p.duration * 0.75, [s[0] * 0.98, s[1] * 1.02], 'easeInOutSine'), kf(p.start + p.duration, [s[0], s[1]])]);
      modified.push(groupId);
      break;
    }
    case 'happy': {
      const p = parsed.data as z.output<typeof CHARACTER_ACTIONS.happy>;
      const mouth = need(rig, 'mouth');
      animate(ctx, mouth, 'shape.d', [kf(p.start, MOUTH_SMILE, 'easeOutBack'), kf(p.start + p.duration, MOUTH_HAPPY)]);
      modified.push(mouth);
      for (const cheek of [rig.cheekL, rig.cheekR]) {
        if (!cheek) continue;
        animate(ctx, cheek, 'transform.scale', [kf(p.start, [1, 1], 'easeOutBack'), kf(p.start + p.duration, [1.35, 1.35])]);
        modified.push(cheek);
      }
      break;
    }
  }
  return { modifiedLayerIds: [...new Set(modified)] };
}
