import {
  CAMERA_PROPERTIES,
  ColorSchema,
  CompositionRefLayerSchema,
  CompositionSchema,
  EasingSchema,
  GroupLayerSchema,
  ImageLayerSchema,
  KeyframeSchema,
  MarkerSchema,
  ModifierSchema,
  ParticleLayerSchema,
  SceneSchema,
  SCENE_SPEC_VERSION,
  ShapeLayerSchema,
  SlotSchema,
  type Slot,
  TextLayerSchema,
  TransitionSchema,
  VideoLayerSchema,
  allLayers,
  findLayer,
  getPropertyDescriptor,
  walkLayers,
  type AnimValue,
  type Composition,
  type Easing,
  type GroupLayer,
  type Keyframe,
  type Layer,
  type LayerType,
  type Marker,
  type Modifier,
  type Project,
  type Scene,
  type Track,
  type Transition,
  type ValueKind,
} from '@motion-graphics-mcp/scene-schema';
import type { z } from 'zod';
import { MgmError, notFound } from './errors.js';

// ---------------------------------------------------------------------------
// ids & helpers
// ---------------------------------------------------------------------------

export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'item';
}

export function uniqueId(base: string, taken: Set<string>): string {
  const slug = slugify(base);
  if (!taken.has(slug)) return slug;
  for (let i = 2; ; i++) {
    const candidate = `${slug}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function zodMessage(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.message}`)
    .join('; ');
}

/** Every id used in a project (compositions, layers, scenes, assets): ids are unique project-wide. */
export function projectIds(project: Project): Set<string> {
  const ids = new Set<string>();
  for (const c of project.compositions) {
    ids.add(c.id);
    walkLayers(c.layers, (l) => ids.add(l.id));
  }
  for (const s of project.scenes) ids.add(s.id);
  for (const a of project.assets) ids.add(a.id);
  return ids;
}

