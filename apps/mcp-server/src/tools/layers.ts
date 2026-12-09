import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  addKeyframe,
  addLayer,
  addMarker,
  animateProperty,
  createMotionPath,
  getComposition,
  getLayer,
  groupLayers,
  MgmError,
  removeKeyframe,
  removeLayer,
  reorderLayer,
  setEasing,
  setLayerParent,
  updateKeyframe,
  updateLayer,
  type LayerInput,
} from '@motion-graphics-mcp/core';
import { shapeToPath } from '@motion-graphics-mcp/animation-engine';
import { detectBeats } from '@motion-graphics-mcp/asset-manager';
import { animateCharacter, applyPreset, CHARACTER_ACTIONS, createCharacter, getPreset, MORPH_SHAPES, type CharacterAction } from '@motion-graphics-mcp/presets';
import {
  AnimValueSchema,
  AudioClipSchema,
  EasingSchema,
  LAYER_TYPES,
  ModifierSchema,
  ParticleEmitterSchema,
  TextAnimatorSchema,
  type Easing,
  type ParticleEmitter,
  type Project,
} from '@motion-graphics-mcp/scene-schema';
import path from 'node:path';
import { z } from 'zod';
import type { Session } from '../session.js';
import { compositionArg, confirmArg, defineTool, projectArg, REMOVES, WRITES, type ToolSpec } from '../toolkit.js';
import type { Toolset } from '../toolsets.js';

const layerIdOrCamera = z.string().optional().describe('Layer id. Omit for camera.* properties.');
const property = z.string().describe('Property path, e.g. transform.position, opacity, fill, shape.d, stroke.trimEnd, camera.zoom. See list_capabilities for all.');
const keyframeSelector = { keyframeId: z.string().optional(), time: z.number().min(0).optional().describe('Select the keyframe at this time if keyframeId is not given') };
const keyframeInput = z.object({ time: z.number().min(0), value: AnimValueSchema, easing: EasingSchema.optional().describe('Easing of the segment that STARTS at this keyframe'), id: z.string().optional() });

function selector(a: { keyframeId?: string | undefined; time?: number | undefined }): { keyframeId?: string; time?: number } {
  if (a.keyframeId) return { keyframeId: a.keyframeId };
  if (a.time !== undefined) return { time: a.time };
  throw new MgmError('INVALID_INPUT', 'Pass keyframeId or time to select a keyframe');
}

/** Emitter starting points. Every value can be overridden through "emitter". */
const PARTICLE_PRESETS: Record<string, Partial<ParticleEmitter>> = {
  confetti: { burst: 160, speed: [500, 1100], angle: [200, 340], gravity: [0, 900], drag: 0.8, size: [8, 16], sizeEnd: 1, spin: [-540, 540], lifetime: [1.6, 2.6], colors: ['#f43f5e', '#fbbf24', '#22d3ee', '#a78bfa', '#34d399'], shape: 'square', fadeOut: true },
  sparks: { burst: 90, speed: [400, 1000], angle: [0, 360], gravity: [0, 500], drag: 1.6, size: [3, 6], sizeEnd: 0, lifetime: [0.4, 0.9], colors: ['#fde68a', '#f59e0b', '#ffffff'], shape: 'line' },
  snow: { burst: 0, rate: 40, area: { kind: 'line', length: 2000 }, speed: [20, 60], angle: [80, 100], gravity: [0, 30], drag: 0.2, size: [3, 8], sizeEnd: 1, lifetime: [5, 8], colors: ['#ffffff'], shape: 'circle' },
  dust: { burst: 0, rate: 25, area: { kind: 'circle', radius: 600 }, speed: [5, 30], angle: [0, 360], gravity: [0, -10], drag: 0.1, size: [2, 5], sizeEnd: 0.5, lifetime: [3, 6], colors: ['#ffffff'], shape: 'circle' },
  bubbles: { burst: 0, rate: 12, area: { kind: 'line', length: 800 }, speed: [60, 140], angle: [260, 280], gravity: [0, -40], drag: 0.1, size: [8, 22], sizeEnd: 1.2, lifetime: [2.5, 4], colors: ['#7dd3fc'], shape: 'circle' },
  fireworks: { burst: 220, speed: [200, 700], angle: [0, 360], gravity: [0, 300], drag: 1.2, size: [3, 6], sizeEnd: 0, lifetime: [0.9, 1.6], colors: ['#f472b6', '#fbbf24', '#60a5fa'], shape: 'star' },
};

