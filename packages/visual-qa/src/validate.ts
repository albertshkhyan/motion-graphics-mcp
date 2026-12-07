import { compositionDependsOn, propertyKind } from '@motion-graphics-mcp/core';
import { allLayers, findLayer, getPropertyDescriptor, parseProject, walkLayers, type Project } from '@motion-graphics-mcp/scene-schema';
import { checkTrackValues } from '@motion-graphics-mcp/timeline';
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
