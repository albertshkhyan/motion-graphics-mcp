import { describe, expect, it } from 'vitest';
import { compareWithSkottie, exportLottie, importLottie, probeSlots, resolveSlots, sampleFrames, type LottieAnimation, type LottieImportResult } from '@motion-graphics-mcp/lottie';
import { findLayer, ProjectSchema, SCENE_SPEC_VERSION, type Project, type ProjectInput } from '@motion-graphics-mcp/scene-schema';

const tr = (position: [number, number], extra: Record<string, unknown> = {}) => ({ position, anchor: [0, 0], scale: [1, 1], rotation: 0, ...extra });

/** The same scene as the export tests: a box with a stroke, a dot parented to it, a title and a fading badge. */
function source(): Project {
  return ProjectSchema.parse({
    specVersion: SCENE_SPEC_VERSION,
    id: 'slots-src',
    name: 'Slots source',
    createdAt: 'now',
    updatedAt: 'now',
    compositions: [
      {
        id: 'main',
        name: 'Main',
        width: 640,
        height: 360,
        fps: 30,
        duration: 2,
        background: null,
        layers: [
          { id: 'box', name: 'Box', type: 'shape', shape: { kind: 'rect', width: 160, height: 100, cornerRadius: 12 }, fill: '#2563eb', stroke: { paint: '#f97316', width: 6 }, transform: tr([200, 180], { rotation: 10 }) },
          { id: 'dot', name: 'Dot', type: 'shape', parentId: 'box', shape: { kind: 'ellipse', width: 30, height: 30 }, fill: '#ffffff', transform: tr([60, 0]) },
          { id: 'title', name: 'Title', type: 'text', text: { content: 'Slots', fontSize: 64 }, fill: '#2563eb', transform: tr([440, 120]) },
          {
            id: 'badge',
            name: 'Badge',
            type: 'group',
            opacity: 0.8,
            transform: tr([460, 260]),
            children: [{ id: 'pill', name: 'Pill', type: 'shape', shape: { kind: 'rect', width: 120, height: 40, cornerRadius: 20 }, fill: '#16a34a', transform: tr([0, 0]) }],
            tracks: { 'transform.position': { keyframes: [{ time: 0, value: [460, 300] }, { time: 1, value: [460, 260], easing: 'easeOutCubic' }] } },
          },
        ],
        slots: [
          { id: 'brand', label: 'Brand colour', targets: [{ layerId: 'box', property: 'fill' }, { layerId: 'title', property: 'fill' }] },
          { id: 'accent', targets: [{ layerId: 'box', property: 'stroke.paint' }] },
          { id: 'outline', targets: [{ layerId: 'box', property: 'stroke.width' }] },
          { id: 'tilt', targets: [{ layerId: 'box', property: 'transform.rotation' }] },
          { id: 'size', targets: [{ layerId: 'box', property: 'transform.scale' }] },
          { id: 'place', targets: [{ layerId: 'dot', property: 'transform.position' }] },
          { id: 'fade', targets: [{ layerId: 'badge', property: 'opacity' }] },
        ],
      },
    ],
    scenes: [{ id: 's1', name: 'S1', compositionId: 'main' }],
  } as ProjectInput);
}

const SLOT_IDS = ['accent', 'brand', 'fade', 'outline', 'place', 'size', 'tilt'];

/** A project holding an import's compositions. */
function asProject(r: LottieImportResult): Project {
  return ProjectSchema.parse({ specVersion: SCENE_SPEC_VERSION, id: 'imported', name: 'Imported', createdAt: 'now', updatedAt: 'now', compositions: r.compositions, scenes: [{ id: 'scene', name: 'Scene', compositionId: r.mainCompositionId }] } as ProjectInput);
}

/** Import a file, then compare the imported composition with Skottie playing the file, with and without each slot changed. */
async function importAndVerify(animation: unknown) {
  const r = importLottie(animation);
  const project = asProject(r);
  const { fps, frames } = r.report.source;
  const cmp = await compareWithSkottie({ project, projectDir: '/tmp', compositionId: r.mainCompositionId, animation, fps, frames: sampleFrames(frames, 4) });
  const editable = r.report.slots.filter((s) => s.editable).map((s) => ({ id: s.id, kind: s.kind!, type: s.type!, default: s.default!, targets: s.targets }));
  const probes = await probeSlots({ project, projectDir: '/tmp', compositionId: r.mainCompositionId, animation, fps, frames, slots: editable });
  return { r, project, cmp, probes };
}

const exported = () => exportLottie(source(), '/tmp', { target: 'main' }).animation;