/** Deep merge for patches: plain objects merge recursively, arrays and primitives replace. null deletes-to-null. */
export function deepMerge<T>(target: T, patch: unknown): T {
  if (!isPlainObject(patch) || !isPlainObject(target)) return patch as T;
  const out: Record<string, unknown> = { ...(target as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out as T;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------------------
// project & compositions
// ---------------------------------------------------------------------------

export interface CompositionInit {
  id?: string;
  name: string;
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
  background?: Composition['background'];
}

export function newProject(init: { name: string; description?: string; composition?: Omit<CompositionInit, 'name'> & { name?: string }; now?: Date }): Project {
  const now = (init.now ?? new Date()).toISOString();
  const compInit: CompositionInit = { name: 'Main', ...init.composition };
  const project: Project = {
    specVersion: SCENE_SPEC_VERSION,
    id: slugify(init.name),
    name: init.name,
    description: init.description ?? '',
    createdAt: now,
    updatedAt: now,
    revision: 0,
    settings: { defaultRenderer: 'svg-raster' },
    compositions: [],
    scenes: [],
    assets: [],
  };
  const comp = createComposition(project, compInit);
  project.scenes.push(SceneSchema.parse({ id: uniqueId(`${comp.id}-scene`, projectIds(project)), name: comp.name, compositionId: comp.id }));
  return project;
}

export function createComposition(project: Project, init: CompositionInit): Composition {
  const id = init.id ?? uniqueId(init.name, projectIds(project));
  if (project.compositions.some((c) => c.id === id)) throw new MgmError('CONFLICT', `Composition "${id}" already exists`);
  const parsed = CompositionSchema.safeParse({
    id,
    name: init.name,
    width: init.width ?? 1920,
    height: init.height ?? 1080,
    fps: init.fps ?? 30,
    duration: init.duration ?? 5,
    background: init.background === undefined ? '#0b0b12' : init.background,
  });
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid composition: ${zodMessage(parsed.error)}`);
  if ((parsed.data.width % 2 !== 0 || parsed.data.height % 2 !== 0)) {
    throw new MgmError('INVALID_INPUT', 'Composition width and height must be even numbers', { hint: 'H.264/H.265 encoders require even dimensions (e.g. 1080x1920).' });
  }
  project.compositions.push(parsed.data);
  return parsed.data;
}

export function getComposition(project: Project, compositionId?: string): Composition {
  if (!compositionId) {
    const sceneComp = project.scenes[0] ? project.compositions.find((c) => c.id === project.scenes[0]!.compositionId) : undefined;
    const comp = sceneComp ?? project.compositions[0];
    if (!comp) throw new MgmError('NOT_FOUND', 'Project has no compositions');
    return comp;
  }
  const comp = project.compositions.find((c) => c.id === compositionId);
  if (!comp) throw notFound('Composition', compositionId, project.compositions.map((c) => c.id));
  return comp;
}

export type CompositionPatch = Partial<Pick<Composition, 'name' | 'width' | 'height' | 'fps' | 'duration' | 'background' | 'reducedMotionCompositionId'>> & {
  motionBlur?: Partial<Composition['motionBlur']>;
  camera?: Partial<Pick<Composition['camera'], 'position' | 'zoom' | 'rotation'>>;
};

export function updateComposition(project: Project, compositionId: string, patch: CompositionPatch): Composition {
  const comp = getComposition(project, compositionId);
  const merged = deepMerge(comp, patch);
  const parsed = CompositionSchema.safeParse(merged);
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid composition update: ${zodMessage(parsed.error)}`);
  if (parsed.data.width % 2 !== 0 || parsed.data.height % 2 !== 0) throw new MgmError('INVALID_INPUT', 'Composition width and height must be even numbers');
  Object.assign(comp, parsed.data);
  return comp;
}

/** Does composition `compId` (transitively) contain a reference to `targetId`? */
export function compositionDependsOn(project: Project, compId: string, targetId: string, seen = new Set<string>()): boolean {
  if (compId === targetId) return true;
  if (seen.has(compId)) return false;
  seen.add(compId);
  const comp = project.compositions.find((c) => c.id === compId);
  if (!comp) return false;
  return allLayers(comp).some((l) => l.type === 'composition' && compositionDependsOn(project, l.compositionId, targetId, seen));
}

// ---------------------------------------------------------------------------
// scenes
// ---------------------------------------------------------------------------

export function getScene(project: Project, sceneId: string): Scene {
  const scene = project.scenes.find((s) => s.id === sceneId);
  if (!scene) throw notFound('Scene', sceneId, project.scenes.map((s) => s.id));
  return scene;
}

export function createScene(
  project: Project,
  init: { name: string; compositionId?: string; composition?: Omit<CompositionInit, 'name'>; duration?: number | null; index?: number; transitionIn?: Partial<Transition> },
): { scene: Scene; composition: Composition } {
  let comp: Composition;
  if (init.compositionId) comp = getComposition(project, init.compositionId);
  else {
    const template = project.compositions[0];
    comp = createComposition(project, {
      name: init.name,
      width: init.composition?.width ?? template?.width ?? 1920,
      height: init.composition?.height ?? template?.height ?? 1080,
      fps: init.composition?.fps ?? template?.fps ?? 30,
      duration: init.composition?.duration ?? init.duration ?? 5,
      ...(init.composition?.background !== undefined ? { background: init.composition.background } : {}),
    });
  }
  const parsed = SceneSchema.safeParse({
    id: uniqueId(`${init.name}-scene`, projectIds(project)),
    name: init.name,
    compositionId: comp.id,
    duration: init.duration ?? null,
    ...(init.transitionIn ? { transitionIn: init.transitionIn } : {}),
  });
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid scene: ${zodMessage(parsed.error)}`);
  const index = init.index ?? project.scenes.length;
  project.scenes.splice(Math.max(0, Math.min(index, project.scenes.length)), 0, parsed.data);
  return { scene: parsed.data, composition: comp };
}

export function updateScene(project: Project, sceneId: string, patch: { name?: string; duration?: number | null; compositionId?: string; index?: number }): Scene {
  const scene = getScene(project, sceneId);
  if (patch.compositionId) getComposition(project, patch.compositionId);
  if (patch.name !== undefined) scene.name = patch.name;
  if (patch.duration !== undefined) scene.duration = patch.duration;
  if (patch.compositionId !== undefined) scene.compositionId = patch.compositionId;
  if (patch.index !== undefined) {
    project.scenes = project.scenes.filter((s) => s !== scene);
    project.scenes.splice(Math.max(0, Math.min(patch.index, project.scenes.length)), 0, scene);
  }
  return scene;
}

export function setSceneTransition(project: Project, sceneId: string, transition: Partial<Transition> & { type: Transition['type'] }): Scene {
  const scene = getScene(project, sceneId);
  const parsed = TransitionSchema.safeParse(transition);
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid transition: ${zodMessage(parsed.error)}`);
  const idx = project.scenes.indexOf(scene);
  if (idx === 0 && parsed.data.type !== 'cut') {
    throw new MgmError('INVALID_INPUT', 'The first scene has no previous scene to transition from', { hint: 'Set the transition on the second or later scene.' });
  }
  scene.transitionIn = parsed.data;
  return scene;
}

/** Duplicate a scene together with a deep copy of its composition (new ids for everything). */
export function duplicateScene(project: Project, sceneId: string, name?: string): { scene: Scene; composition: Composition } {
  const src = getScene(project, sceneId);
  const comp = duplicateComposition(project, src.compositionId, name ?? `${src.name} copy`);
  const taken = projectIds(project);
  const scene: Scene = { ...structuredClone(src), id: uniqueId(`${comp.id}-scene`, taken), name: name ?? `${src.name} copy`, compositionId: comp.id };
  project.scenes.splice(project.scenes.indexOf(src) + 1, 0, scene);
  return { scene, composition: comp };
}

export function duplicateComposition(project: Project, compositionId: string, name: string): Composition {
  const src = getComposition(project, compositionId);
  const taken = projectIds(project);
  const copy = structuredClone(src);
  copy.id = uniqueId(name, taken);
  taken.add(copy.id);
  copy.name = name;
  const remap = new Map<string, string>();
  walkLayers(copy.layers, (l) => {
    const id = uniqueId(l.id, taken);
    taken.add(id);
    remap.set(l.id, id);
  });
  walkLayers(copy.layers, (l) => {
    l.id = remap.get(l.id)!;
    if (l.parentId) l.parentId = remap.get(l.parentId) ?? null;
    if (l.mask) l.mask.layerId = remap.get(l.mask.layerId) ?? l.mask.layerId;
  });
  project.compositions.push(copy);
  return copy;
}

export function removeScene(project: Project, sceneId: string, removeComposition: boolean): { removedCompositionId: string | null } {
  const scene = getScene(project, sceneId);
  project.scenes = project.scenes.filter((s) => s !== scene);
  if (project.scenes[0]) project.scenes[0].transitionIn = { ...project.scenes[0].transitionIn, type: 'cut', duration: 0 };
  if (!removeComposition) return { removedCompositionId: null };
  const stillUsed =
    project.scenes.some((s) => s.compositionId === scene.compositionId) ||
    project.compositions.some((c) => allLayers(c).some((l) => l.type === 'composition' && l.compositionId === scene.compositionId));
  if (stillUsed || project.compositions.length === 1) return { removedCompositionId: null };
  project.compositions = project.compositions.filter((c) => c.id !== scene.compositionId);
  return { removedCompositionId: scene.compositionId };
}

// ---------------------------------------------------------------------------
// layers
// ---------------------------------------------------------------------------

const LAYER_SCHEMAS: Record<LayerType, z.ZodType<Layer>> = {
  shape: ShapeLayerSchema as unknown as z.ZodType<Layer>,
  text: TextLayerSchema as unknown as z.ZodType<Layer>,
  image: ImageLayerSchema as unknown as z.ZodType<Layer>,
  video: VideoLayerSchema as unknown as z.ZodType<Layer>,
  composition: CompositionRefLayerSchema as unknown as z.ZodType<Layer>,
  particles: ParticleLayerSchema as unknown as z.ZodType<Layer>,
  group: GroupLayerSchema as unknown as z.ZodType<Layer>,
};

export type LayerInput = { type: LayerType; name?: string; id?: string; children?: LayerInput[] } & Record<string, unknown>;

export function parseLayer(project: Project, input: LayerInput, taken = projectIds(project)): Layer {
  const schema = LAYER_SCHEMAS[input.type];
  if (!schema) throw new MgmError('INVALID_INPUT', `Unknown layer type "${String(input.type)}"`, { hint: `Use one of: ${Object.keys(LAYER_SCHEMAS).join(', ')}` });
  const name = input.name ?? defaultLayerName(input);
  const id = input.id ?? uniqueId(name, taken);
  if (taken.has(id) && input.id) throw new MgmError('CONFLICT', `Id "${id}" is already used in this project`);
  taken.add(id);
  const children = input.type === 'group' ? (input.children ?? []).map((c) => parseLayer(project, c, taken)) : undefined;
  const parsed = schema.safeParse({ ...input, id, name, ...(children ? { children } : {}) });
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid ${input.type} layer: ${zodMessage(parsed.error)}`);
  return parsed.data;
}

function defaultLayerName(input: LayerInput): string {
  if (input.type === 'text') {
    const content = (input.text as { content?: string } | undefined)?.content;
    if (content) return content.slice(0, 32);
  }
  if (input.type === 'shape') {
    const kind = (input.shape as { kind?: string } | undefined)?.kind;
    if (kind) return kind;
  }
  return input.type;
}

function containerOf(comp: Composition, groupId?: string | null): Layer[] {
  if (!groupId) return comp.layers;
  const hit = findLayer(comp, groupId);
  if (!hit) throw notFound('Layer', groupId, allLayers(comp).map((l) => l.id));
  if (hit.layer.type !== 'group') throw new MgmError('INVALID_INPUT', `Layer "${groupId}" is a ${hit.layer.type}, not a group`);
  return hit.layer.children;
}

export function getLayer(comp: Composition, layerId: string): { layer: Layer; container: Layer[]; group: GroupLayer | null } {
  const hit = findLayer(comp, layerId);
  if (!hit) throw notFound('Layer', layerId, allLayers(comp).map((l) => l.id));
  return hit;
}

function checkLayerReferences(project: Project, comp: Composition, layer: Layer, container: Layer[]): void {
  if ((layer.type === 'image' || layer.type === 'video') && !project.assets.some((a) => a.id === layer.assetId)) {
    throw notFound('Asset', layer.assetId, project.assets.map((a) => a.id));
  }
  if (layer.type === 'composition') {
    getComposition(project, layer.compositionId);
    if (compositionDependsOn(project, layer.compositionId, comp.id)) {
      throw new MgmError('INVALID_INPUT', `Nesting composition "${layer.compositionId}" inside "${comp.id}" would create a cycle`);
    }
  }
  if (layer.parentId) {
    if (layer.parentId === layer.id) throw new MgmError('INVALID_INPUT', 'A layer cannot parent itself');
    if (!container.some((l) => l.id === layer.parentId)) {
      throw new MgmError('INVALID_INPUT', `Parent "${layer.parentId}" must be a sibling of "${layer.id}" (same group)`, { hint: 'Move both layers into the same group, or group them first.' });
    }
  }
  if (layer.mask && !container.some((l) => l.id === layer.mask!.layerId)) {
    throw new MgmError('INVALID_INPUT', `Mask layer "${layer.mask.layerId}" must be a sibling of "${layer.id}"`);
  }
  for (const [path, track] of Object.entries(layer.tracks)) validateTrack(layer.type, path, track);
}

export function addLayer(project: Project, compositionId: string | undefined, input: LayerInput, options: { groupId?: string | null; index?: number } = {}): Layer {
  const comp = getComposition(project, compositionId);
  const container = containerOf(comp, options.groupId);
  const layer = parseLayer(project, input);
  checkLayerReferences(project, comp, layer, [...container, layer]);
  const index = options.index ?? container.length;
  container.splice(Math.max(0, Math.min(index, container.length)), 0, layer);
  return layer;
}

export function updateLayer(project: Project, compositionId: string | undefined, layerId: string, patch: Record<string, unknown>): Layer {
  const comp = getComposition(project, compositionId);
  const { layer, container } = getLayer(comp, layerId);
  if ('id' in patch && patch.id !== layerId) throw new MgmError('INVALID_INPUT', 'Layer ids are immutable');
  if ('type' in patch && patch.type !== layer.type) throw new MgmError('INVALID_INPUT', 'Layer type cannot be changed; remove and re-add the layer instead');
  if ('children' in patch) throw new MgmError('INVALID_INPUT', 'Use add_layer with groupId / group_layers to change group children');
  const merged = deepMerge(layer, patch) as Layer;
  const schema = LAYER_SCHEMAS[layer.type];
  const parsed = schema.safeParse(merged);
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid layer update: ${zodMessage(parsed.error)}`);
  const next = parsed.data;
  if (layer.type === 'group' && next.type === 'group') next.children = layer.children;
  checkLayerReferences(project, comp, next, container);
  container[container.indexOf(layer)] = next;
  return next;
}

