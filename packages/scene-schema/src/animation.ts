import { z } from 'zod';
import { IdSchema, TimeSchema, Vec2Schema } from './primitives.js';

export const NAMED_EASINGS = [
  'linear',
  'hold',
  'easeInSine', 'easeOutSine', 'easeInOutSine',
  'easeInQuad', 'easeOutQuad', 'easeInOutQuad',
  'easeInCubic', 'easeOutCubic', 'easeInOutCubic',
  'easeInQuart', 'easeOutQuart', 'easeInOutQuart',
  'easeInQuint', 'easeOutQuint', 'easeInOutQuint',
  'easeInExpo', 'easeOutExpo', 'easeInOutExpo',
  'easeInCirc', 'easeOutCirc', 'easeInOutCirc',
  'easeInBack', 'easeOutBack', 'easeInOutBack',
  'easeInElastic', 'easeOutElastic', 'easeInOutElastic',
  'easeInBounce', 'easeOutBounce', 'easeInOutBounce',
] as const;
export type NamedEasing = (typeof NAMED_EASINGS)[number];

export const CubicBezierEasingSchema = z.object({
  type: z.literal('cubicBezier'),
  /** CSS-style control points [x1, y1, x2, y2]; x values must lie in [0, 1]. */
  points: z.tuple([z.number().min(0).max(1), z.number(), z.number().min(0).max(1), z.number()]),
});

export const SpringEasingSchema = z.object({
  type: z.literal('spring'),
  stiffness: z.number().positive().default(170),
  damping: z.number().positive().default(26),
  mass: z.number().positive().default(1),
  /** Initial velocity in normalized units per second. */
  velocity: z.number().default(0),
});

export const StepsEasingSchema = z.object({
  type: z.literal('steps'),
  count: z.number().int().positive(),
  position: z.enum(['start', 'end']).default('end'),
});

export const EasingSchema = z.union([
  z.enum(NAMED_EASINGS),
  CubicBezierEasingSchema,
  SpringEasingSchema,
  StepsEasingSchema,
]);
export type Easing = z.infer<typeof EasingSchema>;
export type SpringEasing = z.infer<typeof SpringEasingSchema>;

/**
 * Animatable values. Numbers, 2D vectors, colors and SVG path data are supported.
 * The interpretation of a string (color vs path) is determined by the property path.
 */
export const AnimValueSchema = z.union([z.number().finite(), Vec2Schema, z.string().min(1)]);
export type AnimValue = z.infer<typeof AnimValueSchema>;

export const KeyframeSchema = z.object({
  id: IdSchema.optional(),
  time: TimeSchema,
  value: AnimValueSchema,
  /** Easing applied from this keyframe to the next one. Defaults to easeInOutCubic. */
  easing: EasingSchema.optional(),
});
export type Keyframe = z.infer<typeof KeyframeSchema>;

/** Procedural modifiers ("expressions") applied on top of the keyframed value. They are declarative, never executable code. */
export const ModifierSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('wiggle'),
    frequency: z.number().positive(),
    amplitude: z.number().nonnegative(),
    seed: z.number().int().default(1),
    octaves: z.number().int().min(1).max(4).default(1),
  }),
  z.object({
    type: z.literal('oscillate'),
    frequency: z.number().positive(),
    amplitude: z.number(),
    phase: z.number().default(0),
    /** Restrict oscillation to an axis when applied to a vec2 property. */
    axis: z.enum(['x', 'y', 'both']).default('both'),
  }),
]);
export type Modifier = z.infer<typeof ModifierSchema>;

export const TrackSchema = z.object({
  keyframes: z.array(KeyframeSchema).default(() => ([])),
  /** Behaviour after the last keyframe. */
  loop: z.enum(['none', 'cycle', 'pingpong']).default('none'),
  modifiers: z.array(ModifierSchema).default(() => ([])),
});
export type Track = z.infer<typeof TrackSchema>;

export const MarkerSchema = z.object({
  id: IdSchema,
  time: TimeSchema,
  label: z.string().max(200).default(''),
  kind: z.enum(['marker', 'beat', 'cue', 'event']).default('marker'),
});
export type Marker = z.infer<typeof MarkerSchema>;

export const MotionPathSchema = z.object({
  /** SVG path data in the parent coordinate space. */
  d: z.string().min(1),
  /** 0..1 progress along the path; animate via the "motionPath.progress" track. */
  progress: z.number().min(0).max(1).default(0),
  /** Rotate the layer to follow the path tangent. */
  autoOrient: z.boolean().default(false),
});
export type MotionPath = z.infer<typeof MotionPathSchema>;

export const TextAnimatorSchema = z.object({
  /** Unit that is animated individually. */
  unit: z.enum(['char', 'word', 'line']).default('char'),
  direction: z.enum(['in', 'out']).default('in'),
  /** Start time of the first unit, seconds (composition time). */
  start: TimeSchema.default(0),
  /** Duration of a single unit's animation, seconds. */
  duration: z.number().positive().default(0.5),
  /** Delay between successive units, seconds. */
  stagger: z.number().nonnegative().default(0.04),
  order: z.enum(['forward', 'reverse', 'center', 'edges', 'random']).default('forward'),
  seed: z.number().int().default(1),
  easing: EasingSchema.default('easeOutCubic'),
  /** State of each unit at the "hidden" end of the animation; the visible end is the identity state. */
  from: z
    .object({
      opacity: z.number().min(0).max(1).optional(),
      offset: Vec2Schema.optional(),
      scale: z.number().optional(),
      rotation: z.number().optional(),
    })
    .default(() => ({ opacity: 0, offset: [0, 40] as [number, number] })),
});
export type TextAnimator = z.infer<typeof TextAnimatorSchema>;
