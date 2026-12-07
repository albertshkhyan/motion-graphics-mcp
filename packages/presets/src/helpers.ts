import { addLayer, animateProperty, getComposition, getLayer, type KeyframeInput, type LayerInput } from '@motion-graphics-mcp/core';
import type { AnimValue, Composition, Easing, Layer, Modifier, Project, Track } from '@motion-graphics-mcp/scene-schema';
import type { z } from 'zod';

export interface PresetContext {
  project: Project;
  compositionId: string;
}

export interface PresetResult {
  createdLayerIds: string[];
  modifiedLayerIds: string[];
  notes: string[];
}

export interface PresetDefinition<S extends z.ZodType = z.ZodType> {
  id: string;
  name: string;
  category: 'entrance' | 'exit' | 'emphasis' | 'loop' | 'text' | 'logo' | 'typography' | 'background' | 'particles' | 'ui' | 'character' | 'transition' | 'social' | 'cinematic' | 'explainer' | 'shape';
  /** "layer": animates an existing layer (requires layerId). "template": creates layers in a composition. */
  kind: 'layer' | 'template';
  description: string;
  /** Motion design principles the preset demonstrates. */
  principles: string[];
  params: S;
  /** Layer types a layer preset can target. */
  targets?: Layer['type'][];
  /** Parameters and canvas used for the rendered preview. */
  preview: { params: z.input<S>; width: number; height: number; duration: number; background: string; /** Layer created for layer presets. */ subject?: LayerInput };
  apply(ctx: PresetContext, params: z.output<S>, layerId?: string): PresetResult;
}

export function kf(time: number, value: AnimValue, easing?: Easing): KeyframeInput {
  return easing === undefined ? { time, value } : { time, value, easing };
}

export function comp(ctx: PresetContext): Composition {
  return getComposition(ctx.project, ctx.compositionId);
}

export function layerOf(ctx: PresetContext, layerId: string): Layer {
  return getLayer(comp(ctx), layerId).layer;
}

/** Presets merge into existing tracks by default so they compose (e.g. fade-in then fade-out). */
export function animate(ctx: PresetContext, layerId: string, property: string, keyframes: KeyframeInput[], options: { loop?: Track['loop']; modifiers?: Modifier[]; mode?: 'replace' | 'merge' } = {}): void {
  animateProperty(ctx.project, ctx.compositionId, layerId, property, keyframes, { mode: 'merge', ...options });
}

export function add(ctx: PresetContext, input: LayerInput, options: { groupId?: string; index?: number } = {}): Layer {
  return addLayer(ctx.project, ctx.compositionId, input, options);
}

/** Current static position of a layer (keyframed value at time 0 if animated). */
export function basePosition(layer: Layer): [number, number] {
  const track = layer.tracks['transform.position'];
  const first = track?.keyframes[0]?.value;
  return Array.isArray(first) ? [first[0], first[1]] : [...layer.transform.position];
}

export function baseScale(layer: Layer): [number, number] {
  const track = layer.tracks['transform.scale'];
  const first = track?.keyframes[track.keyframes.length - 1]?.value;
  return Array.isArray(first) ? [first[0], first[1]] : [...layer.transform.scale];
}

export const PALETTE = {
  ink: '#0b0b12',
  night: '#12122a',
  violet: '#7c3aed',
  indigo: '#6366f1',
  cyan: '#22d3ee',
  pink: '#f43f5e',
  amber: '#fbbf24',
  mint: '#34d399',
  white: '#ffffff',
  paper: '#f4f4f8',
};

/** Simple icon outlines (24 px grid, centred on the origin) drawn with round strokes. */
export const ICONS: Record<string, { d: string; fill: boolean }> = {
  home: { d: 'M-10 -1 L0 -10 L10 -1 M-7.5 -3 L-7.5 9 L7.5 9 L7.5 -3', fill: false },
  search: { d: 'M-2 -9 C2.4 -9 6 -5.4 6 -1 C6 3.4 2.4 7 -2 7 C-6.4 7 -10 3.4 -10 -1 C-10 -5.4 -6.4 -9 -2 -9 Z M3.8 4.8 L9.5 10.5', fill: false },
  heart: { d: 'M0 9 C-6 4.5 -11 0.5 -11 -4.5 C-11 -8 -8.2 -10 -5.5 -10 C-3 -10 -1 -8.6 0 -6.6 C1 -8.6 3 -10 5.5 -10 C8.2 -10 11 -8 11 -4.5 C11 0.5 6 4.5 0 9 Z', fill: false },
  user: { d: 'M0 -10 C2.8 -10 5 -7.8 5 -5 C5 -2.2 2.8 0 0 0 C-2.8 0 -5 -2.2 -5 -5 C-5 -7.8 -2.8 -10 0 -10 Z M-9 10 C-9 5 -5 2.5 0 2.5 C5 2.5 9 5 9 10', fill: false },
  bell: { d: 'M-7 5 L-7 -2 C-7 -6.5 -4 -9.5 0 -9.5 C4 -9.5 7 -6.5 7 -2 L7 5 L9 7 L-9 7 Z M-2.5 9.5 C-1.5 10.8 1.5 10.8 2.5 9.5', fill: false },
  plus: { d: 'M0 -9 L0 9 M-9 0 L9 0', fill: false },
};

/** Closed shapes used by morph presets (all centred, roughly 200 px across). */
export const MORPH_SHAPES: Record<string, string> = {
  circle: 'M0 -100 C55.2 -100 100 -55.2 100 0 C100 55.2 55.2 100 0 100 C-55.2 100 -100 55.2 -100 0 C-100 -55.2 -55.2 -100 0 -100 Z',
  square: 'M-80 -100 L80 -100 C91 -100 100 -91 100 -80 L100 80 C100 91 91 100 80 100 L-80 100 C-91 100 -100 91 -100 80 L-100 -80 C-100 -91 -91 -100 -80 -100 Z',
  star: 'M0 -110 L29 -40 L105 -34 L47 15 L65 89 L0 50 L-65 89 L-47 15 L-105 -34 L-29 -40 Z',
  heart: 'M0 95 C-60 50 -110 10 -110 -40 C-110 -78 -80 -100 -52 -100 C-28 -100 -10 -86 0 -66 C10 -86 28 -100 52 -100 C80 -100 110 -78 110 -40 C110 10 60 50 0 95 Z',
  triangle: 'M0 -110 L105 85 L-105 85 Z',
  hexagon: 'M0 -105 L91 -52.5 L91 52.5 L0 105 L-91 52.5 L-91 -52.5 Z',
  blob: 'M10 -100 C70 -105 110 -50 100 10 C92 65 45 105 -10 100 C-70 95 -108 50 -100 -5 C-93 -60 -50 -96 10 -100 Z',
  drop: 'M0 -110 C30 -60 80 -20 80 30 C80 75 44 105 0 105 C-44 105 -80 75 -80 30 C-80 -20 -30 -60 0 -110 Z',
};

/** Infer parameter types from the schema for authoring, then erase them for the registry. */
export function definePreset<S extends z.ZodType>(def: PresetDefinition<S>): PresetDefinition {
  return def as unknown as PresetDefinition;
}