export function removeLayer(project: Project, compositionId: string | undefined, layerId: string): { removed: Layer; detached: string[] } {
  const comp = getComposition(project, compositionId);
  const { layer, container } = getLayer(comp, layerId);
  container.splice(container.indexOf(layer), 1);
  const detached: string[] = [];
  for (const l of container) {
    if (l.parentId === layerId) {
      l.parentId = null;
      detached.push(`${l.id}: parent cleared`);
    }
    if (l.mask?.layerId === layerId) {
      l.mask = null;
      detached.push(`${l.id}: mask cleared`);
    }
  }
  return { removed: layer, detached };
}

export function groupLayers(project: Project, compositionId: string | undefined, layerIds: string[], name: string): GroupLayer {
  if (layerIds.length === 0) throw new MgmError('INVALID_INPUT', 'Provide at least one layer id to group');
  const comp = getComposition(project, compositionId);
  const hits = layerIds.map((id) => getLayer(comp, id));
  const container = hits[0]!.container;
  if (!hits.every((h) => h.container === container)) throw new MgmError('INVALID_INPUT', 'All layers must share the same parent container to be grouped');
  const members = container.filter((l) => layerIds.includes(l.id));
  const insertAt = Math.max(...members.map((l) => container.indexOf(l))) - (members.length - 1);
  for (const m of members) {
    if (m.parentId && !layerIds.includes(m.parentId)) m.parentId = null;
    if (m.mask && !layerIds.includes(m.mask.layerId)) m.mask = null;
  }
  // Remove members, and clear parent/mask references from the remaining siblings.
  const remaining = container.filter((l) => !layerIds.includes(l.id));
  for (const l of remaining) {
    if (l.parentId && layerIds.includes(l.parentId)) l.parentId = null;
    if (l.mask && layerIds.includes(l.mask.layerId)) l.mask = null;
  }
  const group = parseLayer(project, { type: 'group', name }) as GroupLayer;
  group.children = members;
  remaining.splice(insertAt, 0, group);
  container.splice(0, container.length, ...remaining);
  return group;
}

