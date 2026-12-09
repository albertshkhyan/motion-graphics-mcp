import fs from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ACTIVITY_FILE,
  addMarker,
  createComposition,
  createScene,
  duplicateScene,
  ensureProjectDirs,
  getComposition,
  isProjectDir,
  listHistory,
  loadProject,
  loadProjectDetailed,
  MgmError,
  newProject,
  readRevision,
  removeScene,
  saveProject,
  setSceneTransition,
  slugify,
  updateComposition,
  updateScene,
  META_DIR,
} from '@motion-graphics-mcp/core';
import { EasingSchema, PaintSchema, SCENE_SPEC_VERSION, sequenceDuration, TRANSITION_TYPES, walkLayers, type Project } from '@motion-graphics-mcp/scene-schema';
import { z } from 'zod';
import type { Session } from '../session.js';
import { compositionArg, confirmArg, defineTool, projectArg, READ_ONLY, REMOVES, WRITES, type ToolSpec } from '../toolkit.js';

const dims = {
  width: z.number().int().min(16).max(8192).optional().describe('Pixels; must be even for video encoding'),
  height: z.number().int().min(16).max(8192).optional(),
  fps: z.number().min(1).max(120).optional(),
  duration: z.number().positive().max(3600).optional().describe('Seconds'),
};

export function projectOverview(dir: string, project: Project) {
  return {
    dir,
    id: project.id,
    name: project.name,
    description: project.description,
    revision: project.revision,
    specVersion: project.specVersion,
    sequenceDuration: sequenceDuration(project),
    scenes: project.scenes.map((s) => ({ id: s.id, name: s.name, compositionId: s.compositionId, duration: s.duration, transitionIn: s.transitionIn })),
    compositions: project.compositions.map((c) => {
      let count = 0;
      walkLayers(c.layers, () => void count++);
      return {
        id: c.id,
        name: c.name,
        width: c.width,
        height: c.height,
        fps: c.fps,
        duration: c.duration,
        layerCount: count,
        layers: c.layers.map(function summarize(l): Record<string, unknown> {
          return {
            id: l.id,
            name: l.name,
            type: l.type,
            animated: Object.keys(l.tracks),
            ...(l.parentId ? { parentId: l.parentId } : {}),
            ...(l.type === 'group' ? { children: l.children.map(summarize) } : {}),
          };
        }),
        markers: c.markers,
        ...(c.slots.length ? { slots: c.slots } : {}),
      };
    }),
    assets: project.assets.map((a) => ({ id: a.id, kind: a.kind, path: a.path, license: a.license.id })),
  };
}

