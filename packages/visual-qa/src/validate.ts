import { compositionDependsOn, propertyKind } from '@motion-graphics-mcp/core';
import { allLayers, findLayer, getPropertyDescriptor, parseProject, SLOT_PROPERTIES, walkLayers, type Composition, type Layer, type Paint, type Project, type SlotProperty } from '@motion-graphics-mcp/scene-schema';
import { checkTrackValues, parseColor } from '@motion-graphics-mcp/timeline';
import { sceneTimeline } from '@motion-graphics-mcp/animation-engine';

export interface TimelineIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  location: string;
  message: string;
  fix?: string;
}

/** Static validation of the timeline: schema, references, keyframe sanity, scene/transition timing. */
export function validateTimeline(project: Project): TimelineIssue[] {
  const issues: TimelineIssue[] = [];
  const add = (i: TimelineIssue) => issues.push(i);
  const parsed = parseProject(project);
  if (!parsed.ok) {
    for (const i of parsed.issues) add({ severity: 'error', code: 'schema', location: i.path, message: i.message });
    return issues;
  }
  const ids = new Map<string, string>();
  for (const comp of project.compositions) {
    const compIds = new Set<string>();
    walkLayers(comp.layers, (layer, container) => {
      const loc = `${comp.id}/${layer.id}`;
      if (compIds.has(layer.id)) add({ severity: 'error', code: 'duplicate-id', location: loc, message: `Layer id "${layer.id}" is used more than once in ${comp.id}` });
      compIds.add(layer.id);
      if (ids.has(layer.id) && ids.get(layer.id) !== comp.id) add({ severity: 'info', code: 'shared-id', location: loc, message: `Layer id "${layer.id}" also exists in ${ids.get(layer.id)}` });
      ids.set(layer.id, comp.id);

      if (layer.outPoint !== null && layer.outPoint <= layer.inPoint) add({ severity: 'error', code: 'empty-range', location: loc, message: `outPoint (${layer.outPoint}s) is not after inPoint (${layer.inPoint}s); the layer is never visible`, fix: 'update_layer with a later outPoint or null.' });
      if (layer.inPoint >= comp.duration) add({ severity: 'warning', code: 'starts-after-end', location: loc, message: `Layer starts at ${layer.inPoint}s but the composition ends at ${comp.duration}s` });
      if (layer.parentId && !container.some((l) => l.id === layer.parentId)) add({ severity: 'error', code: 'bad-parent', location: loc, message: `Parent "${layer.parentId}" is not a sibling`, fix: 'set_layer_parent with a sibling id or null.' });
      if (layer.mask && !container.some((l) => l.id === layer.mask!.layerId)) add({ severity: 'error', code: 'bad-mask', location: loc, message: `Mask layer "${layer.mask.layerId}" is not a sibling` });
      if (layer.type === 'composition') {
        if (!project.compositions.some((c) => c.id === layer.compositionId)) add({ severity: 'error', code: 'missing-composition', location: loc, message: `Nested composition "${layer.compositionId}" does not exist` });
        else if (compositionDependsOn(project, layer.compositionId, comp.id)) add({ severity: 'error', code: 'composition-cycle', location: loc, message: `Nesting "${layer.compositionId}" creates a cycle` });
      }
      if ((layer.type === 'image' || layer.type === 'video') && !project.assets.some((a) => a.id === layer.assetId)) add({ severity: 'error', code: 'missing-asset', location: loc, message: `Asset "${layer.assetId}" is not in the project`, fix: 'import_asset, or update_layer with an existing assetId.' });
      if (layer.motionPath && layer.tracks['transform.position']?.keyframes.length) add({ severity: 'warning', code: 'motion-path-overrides-position', location: loc, message: 'Layer has both a motion path and position keyframes; the motion path wins' });

      for (const [property, track] of Object.entries(layer.tracks)) {
        const tloc = `${loc}.${property}`;
        const desc = getPropertyDescriptor(layer.type, property);
        if (!desc) {
          add({ severity: 'error', code: 'unknown-property', location: tloc, message: `"${property}" is not animatable on ${layer.type} layers` });
          continue;
        }
        try {
          propertyKind(layer.type, property);
        } catch {
          /* already reported */
        }
        for (const p of checkTrackValues(track, desc.kind)) add({ severity: 'error', code: 'value-type', location: tloc, message: p });
        const times = track.keyframes.map((k) => k.time);
        if (new Set(times.map((t) => t.toFixed(6))).size !== times.length) add({ severity: 'error', code: 'duplicate-keyframe-time', location: tloc, message: 'Two keyframes share the same time' });
        for (const t of times) {
          if (t > comp.duration + 1e-6) add({ severity: 'warning', code: 'keyframe-after-end', location: tloc, message: `Keyframe at ${t}s is after the composition end (${comp.duration}s)` });
          if (layer.outPoint !== null && t > layer.outPoint + 1e-6) add({ severity: 'info', code: 'keyframe-after-outpoint', location: tloc, message: `Keyframe at ${t}s is after the layer's outPoint (${layer.outPoint}s)` });
        }
        const frameDur = 1 / comp.fps;
        for (let i = 1; i < times.length; i++) {
          const gap = times[i]! - times[i - 1]!;
          if (gap > 0 && gap < frameDur - 1e-9) add({ severity: 'warning', code: 'sub-frame-keyframes', location: tloc, message: `Keyframes ${times[i - 1]}s and ${times[i]}s are closer than one frame (${frameDur.toFixed(4)}s)` });
        }
        if (desc.kind === 'path' && track.keyframes.length > 1) {
          for (const k of track.keyframes) if (typeof k.value === 'string' && !/^[\s,]*[Mm]/.test(k.value)) add({ severity: 'error', code: 'bad-path', location: tloc, message: 'Path keyframe does not start with M' });
        }
      }
    });
    for (const [property, track] of Object.entries(comp.camera.tracks)) {
      if (!['camera.position', 'camera.zoom', 'camera.rotation'].includes(property)) add({ severity: 'error', code: 'unknown-property', location: `${comp.id}/camera.${property}`, message: `Unknown camera property "${property}"` });
      for (const k of track.keyframes) if (k.time > comp.duration + 1e-6) add({ severity: 'warning', code: 'keyframe-after-end', location: `${comp.id}/camera`, message: `Camera keyframe at ${k.time}s is after the composition end` });
    }
    for (const clip of comp.audio) {
      if (!project.assets.some((a) => a.id === clip.assetId)) add({ severity: 'error', code: 'missing-asset', location: `${comp.id}/audio/${clip.id}`, message: `Audio asset "${clip.assetId}" is not in the project` });
      if (clip.start >= comp.duration) add({ severity: 'warning', code: 'audio-after-end', location: `${comp.id}/audio/${clip.id}`, message: 'Audio clip starts after the composition ends' });
    }
    for (const m of comp.markers) if (m.time > comp.duration) add({ severity: 'warning', code: 'marker-after-end', location: `${comp.id}/markers/${m.id}`, message: `Marker at ${m.time}s is after the composition end` });
    if (comp.reducedMotionCompositionId && !project.compositions.some((c) => c.id === comp.reducedMotionCompositionId)) add({ severity: 'error', code: 'missing-composition', location: comp.id, message: `Reduced-motion composition "${comp.reducedMotionCompositionId}" does not exist` });
    if (allLayers(comp).length === 0) add({ severity: 'info', code: 'empty-composition', location: comp.id, message: 'Composition has no layers' });
    issues.push(...checkSlots(comp));
    // matte layers must not themselves be masked by their masked layer (cycle)
    for (const layer of allLayers(comp)) {
      if (layer.mask) {
        const matte = findLayer(comp, layer.mask.layerId)?.layer;
        if (matte?.mask?.layerId === layer.id) add({ severity: 'error', code: 'mask-cycle', location: `${comp.id}/${layer.id}`, message: 'Mask cycle between two layers' });
      }
    }
  }
  const timeline = sceneTimeline(project);
  project.scenes.forEach((scene, i) => {
    const loc = `scenes/${scene.id}`;
    if (!project.compositions.some((c) => c.id === scene.compositionId)) add({ severity: 'error', code: 'missing-composition', location: loc, message: `Scene uses missing composition "${scene.compositionId}"` });
    const st = timeline.find((t) => t.scene.id === scene.id);
    if (st && scene.transitionIn.type !== 'cut') {
      if (i === 0) add({ severity: 'warning', code: 'first-scene-transition', location: loc, message: 'The first scene has a transition but nothing to transition from' });
      if (st.overlap < scene.transitionIn.duration - 1e-6) add({ severity: 'warning', code: 'transition-clamped', location: loc, message: `Transition (${scene.transitionIn.duration}s) is longer than a neighbouring scene and was clamped to ${st.overlap.toFixed(3)}s` });
    }
  });
  if (project.scenes.length === 0) add({ severity: 'info', code: 'no-scenes', location: 'scenes', message: 'Project has no scenes; render a composition directly or create_scene' });
  return issues;
}