export function setLayerParent(project: Project, compositionId: string | undefined, layerId: string, parentId: string | null): Layer {
  const comp = getComposition(project, compositionId);
  const { layer, container } = getLayer(comp, layerId);
  if (parentId) {
    if (!container.some((l) => l.id === parentId)) throw new MgmError('INVALID_INPUT', `Parent "${parentId}" must be a sibling of "${layerId}"`);
    // cycle check
    let cursor: string | null = parentId;
    const seen = new Set<string>();
    while (cursor) {
      if (cursor === layerId) throw new MgmError('INVALID_INPUT', `Parenting "${layerId}" to "${parentId}" would create a cycle`);
      if (seen.has(cursor)) break;
      seen.add(cursor);
      cursor = container.find((l) => l.id === cursor)?.parentId ?? null;
    }
  }
  layer.parentId = parentId;
  return layer;
}

export function reorderLayer(project: Project, compositionId: string | undefined, layerId: string, to: 'front' | 'back' | 'forward' | 'backward' | number): number {
  const comp = getComposition(project, compositionId);
  const { layer, container } = getLayer(comp, layerId);
  const from = container.indexOf(layer);
  let target: number;
  if (to === 'front') target = container.length - 1;
  else if (to === 'back') target = 0;
  else if (to === 'forward') target = Math.min(container.length - 1, from + 1);
  else if (to === 'backward') target = Math.max(0, from - 1);
  else target = Math.max(0, Math.min(container.length - 1, to));
  container.splice(from, 1);
  container.splice(target, 0, layer);
  return target;
}

