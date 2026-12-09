import fs from 'node:fs';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createEngineContext } from '@motion-graphics-mcp/animation-engine';
import { importAsset, sha256File } from '@motion-graphics-mcp/asset-manager';
import { ensureProjectDirs, getComposition, isProjectDir, MgmError, newProject, projectIds, removeSlot, saveProject, setSlot, slugify, uniqueId } from '@motion-graphics-mcp/core';
import { compareWithSkottie, exportLottie, fontWarnings, gridPng, hasTextLayers, importLottie, loadFont, matchFonts, normalizeLegacyColors, probeSlots, resolveSlots, sampleFrames, skottieFonts, SkottiePlayer, validateLottie, verifyLottie, verifySlots, type BakedProperty, type ImportedImage, type ImportedSlot, type LottieFontUse, type LottieImportResult, type LottieValidation, type ProbedSlot, type SampledProperty, type SkottieFont } from '@motion-graphics-mcp/lottie';
import { AssetSchema, SceneSchema, SLOT_PROPERTIES, type Asset, type Project, type SlotProperty } from '@motion-graphics-mcp/scene-schema';
import { checkSlots } from '@motion-graphics-mcp/visual-qa';
import { z } from 'zod';
import type { Session } from '../session.js';
import { compositionArg, confirmArg, defineTool, projectArg, READ_ONLY, REMOVES, targetArg, WRITES, type ToolSpec } from '../toolkit.js';

/** Lottie files larger than this are refused (a typical UI animation is well under 1 MB). */
const MAX_LOTTIE_BYTES = 50 * 1024 * 1024;

function readLottieFile(session: Session, input: string): { file: string; text: string; json: unknown } {
  const file = session.workspace.resolve(input);
  if (!fs.existsSync(file)) throw new MgmError('NOT_FOUND', `No file at ${input}`);
  const size = fs.statSync(file).size;
  if (size > MAX_LOTTIE_BYTES) throw new MgmError('INVALID_INPUT', `${input} is ${(size / 1048576).toFixed(1)} MB; the limit is ${MAX_LOTTIE_BYTES / 1048576} MB`);
  const text = fs.readFileSync(file, 'utf8');
  try {
    return { file, text, json: JSON.parse(text) };
  } catch (err) {
    throw new MgmError('INVALID_INPUT', `${input} is not JSON: ${(err as Error).message}`, { hint: 'Pass a Lottie .json file (dotLottie .lottie archives are not supported yet).' });
  }
}

/** Font files named in a tool's `fonts` argument, resolved inside the workspace. */
function fontFiles(session: Session, inputs: string[] | undefined): string[] {
  return (inputs ?? []).map((input) => {
    const file = session.workspace.resolve(input);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new MgmError('NOT_FOUND', `No font file at ${input}`);
    return file;
  });
}

const fontsInput = z
  .array(z.string())
  .max(32)
  .optional()
  .describe('Font files (.ttf/.otf) in the workspace for the file\'s text layers. The built-in Poppins weights are always supplied; Skottie draws a family it is not given with another font');

/** The file's fonts and which supplied font serves each, plus warnings, when it has text layers. */
function fontReport(json: unknown, fonts: SkottieFont[]): { fonts?: LottieFontUse[]; warnings: string[] } {
  const uses = matchFonts(json, fonts);
  if (!hasTextLayers(json)) return uses.length ? { fonts: uses, warnings: [] } : { warnings: [] };
  return { fonts: uses, warnings: fontWarnings(uses) };
}

/** Keep the validation payload short: counts plus the first issues. */
function validationSummary(v: LottieValidation, limit = 20) {
  return {
    spec: v.spec,
    valid: v.valid,
    errorCount: v.errors.length,
    warningCount: v.warnings.length,
    errors: v.errors.slice(0, limit),
    warnings: v.warnings.slice(0, limit),
    playerExtensions: v.extensions,
  };
}