export function registerProjectTools(server: McpServer, session: Session): void {
  const T = <S extends z.ZodRawShape>(spec: ToolSpec<S>) => defineTool(server, session, 'project', spec);

  T({
    name: 'create_project',
    title: 'Create project',
    description:
      'Create a new motion graphics project folder (project.mgm.json + assets/, renders/, reports/, .mgm/history) inside the workspace and open it. Creates one composition and one scene.',
    input: {
      name: z.string().min(1).max(120),
      dir: z.string().optional().describe('Target directory (relative to the workspace root). Defaults to a slug of the name.'),
      description: z.string().max(2000).optional(),
      ...dims,
      background: PaintSchema.optional().describe('Composition background: colour string, gradient object, or "transparent"'),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const dir = s.workspace.resolve(a.dir ?? slugify(a.name));
      if (isProjectDir(dir)) throw new MgmError('CONFLICT', `A project already exists at ${dir}`, { hint: 'Use open_project, or choose another dir.' });
      if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) throw new MgmError('CONFLICT', `Directory ${dir} is not empty`, { hint: 'Choose an empty or new directory.' });
      const project = newProject({
        name: a.name,
        ...(a.description ? { description: a.description } : {}),
        composition: {
          ...(a.width ? { width: a.width } : {}),
          ...(a.height ? { height: a.height } : {}),
          ...(a.fps ? { fps: a.fps } : {}),
          ...(a.duration ? { duration: a.duration } : {}),
          ...(a.background !== undefined ? { background: a.background } : {}),
        },
      });
      ensureProjectDirs(dir);
      const saved = saveProject(dir, project, 'create project');
      s.currentDir = dir;
      return { data: projectOverview(dir, saved), summary: `Created project "${a.name}" at ${dir}`, projectDir: dir };
    },
  });

  T({
    name: 'open_project',
    title: 'Open project',
    description: 'Open an existing project directory (or its project.mgm.json) so later tools can omit "project".',
    input: { project: z.string().describe('Project directory or project.mgm.json path') },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const dir = s.projectDir(a.project);
      const { project, migratedFrom, migrations } = loadProjectDetailed(dir);
      s.currentDir = dir;
      const warnings = migratedFrom
        ? [`Upgraded from SceneSpec ${migratedFrom} to ${SCENE_SPEC_VERSION} in memory (${migrations.join('; ')}). The next edit saves the file in the new version; older tools will not open it, and earlier revisions stay restorable from history.`]
        : [];
      return { data: projectOverview(dir, project), warnings, summary: `Opened ${project.name} (revision ${project.revision})`, projectDir: dir };
    },
  });

  T({
    name: 'inspect_project',
    title: 'Inspect project',
    description: 'Return the project overview (scenes, compositions, layer tree, assets). Pass full: true for the complete SceneSpec JSON, or compositionId to get one composition in full.',
    input: { project: projectArg, full: z.boolean().optional(), compositionId: compositionArg },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      if (a.compositionId) return { data: getComposition(project, a.compositionId), projectDir: dir };
      return { data: a.full ? project : projectOverview(dir, project), projectDir: dir };
    },
  });

  T({
    name: 'save_project',
    title: 'Save project snapshot',
    description: 'Every edit is already saved as a revision. This records an explicit named checkpoint (a new revision) that can be restored later.',
    input: { project: projectArg, message: z.string().min(1).max(200).describe('Checkpoint label') },
    annotations: WRITES,
    handler: async (a, s) => {
      const { project, dir } = await s.mutate(a.project, `checkpoint: ${a.message}`, () => undefined);
      return { data: { revision: project.revision, dir }, summary: `Checkpoint saved as revision ${project.revision}`, projectDir: dir };
    },
  });

  T({
    name: 'duplicate_project',
    title: 'Duplicate project',
    description: 'Copy a project (spec + assets, without renders or history) to a new directory inside the workspace.',
    input: { project: projectArg, dir: z.string().describe('New directory'), name: z.string().optional(), open: z.boolean().default(true) },
    annotations: WRITES,
    handler: async (a, s) => {
      const { dir: srcDir, project } = s.load(a.project);
      const dest = s.workspace.resolve(a.dir);
      if (fs.existsSync(dest) && fs.readdirSync(dest).length > 0) throw new MgmError('CONFLICT', `Directory ${dest} is not empty`);
      ensureProjectDirs(dest);
      for (const asset of project.assets) {
        const from = path.join(srcDir, asset.path);
        if (!fs.existsSync(from)) continue;
        const to = path.join(dest, asset.path);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      }
      const copy: Project = { ...structuredClone(project), revision: 0, ...(a.name ? { name: a.name, id: slugify(a.name) } : {}) };
      const saved = saveProject(dest, copy, `duplicated from ${srcDir}`);
      if (a.open) s.currentDir = dest;
      return { data: projectOverview(dest, saved), summary: `Duplicated to ${dest}`, projectDir: dest };
    },
  });

  T({
    name: 'get_project_status',
    title: 'Project status',
    description: 'Revision history, render jobs, recent activity and output files of a project.',
    input: { project: projectArg, historyLimit: z.number().int().min(1).max(200).default(20) },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const history = listHistory(dir).slice(-a.historyLimit).reverse();
      const activityFile = path.join(dir, META_DIR, ACTIVITY_FILE);
      const activity = fs.existsSync(activityFile)
        ? fs.readFileSync(activityFile, 'utf8').trim().split('\n').slice(-15).map((l) => {
            try {
              return JSON.parse(l) as unknown;
            } catch {
              return l;
            }
          })
        : [];
      const rendersDir = path.join(dir, 'renders');
      const renders = fs.existsSync(rendersDir)
        ? fs.readdirSync(rendersDir).map((f) => {
            const st = fs.statSync(path.join(rendersDir, f));
            return { file: path.join('renders', f), bytes: st.isFile() ? st.size : null, modified: st.mtime.toISOString() };
          })
        : [];
      return {
        data: { dir, name: project.name, revision: project.revision, updatedAt: project.updatedAt, history, jobs: s.jobs.list().filter((j) => j.projectDir === dir), renders, recentActivity: activity },
        projectDir: dir,
      };
    },
  });

  T({
    name: 'restore_project_revision',
    title: 'Restore revision',
    description: 'Restore an earlier revision. Non-destructive: the restored state is saved as a NEW revision, so the current state stays in history.',
    input: { project: projectArg, revision: z.number().int().min(1) },
    annotations: WRITES,
    handler: async (a, s) => {
      const dir = s.projectDir(a.project);
      const old = readRevision(dir, a.revision);
      const { project } = await s.mutate(a.project, `restore revision ${a.revision}`, (draft) => {
        const keep = { revision: draft.revision, createdAt: draft.createdAt };
        Object.assign(draft, structuredClone(old), keep);
      });
      return { data: projectOverview(dir, project), summary: `Restored revision ${a.revision} as revision ${project.revision}`, projectDir: dir };
    },
  });

  // --- scenes & compositions -------------------------------------------------

  T({
    name: 'create_scene',
    title: 'Create scene',
    description: 'Append a scene to the sequence. Creates a new composition (inheriting size/fps from the first one) unless compositionId is given.',
    input: {
      project: projectArg,
      name: z.string().min(1),
      compositionId: z.string().optional().describe('Reuse an existing composition instead of creating one'),
      ...dims,
      background: PaintSchema.optional(),
      index: z.number().int().min(0).optional().describe('Position in the sequence (default: end)'),
      transitionIn: z.object({ type: z.enum(TRANSITION_TYPES), duration: z.number().nonnegative().optional(), direction: z.enum(['left', 'right', 'up', 'down']).optional(), easing: EasingSchema.optional() }).optional(),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `create scene ${a.name}`, (p) =>
        createScene(p, {
          name: a.name,
          ...(a.compositionId ? { compositionId: a.compositionId } : {}),
          composition: { ...(a.width ? { width: a.width } : {}), ...(a.height ? { height: a.height } : {}), ...(a.fps ? { fps: a.fps } : {}), ...(a.duration ? { duration: a.duration } : {}), ...(a.background !== undefined ? { background: a.background } : {}) },
          ...(a.duration ? { duration: a.duration } : {}),
          ...(a.index !== undefined ? { index: a.index } : {}),
          ...(a.transitionIn ? { transitionIn: a.transitionIn } : {}),
        }),
      );
      return { data: { scene: result.scene, compositionId: result.composition.id }, summary: `Scene ${result.scene.id} → composition ${result.composition.id}`, projectDir: dir };
    },
  });

  T({
    name: 'update_scene',
    title: 'Update scene',
    description: 'Rename, retime (duration overrides the composition duration; null to clear), reorder or re-point a scene to another composition.',
    input: { project: projectArg, sceneId: z.string(), name: z.string().optional(), duration: z.number().positive().nullable().optional(), compositionId: z.string().optional(), index: z.number().int().min(0).optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { sceneId, project: pa, ...patch } = a;
      const { result, dir } = await s.mutate(pa, `update scene ${sceneId}`, (p) => updateScene(p, sceneId, patch));
      return { data: result, projectDir: dir };
    },
  });

  T({
    name: 'duplicate_scene',
    title: 'Duplicate scene',
    description: 'Duplicate a scene and deep-copy its composition (new ids), inserted right after the original.',
    input: { project: projectArg, sceneId: z.string(), name: z.string().optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `duplicate scene ${a.sceneId}`, (p) => duplicateScene(p, a.sceneId, a.name));
      return { data: { scene: result.scene, compositionId: result.composition.id }, projectDir: dir };
    },
  });

  T({
    name: 'remove_scene',
    title: 'Remove scene',
    description: 'Remove a scene from the sequence (and optionally its composition if nothing else uses it). Destructive: requires confirm: true. The previous state remains restorable from history.',
    input: { project: projectArg, sceneId: z.string(), removeComposition: z.boolean().default(false), confirm: confirmArg },
    annotations: REMOVES,
    handler: async (a, s) => {
      if (a.confirm !== true) throw new MgmError('CONFIRMATION_REQUIRED', `Removing scene "${a.sceneId}" requires confirm: true`, { hint: 'Call again with confirm: true. It can be undone with restore_project_revision.' });
      const { result, project, dir } = await s.mutate(a.project, `remove scene ${a.sceneId}`, (p) => removeScene(p, a.sceneId, a.removeComposition));
      return { data: { ...result, revisionBefore: project.revision - 1 }, summary: `Removed scene ${a.sceneId}; restore revision ${project.revision - 1} to undo`, projectDir: dir };
    },
  });

  T({
    name: 'create_composition',
    title: 'Create composition',
    description: 'Create a composition not placed in the sequence: use it as a nested composition (precomp) layer, or as a reduced-motion alternative.',
    input: { project: projectArg, name: z.string().min(1), id: z.string().optional(), ...dims, background: PaintSchema.optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { project: pa, ...init } = a;
      const { result, dir } = await s.mutate(pa, `create composition ${a.name}`, (p) => createComposition(p, init));
      return { data: result, projectDir: dir };
    },
  });

  T({
    name: 'update_composition',
    title: 'Update composition',
    description: 'Change composition size, fps, duration, background, motion blur, camera base transform or reduced-motion alternative.',
    input: {
      project: projectArg,
      compositionId: z.string(),
      name: z.string().optional(),
      ...dims,
      background: PaintSchema.optional(),
      motionBlur: z.object({ enabled: z.boolean().optional(), samples: z.number().int().min(2).max(32).optional(), shutterAngle: z.number().min(1).max(720).optional() }).optional(),
      camera: z.object({ position: z.tuple([z.number(), z.number()]).optional(), zoom: z.number().positive().optional(), rotation: z.number().optional() }).optional(),
      reducedMotionCompositionId: z.string().nullable().optional(),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { project: pa, compositionId, ...patch } = a;
      const { result, dir } = await s.mutate(pa, `update composition ${compositionId}`, (p) => updateComposition(p, compositionId, patch));
      const { layers: _l, ...rest } = result;
      return { data: rest, projectDir: dir };
    },
  });

  T({
    name: 'set_scene_transition',
    title: 'Set scene transition',
    description: 'Set the transition INTO a scene from the previous one: cut, crossfade, slide, push, wipe, zoom or blur, with duration (overlap seconds), direction and easing.',
    input: { project: projectArg, sceneId: z.string(), type: z.enum(TRANSITION_TYPES), duration: z.number().nonnegative().max(10).optional(), direction: z.enum(['left', 'right', 'up', 'down']).optional(), easing: EasingSchema.optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { project: pa, sceneId, ...t } = a;
      const { result, project, dir } = await s.mutate(pa, `transition ${t.type} → ${sceneId}`, (p) => setSceneTransition(p, sceneId, t));
      return { data: { scene: result, sequenceDuration: sequenceDuration(project) }, projectDir: dir };
    },
  });

  T({
    name: 'add_marker',
    title: 'Add marker',
    description: 'Add a named timeline marker (cue, beat, section or note) to a composition.',
    input: { project: projectArg, compositionId: compositionArg, time: z.number().min(0), label: z.string().optional(), kind: z.enum(['marker', 'beat', 'cue', 'event']).optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `marker @${a.time}s`, (p) => addMarker(p, a.compositionId, { time: a.time, ...(a.label ? { label: a.label } : {}), ...(a.kind ? { kind: a.kind } : {}) }));
      return { data: result, projectDir: dir };
    },
  });

}