// ---------------------------------------------------------------------------
// keyframes & tracks
// ---------------------------------------------------------------------------

export function propertyKind(layerType: LayerType | 'camera', property: string): ValueKind {
  if (layerType === 'camera' || property.startsWith('camera.')) {
    const d = CAMERA_PROPERTIES.find((p) => p.path === property);
    if (!d) throw new MgmError('INVALID_INPUT', `"${property}" is not an animatable camera property`, { hint: `Camera properties: ${CAMERA_PROPERTIES.map((p) => p.path).join(', ')}` });
    return d.kind;
  }
  const d = getPropertyDescriptor(layerType, property);
  if (!d) {
    throw new MgmError('INVALID_INPUT', `"${property}" is not animatable on ${layerType} layers`, {
      hint: 'Call list_capabilities to see animatable property paths per layer type.',
    });
  }
  return d.kind;
}

function checkValue(kind: ValueKind, value: AnimValue, property: string): void {
  const fail = (expected: string) => {
    throw new MgmError('INVALID_INPUT', `Property "${property}" expects ${expected}, got ${JSON.stringify(value)}`);
  };
  if (kind === 'number' && typeof value !== 'number') fail('a number');
  if (kind === 'vec2' && !Array.isArray(value)) fail('an [x, y] array');
  if (kind === 'color' && (typeof value !== 'string' || !ColorSchema.safeParse(value).success)) fail('a color string (#rrggbb, rgba(...))');
  if (kind === 'path' && (typeof value !== 'string' || !/^[\s,]*[Mm]/.test(value))) fail('SVG path data starting with "M"');
}

