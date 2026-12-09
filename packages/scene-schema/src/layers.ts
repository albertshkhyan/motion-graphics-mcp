import { z } from 'zod';
import { MotionPathSchema, TextAnimatorSchema, TrackSchema } from './animation.js';
import { ColorSchema, IdSchema, PaintSchema, TimeSchema, Vec2Schema } from './primitives.js';

export const TransformSchema = z.object({
  /** Where the anchor point lands in the parent coordinate space (pixels). */
  position: Vec2Schema.default(() => ([0, 0] as [number, number])),
  /** Pivot in the layer's local space. Shapes, text and images are centred on [0, 0] by default. */
  anchor: Vec2Schema.default(() => ([0, 0] as [number, number])),
  scale: Vec2Schema.default(() => ([1, 1] as [number, number])),
  /** Degrees, clockwise. */
  rotation: z.number().default(0),
});
export type Transform = z.infer<typeof TransformSchema>;

export const StrokeSchema = z.object({
  paint: PaintSchema,
  width: z.number().nonnegative().default(1),
  lineCap: z.enum(['butt', 'round', 'square']).default('round'),
  lineJoin: z.enum(['miter', 'round', 'bevel']).default('round'),
  dash: z.array(z.number().nonnegative()).optional(),
  /** Trim paths (0..1). Animate via "stroke.trimStart" / "stroke.trimEnd" to draw a path on. */
  trimStart: z.number().min(0).max(1).default(0),
  trimEnd: z.number().min(0).max(1).default(1),
});
export type Stroke = z.infer<typeof StrokeSchema>;

export const EffectSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('blur'), radius: z.number().nonnegative() }),
  z.object({
    type: z.literal('dropShadow'),
    offset: Vec2Schema.default(() => ([0, 8] as [number, number])),
    blur: z.number().nonnegative().default(12),
    color: ColorSchema.default('rgba(0,0,0,0.35)'),
  }),
  z.object({
    type: z.literal('glow'),
    radius: z.number().nonnegative().default(12),
    color: ColorSchema,
    strength: z.number().min(0).max(4).default(1),
  }),
]);
export type Effect = z.infer<typeof EffectSchema>;

export const MaskSchema = z.object({
  /** A sibling layer used as matte. The matte layer itself is not drawn. */
  layerId: IdSchema,
  mode: z.enum(['alpha', 'luma', 'clip']).default('alpha'),
  invert: z.boolean().default(false),
});
export type Mask = z.infer<typeof MaskSchema>;

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion'] as const;

const layerBaseShape = {
  id: IdSchema,
  name: z.string().min(1).max(120),
  visible: z.boolean().default(true),
  /** Transform-only parenting (After Effects style). Must reference a sibling in the same container. */
  parentId: IdSchema.nullable().default(null),
  /** Composition time (seconds) when the layer appears. */
  inPoint: TimeSchema.default(0),
  /** Composition time (seconds) when the layer disappears. null = end of composition. */
  outPoint: TimeSchema.nullable().default(null),
  transform: TransformSchema.default(() => ({ position: [0, 0] as [number, number], anchor: [0, 0] as [number, number], scale: [1, 1] as [number, number], rotation: 0 })),
  opacity: z.number().min(0).max(1).default(1),
  blendMode: z.enum(BLEND_MODES).default('normal'),
  effects: z.array(EffectSchema).default(() => ([])),
  mask: MaskSchema.nullable().default(null),
  motionPath: MotionPathSchema.nullable().default(null),
  /** Animated properties keyed by property path, e.g. "transform.position", "opacity", "fill", "shape.d". */
  tracks: z.record(z.string(), TrackSchema).default(() => ({})),
  /** Per-layer motion blur override (requires composition motion blur to be enabled). */
  motionBlur: z.boolean().default(true),
  tags: z.array(z.string().max(60)).default(() => ([])),
  metadata: z.record(z.string(), z.unknown()).default(() => ({})),
};

export const ShapeGeometrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rect'), width: z.number().nonnegative(), height: z.number().nonnegative(), cornerRadius: z.number().nonnegative().default(0) }),
  z.object({ kind: z.literal('ellipse'), width: z.number().nonnegative(), height: z.number().nonnegative() }),
  z.object({ kind: z.literal('polygon'), sides: z.number().int().min(3).max(64), radius: z.number().nonnegative() }),
  z.object({ kind: z.literal('star'), points: z.number().int().min(3).max(64), innerRadius: z.number().nonnegative(), outerRadius: z.number().nonnegative() }),
  /** Free-form SVG path data in local coordinates (centre your geometry on [0, 0]). */
  z.object({
    kind: z.literal('path'),
    d: z.string().min(1),
    /**
     * How "shape.d" keyframes are matched when morphing. "auto" lines the paths up for the smallest
     * movement (start point and direction may change). "direct" moves vertex N to vertex N, as Lottie
     * and After Effects do; it needs keyframes with the same structure.
     */
    morph: z.enum(['auto', 'direct']).default('auto'),
  }),
]);
export type ShapeGeometry = z.infer<typeof ShapeGeometrySchema>;

export const ShapeLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal('shape'),
  shape: ShapeGeometrySchema,
  fill: PaintSchema.nullable().default('#ffffff'),
  /** How overlapping subpaths are filled: "nonzero" (SVG default) or "evenodd" (holes where subpaths overlap). */
  fillRule: z.enum(['nonzero', 'evenodd']).default('nonzero'),
  stroke: StrokeSchema.nullable().default(null),
});

