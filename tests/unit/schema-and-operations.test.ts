import { describe, expect, it } from 'vitest';
import { addKeyframe, addLayer, animateProperty, createComposition, createScene, getLayer, groupLayers, newProject, removeLayer, setLayerParent, setSceneTransition, updateLayer } from '@motion-graphics-mcp/core';
import { parseProject, ProjectSchema, sceneSpecJsonSchema, sequenceDuration } from '@motion-graphics-mcp/scene-schema';
import { validateTimeline } from '@motion-graphics-mcp/visual-qa';

const base = () => newProject({ name: 'Test', composition: { width: 640, height: 360, fps: 30, duration: 3 } });

describe('SceneSpec schema', () => {
  it('round-trips a new project through parseProject', () => {
    const p = base();
    const parsed = parseProject(JSON.parse(JSON.stringify(p)));
    expect(parsed.ok).toBe(true);
  });

  it('regression: object/array defaults are not shared between parsed objects (zod 4 shallow defaults)', () => {
    const p = base();
    createComposition(p, { name: 'Second', width: 640, height: 360 });
    const [a, b] = p.compositions;
    a!.camera.tracks['camera.rotation'] = { keyframes: [{ time: 0, value: 12 }], loop: 'none', modifiers: [] };
    expect(b!.camera.tracks['camera.rotation']).toBeUndefined();
    const l1 = addLayer(p, a!.id, { type: 'shape', shape: { kind: 'rect', width: 10, height: 10 } });
    const l2 = addLayer(p, a!.id, { type: 'shape', shape: { kind: 'rect', width: 10, height: 10 } });
    l1.transform.position[0] = 99;
    expect(l2.transform.position[0]).not.toBe(99);
  });

  it('generates a JSON Schema for the SceneSpec', () => {
    const schema = sceneSpecJsonSchema() as { type?: string; properties?: Record<string, unknown> };
    expect(schema.type).toBe('object');
    expect(Object.keys(schema.properties ?? {})).toContain('compositions');
  });

  it('rejects invalid documents with paths to the problem', () => {
    const p = base() as unknown as { compositions: Array<{ fps: number }> };
    p.compositions[0]!.fps = -1;
    const r = parseProject(p);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.path.includes('fps'))).toBe(true);
    expect(ProjectSchema.safeParse({}).success).toBe(false);
  });
});

describe('operations', () => {
  it('adds, updates and protects immutable layer fields', () => {
    const p = base();
    const l = addLayer(p, undefined, { type: 'text', text: { content: 'Hi' } });
    expect(l.id).toBe('hi');
    updateLayer(p, undefined, l.id, { transform: { position: [10, 20] }, text: { fontSize: 40 } });
    const { layer } = getLayer(p.compositions[0]!, l.id);
    expect(layer.transform.position).toEqual([10, 20]);
    expect(layer.type === 'text' && layer.text.content).toBe('Hi');
    expect(() => updateLayer(p, undefined, l.id, { type: 'shape' })).toThrow();
  });

  it('rejects keyframe values of the wrong kind with a clear message', () => {
    const p = base();
    const l = addLayer(p, undefined, { type: 'shape', shape: { kind: 'rect', width: 10, height: 10 } });
    expect(() => addKeyframe(p, undefined, l.id, 'opacity', { time: 0, value: [1, 2] })).toThrow(/number/);
    expect(() => addKeyframe(p, undefined, l.id, 'transform.position', { time: 0, value: 5 })).toThrow();
    expect(() => addKeyframe(p, undefined, l.id, 'not.a.property', { time: 0, value: 5 })).toThrow();
  });

  it('replaces a keyframe at the same time instead of duplicating it', () => {
    const p = base();
    const l = addLayer(p, undefined, { type: 'shape', shape: { kind: 'rect', width: 10, height: 10 } });
    addKeyframe(p, undefined, l.id, 'opacity', { time: 1, value: 0 });
    addKeyframe(p, undefined, l.id, 'opacity', { time: 1, value: 0.5 });
    expect(getLayer(p.compositions[0]!, l.id).layer.tracks.opacity!.keyframes).toHaveLength(1);
  });

  it('rejects parent cycles and detaches references when a layer is removed', () => {
    const p = base();
    const a = addLayer(p, undefined, { type: 'shape', id: 'a', shape: { kind: 'rect', width: 10, height: 10 } });
    const b = addLayer(p, undefined, { type: 'shape', id: 'b', shape: { kind: 'rect', width: 10, height: 10 } });
    setLayerParent(p, undefined, b.id, a.id);
    expect(() => setLayerParent(p, undefined, a.id, b.id)).toThrow(/cycle/i);
    const r = removeLayer(p, undefined, a.id);
    expect(r.detached.join(' ')).toMatch(/\bb\b/);
    expect(getLayer(p.compositions[0]!, 'b').layer.parentId).toBeNull();
  });

  it('groups layers keeping order', () => {
    const p = base();
    for (const id of ['x', 'y', 'z']) addLayer(p, undefined, { type: 'shape', id, shape: { kind: 'rect', width: 10, height: 10 } });
    const g = groupLayers(p, undefined, ['x', 'z'], 'G');
    expect(g.children.map((c) => c.id)).toEqual(['x', 'z']);
  });

  it('computes sequence duration with transition overlap', () => {
    const p = base();
    const { scene } = createScene(p, { name: 'Two', duration: 2 });
    setSceneTransition(p, scene.id, { type: 'crossfade', duration: 0.5 });
    expect(sequenceDuration(p)).toBeCloseTo(3 + 2 - 0.5, 6);
    expect(() => setSceneTransition(p, p.scenes[0]!.id, { type: 'crossfade' })).toThrow(/first scene/);
  });

  it('validateTimeline flags keyframes beyond the composition end', () => {
    const p = base();
    const l = addLayer(p, undefined, { type: 'shape', shape: { kind: 'rect', width: 10, height: 10 } });
    animateProperty(p, undefined, l.id, 'opacity', [{ time: 0, value: 0 }, { time: 10, value: 1 }]);
    const issues = validateTimeline(p);
    expect(issues.some((i) => i.location.includes(l.id))).toBe(true);
  });
});