export function validateTrack(layerType: LayerType | 'camera', property: string, track: Track): void {
  const kind = propertyKind(layerType, property);
  for (const k of track.keyframes) checkValue(kind, k.value, property);
}

interface TrackTarget {
  tracks: Record<string, Track>;
  kind: ValueKind;
  label: string;
}

function trackTarget(project: Project, compositionId: string | undefined, layerId: string | undefined, property: string): TrackTarget {
  const comp = getComposition(project, compositionId);
  if (property.startsWith('camera.')) {
    return { tracks: comp.camera.tracks, kind: propertyKind('camera', property), label: `${comp.id}/camera` };
  }
  if (!layerId) throw new MgmError('INVALID_INPUT', 'layerId is required for non-camera properties');
  const { layer } = getLayer(comp, layerId);
  return { tracks: layer.tracks, kind: propertyKind(layer.type, property), label: `${comp.id}/${layer.id}` };
}

function ensureTrack(target: TrackTarget, property: string): Track {
  let track = target.tracks[property];
  if (!track) {
    track = { keyframes: [], loop: 'none', modifiers: [] };
    target.tracks[property] = track;
  }
  return track;
}

function sortTrack(track: Track): void {
  track.keyframes.sort((a, b) => a.time - b.time);
}

const TIME_EPS = 1e-6;

export interface KeyframeInput {
  time: number;
  value: AnimValue;
  easing?: Easing;
  id?: string;
}

