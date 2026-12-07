import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ALLOWED_BINARIES, findBinary, installHint } from '@motion-graphics-mcp/core';
import { ffmpegVersion, availableEncoders } from '@motion-graphics-mcp/ffmpeg';
import { exportCompatibility, exportEasing } from '@motion-graphics-mcp/exporters';
import { PRINCIPLES } from '@motion-graphics-mcp/motion-design';
import { listPresets, PRESETS } from '@motion-graphics-mcp/presets';
import { getRenderer, listRenderers, PLANNED_RENDERERS } from '@motion-graphics-mcp/renderers';
import { FORMAT_INFO, checkCompatibility, type OutputFormat } from '@motion-graphics-mcp/renderer-sdk';
import { ANIMATABLE_PROPERTIES, BLEND_MODES, CAMERA_PROPERTIES, LAYER_TYPES, NAMED_EASINGS, SCENE_SPEC_VERSION, sceneSpecJsonSchema, TRANSITION_TYPES } from '@motion-graphics-mcp/scene-schema';
import { runProcess } from '@motion-graphics-mcp/core';
import { z } from 'zod';
import type { Session } from '../session.js';
import { defineTool, projectArg, READ_ONLY, targetArg, type ToolSpec } from '../toolkit.js';
import { TOOLSETS } from '../toolsets.js';