/** The static value a slot target holds now, in comparable form, or a reason it cannot be a slot. */
function slotTargetValue(layer: Layer, property: SlotProperty): { value: number[] | string } | { problem: string } {
  const paintValue = (paint: Paint | null | undefined, what: string) => {
    if (paint === null || paint === undefined) return { problem: `has no ${what}` };
    if (typeof paint !== 'string') return { problem: `has a gradient ${what}; only solid colours can be slots` };
    const [r, g, b] = parseColor(paint);
    return { value: [r, g, b] };
  };
  const paintable = layer.type === 'shape' || layer.type === 'text';
  switch (property) {
    case 'fill':
      return paintable ? paintValue(layer.fill, 'fill') : { problem: `is a ${layer.type} layer, which has no fill` };
    case 'stroke.paint':
      return paintable ? paintValue(layer.stroke?.paint, 'stroke') : { problem: `is a ${layer.type} layer, which has no stroke` };
    case 'stroke.width':
      if (!paintable || !layer.stroke) return { problem: 'has no stroke' };
      return { value: [layer.stroke.width] };
    case 'opacity':
      return { value: [layer.opacity] };
    case 'transform.rotation':
      return { value: [layer.transform.rotation] };
    case 'transform.position':
      if (layer.motionPath) return { problem: 'follows a motion path, so its position is animated' };
      return { value: [...layer.transform.position] };
    case 'transform.scale':
      return { value: [...layer.transform.scale] };
    case 'text.content':
      return layer.type === 'text' ? { value: layer.text.content } : { problem: `is a ${layer.type} layer, which has no text` };
  }
}