export const TextStyleSchema = z.object({
  content: z.string().max(5000),
  fontFamily: z.string().default('Poppins'),
  fontWeight: z.number().int().min(100).max(900).default(700),
  fontSize: z.number().positive().default(96),
  lineHeight: z.number().positive().default(1.15),
  letterSpacing: z.number().default(0),
  align: z.enum(['left', 'center', 'right']).default('center'),
  /** Wrap words onto new lines past this width (pixels). */
  maxWidth: z.number().positive().nullable().default(null),
});
export type TextStyle = z.infer<typeof TextStyleSchema>;

export const TextLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal('text'),
  text: TextStyleSchema,
  fill: PaintSchema.nullable().default('#ffffff'),
  stroke: StrokeSchema.nullable().default(null),
  animators: z.array(TextAnimatorSchema).default(() => ([])),
});

export const SpriteSheetSchema = z.object({
  columns: z.number().int().positive(),
  rows: z.number().int().positive(),
  frameCount: z.number().int().positive(),
  fps: z.number().positive(),
  loop: z.boolean().default(true),
});

export const ImageLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal('image'),
  assetId: IdSchema,
  /** Display size; defaults to the asset's intrinsic size (or a single sprite cell). */
  width: z.number().positive().nullable().default(null),
  height: z.number().positive().nullable().default(null),
  spriteSheet: SpriteSheetSchema.nullable().default(null),
});

export const VideoLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal('video'),
  assetId: IdSchema,
  width: z.number().positive().nullable().default(null),
  height: z.number().positive().nullable().default(null),
  /** Offset into the source media, seconds. */
  sourceStart: TimeSchema.default(0),
});

export const CompositionRefLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal('composition'),
  compositionId: IdSchema,
  /** Child time = (parentTime - inPoint) * timeScale + timeOffset. */
  timeOffset: z.number().default(0),
  timeScale: z.number().positive().default(1),
});

const RangeSchema = z.tuple([z.number(), z.number()]);

export const ParticleEmitterSchema = z.object({
  seed: z.number().int().default(7),
  /** Particles per second for continuous emission. */
  rate: z.number().nonnegative().default(0),
  /** Particles emitted at the layer's inPoint. */
  burst: z.number().int().nonnegative().max(5000).default(60),
  /** Stop continuous emission after this many seconds (layer time). null = until outPoint. */
  emitDuration: z.number().nonnegative().nullable().default(null),
  /** Emission area: a point, a circle or a line around the layer origin. */
  area: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('point') }),
    z.object({ kind: z.literal('circle'), radius: z.number().nonnegative() }),
    z.object({ kind: z.literal('line'), length: z.number().nonnegative() }),
  ]).default(() => ({ kind: 'point' as const })),
  lifetime: RangeSchema.default(() => ([0.8, 1.6] as [number, number])),
  speed: RangeSchema.default(() => ([200, 600] as [number, number])),
  /** Emission angle range in degrees; 0 = right, 90 = down. */
  angle: RangeSchema.default(() => ([0, 360] as [number, number])),
  gravity: Vec2Schema.default(() => ([0, 600] as [number, number])),
  drag: z.number().nonnegative().default(0.5),
  size: RangeSchema.default(() => ([6, 14] as [number, number])),
  /** Size multiplier at end of life. */
  sizeEnd: z.number().nonnegative().default(0.2),
  spin: RangeSchema.default(() => ([-180, 180] as [number, number])),
  colors: z.array(ColorSchema).min(1).default(() => (['#ffffff'])),
  shape: z.enum(['circle', 'square', 'triangle', 'star', 'line']).default('circle'),
  fadeOut: z.boolean().default(true),
});
export type ParticleEmitter = z.infer<typeof ParticleEmitterSchema>;

export const ParticleLayerSchema = z.object({
  ...layerBaseShape,
  type: z.literal('particles'),
  emitter: ParticleEmitterSchema,
});

export type ShapeLayer = z.infer<typeof ShapeLayerSchema>;
export type TextLayer = z.infer<typeof TextLayerSchema>;
export type ImageLayer = z.infer<typeof ImageLayerSchema>;
export type VideoLayer = z.infer<typeof VideoLayerSchema>;
export type CompositionRefLayer = z.infer<typeof CompositionRefLayerSchema>;
export type ParticleLayer = z.infer<typeof ParticleLayerSchema>;

const GroupLayerBaseSchema = z.object({
  ...layerBaseShape,
  type: z.literal('group'),
  /** Clip children to this rectangle (local coordinates, centred on [0,0]); null = no clipping. */
  clip: z.object({ width: z.number().positive(), height: z.number().positive(), cornerRadius: z.number().nonnegative().default(0) }).nullable().default(null),
});

export type GroupLayer = z.infer<typeof GroupLayerBaseSchema> & { children: Layer[] };
export type Layer = ShapeLayer | TextLayer | ImageLayer | VideoLayer | CompositionRefLayer | ParticleLayer | GroupLayer;
export type LayerType = Layer['type'];

export const GroupLayerSchema: z.ZodType<GroupLayer> = GroupLayerBaseSchema.extend({
  children: z.lazy(() => z.array(LayerSchema)).default(() => ([])),
}) as unknown as z.ZodType<GroupLayer>;

export const LayerSchema: z.ZodType<Layer> = z.lazy(() =>
  z.union([
    ShapeLayerSchema,
    TextLayerSchema,
    ImageLayerSchema,
    VideoLayerSchema,
    CompositionRefLayerSchema,
    ParticleLayerSchema,
    GroupLayerSchema,
  ]),
) as unknown as z.ZodType<Layer>;

export const LAYER_TYPES = ['shape', 'text', 'image', 'video', 'composition', 'particles', 'group'] as const satisfies readonly LayerType[];
