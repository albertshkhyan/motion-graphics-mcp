import type { Paint } from '@motion-graphics-mcp/scene-schema';
import type { Matrix } from './matrix.js';

/**
 * Renderer-independent, fully resolved description of one frame.
 * All animation has been evaluated; renderers only draw.
 */
export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference' | 'exclusion';

export type ResolvedEffect =
  | { type: 'blur'; radius: number }
  | { type: 'dropShadow'; offset: [number, number]; blur: number; color: string }
  | { type: 'glow'; radius: number; color: string; strength: number };

export interface ResolvedStroke {
  paint: Paint;
  width: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'miter' | 'round' | 'bevel';
  dash?: number[];
  dashOffset?: number;
}

interface NodeBase {
  /** Unique within the frame (used for defs ids). */
  key: string;
  /** Originating layer id (absent for synthetic nodes such as backgrounds). */
  layerId?: string;
  matrix: Matrix;
  opacity: number;
  blend: BlendMode;
  effects: ResolvedEffect[];
  /** Matte: the node is drawn through the mask node (same coordinate space as this node's parent). */
  mask?: { node: RenderNode; mode: 'alpha' | 'luma' | 'clip'; invert: boolean };
  /** Rectangular/path clip in this node's local space. */
  clipPath?: string;
}

export interface GroupNode extends NodeBase {
  kind: 'group';
  children: RenderNode[];
}

export interface PathNode extends NodeBase {
  kind: 'path';
  d: string;
  fill: Paint | null;
  stroke: ResolvedStroke | null;
  fillRule: 'nonzero' | 'evenodd';
}

export interface ImageNode extends NodeBase {
  kind: 'image';
  /** Absolute file path of the image asset. */
  file: string;
  mime: string;
  /** Displayed box, centred on the origin. */
  width: number;
  height: number;
  /** Source sub-rectangle (sprite sheets), in source pixels. */
  crop?: { x: number; y: number; width: number; height: number; sourceWidth: number; sourceHeight: number };
}

export interface VideoNode extends NodeBase {
  kind: 'video';
  file: string;
  /** Source time (seconds) to display. */
  sourceTime: number;
  width: number;
  height: number;
}

export type RenderNode = GroupNode | PathNode | ImageNode | VideoNode;

export interface FrameTree {
  width: number;
  height: number;
  /** null = transparent. */
  background: Paint | null;
  root: GroupNode;
  /** Composition time evaluated (seconds). */
  time: number;
  warnings: string[];
}

export function walkNodes(node: RenderNode, visit: (n: RenderNode, depth: number) => void, depth = 0): void {
  visit(node, depth);
  if (node.kind === 'group') for (const c of node.children) walkNodes(c, visit, depth + 1);
}
