import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { MgmError, uniqueId, slugify } from '@motion-graphics-mcp/core';
import { attributionReport, generateProceduralSvg, importAsset, PROCEDURAL_GENERATORS, registerGeneratedAsset, SUPPORTED_EXTENSIONS, writeProceduralSvg, type ProceduralGenerator } from '@motion-graphics-mcp/asset-manager';
import path from 'node:path';
import { z } from 'zod';
import type { Session } from '../session.js';
import { ASSET_KINDS } from '@motion-graphics-mcp/scene-schema';
import { defineTool, projectArg, READ_ONLY, WRITES, type ToolSpec } from '../toolkit.js';

export function registerAssetTools(server: McpServer, session: Session): void {
  const T = <S extends z.ZodRawShape>(spec: ToolSpec<S>) => defineTool(server, session, 'assets', spec);

  T({
    name: 'import_asset',
    title: 'Import asset',
    description: `Copy a local file (inside the authorized workspace) into the project's assets/ folder. Verifies the file signature, records SHA-256, size, dimensions/duration (via resvg/ffprobe/font parser) and license. Supported: ${SUPPORTED_EXTENSIONS.join(', ')}. Fonts become usable by fontFamily in text layers.`,
    input: {
      project: projectArg,
      source: z.string().describe('Path to the file inside the workspace'),
      name: z.string().optional(),
      id: z.string().optional(),
      license: z.object({ id: z.string().optional().describe('SPDX id, e.g. CC0-1.0, CC-BY-4.0, OFL-1.1, or "proprietary"'), attribution: z.string().nullable().optional(), url: z.string().nullable().optional() }).optional(),
      origin: z.string().optional().describe('Where the file originally came from (URL or description)'),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `import ${path.basename(a.source)}`, (p, d) =>
        importAsset(s.workspace, d, p, { source: a.source, ...(a.name ? { name: a.name } : {}), ...(a.id ? { id: a.id } : {}), ...(a.license ? { license: a.license } : {}), ...(a.origin ? { origin: a.origin } : {}) }),
      );
      const warnings = result.license.id === 'unknown' ? ['License is unknown: set it with update_asset_license before distributing renders'] : [];
      return { data: result, warnings, summary: `Imported ${result.kind} asset "${result.id}"`, projectDir: dir };
    },
  });

  T({
    name: 'list_assets',
    title: 'List assets',
    description: 'List project assets with kind, path, size, dimensions, source (imported/procedural) and license. attribution: true also returns the credits text.',
    input: { project: projectArg, kind: z.enum(ASSET_KINDS).optional(), attribution: z.boolean().default(false) },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const assets = project.assets.filter((x) => !a.kind || x.kind === a.kind);
      return { data: { assets, ...(a.attribution ? { attribution: attributionReport(project) } : {}) }, projectDir: dir };
    },
  });

  T({
    name: 'generate_procedural_asset',
    title: 'Generate procedural asset',
    description: `Generate an SVG asset with a deterministic, seeded algorithm (no AI, no network): ${Object.keys(PROCEDURAL_GENERATORS).join(', ')}. Recorded with source.type "procedural", the generator name and parameters, and license CC0-1.0. Use it as an image layer (assetId).`,
    input: {
      project: projectArg,
      generator: z.enum(Object.keys(PROCEDURAL_GENERATORS) as [ProceduralGenerator, ...ProceduralGenerator[]]),
      params: z.record(z.string(), z.unknown()).describe('Generator parameters; width and height are required'),
      name: z.string().optional(),
      id: z.string().optional(),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const schema = PROCEDURAL_GENERATORS[a.generator];
      const parsed = schema.safeParse(a.params);
      if (!parsed.success) throw new MgmError('INVALID_INPUT', `Invalid ${a.generator} params: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      const { svg, width, height } = generateProceduralSvg(a.generator, parsed.data);
      const { result, dir } = await s.mutate(a.project, `generate ${a.generator}`, (p, d) => {
        const id = a.id ?? uniqueId(slugify(a.name ?? a.generator), new Set(p.assets.map((x) => x.id)));
        const rel = writeProceduralSvg(d, id, svg);
        return registerGeneratedAsset(d, p, { id, name: a.name ?? a.generator, relPath: rel, kind: 'svg', mime: 'image/svg+xml', width, height, tool: `motion-graphics-mcp/procedural:${a.generator}`, prompt: JSON.stringify(parsed.data) });
      });
      return { data: result, summary: `Generated ${a.generator} → ${result.path}`, projectDir: dir };
    },
  });

  T({
    name: 'update_asset_license',
    title: 'Update asset license',
    description: 'Record or correct an asset\'s license (SPDX id), attribution text and source URL. License data feeds attribution exports and QA warnings.',
    input: { project: projectArg, assetId: z.string(), license: z.string().min(1), attribution: z.string().nullable().optional(), url: z.string().nullable().optional() },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `license ${a.assetId}`, (p) => {
        const asset = p.assets.find((x) => x.id === a.assetId);
        if (!asset) throw new MgmError('NOT_FOUND', `Asset "${a.assetId}" not found`, { hint: `Assets: ${p.assets.map((x) => x.id).join(', ') || '(none)'}` });
        asset.license = { id: a.license, attribution: a.attribution ?? asset.license.attribution, url: a.url ?? asset.license.url };
        return asset;
      });
      return { data: result, projectDir: dir };
    },
  });
}
