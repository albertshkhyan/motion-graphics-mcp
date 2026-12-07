import { bboxIsEmpty, bboxUnion, EMPTY_BBOX, pathBBox, rectBBox, type BBox } from './geometry.js';
import { IDENTITY, multiply, type Matrix } from './matrix.js';
import type { FrameTree, RenderNode } from './render-tree.js';

export interface LayerBounds {
  layerId: string;
  bbox: BBox;
  /** Effective opacity including ancestors. */
  opacity: number;
}

/** Compute world-space bounding boxes per layer for a frame (stroke width and effects are included approximately). */
export function computeLayerBounds(frame: FrameTree): LayerBounds[] {
  const result = new Map<string, LayerBounds>();
  const visit = (node: RenderNode, parent: Matrix, parentOpacity: number, owners: string[]): BBox => {
    const m = multiply(parent, node.matrix);
    const opacity = parentOpacity * node.opacity;
    const chain = node.layerId ? [...owners, node.layerId] : owners;
    let box: BBox = { ...EMPTY_BBOX };
    if (node.kind === 'group') {
      for (const c of node.children) box = bboxUnion(box, visit(c, m, opacity, chain));
    } else if (node.kind === 'path') {
      box = pathBBox(node.d, m);
      if (!bboxIsEmpty(box) && node.stroke) {
        const pad = (node.stroke.width / 2) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
        box = { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad };
      }
    } else {
      box = rectBBox(-node.width / 2, -node.height / 2, node.width, node.height, m);
    }
    const blur = node.effects.reduce((acc, e) => acc + (e.type === 'blur' ? e.radius * 2 : e.type === 'glow' ? e.radius : 0), 0);
    if (blur > 0 && !bboxIsEmpty(box)) box = { minX: box.minX - blur, minY: box.minY - blur, maxX: box.maxX + blur, maxY: box.maxY + blur };
    if (node.layerId) {
      const prev = result.get(node.layerId);
      result.set(node.layerId, { layerId: node.layerId, bbox: prev ? bboxUnion(prev.bbox, box) : box, opacity: Math.max(prev?.opacity ?? 0, opacity) });
    }
    return box;
  };
  visit(frame.root, IDENTITY, 1, []);
  return [...result.values()].filter((b) => !bboxIsEmpty(b.bbox));
}
