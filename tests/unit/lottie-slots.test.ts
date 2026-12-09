import { describe, expect, it } from 'vitest';
import { MgmError } from '@motion-graphics-mcp/core';
import { exportLottie, SkottiePlayer, validateLottie, verifyLottie, verifySlots, type LottieAnimation } from '@motion-graphics-mcp/lottie';
import { ProjectSchema, SCENE_SPEC_VERSION, type ProjectInput } from '@motion-graphics-mcp/scene-schema';
import { checkSlots, compareRgba } from '@motion-graphics-mcp/visual-qa';

const tr = (position: [number, number], extra: Record<string, unknown> = {}) => ({ position, anchor: [0, 0], scale: [1, 1], rotation: 0, ...extra });

const BRAND = '#2563eb';

function project(slots: unknown[], tweak: (layers: Array<Record<string, any>>) => void = () => {}) {
  const layers: Array<Record<string, any>> = [
    { id: 'box', name: 'Box', type: 'shape', shape: { kind: 'rect', width: 160, height: 100, cornerRadius: 12 }, fill: BRAND, stroke: { paint: '#f97316', width: 6 }, transform: tr([200, 180], { rotation: 10 }) },
    { id: 'dot', name: 'Dot', type: 'shape', parentId: 'box', shape: { kind: 'ellipse', width: 30, height: 30 }, fill: '#ffffff', transform: tr([60, 0]) },
    { id: 'title', name: 'Title', type: 'text', text: { content: 'Slots', fontSize: 64 }, fill: BRAND, transform: tr([440, 120]) },
    {
      id: 'badge',
      name: 'Badge',
      type: 'group',
      opacity: 0.8,
      transform: tr([460, 260]),
      children: [{ id: 'pill', name: 'Pill', type: 'shape', shape: { kind: 'rect', width: 120, height: 40, cornerRadius: 20 }, fill: '#16a34a', transform: tr([0, 0]) }],
      tracks: { 'transform.position': { keyframes: [{ time: 0, value: [460, 300] }, { time: 1, value: [460, 260], easing: 'easeOutCubic' }] } },
    },
  ];
  tweak(layers);
  return ProjectSchema.parse({
    specVersion: SCENE_SPEC_VERSION,
    id: 'slots-test',
    name: 'Slots test',
    createdAt: 'now',
    updatedAt: 'now',
    compositions: [{ id: 'main', name: 'Main', width: 640, height: 360, fps: 30, duration: 2, background: null, layers, slots }],
    scenes: [{ id: 's1', name: 'S1', compositionId: 'main' }],
  } as ProjectInput);
}

const ALL_SLOTS = [
  { id: 'brand', label: 'Brand colour', targets: [{ layerId: 'box', property: 'fill' }, { layerId: 'title', property: 'fill' }] },
  { id: 'accent', targets: [{ layerId: 'box', property: 'stroke.paint' }] },
  { id: 'outline', targets: [{ layerId: 'box', property: 'stroke.width' }] },
  { id: 'tilt', targets: [{ layerId: 'box', property: 'transform.rotation' }] },
  { id: 'size', targets: [{ layerId: 'box', property: 'transform.scale' }] },
  { id: 'place', targets: [{ layerId: 'dot', property: 'transform.position' }] },
  { id: 'fade', targets: [{ layerId: 'badge', property: 'opacity' }] },
];

/** Every property in the file that carries a slot id, by id. */
function sidCounts(anim: LottieAnimation): Record<string, number> {
  const counts: Record<string, number> = {};
  (function walk(o: unknown) {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) {
        if (k === 'sid' && typeof v === 'string') counts[v] = (counts[v] ?? 0) + 1;
        else if (k !== 'slots') walk(v);
      }
    }
  })(anim);
  return counts;
}

async function render(anim: unknown, frame: number, set?: (p: SkottiePlayer) => void) {
  const player = await SkottiePlayer.open(anim as object);
  try {
    set?.(player);
    return player.renderFrame(frame);
  } finally {
    player.dispose();
  }
}

