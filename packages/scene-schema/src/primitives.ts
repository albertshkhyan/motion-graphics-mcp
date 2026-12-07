import { z } from 'zod';

/** Identifier used for projects, compositions, layers, keyframes, assets. */
export const IdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'ids may contain letters, digits, "_" and "-" and must start with a letter or digit');

export const Vec2Schema = z.tuple([z.number().finite(), z.number().finite()]);
export type Vec2 = z.infer<typeof Vec2Schema>;

const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGBA = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/;

/** Colors are restricted to unambiguous, renderer-independent notations. */
export const ColorSchema = z
  .string()
  .refine((s) => HEX.test(s) || RGBA.test(s) || s === 'transparent', {
    message: 'color must be #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(r,g,b), rgba(r,g,b,a) or "transparent"',
  });
export type Color = z.infer<typeof ColorSchema>;

/** Seconds. All times in a SceneSpec are expressed in seconds; frames are derived from fps. */
export const TimeSchema = z.number().finite().min(0);

export const GradientStopSchema = z.object({
  offset: z.number().min(0).max(1),
  color: ColorSchema,
});

export const LinearGradientSchema = z.object({
  type: z.literal('linearGradient'),
  /** Start/end in the layer's local coordinate space. */
  from: Vec2Schema,
  to: Vec2Schema,
  stops: z.array(GradientStopSchema).min(2),
});

export const RadialGradientSchema = z.object({
  type: z.literal('radialGradient'),
  center: Vec2Schema,
  radius: z.number().positive(),
  stops: z.array(GradientStopSchema).min(2),
});

export const PaintSchema = z.union([ColorSchema, LinearGradientSchema, RadialGradientSchema]);
export type Paint = z.infer<typeof PaintSchema>;
export type LinearGradient = z.infer<typeof LinearGradientSchema>;
export type RadialGradient = z.infer<typeof RadialGradientSchema>;