/** Group per-frame samples by layer and reason; per-glyph text animator samples collapse into one entry. */
function sampledSummary(sampled: BakedProperty[]) {
  const out = new Map<string, { layerId: string | null; reason: string; properties: string[] }>();
  for (const s of sampled) {
    const property = /^glyph \d+ /.test(s.property) ? 'text animators (per glyph)' : s.property;
    const key = `${s.layerId}|${s.reason}`;
    const entry = out.get(key) ?? { layerId: s.layerId, reason: s.reason, properties: [] };
    if (!entry.properties.includes(property)) entry.properties.push(property);
    out.set(key, entry);
  }
  return [...out.values()];
}

/** Imported per-frame samples grouped by layer and reason. */
function importSampledSummary(sampled: SampledProperty[]) {
  const out = new Map<string, { layerId: string; reason: string; properties: string[] }>();
  for (const x of sampled) {
    const key = `${x.layerId}|${x.reason}`;
    const entry = out.get(key) ?? { layerId: x.layerId, reason: x.reason, properties: [] };
    if (!entry.properties.includes(x.property)) entry.properties.push(x.property);
    out.set(key, entry);
  }
  return [...out.values()];
}

/** Write imported images into the project's assets/image folder and register them. */
function addImportedImages(project: Project, dir: string, images: ImportedImage[], lottieFile: string): Asset[] {
  return images.map((img) => {
    const rel = `assets/image/${img.id}.${img.extension}`;
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, img.data);
    const asset = AssetSchema.parse({
      id: img.id,
      name: img.name,
      kind: 'image',
      path: rel,
      mime: img.mime,
      bytes: img.data.length,
      sha256: sha256File(abs),
      width: img.width,
      height: img.height,
      source: { type: 'imported', origin: `${lottieFile}${img.origin === 'embedded' ? ' (embedded image)' : ` (${img.origin})`}`, tool: 'import_lottie' },
      createdAt: new Date().toISOString(),
    });
    project.assets.push(asset);
    return asset;
  });
}

/**
 * Font files passed to import_lottie whose family the file's text uses become font assets of the project
 * (unless it has that family and weight already), so the text is drawn and placed with them.
 */
async function addSuppliedFonts(session: Session, project: Project, dir: string, json: unknown, files: string[], lottieFile: string): Promise<{ added: Asset[]; unused: string[] }> {
  const families = new Set(matchFonts(json, []).map((u) => u.family.toLowerCase()));
  const added: Asset[] = [];
  const unused: string[] = [];
  for (const file of files) {
    const font = loadFont(file, 'supplied');
    if (!families.has(font.family.toLowerCase())) {
      unused.push(`${path.basename(file)} (${font.family})`);
      continue;
    }
    const has = project.assets.some((x) => x.kind === 'font' && String(x.metadata.fontFamily ?? '').toLowerCase() === font.family.toLowerCase() && x.metadata.fontWeight === font.weight);
    if (!has) added.push(await importAsset(session.workspace, dir, project, { source: file, origin: `${path.relative(session.workspace.primaryRoot, file)} (font for ${lottieFile})` }));
  }
  return { added, unused };
}

