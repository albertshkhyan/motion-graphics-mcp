import { z } from 'zod';
import { IdSchema } from './primitives.js';

/**
 * Properties a slot can drive, and the kind of value each holds. Every target of one slot must be of
 * the same kind: one slot is one value an app changes, such as a brand colour or an opacity.
 */
export const SLOT_PROPERTIES = {
  fill: 'color',
  'stroke.paint': 'color',
  opacity: 'opacity',
  'stroke.width': 'strokeWidth',
  'transform.rotation': 'rotation',
  'transform.position': 'position',
  'transform.scale': 'scale',
  /** The string a text layer shows. Exported only as native text (export_lottie text: "native"). */
  'text.content': 'text',
} as const;

export type SlotProperty = keyof typeof SLOT_PROPERTIES;
export type SlotKind = (typeof SLOT_PROPERTIES)[SlotProperty];

/** The Lottie value type of each slot kind (and the Skottie setter that changes it). */
export const SLOT_VALUE_TYPES: Record<SlotKind, 'color' | 'scalar' | 'vec2' | 'text'> = {
  color: 'color',
  opacity: 'scalar',
  strokeWidth: 'scalar',
  rotation: 'scalar',
  position: 'vec2',
  scale: 'vec2',
  text: 'text',
};

export const SlotTargetSchema = z.object({
  layerId: IdSchema,
  property: z.enum(Object.keys(SLOT_PROPERTIES) as [SlotProperty, ...SlotProperty[]]),
});
export type SlotTarget = z.infer<typeof SlotTargetSchema>;

/**
 * A named value that apps can change at runtime in an exported Lottie file (Lottie "slots"). The
 * exporter writes each target property with the slot id and its current value, so players without slot
 * support draw the same frame. Targets must not be animated.
 */
export const SlotSchema = z.object({
  /** Becomes the Lottie slot id: a key apps use in code. */
  id: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use letters, digits and underscores, starting with a letter or underscore').max(64),
  label: z.string().max(120).default(''),
  targets: z.array(SlotTargetSchema).min(1),
});
export type Slot = z.infer<typeof SlotSchema>;