describe('Lottie slots on export', () => {
  const p = project(ALL_SLOTS);
  const { animation, report } = exportLottie(p, '/tmp', { target: 'main' });

  it('writes every target with its slot id and its value inline, and the defaults in a slots table', () => {
    expect(Object.keys(animation.slots ?? {}).sort()).toEqual(['accent', 'brand', 'fade', 'outline', 'place', 'size', 'tilt']);
    expect(animation.slots!.brand!.p).toEqual({ a: 0, k: [0.1451, 0.3882, 0.9216, 1] });
    expect(animation.slots!.outline!.p).toEqual({ a: 0, k: 6 });
    expect(animation.slots!.tilt!.p).toEqual({ a: 0, k: 10 });
    expect(animation.slots!.size!.p).toEqual({ a: 0, k: [100, 100] });
    expect(animation.slots!.place!.p).toEqual({ a: 0, k: [60, 0] });
    expect(animation.slots!.fade!.p).toEqual({ a: 0, k: 80 });
    // The report counts what the file holds: the box's transform is also on the null layer that parents the dot,
    // and the text fill sits in every glyph group.
    const counts = sidCounts(animation);
    for (const s of report.slots) expect(counts[s.id], s.id).toBe(s.properties);
    expect(counts.tilt).toBe(2);
    expect(counts.brand).toBeGreaterThan(2);
    expect(report.slots.find((s) => s.id === 'brand')).toMatchObject({ label: 'Brand colour', kind: 'color', type: 'color' });
    expect(report.slots.find((s) => s.id === 'place')).toMatchObject({ kind: 'position', type: 'vec2' });
  });

  it('passes the Lottie 1.0 schema with no warnings', () => {
    const v = validateLottie(animation);
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual([]);
  });

  it('declares the slots to Skottie, and draws the defaults when a player ignores the slots table', async () => {
    const player = await SkottiePlayer.open(animation);
    expect(player.slotIds()).toMatchObject({ color: expect.arrayContaining(['brand', 'accent']), scalar: expect.arrayContaining(['outline', 'tilt', 'fade']), vec2: expect.arrayContaining(['size', 'place']) });
    player.dispose();
    const { slots: _slots, ...withoutTable } = animation;
    const a = await render(animation, 45);
    const b = await render(withoutTable, 45);
    expect(compareRgba(a, b, 640, 360).differentRatio).toBe(0);
  });

  it('matches the engine with the defaults, and with every slot changed', async () => {
    const v = await verifyLottie({ project: p, projectDir: '/tmp', animation, report, samples: 4 });
    expect(v.passed).toBe(true);
    const probes = await verifySlots({ project: p, projectDir: '/tmp', animation, report });
    expect(probes.map((x) => x.slot).sort()).toEqual(['accent', 'brand', 'fade', 'outline', 'place', 'size', 'tilt']);
    for (const probe of probes) {
      expect(probe.changed, probe.slot).toBe(true);
      expect(probe.passed, `${probe.slot}: ${JSON.stringify(probe.comparison)}`).toBe(true);
    }
  });

  it('catches a slot wired to the wrong property, and one missing from the file', async () => {
    // Move the "accent" id from the stroke colour to the fills (which leaves "brand" on nothing): the probes must notice.
    const wrong = structuredClone(animation);
    (function walk(o: any) {
      if (Array.isArray(o)) o.forEach(walk);
      else if (o && typeof o === 'object') {
        if (o.ty === 'st' && o.c?.sid === 'accent') delete o.c.sid;
        if (o.ty === 'fl' && o.c?.sid === 'brand') o.c.sid = 'accent';
        Object.values(o).forEach(walk);
      }
    })(wrong);
    const probes = await verifySlots({ project: p, projectDir: '/tmp', animation: wrong, report });
    expect(probes.find((x) => x.slot === 'accent')).toMatchObject({ found: true, passed: false });
    expect(probes.find((x) => x.slot === 'brand')).toMatchObject({ found: false, passed: false });
  });
});

describe('slot checks', () => {
  const codes = (slots: unknown[], tweak?: (layers: Array<Record<string, any>>) => void) => checkSlots(project(slots, tweak).compositions[0]!).map((i) => `${i.severity}:${i.code}`);

  it('accepts sound slots', () => {
    expect(codes(ALL_SLOTS)).toEqual([]);
  });

  it('refuses animated, missing, mixed, disagreeing, shared and gradient targets', () => {
    expect(codes([{ id: 'pos', targets: [{ layerId: 'badge', property: 'transform.position' }] }])).toEqual(['error:slot-animated']);
    expect(codes([{ id: 'x', targets: [{ layerId: 'nope', property: 'opacity' }] }])).toEqual(['error:slot-missing-layer']);
    expect(codes([{ id: 'x', targets: [{ layerId: 'box', property: 'fill' }, { layerId: 'box', property: 'opacity' }] }])).toContain('error:slot-mixed-kinds');
    expect(codes([{ id: 'x', targets: [{ layerId: 'box', property: 'fill' }, { layerId: 'dot', property: 'fill' }] }])).toEqual(['error:slot-default-mismatch']);
    expect(codes([{ id: 'a', targets: [{ layerId: 'box', property: 'fill' }] }, { id: 'b', targets: [{ layerId: 'box', property: 'fill' }] }])).toEqual(['error:slot-shared-target']);
    expect(codes([{ id: 'x', targets: [{ layerId: 'dot', property: 'stroke.width' }] }])).toEqual(['error:slot-bad-target']);
    expect(codes([{ id: 'g', targets: [{ layerId: 'box', property: 'fill' }] }], (ls) => { ls[0]!.fill = { type: 'linearGradient', from: [-80, 0], to: [80, 0], stops: [{ offset: 0, color: '#000' }, { offset: 1, color: '#fff' }] }; })).toEqual(['error:slot-bad-target']);
  });

  it('treats colours by value, not by spelling, and ignores alpha (it stays the fill opacity)', () => {
    expect(codes([{ id: 'c', targets: [{ layerId: 'box', property: 'fill' }, { layerId: 'dot', property: 'fill' }] }], (ls) => { ls[1]!.fill = 'rgba(37, 99, 235, 0.5)'; })).toEqual([]);
  });

  it('refuses to export broken slots, with the reason', () => {
    let err: MgmError | null = null;
    try {
      exportLottie(project([{ id: 'pos', targets: [{ layerId: 'badge', property: 'transform.position' }] }]), '/tmp', { target: 'main' });
    } catch (e) {
      err = e as MgmError;
    }
    expect(err?.code).toBe('INVALID_INPUT');
    expect(err?.message).toMatch(/badge transform.position is animated/);
  });

  it('leaves out a slot none of whose targets is exported, and says so', () => {
    const p = project([{ id: 'ghost', targets: [{ layerId: 'dot', property: 'opacity' }] }], (ls) => { ls[1]!.visible = false; });
    expect(checkSlots(p.compositions[0]!).map((i) => `${i.severity}:${i.code}`)).toEqual(['warning:slot-not-exported']);
    const { animation, report } = exportLottie(p, '/tmp', { target: 'main' });
    expect(animation.slots).toBeUndefined();
    expect(report.slots).toEqual([]);
    expect(report.omitted.find((o) => o.feature === 'slot')?.detail).toMatch(/"ghost" drives no exported property/);
  });
});