describe('Lottie slots on import', () => {
  it('keeps every slot of an exported file editable, wired to the same kind of property, and verified by probes', async () => {
    const animation = exported();
    const { r, cmp, probes } = await importAndVerify(animation);
    const main = r.compositions[0]!;
    expect(main.slots.map((s) => s.id).sort()).toEqual(SLOT_IDS);
    expect(r.report.slots.every((s) => s.editable)).toBe(true);
    expect(r.report.approximated.filter((n) => n.feature === 'slots')).toEqual([]);
    const kinds = Object.fromEntries(r.report.slots.map((s) => [s.id, s.kind]));
    expect(kinds).toEqual({ brand: 'color', accent: 'color', outline: 'strokeWidth', tilt: 'rotation', size: 'scale', place: 'position', fade: 'opacity' });
    // The text became glyph shapes: "brand" drives the box fill and every glyph fill.
    expect(main.slots.find((s) => s.id === 'brand')!.targets.length).toBeGreaterThan(2);
    expect(cmp.passed).toBe(true);
    expect(probes.map((p) => p.slot).sort()).toEqual(SLOT_IDS);
    for (const p of probes) {
      expect(p.found, p.slot).toBe(true);
      expect(p.changed, p.slot).toBe(true);
      expect(p.passed, `${p.slot}: ${JSON.stringify(p.comparison)}`).toBe(true);
    }
  });

  it('round-trips: export → import → export keeps slot ids and values', () => {
    const first = exported();
    const r = importLottie(first);
    const again = exportLottie(asProject(r), '/tmp', { target: r.mainCompositionId }).animation as LottieAnimation;
    expect(Object.keys(again.slots ?? {}).sort()).toEqual(SLOT_IDS);
    for (const id of SLOT_IDS) {
      const a = [first.slots![id]!.p.k].flat();
      const b = [again.slots![id]!.p.k].flat();
      expect(b.length, id).toBe(a.length);
      b.forEach((x, i) => expect(x, `${id}[${i}]`).toBeCloseTo(a[i]!, 2));
    }
  });

  it('draws the slot value, not the inline one, when they differ', async () => {
    const animation = exported();
    animation.slots!.brand!.p.k = [1, 0, 0, 1];
    animation.slots!.outline!.p.k = 14;
    const { r, project, cmp, probes } = await importAndVerify(animation);
    const main = project.compositions.find((c) => c.id === r.mainCompositionId)!;
    const brand = main.slots.find((s) => s.id === 'brand')!;
    for (const t of brand.targets) expect((findLayer(main, t.layerId)!.layer as { fill: unknown }).fill).toBe('#ff0000');
    const outline = main.slots.find((s) => s.id === 'outline')!;
    expect((findLayer(main, outline.targets[0]!.layerId)!.layer as { stroke: { width: number } }).stroke.width).toBe(14);
    expect(r.report.slots.find((s) => s.id === 'brand')).toMatchObject({ editable: true, default: [1, 0, 0, 1] });
    expect(cmp.passed).toBe(true);
    expect(probes).toHaveLength(SLOT_IDS.length);
    for (const p of probes) expect(p.passed, p.slot).toBe(true);
  });

  it('keeps the value of slots it cannot keep editable, and says why', () => {
    const animation = exported() as LottieAnimation & Record<string, any>;
    // An animated slot value, an id SceneSpec cannot hold, and a slot no property uses.
    animation.slots!.fade!.p = { a: 1, k: [{ t: 0, s: [100], o: { x: [0.3], y: [0] }, i: { x: [0.7], y: [1] } }, { t: 30, s: [20] }] } as never;
    const rename = (o: any): void => {
      if (Array.isArray(o)) return o.forEach(rename);
      if (!o || typeof o !== 'object') return;
      if (o.sid === 'tilt') o.sid = 'tilt angle';
      Object.values(o).forEach(rename);
    };
    rename(animation.layers);
    animation.slots!['tilt angle'] = animation.slots!.tilt!;
    delete animation.slots!.tilt;
    animation.slots!.spare = { p: { a: 0, k: 5 } };
    const r = importLottie(animation);
    const main = r.compositions[0]!;
    expect(main.slots.map((s) => s.id).sort()).toEqual(['accent', 'brand', 'outline', 'place', 'size']);
    const report = Object.fromEntries(r.report.slots.map((s) => [s.id, s]));
    expect(report.fade).toMatchObject({ editable: false, reason: expect.stringMatching(/animated/) });
    expect(report['tilt angle']).toMatchObject({ editable: false, reason: expect.stringMatching(/not a valid slot id/) });
    expect(report.spare).toMatchObject({ editable: false, properties: 0 });
    const notes = r.report.approximated.filter((n) => n.feature === 'slots').map((n) => n.detail);
    expect(notes).toEqual(expect.arrayContaining([expect.stringMatching(/^Slot "fade" keeps its value/), expect.stringMatching(/^Slot "tilt angle" keeps its value/)]));
    expect(notes.some((d) => d.includes('"spare"'))).toBe(false);
    // The animated slot value is what the layer plays.
    const badge = main.layers.find((l) => l.tracks.opacity);
    expect(badge?.tracks.opacity?.keyframes.map((k) => k.value)).toEqual([1, 0.2]);
  });

  it('maps slots of a hand-written file: a shape group transform, a nested fill, and not a gradient', async () => {
    const st = (k: unknown, sid?: string) => ({ a: 0, k, ...(sid ? { sid } : {}) });
    const group = (nm: string, items: unknown[], tr: Record<string, unknown>) => ({ ty: 'gr', nm, it: [...items, { ty: 'tr', p: st([0, 0]), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100), ...tr }] });
    const animation = {
      v: '5.12.0', fr: 30, ip: 0, op: 60, w: 400, h: 300, nm: 'hand', ddd: 0, assets: [],
      layers: [
        {
          ty: 4, nm: 'Card', ind: 1, ip: 0, op: 60, st: 0, sr: 1, ddd: 0, bm: 0,
          ks: { p: st([200, 150], 'cardPos'), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100, 'cardFade') },
          shapes: [
            group('Spinner', [group('Inner', [{ ty: 'rc', p: st([0, 0]), s: st([80, 80]), r: st(8) }, { ty: 'fl', c: st([0.9, 0.2, 0.3, 1], 'tint'), o: st(100), r: 1 }], { p: st([0, -40]) })], { r: st(20, 'spin') }),
            { ty: 'gr', nm: 'Back', it: [{ ty: 'rc', p: st([0, 0]), s: st([300, 200]), r: st(0) }, { ty: 'gf', t: 1, s: st([-150, 0]), e: st([150, 0]), g: { p: 2, k: { a: 0, k: [0, 0.1, 0.1, 0.1, 1, 0.3, 0.3, 0.3], sid: 'shade' } }, o: st(100), r: 1 }, { ty: 'tr', p: st([0, 0]), a: st([0, 0]), s: st([100, 100]), r: st(0), o: st(100) }] },
          ],
        },
      ],
      slots: { tint: { p: { a: 0, k: [0.1, 0.6, 0.3, 1] } }, spin: { p: { a: 0, k: 35 } }, cardPos: { p: { a: 0, k: [220, 140] } }, cardFade: { p: { a: 0, k: 70 } }, shade: { p: { a: 0, k: [0, 0, 0, 0.5, 1, 1, 1, 1] } } },
    };
    const { r, cmp, probes } = await importAndVerify(animation);
    const report = Object.fromEntries(r.report.slots.map((s) => [s.id, s]));
    expect(Object.keys(report).sort()).toEqual(['cardFade', 'cardPos', 'shade', 'spin', 'tint']);
    expect(report.shade).toMatchObject({ editable: false, reason: expect.stringMatching(/gradients/) });
    for (const id of ['cardFade', 'cardPos', 'spin', 'tint']) expect(report[id], id).toMatchObject({ editable: true });
    expect(report.spin!.default).toBe(35);
    expect(report.cardPos!.default).toEqual([220, 140]);
    expect(cmp.passed).toBe(true);
    expect(probes.map((p) => p.slot).sort()).toEqual(['cardFade', 'cardPos', 'spin', 'tint']);
    for (const p of probes) {
      expect(p.changed, p.slot).toBe(true);
      expect(p.passed, `${p.slot}: ${JSON.stringify(p.comparison)}`).toBe(true);
    }
  });

  it('lists the slots of a file, with the ones only in the table', () => {
    const animation = exported();
    animation.slots!.spare = { p: { a: 0, k: 5 } };
    const { slots } = resolveSlots(animation);
    expect(slots.map((s) => s.id).sort()).toEqual([...SLOT_IDS, 'spare'].sort());
    expect(slots.find((s) => s.id === 'spare')).toMatchObject({ properties: 0, inTable: true });
    expect(slots.find((s) => s.id === 'tilt')).toMatchObject({ properties: 2, inTable: true, value: { a: 0, k: 10 } });
  });
});