/**
 * Problems with a composition's slots. Errors make a slot unexportable: the target is missing, animated
 * or of the wrong kind, or the targets of one slot disagree on its value (a slot has one default).
 */
export function checkSlots(comp: Composition): TimelineIssue[] {
  const issues: TimelineIssue[] = [];
  const seenIds = new Set<string>();
  const claimed = new Map<string, string>();
  for (const slot of comp.slots) {
    const loc = `${comp.id}/slots/${slot.id}`;
    const err = (code: string, message: string, fix = `set_slot "${slot.id}" with other targets, or remove_slot.`) => issues.push({ severity: 'error', code, location: loc, message, fix });
    if (seenIds.has(slot.id)) err('slot-duplicate-id', `Slot id "${slot.id}" is used more than once`);
    seenIds.add(slot.id);
    const kinds = new Set(slot.targets.map((t) => SLOT_PROPERTIES[t.property]));
    if (kinds.size > 1) err('slot-mixed-kinds', `Slot "${slot.id}" mixes ${[...kinds].join(' and ')} targets; one slot holds one kind of value`);
    let first: { value: number[] | string; where: string } | null = null;
    for (const t of slot.targets) {
      const where = `${t.layerId} ${t.property}`;
      const key = `${t.layerId}\u0000${t.property}`;
      const owner = claimed.get(key);
      if (owner !== undefined && owner !== slot.id) err('slot-shared-target', `${where} is already a target of slot "${owner}"; a property belongs to one slot`);
      claimed.set(key, slot.id);
      const layer = findLayer(comp, t.layerId)?.layer;
      if (!layer) {
        err('slot-missing-layer', `Slot "${slot.id}" targets layer "${t.layerId}", which is not in ${comp.id}`);
        continue;
      }
      const track = layer.tracks[t.property];
      if (track && (track.keyframes.length > 0 || track.modifiers.length > 0)) {
        err('slot-animated', `${where} is animated; a slot holds one value`, `Remove the keyframes of ${where}, or remove it from slot "${slot.id}".`);
        continue;
      }
      const v = slotTargetValue(layer, t.property);
      if ('problem' in v) {
        err('slot-bad-target', `Layer "${t.layerId}" ${v.problem}`);
        continue;
      }
      const show = (x: number[] | string) => (typeof x === 'string' ? JSON.stringify(x) : x.join(', '));
      const differs = (a: number[] | string, b: number[] | string) =>
        typeof a === 'string' || typeof b === 'string' ? a !== b : a.length !== b.length || a.some((x, i) => Math.abs(x - b[i]!) > 1e-6);
      if (!first) first = { value: v.value, where };
      else if (differs(v.value, first.value)) {
        err('slot-default-mismatch', `${where} (${show(v.value)}) differs from ${first.where} (${show(first.value)}); a slot has one default value`, `Give the targets of slot "${slot.id}" the same value first.`);
      }
      if (!['shape', 'text', 'group'].includes(layer.type)) issues.push({ severity: 'warning', code: 'slot-not-exported', location: loc, message: `Layer "${t.layerId}" is a ${layer.type} layer, which Lottie export leaves out; this target will not be in the file` });
      else if (!layer.visible) issues.push({ severity: 'warning', code: 'slot-not-exported', location: loc, message: `Layer "${t.layerId}" is hidden, so it is not exported; this target will not be in the file` });
    }
  }
  return issues;
}