export function registerLayerTools(server: McpServer, session: Session): void {
  const T = <S extends z.ZodRawShape>(cat: Toolset, spec: ToolSpec<S>) => defineTool(server, session, cat, spec);

  // --- layers ---------------------------------------------------------------

  T('layer', {
    name: 'add_layer',
    title: 'Add layer',
    description: [
      'Add a layer to a composition (or inside a group). Layers are ordered back-to-front. Coordinates are composition pixels from the top-left; geometry is centred on the layer and placed with transform.position. A top-level layer without transform.position is placed at the frame centre; children of groups default to [0,0] (the group origin).',
      'Types and key fields:',
      '- shape: shape {kind: rect{width,height,cornerRadius}|ellipse{width,height}|polygon{sides,radius}|star{points,innerRadius,outerRadius}|path{d}}, fill (colour/gradient/null), stroke {paint,width,trimStart,trimEnd,lineCap,lineJoin,dash}',
      '- text: text {content,fontFamily(Poppins built in or an imported font),fontWeight,fontSize,lineHeight,letterSpacing,align,maxWidth}, fill, stroke, animators',
      '- image: assetId (SVG/PNG/JPG/WebP), width, height, fit, spriteSheet',
      '- video: assetId, width, height, sourceStart, playbackRate, loop',
      '- composition: compositionId (nested comp), timeOffset, timeScale',
      '- particles: emitter (see create_particle_system)',
      '- group: clip, children',
      'Common: name, transform {position,anchor,scale,rotation}, opacity, inPoint, outPoint, blendMode, effects {blur,dropShadow,glow}, mask {layerId,mode:alpha|luma|clip,invert}, parentId, motionBlur, tags.',
    ].join('\n'),
    input: {
      project: projectArg,
      compositionId: compositionArg,
      type: z.enum(LAYER_TYPES),
      layer: z.record(z.string(), z.unknown()).default(() => ({})).describe('Layer fields for the chosen type (validated against the SceneSpec schema)'),
      groupId: z.string().optional().describe('Insert inside this group layer'),
      index: z.number().int().min(0).optional().describe('Position in the stack (0 = back). Default: front'),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `add ${a.type} layer`, (p) => {
        const input = a.groupId ? ({ ...a.layer, type: a.type } as LayerInput) : centredByDefault(p, a.compositionId, { ...a.layer, type: a.type } as LayerInput);
        return addLayer(p, a.compositionId, input, { ...(a.groupId ? { groupId: a.groupId } : {}), ...(a.index !== undefined ? { index: a.index } : {}) });
      });
      return { data: result, summary: `Added ${a.type} layer "${result.id}"`, projectDir: dir };
    },
  });

  T('layer', {
    name: 'update_layer',
    title: 'Update layer',
    description: 'Deep-merge a patch into a layer (e.g. {"transform":{"position":[0,100]}}, {"fill":"#ff0055"}, {"text":{"content":"Hi"}}). Arrays are replaced. id, type and children cannot change. Animated properties are driven by tracks; use animate_property to change those.',
    input: { project: projectArg, compositionId: compositionArg, layerId: z.string(), patch: z.record(z.string(), z.unknown()) },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `update layer ${a.layerId}`, (p) => updateLayer(p, a.compositionId, a.layerId, a.patch));
      const animated = Object.keys(result.tracks).filter((k) => JSON.stringify(a.patch).includes(k.split('.').pop()!));
      return { data: result, ...(animated.length ? { warnings: [`These properties are keyframed, so the static value is overridden by the track: ${animated.join(', ')}`] } : {}), projectDir: dir };
    },
  });

  T('layer', {
    name: 'remove_layer',
    title: 'Remove layer',
    description: 'Remove a layer (and its children if a group). Destructive: requires confirm: true. References from parentId/mask are detached and reported. Undo with restore_project_revision.',
    input: { project: projectArg, compositionId: compositionArg, layerId: z.string(), confirm: confirmArg },
    annotations: REMOVES,
    handler: async (a, s) => {
      if (a.confirm !== true) throw new MgmError('CONFIRMATION_REQUIRED', `Removing layer "${a.layerId}" requires confirm: true`, { hint: 'Call again with confirm: true. It can be undone with restore_project_revision.' });
      const { result, project, dir } = await s.mutate(a.project, `remove layer ${a.layerId}`, (p) => removeLayer(p, a.compositionId, a.layerId));
      return { data: { removed: result.removed.id, detached: result.detached, undoRevision: project.revision - 1 }, projectDir: dir };
    },
  });

  T('layer', {
    name: 'group_layers',
    title: 'Group layers',
    description: 'Move sibling layers into a new group layer (keeps their stacking order). Transform the group to move them together.',
    input: { project: projectArg, compositionId: compositionArg, layerIds: z.array(z.string()).min(1), name: z.string().default('Group') },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `group ${a.layerIds.join(',')}`, (p) => groupLayers(p, a.compositionId, a.layerIds, a.name));
      return { data: { groupId: result.id, children: result.children.map((c) => c.id) }, projectDir: dir };
    },
  });

  T('layer', {
    name: 'set_layer_parent',
    title: 'Set layer parent',
    description: 'Parent a layer to a sibling (transform-only parenting, like After Effects pick-whip). Pass parentId null to unparent. Cycles are rejected.',
    input: { project: projectArg, compositionId: compositionArg, layerId: z.string(), parentId: z.string().nullable() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `parent ${a.layerId} → ${a.parentId}`, (p) => setLayerParent(p, a.compositionId, a.layerId, a.parentId));
      return { data: { layerId: result.id, parentId: result.parentId }, projectDir: dir };
    },
  });

  T('layer', {
    name: 'reorder_layers',
    title: 'Reorder layer',
    description: 'Move a layer within its stack: front, back, forward, backward, or an explicit index (0 = back).',
    input: { project: projectArg, compositionId: compositionArg, layerId: z.string(), to: z.union([z.enum(['front', 'back', 'forward', 'backward']), z.number().int().min(0)]) },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, project, dir } = await s.mutate(a.project, `reorder ${a.layerId}`, (p) => reorderLayer(p, a.compositionId, a.layerId, a.to));
      const comp = getComposition(project, a.compositionId);
      return { data: { layerId: a.layerId, index: result, stack: getLayer(comp, a.layerId).container.map((l) => l.id) }, projectDir: dir };
    },
  });

  // --- keyframes & animation ----------------------------------------------

  T('animation', {
    name: 'add_keyframe',
    title: 'Add keyframe',
    description: 'Add (or replace at the same time) one keyframe on a layer or camera property. Value type depends on the property: number, [x,y], colour string, or SVG path string.',
    input: { project: projectArg, compositionId: compositionArg, layerId: layerIdOrCamera, property, time: z.number().min(0), value: AnimValueSchema, easing: EasingSchema.optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `keyframe ${a.layerId ?? 'camera'}.${a.property}@${a.time}`, (p) =>
        addKeyframe(p, a.compositionId, a.layerId, a.property, { time: a.time, value: a.value, ...(a.easing ? { easing: a.easing } : {}) }),
      );
      return { data: result, projectDir: dir };
    },
  });

  T('animation', {
    name: 'update_keyframe',
    title: 'Update keyframe',
    description: 'Change the time, value or easing of an existing keyframe (selected by keyframeId or time).',
    input: { project: projectArg, compositionId: compositionArg, layerId: layerIdOrCamera, property, ...keyframeSelector, newTime: z.number().min(0).optional(), value: AnimValueSchema.optional(), easing: EasingSchema.optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const patch = { ...(a.newTime !== undefined ? { time: a.newTime } : {}), ...(a.value !== undefined ? { value: a.value } : {}), ...(a.easing ? { easing: a.easing } : {}) };
      const { result, dir } = await s.mutate(a.project, `update keyframe ${a.property}`, (p) => updateKeyframe(p, a.compositionId, a.layerId, a.property, selector(a), patch));
      return { data: result, projectDir: dir };
    },
  });

  T('animation', {
    name: 'remove_keyframe',
    title: 'Remove keyframe',
    description: 'Remove a keyframe (selected by keyframeId or time). The previous state remains in history.',
    input: { project: projectArg, compositionId: compositionArg, layerId: layerIdOrCamera, property, ...keyframeSelector },
    annotations: REMOVES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `remove keyframe ${a.property}`, (p) => removeKeyframe(p, a.compositionId, a.layerId, a.property, selector(a)));
      return { data: { removed: result }, projectDir: dir };
    },
  });

  T('animation', {
    name: 'set_easing',
    title: 'Set easing',
    description:
      'Set the easing of one keyframe (by id/time) or all segments of a property (all: true). Easing: a named curve (linear, easeInOutCubic, easeOutBack, easeOutElastic, easeOutBounce, hold, …), {type:"cubicBezier",points:[x1,y1,x2,y2]}, {type:"spring",stiffness,damping,mass,velocity} or {type:"steps",count,position}.',
    input: { project: projectArg, compositionId: compositionArg, layerId: layerIdOrCamera, property, easing: EasingSchema, all: z.boolean().optional(), ...keyframeSelector },
    annotations: WRITES,
    handler: async (a, s) => {
      const sel = a.all ? ('all' as const) : selector(a);
      const { result, dir } = await s.mutate(a.project, `easing ${a.property}`, (p) => setEasing(p, a.compositionId, a.layerId, a.property, a.easing as Easing, sel));
      return { data: { updated: result }, projectDir: dir };
    },
  });

  T('animation', {
    name: 'animate_property',
    title: 'Animate property',
    description:
      'Set a whole keyframe track in one call (mode replace by default, or merge). Supports loop (none|cycle|pingpong) and procedural modifiers: {type:"wiggle",frequency,amplitude,seed,octaves,start,end} or {type:"oscillate",frequency,amplitude,phase,start,end}.',
    input: {
      project: projectArg,
      compositionId: compositionArg,
      layerId: layerIdOrCamera,
      property,
      keyframes: z.array(keyframeInput).default(() => []),
      mode: z.enum(['replace', 'merge']).default('replace'),
      loop: z.enum(['none', 'cycle', 'pingpong']).optional(),
      modifiers: z.array(ModifierSchema).optional(),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `animate ${a.layerId ?? 'camera'}.${a.property}`, (p) =>
        animateProperty(p, a.compositionId, a.layerId, a.property, a.keyframes, { mode: a.mode, ...(a.loop ? { loop: a.loop } : {}), ...(a.modifiers ? { modifiers: a.modifiers } : {}) }),
      );
      return { data: result, projectDir: dir };
    },
  });

  T('animation', {
    name: 'create_motion_path',
    title: 'Create motion path',
    description: 'Move a layer along an SVG path (in parent coordinates) between start and end times, optionally auto-orienting it to the path tangent.',
    input: { project: projectArg, compositionId: compositionArg, layerId: z.string(), d: z.string().describe('SVG path data, e.g. "M-400 0 C-200 -300 200 300 400 0"'), start: z.number().min(0), end: z.number().positive(), autoOrient: z.boolean().optional(), easing: EasingSchema.optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `motion path ${a.layerId}`, (p) =>
        createMotionPath(p, a.compositionId, a.layerId, { d: a.d, start: a.start, end: a.end, ...(a.autoOrient !== undefined ? { autoOrient: a.autoOrient } : {}), ...(a.easing ? { easing: a.easing } : {}) }),
      );
      return { data: { layerId: result.id, motionPath: result.motionPath }, projectDir: dir };
    },
  });

  T('animation', {
    name: 'morph_shape',
    title: 'Morph shape',
    description: `Morph a shape layer through a sequence of paths. Each step is a time plus an SVG path (centred on 0,0) or a built-in shape name (${Object.keys(MORPH_SHAPES).join(', ')}). Rect/ellipse/polygon/star layers are converted to paths first. Paths with different point counts are resampled and aligned automatically; pass match "direct" to move vertex N to vertex N instead (Lottie / After Effects behaviour, for paths with the same structure).`,
    input: {
      project: projectArg,
      compositionId: compositionArg,
      layerId: z.string(),
      steps: z.array(z.object({ time: z.number().min(0), shape: z.string().describe('SVG path data or built-in shape name'), scale: z.number().positive().optional().describe('Scale applied to built-in shapes (they are ~200px)') })).min(2),
      easing: EasingSchema.optional(),
      loop: z.enum(['none', 'cycle', 'pingpong']).optional(),
      match: z.enum(['auto', 'direct']).optional().describe('Vertex matching between steps: "auto" (default) aligns for the smallest movement; "direct" keeps vertex order'),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const warnings: string[] = [];
      const { result, dir } = await s.mutate(a.project, `morph ${a.layerId}`, (p) => {
        const comp = getComposition(p, a.compositionId);
        const { layer } = getLayer(comp, a.layerId);
        if (layer.type !== 'shape') throw new MgmError('INVALID_INPUT', `Layer "${a.layerId}" is a ${layer.type} layer; morph_shape needs a shape layer`);
        if (layer.shape.kind !== 'path') {
          warnings.push(`Converted ${layer.shape.kind} geometry to an editable path`);
          layer.shape = { kind: 'path', d: shapeToPath(layer.shape), morph: 'auto' };
          for (const k of Object.keys(layer.tracks)) if (k.startsWith('shape.') && k !== 'shape.d') {
            warnings.push(`Removed track ${k} (not applicable to path geometry)`);
            delete layer.tracks[k];
          }
        }
        if (a.match && layer.shape.kind === 'path') layer.shape.morph = a.match;
        const keyframes = a.steps.map((st, i) => {
          let d = MORPH_SHAPES[st.shape] ?? st.shape;
          if (MORPH_SHAPES[st.shape] && st.scale && st.scale !== 1) d = scalePath(d, st.scale);
          if (!/^[\s,]*[Mm]/.test(d)) throw new MgmError('INVALID_INPUT', `Step ${i}: "${st.shape.slice(0, 40)}" is neither SVG path data nor a built-in shape`, { hint: `Built-in shapes: ${Object.keys(MORPH_SHAPES).join(', ')}` });
          return { time: st.time, value: d, ...(a.easing ? { easing: a.easing } : {}) };
        });
        return animateProperty(p, comp.id, a.layerId, 'shape.d', keyframes, { mode: 'replace', ...(a.loop ? { loop: a.loop } : {}) });
      });
      return { data: { layerId: a.layerId, keyframes: result.keyframes.map((k) => ({ id: k.id, time: k.time })) }, warnings, projectDir: dir };
    },
  });

  T('animation', {
    name: 'apply_animation_preset',
    title: 'Apply animation preset',
    description: 'Apply a preset by id. Layer presets (fade-in, pop-in, bounce-in, draw-on, text-rise, typewriter, float-loop, …) animate an existing layer: pass layerId. Template presets (logo-reveal, kinetic-typography, ui-bottom-nav-notch, character-emerge-from-phone, shape-morph-loop, …) build editable layers. Use list_presets for ids and parameter schemas.',
    input: { project: projectArg, compositionId: compositionArg, presetId: z.string(), layerId: z.string().optional(), params: z.record(z.string(), z.unknown()).default(() => ({})) },
    annotations: WRITES,
    handler: async (a, s) => {
      const preset = getPreset(a.presetId);
      const { result, dir } = await s.mutate(a.project, `preset ${a.presetId}`, (p) => applyPreset({ project: p, compositionId: getComposition(p, a.compositionId).id }, a.presetId, a.params, a.layerId));
      return { data: { preset: preset.id, kind: preset.kind, ...result }, warnings: result.notes, summary: `Applied ${preset.name}`, projectDir: dir };
    },
  });

  T('animation', {
    name: 'create_particle_system',
    title: 'Create particle system',
    description: `Add a deterministic (seeded, analytic) particle emitter layer. Start from a preset (${Object.keys(PARTICLE_PRESETS).join(', ')}) and override any emitter field: burst, rate, emitDuration, area, lifetime, speed, angle (0=right, 90=down), gravity, drag, size, sizeEnd, spin, colors, shape (circle|square|triangle|star|line), fadeOut, seed.`,
    input: {
      project: projectArg,
      compositionId: compositionArg,
      preset: z.enum(Object.keys(PARTICLE_PRESETS) as [string, ...string[]]).optional(),
      emitter: z.record(z.string(), z.unknown()).default(() => ({})),
      name: z.string().optional(),
      position: z.tuple([z.number(), z.number()]).optional().describe('Emitter origin in composition pixels (default: frame centre)'),
      inPoint: z.number().min(0).default(0),
      outPoint: z.number().positive().optional(),
      index: z.number().int().min(0).optional(),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const merged = { ...(a.preset ? PARTICLE_PRESETS[a.preset] : {}), ...a.emitter };
      const parsed = ParticleEmitterSchema.safeParse(merged);
      if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid emitter: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      const warnings: string[] = [];
      if (parsed.data.rate === 0 && parsed.data.burst === 0) warnings.push('Emitter has burst 0 and rate 0, so it emits nothing');
      const { result, dir } = await s.mutate(a.project, `particles ${a.preset ?? 'custom'}`, (p) =>
        addLayer(
          p,
          a.compositionId,
          centredByDefault(p, a.compositionId, { type: 'particles', name: a.name ?? `${a.preset ?? 'particles'}`, emitter: parsed.data, ...(a.position ? { transform: { position: a.position } } : {}), inPoint: a.inPoint, ...(a.outPoint ? { outPoint: a.outPoint } : {}) } as LayerInput),
          a.index !== undefined ? { index: a.index } : {},
        ),
      );
      return { data: result, warnings, projectDir: dir };
    },
  });

  T('animation', {
    name: 'animate_character',
    title: 'Animate character',
    description: `Create a rigged vector character (action "create") or apply an action to an existing one (groupId): ${Object.keys(CHARACTER_ACTIONS).join(', ')}. Actions write ordinary keyframes onto rig parts, so the result stays editable.`,
    input: {
      project: projectArg,
      compositionId: compositionArg,
      action: z.enum(['create', ...Object.keys(CHARACTER_ACTIONS)] as [string, ...string[]]),
      groupId: z.string().optional().describe('Character group id (required for actions other than create)'),
      params: z
        .record(z.string(), z.unknown())
        .default(() => ({}))
        .describe('create: {name, position (feet; default lower middle of frame), scale, bodyColor, bodyColor2, accentColor, inPoint}. blink: {times[], duration}. wave: {start, cycles, arm, period}. idle: {start, period, amount}. jump: {start, height, duration}. look: {start, direction, duration, hold}. emerge: {start, from, to, duration}. happy: {start, duration}.'),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `character ${a.action}`, (p) => {
        const ctx = { project: p, compositionId: getComposition(p, a.compositionId).id };
        if (a.action === 'create') {
          // The rig's origin is at the feet: default to standing at the lower middle of the frame.
          const comp = getComposition(p, a.compositionId);
          const params = { position: [comp.width / 2, comp.height * 0.8], ...a.params };
          return createCharacter(ctx, params as never);
        }
        if (!a.groupId) throw new MgmError('INVALID_INPUT', `Action "${a.action}" needs groupId`, { hint: 'Create the character first with action "create".' });
        return animateCharacter(ctx, a.groupId, a.action as CharacterAction, a.params);
      });
      return { data: result, projectDir: dir };
    },
  });

  T('animation', {
    name: 'animate_text',
    title: 'Animate text',
    description:
      'Per-character, per-word or per-line text animation. Adds a text animator to an existing text layer (layerId) or creates a new text layer (content). Animator: unit (char|word|line), direction (in|out), start, duration (per unit), stagger, order (forward|reverse|center|edges|random), easing, from {opacity, offset:[x,y], scale, rotation}.',
    input: {
      project: projectArg,
      compositionId: compositionArg,
      layerId: z.string().optional(),
      content: z.string().optional().describe('Create a new text layer with this content'),
      style: z.record(z.string(), z.unknown()).optional().describe('Text style for a new layer: fontSize, fontWeight, fontFamily, letterSpacing, align, maxWidth, lineHeight'),
      fill: z.string().optional(),
      position: z.tuple([z.number(), z.number()]).optional().describe('Composition pixels (default: frame centre)'),
      animator: TextAnimatorSchema.partial().default(() => ({})),
      replace: z.boolean().default(false).describe('Replace existing animators instead of appending'),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const animator = TextAnimatorSchema.parse(a.animator);
      const { result, dir } = await s.mutate(a.project, `animate text`, (p) => {
        if (a.layerId) {
          const { layer } = getLayer(getComposition(p, a.compositionId), a.layerId);
          if (layer.type !== 'text') throw new MgmError('INVALID_INPUT', `Layer "${a.layerId}" is a ${layer.type} layer, not text`);
          layer.animators = a.replace ? [animator] : [...layer.animators, animator];
          return layer;
        }
        if (!a.content) throw new MgmError('INVALID_INPUT', 'Pass layerId (existing text layer) or content (new text layer)');
        return addLayer(p, a.compositionId, centredByDefault(p, a.compositionId, {
          type: 'text',
          name: a.content.slice(0, 32),
          text: { content: a.content, ...(a.style ?? {}) },
          ...(a.fill ? { fill: a.fill } : {}),
          ...(a.position ? { transform: { position: a.position } } : {}),
          animators: [animator],
        } as LayerInput));
      });
      return { data: result, projectDir: dir };
    },
  });

  T('animation', {
    name: 'synchronize_audio',
    title: 'Synchronize audio',
    description:
      'Place an imported audio asset on a composition, detect beats/onsets locally (FFmpeg decode + spectral-flux onset detection, no network), add beat markers, and optionally snap animation: "pulse" adds a scale pulse on each beat to the given layers, "align-keyframes" shifts each listed layer\'s first keyframes so motion starts on the nearest beat.',
    input: {
      project: projectArg,
      compositionId: compositionArg,
      assetId: z.string().describe('Audio asset id (import it with import_asset first)'),
      start: z.number().min(0).default(0).describe('Composition time where the audio starts'),
      volume: z.number().min(0).max(4).default(1),
      fadeIn: z.number().nonnegative().default(0),
      fadeOut: z.number().nonnegative().default(0),
      sensitivity: z.number().min(0.2).max(5).default(1).describe('Higher finds more onsets'),
      minGap: z.number().min(0.03).max(2).default(0.12).describe('Minimum seconds between onsets'),
      addMarkers: z.boolean().default(true),
      maxMarkers: z.number().int().min(1).max(500).default(64),
      layerIds: z.array(z.string()).default(() => []),
      mode: z.enum(['none', 'pulse', 'align-keyframes']).default('none'),
      pulseScale: z.number().min(1).max(2).default(1.08),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const asset = project.assets.find((x) => x.id === a.assetId);
      if (!asset) throw new MgmError('NOT_FOUND', `Asset "${a.assetId}" not found`, { hint: 'Import the audio file with import_asset first.' });
      if (asset.kind !== 'audio') throw new MgmError('INVALID_INPUT', `Asset "${a.assetId}" is ${asset.kind}, not audio`);
      const beats = await detectBeats(path.join(dir, asset.path), { sensitivity: a.sensitivity, minGap: a.minGap });
      const warnings: string[] = [];
      if (beats.onsets.length === 0) warnings.push('No onsets detected; try a higher sensitivity or check that the audio is percussive');
      const { result } = await s.mutate(a.project, `sync audio ${a.assetId}`, (p) => {
        const comp = getComposition(p, a.compositionId);
        const clipId = `${a.assetId}-clip-${comp.audio.length + 1}`;
        comp.audio.push(AudioClipSchema.parse({ id: clipId, assetId: a.assetId, start: a.start, volume: a.volume, fadeIn: a.fadeIn, fadeOut: a.fadeOut }));
        const times = beats.onsets.map((t) => t + a.start).filter((t) => t < comp.duration);
        if (beats.onsets.length && times.length < beats.onsets.length) warnings.push(`${beats.onsets.length - times.length} onsets fall after the composition end (${comp.duration}s)`);
        let markers = 0;
        if (a.addMarkers) for (const t of times.slice(0, a.maxMarkers)) addMarker(p, comp.id, { time: Math.round(t * 1000) / 1000, label: `beat ${++markers}`, kind: 'beat' });
        const modified: string[] = [];
        for (const id of a.layerIds) {
          const { layer } = getLayer(comp, id);
          if (a.mode === 'pulse') {
            const base = layer.transform.scale;
            const keys = times.flatMap((t) => [
              { time: Math.max(0, t - 0.001), value: base, easing: 'easeOutQuad' as Easing },
              { time: t + 0.06, value: [base[0] * a.pulseScale, base[1] * a.pulseScale] as [number, number], easing: 'easeOutCubic' as Easing },
              { time: t + 0.24, value: base },
            ]);
            if (keys.length) {
              if (layer.tracks['transform.scale']) warnings.push(`${id}: existing scale keyframes were replaced by the beat pulse`);
              animateProperty(p, comp.id, id, 'transform.scale', dedupeKeys(keys), { mode: 'replace' });
              modified.push(id);
            }
          } else if (a.mode === 'align-keyframes') {
            const allKeys = Object.values(layer.tracks).flatMap((t) => t.keyframes.map((k) => k.time));
            if (!allKeys.length || !times.length) continue;
            const first = Math.min(...allKeys);
            const nearest = times.reduce((b, t) => (Math.abs(t - first) < Math.abs(b - first) ? t : b), times[0]!);
            const shift = nearest - first;
            for (const t of Object.values(layer.tracks)) for (const k of t.keyframes) k.time = Math.max(0, k.time + shift);
            modified.push(id);
          }
        }
        return { clipId, markers, modified };
      });
      return {
        data: { ...result, bpm: beats.bpm, onsets: beats.onsets.length, firstOnsets: beats.onsets.slice(0, 16).map((t) => Math.round(t * 1000) / 1000), audioDuration: beats.duration },
        warnings,
        summary: `Detected ${beats.onsets.length} onsets${beats.bpm ? ` (~${beats.bpm} BPM)` : ''}`,
        projectDir: dir,
      };
    },
  });
}

/** Place a top-level layer at the composition centre unless the caller gave a position. */
function centredByDefault(project: Project, compositionId: string | undefined, input: LayerInput): LayerInput {
  const transform = (input.transform ?? {}) as Record<string, unknown>;
  if (transform.position !== undefined || input.motionPath !== undefined) return input;
  const comp = getComposition(project, compositionId);
  return { ...input, transform: { ...transform, position: [comp.width / 2, comp.height / 2] } };
}

function dedupeKeys<K extends { time: number }>(keys: K[]): K[] {
  const out: K[] = [];
  for (const k of keys.sort((x, y) => x.time - y.time)) if (!out.length || k.time - out[out.length - 1]!.time > 1e-3) out.push(k);
  return out;
}

/** Uniformly scale absolute path coordinates (built-in morph shapes use absolute commands only). */
function scalePath(d: string, k: number): string {
  return d.replace(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi, (n) => String(Math.round(Number(n) * k * 100) / 100));
}