function parseKeyframe(input: KeyframeInput, kind: ValueKind, property: string): Keyframe {
  const parsed = KeyframeSchema.safeParse(input);
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid keyframe: ${zodMessage(parsed.error)}`);
  checkValue(kind, parsed.data.value, property);
  return parsed.data;
}

function keyframeIds(track: Track): Set<string> {
  return new Set(track.keyframes.map((k) => k.id).filter((x): x is string => !!x));
}

/** Add a keyframe; an existing keyframe at the same time is replaced. */
export function addKeyframe(project: Project, compositionId: string | undefined, layerId: string | undefined, property: string, input: KeyframeInput): Keyframe {
  const target = trackTarget(project, compositionId, layerId, property);
  const track = ensureTrack(target, property);
  const kf = parseKeyframe(input, target.kind, property);
  kf.id = kf.id ?? uniqueId(`k${Math.round(kf.time * 1000)}`, keyframeIds(track));
  const existing = track.keyframes.findIndex((k) => Math.abs(k.time - kf.time) < TIME_EPS);
  if (existing >= 0) track.keyframes[existing] = kf;
  else track.keyframes.push(kf);
  sortTrack(track);
  return kf;
}

function locateKeyframe(track: Track | undefined, selector: { keyframeId?: string; time?: number }, label: string): Keyframe {
  const kf = track?.keyframes.find((k) => (selector.keyframeId ? k.id === selector.keyframeId : selector.time !== undefined && Math.abs(k.time - selector.time) < TIME_EPS));
  if (!kf) {
    const avail = (track?.keyframes ?? []).map((k) => `${k.id ?? '?'}@${k.time}s`);
    throw new MgmError('NOT_FOUND', `Keyframe ${selector.keyframeId ?? `at ${selector.time}s`} not found on ${label}`, {
      hint: avail.length ? `Existing keyframes: ${avail.join(', ')}` : 'This property has no keyframes yet; use add_keyframe.',
    });
  }
  return kf;
}

export function updateKeyframe(
  project: Project,
  compositionId: string | undefined,
  layerId: string | undefined,
  property: string,
  selector: { keyframeId?: string; time?: number },
  patch: { time?: number; value?: AnimValue; easing?: Easing },
): Keyframe {
  const target = trackTarget(project, compositionId, layerId, property);
  const track = target.tracks[property];
  const kf = locateKeyframe(track, selector, `${target.label}.${property}`);
  const next = parseKeyframe({ ...kf, ...patch } as KeyframeInput, target.kind, property);
  Object.assign(kf, next);
  sortTrack(track!);
  return kf;
}

export function removeKeyframe(project: Project, compositionId: string | undefined, layerId: string | undefined, property: string, selector: { keyframeId?: string; time?: number }): Keyframe {
  const target = trackTarget(project, compositionId, layerId, property);
  const track = target.tracks[property];
  const kf = locateKeyframe(track, selector, `${target.label}.${property}`);
  track!.keyframes = track!.keyframes.filter((k) => k !== kf);
  if (track!.keyframes.length === 0 && track!.modifiers.length === 0) delete target.tracks[property];
  return kf;
}

export function setEasing(
  project: Project,
  compositionId: string | undefined,
  layerId: string | undefined,
  property: string,
  easing: Easing,
  selector: { keyframeId?: string; time?: number } | 'all',
): number {
  const parsed = EasingSchema.safeParse(easing);
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid easing: ${zodMessage(parsed.error)}`);
  const target = trackTarget(project, compositionId, layerId, property);
  const track = target.tracks[property];
  if (!track || track.keyframes.length === 0) throw new MgmError('NOT_FOUND', `${target.label}.${property} has no keyframes`);
  const kfs = selector === 'all' ? track.keyframes.slice(0, -1) : [locateKeyframe(track, selector, `${target.label}.${property}`)];
  for (const k of kfs) k.easing = parsed.data;
  return kfs.length;
}