export function registerLottieTools(server: McpServer, session: Session): void {
  const T = <S extends z.ZodRawShape>(spec: ToolSpec<S>) => defineTool(server, session, 'lottie', spec);

  T({
    name: 'set_slot',
    title: 'Set slot',
    description: `Make a value editable at runtime in the exported Lottie file (a Lottie slot), so an app can change it without a new file: a brand colour, an opacity, a position. One slot drives one or more properties of the same kind: fill or stroke.paint (solid colours), opacity, stroke.width, transform.rotation, transform.position, transform.scale, or text.content (the string of a text layer; exported only with export_lottie text: "native"). The targets must not be animated and must hold the same value now (it becomes the default). Creates the slot, or replaces the one with the same id. export_lottie writes each target with the slot id and its value, so players without slot support draw the default, and checks each slot by changing it in Skottie. Checked in Skottie only; test other players before relying on them.`,
    input: {
      project: projectArg,
      compositionId: compositionArg,
      id: z.string().describe('Slot id apps use in code: letters, digits and underscores, starting with a letter or underscore'),
      label: z.string().max(120).optional().describe('Human-readable name, e.g. "Brand colour"'),
      targets: z.array(z.object({ layerId: z.string(), property: z.enum(Object.keys(SLOT_PROPERTIES) as [SlotProperty, ...SlotProperty[]]) })).min(1),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { result, dir } = await s.mutate(a.project, `slot ${a.id}`, (p) => {
        const r = setSlot(p, a.compositionId, { id: a.id, targets: a.targets, ...(a.label !== undefined ? { label: a.label } : {}) });
        const comp = getComposition(p, a.compositionId);
        const issues = checkSlots(comp).filter((i) => i.location === `${comp.id}/slots/${a.id}` || i.message.includes(`slot "${a.id}"`));
        const errors = issues.filter((i) => i.severity === 'error');
        if (errors.length) throw new MgmError('INVALID_INPUT', `Slot "${a.id}" cannot be exported: ${errors.map((e) => e.message).join('; ')}`, { hint: errors[0]!.fix ?? 'Change the targets.' });
        return { ...r, composition: comp.id, warnings: issues.map((i) => i.message) };
      });
      const { warnings, ...data } = result;
      return { summary: `${data.replaced ? 'Replaced' : 'Created'} slot "${a.id}" with ${a.targets.length} target(s) in ${data.composition}`, data, warnings, projectDir: dir };
    },
  });

  T({
    name: 'remove_slot',
    title: 'Remove slot',
    description: 'Remove a slot: the next export_lottie writes its targets as plain values. Apps that set the slot by id will no longer change anything. Destructive: requires confirm: true. Undo with restore_project_revision.',
    input: { project: projectArg, compositionId: compositionArg, id: z.string(), confirm: confirmArg },
    annotations: REMOVES,
    handler: async (a, s) => {
      if (a.confirm !== true) throw new MgmError('CONFIRMATION_REQUIRED', `Removing slot "${a.id}" requires confirm: true`, { hint: 'Call again with confirm: true. It can be undone with restore_project_revision.' });
      const { result, dir } = await s.mutate(a.project, `remove slot ${a.id}`, (p) => removeSlot(p, a.compositionId, a.id));
      return { summary: `Removed slot "${a.id}"`, data: { removed: result }, projectDir: dir };
    },
  });

  T({
    name: 'export_lottie',
    title: 'Export Lottie',
    description:
      'Export one composition to Lottie JSON (bodymovin 5.12 / Lottie 1.0) for lottie-web, lottie-ios/android, lottie-react-native and Skottie. Exports shapes, paths and morphs, fills, strokes, gradients, trim paths, dashes, transforms and parenting, groups (with clip and opacity), track mattes (alpha/luma, inverted), blend modes, text (as glyph outlines by default, text animators included; or, with text: "native", as native text layers that need the fonts shipped with the app), camera, motion paths, loops and modifiers. Easings become cubic-bezier keyframes within a measured tolerance; what has no Lottie equivalent (springs that need too many pieces, bounce, colour blending, loops) is sampled per frame. Images, video, particles, nested compositions, effects (blur, shadow, glow) and motion blur are not exported: the report lists every omission per layer. The file is checked against the official Lottie schema, and with verify (default) frames are rendered with Skottie and compared with the engine; the worst frame comes back as an image (reference | Lottie | difference).',
    input: {
      project: projectArg,
      target: targetArg.describe('Composition id, or "sequence" when the project has a single scene'),
      output: z.string().optional().describe('Output .json path inside the workspace (default <project>/exports/<target>-r<revision>.json)'),
      overwrite: z.boolean().optional().describe('Required to replace an existing file'),
      verify: z.boolean().default(true).describe('Render frames with Skottie and compare them with the engine'),
      verifyFrames: z.number().int().min(1).max(60).default(8).describe('Frames compared, spread evenly over the animation'),
      pretty: z.boolean().default(false).describe('Indent the JSON (larger file)'),
      text: z
        .enum(['outlines', 'native'])
        .default('outlines')
        .describe('outlines (default): text becomes glyph shapes, self-contained. native: text layers stay text (smaller, editable at runtime with text slots), but the app must ship the font files listed in the report, and the file uses the text layer extension outside Lottie 1.0. Layers native text cannot express (text animators, gradients, trims, animated size or spacing, letter spacing on centred or right-aligned text) fall back to outlines, each with the reason'),
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { dir, project } = s.load(a.project);
      const { animation, report } = exportLottie(project, dir, { target: a.target, text: a.text });
      const validation = validateLottie(animation);
      const name = `${a.target === 'sequence' ? report.composition : a.target}-r${project.revision}.json`;
      const file = s.outputPath(a.output, path.join(dir, 'exports', name), a.overwrite);
      const text = JSON.stringify(animation, null, a.pretty ? 2 : undefined);
      fs.writeFileSync(file, text);
      const warnings: string[] = [];
      if (!validation.valid) warnings.push(`The file has ${validation.errors.length} schema error(s); some players may reject it.`);
      for (const o of report.omitted) warnings.push(`Not exported${o.layerId ? ` (${o.layerId})` : ''}: ${o.detail}`);
      for (const o of report.approximated) warnings.push(`Approximated${o.layerId ? ` (${o.layerId})` : ''}: ${o.detail}`);
      if (report.fonts.length) warnings.push(`Native text: the app must ship ${report.fonts.map((f) => `${f.family} ${f.style} (${f.file})`).join(', ')}; without them players draw another font or no text.`);
      let verification: Record<string, unknown> | null = null;
      const images: Array<{ data: Buffer; mime: 'image/png' }> = [];
      if (a.verify) {
        const v = await verifyLottie({ project, projectDir: dir, animation, report, samples: a.verifyFrames });
        verification = { passed: v.passed, player: v.player, reference: v.reference, thresholds: v.thresholds, worst: v.worst, frames: v.frames, playerWarnings: v.playerWarnings };
        images.push({ data: v.worstImage, mime: 'image/png' });
        if (!v.passed) warnings.push(`Skottie and the engine disagree beyond the thresholds (worst frame ${v.worst.frame}: ${(v.worst.differentRatio * 100).toFixed(2)}% of pixels). The image shows reference | Lottie | difference.`);
        if (report.slots.length) {
          const probes = await verifySlots({ project, projectDir: dir, animation, report });
          verification.slots = probes.map(({ image: _i, ...probe }) => probe);
          verification.passed = v.passed && probes.every((p) => p.passed);
          for (const p of probes) {
            if (!p.found) warnings.push(`Slot "${p.slot}": Skottie found no such slot in the file.`);
            else if (!p.passed) {
              warnings.push(`Slot "${p.slot}": with the slot set to ${JSON.stringify(p.probe)}, Skottie and the engine disagree on frame ${p.frame} (${(p.comparison.differentRatio * 100).toFixed(2)}% of pixels). The image shows reference | Lottie | difference.`);
              images.push({ data: p.image, mime: 'image/png' });
            } else if (!p.changed) warnings.push(`Slot "${p.slot}": the probe value did not change frame ${p.frame} (is the target visible then?), so the check proves nothing.`);
          }
        }
      }
      const omittedLayers = report.omitted.filter((o) => o.scope === 'layer').length;
      return {
        summary: `Lottie ${report.width}x${report.height} @${report.fps}fps, ${report.frames} frames, ${(text.length / 1024).toFixed(1)} KB → ${file}${report.slots.length ? `, ${report.slots.length} slot(s)` : ''}${report.fonts.length ? `, native text in ${report.fonts.length} font(s)` : ''}${omittedLayers ? ` (${omittedLayers} layer(s) omitted)` : ''}`,
        data: {
          file,
          bytes: text.length,
          composition: report.composition,
          width: report.width,
          height: report.height,
          fps: report.fps,
          frames: report.frames,
          durationSeconds: report.durationSeconds,
          layers: report.layers,
          keyframes: report.keyframes,
          omitted: report.omitted,
          approximated: report.approximated,
          sampled: sampledSummary(report.sampled),
          slots: report.slots,
          text: report.text,
          ...(report.fonts.length ? { fonts: report.fonts } : {}),
          validation: validationSummary(validation),
          verification,
        },
        warnings,
        images,
        projectDir: dir,
      };
    },
  });

  T({
    name: 'import_lottie',
    title: 'Import Lottie',
    description:
      'Turn a Lottie JSON file (After Effects/Bodymovin, LottieFiles, or export_lottie) into an editable project: layers, shape groups, paths, rectangles, ellipses, stars, fills, strokes, gradients, dashes, trim paths, masks, track mattes (alpha/luma), parenting, precompositions (time offset and stretch), solids, images, text (editable text layers: font, size, line height, alignment, text boxes, fill and stroke, and text that changes over time), blend modes, markers and slots (each slot is read with its value; slots on fills, stroke colour and width, opacity, position, scale and rotation stay editable). Keyframes keep their bezier easing; curved motion becomes a motion path; what SceneSpec cannot express exactly (colour blending, per-dimension easing, animated group transforms under a shared fill) is sampled per frame and listed. Text animators, text on a path, effects, layer styles, repeaters, expressions and time remapping are not imported: the report lists every omission and approximation. Text needs its fonts: pass the font files in fonts and those the text uses become font assets; a family the project lacks keeps its name and is drawn with Poppins until the font is imported. Creates a new project (dir) or adds the compositions to an existing one (project). With verify (default) the imported composition is rendered by the engine and compared frame by frame with Skottie playing the original file, and each editable slot is changed in both and compared again (Skottie gets the built-in fonts, the project\'s font assets and any files passed in fonts); the worst frame comes back as an image (engine | Skottie | difference).',
    input: {
      file: z.string().describe('Path to a Lottie .json file inside the workspace'),
      project: z.string().optional().describe('Add the compositions to this existing project instead of creating one'),
      dir: z.string().optional().describe('Directory for the new project (relative to the workspace root; default: a slug of the name)'),
      name: z.string().min(1).max(120).optional().describe('Name of the new project and main composition (default: the file\'s name)'),
      addScene: z.boolean().default(false).describe('When adding to an existing project, also append a scene that plays the imported composition'),
      verify: z.boolean().default(true).describe('Render frames with the engine and with Skottie and compare them'),
      verifyFrames: z.number().int().min(1).max(60).default(8).describe('Frames compared, spread evenly over the animation'),
      fonts: fontsInput,
    },
    annotations: WRITES,
    handler: async (a, s) => {
      const { file, json } = readLottieFile(s, a.file);
      const extraFonts = fontFiles(s, a.fonts);
      const baseDir = path.dirname(file);
      const loadFile = (rel: string): Buffer | null => {
        try {
          const abs = s.workspace.resolve(rel, baseDir);
          return fs.existsSync(abs) && fs.statSync(abs).isFile() ? fs.readFileSync(abs) : null;
        } catch {
          return null;
        }
      };
      const fileName = path.basename(file).replace(/\.json$/i, '');
      const lottieName = (json as { nm?: unknown }).nm;
      const name = a.name ?? (typeof lottieName === 'string' && lottieName.trim() ? lottieName.trim().slice(0, 120) : fileName);

      let dir: string;
      let project: Project;
      let result: LottieImportResult;
      let assets: Asset[];
      let fontAssets: { added: Asset[]; unused: string[] } = { added: [], unused: [] };
      if (a.project) {
        const out = await s.mutate(a.project, `import Lottie ${path.basename(file)}`, async (p, d) => {
          const supplied = await addSuppliedFonts(s, p, d, json, extraFonts, path.relative(s.workspace.primaryRoot, file));
          const r = importLottie(json, { name, taken: projectIds(p), loadFile, fonts: createEngineContext(p, d).fonts });
          p.compositions.push(...r.compositions);
          if (a.addScene) p.scenes.push(SceneSchema.parse({ id: uniqueId(`${r.mainCompositionId}-scene`, projectIds(p)), name: r.compositions[0]!.name, compositionId: r.mainCompositionId }));
          return { r, supplied, added: addImportedImages(p, d, r.images, path.relative(s.workspace.primaryRoot, file)) };
        });
        ({ dir, project } = out);
        result = out.result.r;
        assets = out.result.added;
        fontAssets = out.result.supplied;
      } else {
        dir = s.workspace.resolve(a.dir ?? slugify(name));
        if (isProjectDir(dir)) throw new MgmError('CONFLICT', `A project already exists at ${dir}`, { hint: 'Pass project to add the animation to it, or choose another dir.' });
        if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) throw new MgmError('CONFLICT', `Directory ${dir} is not empty`, { hint: 'Choose an empty or new directory.' });
        const draft = newProject({ name });
        draft.compositions = [];
        draft.scenes = [];
        const existed = fs.existsSync(dir);
        ensureProjectDirs(dir);
        try {
          fontAssets = await addSuppliedFonts(s, draft, dir, json, extraFonts, path.relative(s.workspace.primaryRoot, file));
          result = importLottie(json, { name, taken: projectIds(draft), loadFile, fonts: createEngineContext(draft, dir).fonts });
        } catch (err) {
          // Leave no half-made project behind (font files already copied in).
          fs.rmSync(dir, { recursive: true, force: true });
          if (existed) fs.mkdirSync(dir, { recursive: true });
          throw err;
        }
        draft.compositions.push(...result.compositions);
        draft.scenes.push(SceneSchema.parse({ id: uniqueId(`${result.mainCompositionId}-scene`, projectIds(draft)), name: result.compositions[0]!.name, compositionId: result.mainCompositionId }));
        assets = addImportedImages(draft, dir, result.images, path.relative(s.workspace.primaryRoot, file));
        project = saveProject(dir, draft, `import Lottie ${path.basename(file)}`);
        s.currentDir = dir;
      }

      const { report } = result;
      const src0 = report.source;
      const warnings: string[] = [];
      for (const n of report.omitted) warnings.push(`Not imported (${n.feature}${n.layers.length ? `: ${n.layers.join(', ')}` : ''}): ${n.detail}`);
      for (const n of report.approximated) warnings.push(`Approximated (${n.feature}${n.layers.length ? `: ${n.layers.join(', ')}` : ''}): ${n.detail}`);
      if (fontAssets.unused.length) warnings.push(`Not imported, no text in the file uses their family: ${fontAssets.unused.join(', ')}.`);
      let verification: unknown = null;
      const images: Array<{ data: Buffer; mime: 'image/png' }> = [];
      if (a.verify) {
        // Skottie draws the 0..255 colours of old Bodymovin files as white; compare with the colours lottie-web shows.
        const legacy = normalizeLegacyColors(json);
        const fonts = skottieFonts({ project, projectDir: dir, files: extraFonts });
        // The import's own notes already name missing fonts; here only the list of what served each.
        const fontInfo = fontReport(json, fonts);
        const v = await compareWithSkottie({ project, projectDir: dir, compositionId: result.mainCompositionId, animation: legacy.animation, fps: report.source.fps, frames: sampleFrames(report.source.frames, a.verifyFrames), fonts });
        const ver: Record<string, unknown> = { passed: v.passed, player: `Skottie (canvaskit-wasm 0.42.0) playing the original file${legacy.scaled ? ', with its 0-255 colours scaled to 0-1 as lottie-web reads them' : ''}`, reference: 'svg-raster render of the imported composition', thresholds: v.thresholds, worst: v.worst, frames: v.frames, playerWarnings: v.playerWarnings, ...(fontInfo.fonts ? { fonts: fontInfo.fonts } : {}) };
        images.push({ data: v.worstImage, mime: 'image/png' });
        if (!v.passed) {
          const cause = report.omitted.length || report.approximated.length ? ' Omitted and approximated features above explain differences they touch.' : '';
          warnings.push(`The imported composition and Skottie disagree beyond the thresholds (worst frame ${v.worst.frame}: ${(v.worst.differentRatio * 100).toFixed(2)}% of pixels). The image shows engine | Skottie | difference.${cause}`);
        }
        // Each editable slot: change it in Skottie and on its targets; the frames must still agree.
        const editable = report.slots.filter((x): x is ImportedSlot & ProbedSlot => x.editable && x.default !== undefined);
        if (editable.length) {
          const probes = await probeSlots({ project, projectDir: dir, compositionId: result.mainCompositionId, animation: legacy.animation, fps: src0.fps, frames: src0.frames, slots: editable, fonts });
          ver.slots = probes.map(({ image: _i, ...probe }) => probe);
          for (const p of probes) {
            if (!p.passed) {
              ver.passed = false;
              warnings.push(`Slot "${p.slot}": ${p.found ? `with the slot set to ${JSON.stringify(p.probe)}, the imported composition and Skottie differ (frame ${p.frame}: ${(p.comparison.differentRatio * 100).toFixed(2)}% of pixels); the image shows engine | Skottie | difference` : 'Skottie found no slot of that id and type in the file'}.`);
              images.push({ data: p.image, mime: 'image/png' });
            } else if (!p.changed) warnings.push(`Slot "${p.slot}": the probe value did not change frame ${p.frame}, so the probe proves nothing for it.`);
          }
        }
        verification = ver;
      }
      const src = report.source;
      const editableSlots = report.slots.filter((x) => x.editable).length;
      return {
        summary: `Imported ${path.basename(file)} (${src.width}x${src.height} @${src.fps}fps, ${src.frames} frames) as composition "${result.mainCompositionId}" with ${report.layerCount} layer(s)${report.compositions.length > 1 ? ` and ${report.compositions.length - 1} precomposition(s)` : ''}${report.slots.length ? `, ${editableSlots}/${report.slots.length} slot(s) editable` : ''} → ${dir}${a.verify ? ((verification as { passed: boolean }).passed ? '; matches Skottie' : '; differs from Skottie') : ''}`,
        data: {
          projectDir: dir,
          composition: result.mainCompositionId,
          compositions: report.compositions,
          layerCount: report.layerCount,
          source: { file, ...src },
          images: assets.map((x) => ({ id: x.id, path: x.path, width: x.width, height: x.height })),
          ...(report.fonts.length ? { fonts: report.fonts } : {}),
          ...(fontAssets.added.length ? { fontAssets: fontAssets.added.map((x) => ({ id: x.id, path: x.path, family: x.metadata.fontFamily, weight: x.metadata.fontWeight })) } : {}),
          omitted: report.omitted,
          approximated: report.approximated,
          sampled: importSampledSummary(report.sampled),
          ...(report.slots.length ? { slots: report.slots } : {}),
          verification,
          next: a.project && !a.addScene ? `Place it with add_layer (type "composition", compositionId "${result.mainCompositionId}"), or open it directly with preview_scene.` : 'Inspect the layers with inspect_project, then edit them like any other project.',
        },
        warnings,
        images,
        projectDir: dir,
      };
    },
  });

  T({
    name: 'validate_lottie',
    title: 'Validate Lottie',
    description:
      'Check a Lottie JSON file against the official Lottie 1.0 JSON schema (lottie-specs) and load it in Skottie. Returns schema errors and warnings with JSON paths and spec links, the bodymovin extensions it relies on, size, frame rate and duration, and its slots (id, value type, how many properties use each, and the value). For text layers it lists which font Skottie uses for each of the file\'s fonts: the built-in Poppins weights and any files passed in fonts. Works on any Lottie file in the workspace, not only exported ones.',
    input: {
      file: z.string().describe('Path to a Lottie .json file inside the workspace'),
      fonts: fontsInput,
    },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { file, text, json } = readLottieFile(s, a.file);
      const fonts = skottieFonts({ files: fontFiles(s, a.fonts) });
      const validation = validateLottie(json);
      const fileSlots = resolveSlots(json).slots;
      let player: unknown;
      let slotTypes: Record<string, string> = {};
      try {
        const p = await SkottiePlayer.open(text, { fonts });
        player = { loads: true, ...p.info, warnings: p.warnings };
        if (fileSlots.length) {
          for (const [type, ids] of Object.entries(p.slotIds())) for (const id of ids) slotTypes[id] = type;
        }
        p.dispose();
      } catch (err) {
        player = { loads: false, error: (err as Error).message };
        slotTypes = {};
      }
      const warnings = validation.valid ? [] : [`${validation.errors.length} schema error(s)`];
      const fontInfo = fontReport(json, fonts);
      warnings.push(...fontInfo.warnings);
      const slots = fileSlots.map((x) => ({ id: x.id, type: slotTypes[x.id] ?? null, properties: x.properties, inTable: x.inTable, ...(x.inTable ? { value: x.value } : {}) }));
      for (const x of slots) if (x.properties === 0) warnings.push(`Slot "${x.id}" is in the slots table but no property uses it.`);
      return { summary: `${validation.valid ? 'Valid' : 'Invalid'} Lottie (${validation.errors.length} errors, ${validation.warnings.length} warnings${slots.length ? `, ${slots.length} slot(s)` : ''}): ${file}`, data: { file, bytes: text.length, validation: validationSummary(validation, 50), player, ...(fontInfo.fonts ? { fonts: fontInfo.fonts } : {}), ...(slots.length ? { slots } : {}) }, warnings };
    },
  });

  T({
    name: 'preview_lottie',
    title: 'Preview Lottie',
    description:
      'Render frames of a Lottie JSON file with Skottie (Skia\'s Lottie player) and return them as one contact-sheet image, so you can see what a Lottie file actually shows. Transparent areas appear as a checkerboard. Text layers are drawn with the built-in Poppins weights and any font files passed in fonts; a family not supplied is drawn with another font, and a warning says so. Works on any Lottie file in the workspace.',
    input: {
      file: z.string().describe('Path to a Lottie .json file inside the workspace'),
      frames: z.array(z.number().int().min(0)).max(16).optional().describe('Frame numbers to render (default: evenly spaced)'),
      count: z.number().int().min(1).max(16).default(6).describe('Number of evenly spaced frames when frames is not given'),
      thumbWidth: z.number().int().min(64).max(1280).default(360),
      columns: z.number().int().min(1).max(8).default(3),
      fonts: fontsInput,
    },
    annotations: READ_ONLY,
    handler: async (a, s) => {
      const { file, text, json } = readLottieFile(s, a.file);
      const fonts = skottieFonts({ files: fontFiles(s, a.fonts) });
      const fontInfo = fontReport(json, fonts);
      const player = await SkottiePlayer.open(text, { fonts });
      try {
        const { width, height, frames: total } = player.info;
        if (width < 1 || height < 1 || width * height > 8192 * 8192) throw new MgmError('INVALID_INPUT', `Unsupported Lottie size ${width}x${height}`);
        const frames = (a.frames ?? sampleFrames(total, a.count)).map((f) => Math.min(f, Math.max(0, total - 1)));
        const images = frames.map((f) => ({ rgba: player.renderFrame(f), width, height }));
        const sheet = gridPng(images, Math.min(a.thumbWidth, width), a.columns, true);
        return {
          summary: `${frames.length} frame(s) of ${file} (${width}x${height}, ${player.info.fps} fps, ${total} frames)`,
          data: { file, ...player.info, frames, sheet: { width: sheet.width, height: sheet.height }, playerWarnings: player.warnings, ...(fontInfo.fonts ? { fonts: fontInfo.fonts } : {}) },
          warnings: fontInfo.warnings,
          images: [{ data: sheet.png, mime: 'image/png' }],
        };
      } finally {
        player.dispose();
      }
    },
  });
}
