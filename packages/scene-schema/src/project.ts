import { z } from 'zod';
import { EasingSchema, MarkerSchema, TrackSchema } from './animation.js';
import { LayerSchema } from './layers.js';
import { IdSchema, PaintSchema, TimeSchema, Vec2Schema } from './primitives.js';
import { SlotSchema } from './slots.js';

export const SCENE_SPEC_VERSION = '1.2.0' as const;

export const CameraSchema = z.object({
  /** Point in composition space that appears at the centre of the frame. null = composition centre. */
  position: Vec2Schema.nullable().default(null),
  zoom: z.number().positive().default(1),
  rotation: z.number().default(0),
  /** Tracks: "camera.position", "camera.zoom", "camera.rotation". */
  tracks: z.record(z.string(), TrackSchema).default(() => ({})),
});
export type Camera = z.infer<typeof CameraSchema>;

export const MotionBlurSchema = z.object({
  enabled: z.boolean().default(false),
  /** 180 degrees = shutter open half the frame interval (film standard). */
  shutterAngle: z.number().min(1).max(720).default(180),
  /** Sub-frame samples averaged per output frame. */
  samples: z.number().int().min(2).max(32).default(8),
});
export type MotionBlur = z.infer<typeof MotionBlurSchema>;

export const AudioClipSchema = z.object({
  id: IdSchema,
  assetId: IdSchema,
  /** Composition time at which the clip starts. */
  start: TimeSchema.default(0),
  /** Offset into the source file. */
  sourceStart: TimeSchema.default(0),
  /** Clip length; null = until end of source or composition. */
  duration: z.number().positive().nullable().default(null),
  volume: z.number().min(0).max(4).default(1),
  fadeIn: z.number().nonnegative().default(0),
  fadeOut: z.number().nonnegative().default(0),
});
export type AudioClip = z.infer<typeof AudioClipSchema>;

export const CompositionSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(120),
  width: z.number().int().min(16).max(8192),
  height: z.number().int().min(16).max(8192),
  fps: z.number().min(1).max(120),
  /** Seconds. */
  duration: z.number().positive().max(3600),
  /** null = transparent background. */
  background: PaintSchema.nullable().default('#000000'),
  /** Back-to-front: index 0 is drawn first (bottom). */
  layers: z.array(LayerSchema).default(() => ([])),
  markers: z.array(MarkerSchema).default(() => ([])),
  camera: CameraSchema.default(() => ({ position: null, zoom: 1, rotation: 0, tracks: {} })),
  motionBlur: MotionBlurSchema.default(() => ({ enabled: false, shutterAngle: 180, samples: 8 })),
  audio: z.array(AudioClipSchema).default(() => ([])),
  /** Honour reduced-motion: renderers/exports may use this alternate composition when requested. */
  reducedMotionCompositionId: IdSchema.nullable().default(null),
  /** Values apps can change at runtime in the exported Lottie file (see SlotSchema). */
  slots: z.array(SlotSchema).default(() => ([])),
});
export type Composition = z.infer<typeof CompositionSchema>;

export const TRANSITION_TYPES = ['cut', 'crossfade', 'slide', 'push', 'wipe', 'zoom', 'blur'] as const;
export const TransitionSchema = z.object({
  type: z.enum(TRANSITION_TYPES),
  /** Seconds of overlap with the previous scene. */
  duration: z.number().nonnegative().default(0.5),
  direction: z.enum(['left', 'right', 'up', 'down']).default('left'),
  easing: EasingSchema.default('easeInOutCubic'),
});
export type Transition = z.infer<typeof TransitionSchema>;

export const SceneSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(120),
  compositionId: IdSchema,
  /** Override the scene length; null = composition duration. */
  duration: z.number().positive().nullable().default(null),
  /** Transition from the previous scene into this one. */
  transitionIn: TransitionSchema.default(() => ({ type: 'cut' as const, duration: 0, direction: 'left' as const, easing: 'easeInOutCubic' as const })),
});
export type Scene = z.infer<typeof SceneSchema>;

export const ASSET_KINDS = ['image', 'svg', 'video', 'audio', 'model3d', 'font'] as const;
export const AssetSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(200),
  kind: z.enum(ASSET_KINDS),
  /** Path relative to the project directory (always inside it). */
  path: z.string().min(1),
  mime: z.string(),
  bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width: z.number().positive().nullable().default(null),
  height: z.number().positive().nullable().default(null),
  duration: z.number().nonnegative().nullable().default(null),
  source: z.object({
    type: z.enum(['imported', 'procedural', 'generated']),
    /** Original location or reference (file path, URL) the user supplied. */
    origin: z.string().nullable().default(null),
    /** Tool that produced the asset (for procedural/generated assets). */
    tool: z.string().nullable().default(null),
    prompt: z.string().nullable().default(null),
  }),
  license: z.object({
    /** SPDX id when known, e.g. "CC0-1.0", "OFL-1.1", or "proprietary" / "unknown". */
    id: z.string().default('unknown'),
    attribution: z.string().nullable().default(null),
    url: z.string().nullable().default(null),
  }).default(() => ({ id: 'unknown', attribution: null, url: null })),
  createdAt: z.string(),
  /** Character rigs / sprite metadata etc. */
  metadata: z.record(z.string(), z.unknown()).default(() => ({})),
});
export type Asset = z.infer<typeof AssetSchema>;
export type AssetKind = (typeof ASSET_KINDS)[number];

export const ProjectSchema = z.object({
  specVersion: z.literal(SCENE_SPEC_VERSION),
  id: IdSchema,
  name: z.string().min(1).max(200),
  description: z.string().max(5000).default(''),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Incremented on every saved change. */
  revision: z.number().int().nonnegative().default(0),
  settings: z.object({
    defaultRenderer: z.string().default('svg-raster'),
  }).default(() => ({ defaultRenderer: 'svg-raster' })),
  compositions: z.array(CompositionSchema).min(1),
  /** Ordered scene list: the project's main sequence. */
  scenes: z.array(SceneSchema).default(() => ([])),
  assets: z.array(AssetSchema).default(() => ([])),
});
export type Project = z.infer<typeof ProjectSchema>;
export type ProjectInput = z.input<typeof ProjectSchema>;

export { TimeSchema };