export function registerUtilityTools(server: McpServer, session: Session): void {
  const T = <S extends z.ZodRawShape>(spec: ToolSpec<S>) => defineTool(server, session, 'utilities', spec);

  T({
    name: 'list_renderers',
    title: 'List renderers',
    description: 'Renderers that are implemented and usable now, plus planned adapters with the reason they are not available yet.',
    input: {},
    annotations: READ_ONLY,
    handler: async () => ({
      data: {
        available: listRenderers().map((r) => {
          const c = r.capabilities();
          return { id: c.id, name: c.name, description: c.description, dimensions: c.dimensions, deterministic: c.deterministic, formats: c.formats, license: c.license, requires: c.requires };
        }),
        planned: PLANNED_RENDERERS,
      },
    }),
  });

  T({
    name: 'get_renderer_status',
    title: 'Renderer status',
    description: 'Check whether a renderer can run right now: dependency versions, formats available given installed encoders, and problems.',
    input: { renderer: z.string().default('svg-raster') },
    annotations: READ_ONLY,
    handler: async (a) => ({ data: await getRenderer(a.renderer).status() }),
  });

  T({
    name: 'list_capabilities',
    title: 'List capabilities',
    description: 'What the engine and a renderer support: per-feature support level (full/partial/none) with notes, output formats, layer types, animatable property paths per layer type, easings, transitions, blend modes, and the tool catalogue. schema: true adds the full SceneSpec JSON Schema.',
    input: { renderer: z.string().default('svg-raster'), schema: z.boolean().default(false) },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const caps = getRenderer(a.renderer).capabilities();
      return {
        data: {
          specVersion: SCENE_SPEC_VERSION,
          renderer: caps,
          formats: FORMAT_INFO,
          layerTypes: LAYER_TYPES,
          properties: { ...ANIMATABLE_PROPERTIES, camera: CAMERA_PROPERTIES },
          easings: { named: NAMED_EASINGS, parametric: ['{type:"cubicBezier",points:[x1,y1,x2,y2]}', '{type:"spring",stiffness,damping,mass,velocity}', '{type:"steps",count,position:"start"|"end"}'] },
          transitions: TRANSITION_TYPES,
          blendModes: BLEND_MODES,
          coordinateSystem: 'Composition pixels: [0,0] is the top-left corner, [width/2,height/2] the centre; +x right, +y down. Layer geometry is centred on the layer position (and anchor). Rotation in degrees clockwise; times in seconds.',
          tools: s.toolCatalog,
          toolsets: { enabled: TOOLSETS.filter((t) => s.toolsets.has(t)), disabled: TOOLSETS.filter((t) => !s.toolsets.has(t)) },
          ...(a.schema ? { sceneSpecSchema: sceneSpecJsonSchema() } : {}),
        },
      };
    },
  });

  T({
    name: 'list_presets',
    title: 'List presets',
    description: 'Animation presets and templates with category, the motion principles they demonstrate, JSON-Schema parameters, and paths to their rendered preview (contact sheet + MP4) in the repository.',
    input: { category: z.string().optional(), kind: z.enum(['layer', 'template']).optional() },
    annotations: READ_ONLY,
    handler: async (a) => {
      const list = listPresets({ ...(a.category ? { category: a.category } : {}), ...(a.kind ? { kind: a.kind } : {}) });
      return { data: { count: list.length, categories: [...new Set(PRESETS.map((p) => p.category))], presets: list } };
    },
  });

  T({
    name: 'check_dependencies',
    title: 'Check dependencies',
    description: 'Detect optional external programs (FFmpeg, FFprobe, Blender, Manim, Inkscape) with versions and install hints. Only allowlisted binaries are ever executed, without a shell.',
    input: {},
    annotations: READ_ONLY,
    handler: async () => {
      const results = await Promise.all(
        ALLOWED_BINARIES.map(async (name) => {
          const p = findBinary(name);
          let version: string | null = null;
          if (p) {
            if (name === 'ffmpeg' || name === 'ffprobe') version = await ffmpegVersion(name);
            else {
              const r = await runProcess(name, ['--version'], { timeoutMs: 20_000, maxOutputBytes: 64_000 }).catch(() => null);
              version = r ? (r.stdout.toString('utf8') || r.stderr).split('\n').find((l) => l.trim())?.trim() ?? null : null;
            }
          }
          return { name, found: !!p, path: p, version, ...(p ? {} : { hint: installHint(name) }) };
        }),
      );
      const encoders = results[0]?.found ? [...(await availableEncoders())].filter((e) => ['libx264', 'libvpx-vp9', 'prores_ks', 'gif', 'aac', 'libopus', 'png'].includes(e)) : [];
      const usedBy: Record<string, string> = { ffmpeg: 'video encoding (required for mp4/webm/mov/gif), audio decoding', ffprobe: 'render verification, media metadata', blender: 'planned 3D renderer (phase 3)', manim: 'planned math renderer (phase 3)', inkscape: 'not required (SVG is rasterised with bundled resvg)' };
      return { data: { node: process.version, platform: `${process.platform}-${process.arch}`, binaries: results.map((r) => ({ ...r, usedBy: usedBy[r.name] })), encoders } };
    },
  });

  T({
    name: 'get_export_compatibility',
    title: 'Export compatibility',
    description:
      'Report which features of a scene can go where: each video format (alpha/audio), and platforms (Lottie, React Native Reanimated, React Native Skia, CSS) with per-feature support, blockers and recommendations. Also maps each keyframe easing to CSS / Reanimated with the measured curve error. Cinematic scenes are often NOT convertible to interactive code; the report says so instead of pretending.',
    input: { project: projectArg, target: targetArg, easings: z.boolean().default(true) },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const caps = getRenderer().capabilities();
      const report = exportCompatibility(project, a.target, caps);
      let easingMap: unknown = undefined;
      if (a.easings) {
        const seen = new Map<string, ReturnType<typeof exportEasing>>();
        for (const c of project.compositions)
          for (const l of c.layers)
            for (const t of Object.values(l.tracks))
              for (let i = 0; i < t.keyframes.length - 1; i++) {
                const k = t.keyframes[i]!;
                const key = JSON.stringify(k.easing ?? 'easeInOutCubic');
                if (!seen.has(key)) seen.set(key, exportEasing(k.easing, (t.keyframes[i + 1]!.time - k.time) * 1000));
              }
        easingMap = [...seen.values()];
      }
      return { data: { ...report, ...(easingMap ? { easings: easingMap } : {}) }, projectDir: dir };
    },
  });

  T({
    name: 'list_motion_principles',
    title: 'Motion principles',
    description: 'The motion-design knowledge base used by critique_animation: classic animation principles, choreography, hierarchy, timing, UI motion, accessibility (reduced motion, flashing), performance; each with guidance, how it is detected and which tools implement it.',
    input: { category: z.enum(['classic', 'choreography', 'ui', 'accessibility', 'performance', 'storytelling']).optional() },
    annotations: READ_ONLY,
    handler: async (a) => ({ data: PRINCIPLES.filter((p) => !a.category || p.category === a.category) }),
  });

  T({
    name: 'check_render_compatibility',
    title: 'Check render compatibility',
    description: 'Before rendering: which features the scene uses and whether a renderer + format supports them (errors block rendering; warnings explain partial support), with alternatives.',
    input: { project: projectArg, target: targetArg, renderer: z.string().default('svg-raster'), format: z.enum(Object.keys(FORMAT_INFO) as [OutputFormat, ...OutputFormat[]]).default('mp4') },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const r = getRenderer(a.renderer);
      const report = checkCompatibility(project, a.target, r.capabilities(), a.format);
      const status = await r.status();
      if (!status.availableFormats.includes(a.format)) report.issues.push({ feature: 'format', severity: 'error', message: `${a.format} is not available on this machine: ${status.problems.join('; ')}`, locations: [], alternatives: [`Available: ${status.availableFormats.join(', ')}`] });
      report.compatible = !report.issues.some((i) => i.severity === 'error');
      return { data: report, projectDir: dir };
    },
  });

}
