import { z } from 'zod';
import { MgmError } from '@motion-graphics-mcp/core';
import type { PresetContext, PresetDefinition, PresetResult } from './helpers.js';
import { LAYER_PRESETS } from './layer-presets.js';
import { TEMPLATE_PRESETS } from './templates.js';

export * from './helpers.js';
export * from './character.js';
export { LAYER_PRESETS } from './layer-presets.js';
export { TEMPLATE_PRESETS } from './templates.js';

export const PRESETS: PresetDefinition[] = [...LAYER_PRESETS, ...TEMPLATE_PRESETS];

export function getPreset(id: string): PresetDefinition {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new MgmError('NOT_FOUND', `Preset "${id}" not found`, { hint: `Presets: ${PRESETS.map((x) => x.id).join(', ')}` });
  return p;
}

export interface PresetSummary {
  id: string;
  name: string;
  category: string;
  kind: 'layer' | 'template';
  description: string;
  principles: string[];
  targets: string[] | null;
  /** JSON Schema of the parameters (all optional fields have defaults). */
  parameters: unknown;
  preview: { width: number; height: number; duration: number; contactSheet: string; video: string };
}

export function listPresets(filter: { category?: string; kind?: 'layer' | 'template' } = {}): PresetSummary[] {
  return PRESETS.filter((p) => (!filter.category || p.category === filter.category) && (!filter.kind || p.kind === filter.kind)).map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    kind: p.kind,
    description: p.description,
    principles: p.principles,
    targets: p.targets ?? null,
    parameters: z.toJSONSchema(p.params, { io: 'input', unrepresentable: 'any' }),
    preview: { width: p.preview.width, height: p.preview.height, duration: p.preview.duration, contactSheet: `packages/presets/previews/${p.id}.png`, video: `packages/presets/previews/${p.id}.mp4` },
  }));
}

/** Validate parameters and apply a preset to a composition (and layer, for layer presets). */
export function applyPreset(ctx: PresetContext, presetId: string, rawParams: unknown, layerId?: string): PresetResult {
  const preset = getPreset(presetId);
  const parsed = preset.params.safeParse(rawParams ?? {});
  if (!parsed.success) {
    throw new MgmError('INVALID_INPUT', `Invalid parameters for preset "${presetId}": ${parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`, { hint: 'Call list_presets to see the parameter schema.' });
  }
  if (preset.kind === 'layer') {
    if (!layerId) throw new MgmError('INVALID_INPUT', `Preset "${presetId}" animates an existing layer; pass layerId`);
    const comp = ctx.project.compositions.find((c) => c.id === ctx.compositionId);
    const layer = comp ? findAny(comp.layers, layerId) : undefined;
    if (!layer) throw new MgmError('NOT_FOUND', `Layer "${layerId}" not found in ${ctx.compositionId}`);
    if (preset.targets && !preset.targets.includes(layer.type)) throw new MgmError('INVALID_INPUT', `Preset "${presetId}" supports ${preset.targets.join('/')} layers, not ${layer.type}`);
  }
  try {
    return preset.apply(ctx, parsed.data, layerId);
  } catch (err) {
    if (err instanceof MgmError) throw err;
    throw new MgmError('INVALID_INPUT', `Preset "${presetId}" failed: ${(err as Error).message}`);
  }
}

function findAny(layers: import('@motion-graphics-mcp/scene-schema').Layer[], id: string): import('@motion-graphics-mcp/scene-schema').Layer | undefined {
  for (const l of layers) {
    if (l.id === id) return l;
    if (l.type === 'group') {
      const hit = findAny(l.children, id);
      if (hit) return hit;
    }
  }
  return undefined;
}