/** Replace (or merge into) a property's keyframes in one call. */
export function animateProperty(
  project: Project,
  compositionId: string | undefined,
  layerId: string | undefined,
  property: string,
  keyframes: KeyframeInput[],
  options: { mode?: 'replace' | 'merge'; loop?: Track['loop']; modifiers?: Modifier[] } = {},
): Track {
  const target = trackTarget(project, compositionId, layerId, property);
  if (options.mode !== 'merge') delete target.tracks[property];
  const track = ensureTrack(target, property);
  for (const k of keyframes) {
    const kf = parseKeyframe(k, target.kind, property);
    kf.id = kf.id ?? uniqueId(`k${Math.round(kf.time * 1000)}`, keyframeIds(track));
    const existing = track.keyframes.findIndex((x) => Math.abs(x.time - kf.time) < TIME_EPS);
    if (existing >= 0) track.keyframes[existing] = kf;
    else track.keyframes.push(kf);
  }
  if (options.loop) track.loop = options.loop;
  if (options.modifiers) {
    track.modifiers = options.modifiers.map((m) => {
      const p = ModifierSchema.safeParse(m);
      if (!p.success) throw new MgmError('INVALID_INPUT', `Invalid modifier: ${zodMessage(p.error)}`);
      return p.data;
    });
    if (target.kind !== 'number' && target.kind !== 'vec2' && track.modifiers.length) {
      throw new MgmError('INVALID_INPUT', `Modifiers only apply to number and vec2 properties; "${property}" is ${target.kind}`);
    }
  }
  sortTrack(track);
  if (track.keyframes.length === 0 && track.modifiers.length === 0) {
    throw new MgmError('INVALID_INPUT', 'Provide at least one keyframe or modifier');
  }
  return track;
}

export function createMotionPath(
  project: Project,
  compositionId: string | undefined,
  layerId: string,
  options: { d: string; autoOrient?: boolean; start: number; end: number; easing?: Easing },
): Layer {
  if (!/^[\s,]*[Mm]/.test(options.d)) throw new MgmError('INVALID_INPUT', 'Motion path "d" must be SVG path data starting with M');
  if (options.end <= options.start) throw new MgmError('INVALID_INPUT', 'Motion path end time must be after start time');
  const comp = getComposition(project, compositionId);
  const { layer } = getLayer(comp, layerId);
  layer.motionPath = { d: options.d, progress: 0, autoOrient: options.autoOrient ?? false };
  animateProperty(project, comp.id, layerId, 'motionPath.progress', [
    { time: options.start, value: 0, easing: options.easing ?? 'easeInOutCubic' },
    { time: options.end, value: 1 },
  ]);
  return layer;
}

export function addMarker(project: Project, compositionId: string | undefined, marker: { time: number; label?: string; kind?: Marker['kind']; id?: string }): Marker {
  const comp = getComposition(project, compositionId);
  const taken = new Set(comp.markers.map((m) => m.id));
  const parsed = MarkerSchema.safeParse({ ...marker, id: marker.id ?? uniqueId(marker.label || `m${Math.round(marker.time * 1000)}`, taken) });
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid marker: ${zodMessage(parsed.error)}`);
  comp.markers.push(parsed.data);
  comp.markers.sort((a, b) => a.time - b.time);
  return parsed.data;
}

/** Create a slot, or replace the one with the same id. Checking the targets (checkSlots) is up to the caller. */
export function setSlot(project: Project, compositionId: string | undefined, slot: { id: string; label?: string; targets: Array<{ layerId: string; property: string }> }): { slot: Slot; replaced: boolean } {
  const comp = getComposition(project, compositionId);
  const parsed = SlotSchema.safeParse(slot);
  if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid slot: ${zodMessage(parsed.error)}`);
  const at = comp.slots.findIndex((s) => s.id === parsed.data.id);
  if (at >= 0) comp.slots[at] = parsed.data;
  else comp.slots.push(parsed.data);
  return { slot: parsed.data, replaced: at >= 0 };
}

export function removeSlot(project: Project, compositionId: string | undefined, slotId: string): Slot {
  const comp = getComposition(project, compositionId);
  const at = comp.slots.findIndex((s) => s.id === slotId);
  if (at < 0) throw notFound('Slot', slotId, comp.slots.map((s) => s.id));
  return comp.slots.splice(at, 1)[0]!;
}
