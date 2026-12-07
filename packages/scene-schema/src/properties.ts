import type { LayerType } from './layers.js';

/** How a property's values are interpolated. */
export type ValueKind = 'number' | 'vec2' | 'color' | 'path';

export interface PropertyDescriptor {
  path: string;
  kind: ValueKind;
  description: string;
  /** Inclusive bounds applied after interpolation (numbers only). */
  min?: number;
  max?: number;
}

const common: PropertyDescriptor[] = [
  { path: 'transform.position', kind: 'vec2', description: 'Anchor position in parent space (px).' },
  { path: 'transform.anchor', kind: 'vec2', description: 'Pivot in local space (px).' },
  { path: 'transform.scale', kind: 'vec2', description: 'Scale factors [x, y]; 1 = 100%.' },
  { path: 'transform.rotation', kind: 'number', description: 'Rotation in degrees (clockwise).' },
  { path: 'opacity', kind: 'number', description: 'Layer opacity 0..1.', min: 0, max: 1 },
  { path: 'motionPath.progress', kind: 'number', description: 'Progress along the motion path 0..1.', min: 0, max: 1 },
  { path: 'effects.blur.radius', kind: 'number', description: 'Radius of the first blur effect.', min: 0 },
];

const paintable: PropertyDescriptor[] = [
  { path: 'fill', kind: 'color', description: 'Solid fill colour.' },
  { path: 'stroke.paint', kind: 'color', description: 'Solid stroke colour.' },
  { path: 'stroke.width', kind: 'number', description: 'Stroke width (px).', min: 0 },
  { path: 'stroke.trimStart', kind: 'number', description: 'Trim path start 0..1.', min: 0, max: 1 },
  { path: 'stroke.trimEnd', kind: 'number', description: 'Trim path end 0..1.', min: 0, max: 1 },
];

export const ANIMATABLE_PROPERTIES: Record<LayerType, PropertyDescriptor[]> = {
  shape: [
    ...common,
    ...paintable,
    { path: 'shape.width', kind: 'number', description: 'Rect/ellipse width.', min: 0 },
    { path: 'shape.height', kind: 'number', description: 'Rect/ellipse height.', min: 0 },
    { path: 'shape.cornerRadius', kind: 'number', description: 'Rect corner radius.', min: 0 },
    { path: 'shape.radius', kind: 'number', description: 'Polygon radius.', min: 0 },
    { path: 'shape.innerRadius', kind: 'number', description: 'Star inner radius.', min: 0 },
    { path: 'shape.outerRadius', kind: 'number', description: 'Star outer radius.', min: 0 },
    { path: 'shape.d', kind: 'path', description: 'SVG path data; keyframing different paths morphs between them.' },
  ],
  text: [
    ...common,
    ...paintable,
    { path: 'text.fontSize', kind: 'number', description: 'Font size (px).', min: 1 },
    { path: 'text.letterSpacing', kind: 'number', description: 'Extra spacing between glyphs (px).' },
  ],
  image: [...common],
  video: [...common],
  composition: [...common],
  particles: [...common],
  group: [...common],
};

export const CAMERA_PROPERTIES: PropertyDescriptor[] = [
  { path: 'camera.position', kind: 'vec2', description: 'Point at frame centre.' },
  { path: 'camera.zoom', kind: 'number', description: 'Zoom factor.', min: 0.01 },
  { path: 'camera.rotation', kind: 'number', description: 'Camera roll in degrees.' },
];

export function getPropertyDescriptor(layerType: LayerType, path: string): PropertyDescriptor | undefined {
  return ANIMATABLE_PROPERTIES[layerType].find((p) => p.path === path);
}
