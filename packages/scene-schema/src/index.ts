import { z } from 'zod';
import { ProjectSchema, type Composition, type Project } from './project.js';
import type { GroupLayer, Layer } from './layers.js';

export * from './primitives.js';
export * from './animation.js';
export * from './layers.js';
export * from './project.js';
export * from './properties.js';
export * from './migrations.js';
export * from './slots.js';

export interface SchemaIssue {
  path: string;
  message: string;
}

export type ParseResult = { ok: true; project: Project } | { ok: false; issues: SchemaIssue[] };

/** Validate and normalise (apply defaults to) an arbitrary value as a SceneSpec project. */
export function parseProject(value: unknown): ParseResult {
  const result = ProjectSchema.safeParse(value);
  if (result.success) return { ok: true, project: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((i) => ({ path: i.path.map(String).join('.') || '(root)', message: i.message })),
  };
}

/** JSON Schema (draft 2020-12) for the SceneSpec, for editors and other tooling. */
export function sceneSpecJsonSchema(): unknown {
  return z.toJSONSchema(ProjectSchema, { target: 'draft-2020-12', unrepresentable: 'any', io: 'input' });
}

/** Depth-first walk over a layer tree. The callback receives the layer, its container and its parent group (if any). */
export function walkLayers(
  layers: Layer[],
  visit: (layer: Layer, container: Layer[], group: GroupLayer | null) => void,
  group: GroupLayer | null = null,
): void {
  for (const layer of layers) {
    visit(layer, layers, group);
    if (layer.type === 'group') walkLayers(layer.children, visit, layer);
  }
}

export function findLayer(comp: Composition, layerId: string): { layer: Layer; container: Layer[]; group: GroupLayer | null } | undefined {
  let found: { layer: Layer; container: Layer[]; group: GroupLayer | null } | undefined;
  walkLayers(comp.layers, (layer, container, group) => {
    if (!found && layer.id === layerId) found = { layer, container, group };
  });
  return found;
}

export function allLayers(comp: Composition): Layer[] {
  const out: Layer[] = [];
  walkLayers(comp.layers, (l) => out.push(l));
  return out;
}

/** Duration of the project's main sequence, accounting for transition overlaps. */
export function sequenceDuration(project: Project): number {
  let total = 0;
  project.scenes.forEach((scene, i) => {
    const comp = project.compositions.find((c) => c.id === scene.compositionId);
    const d = scene.duration ?? comp?.duration ?? 0;
    const overlap = i === 0 || scene.transitionIn.type === 'cut' ? 0 : scene.transitionIn.duration;
    total += d - overlap;
  });
  return total;
}
