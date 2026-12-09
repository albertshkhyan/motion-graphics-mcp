# Architecture

This document explains how motion-graphics-mcp is built so contributors can find their way around. Decisions and their rationale are in [docs/adr](docs/adr).

```
           MCP client (Claude Code, Cursor, …)
                      │ stdio (JSON-RPC)
┌─────────────────────▼──────────────────────────────────────────────┐
│ apps/mcp-server   66 tools · Zod input schemas · {ok,data,warnings,│
│                   error} envelope · session (open project, per-dir  │
│                   lock) · render job queue · activity log           │
└──────┬───────────────┬───────────────┬──────────────┬──────────────┘
       │ edit          │ render         │ QA           │ export
┌──────▼──────┐ ┌──────▼───────┐ ┌──────▼──────┐ ┌─────▼──────┐
│ core        │ │ renderers    │ │ visual-qa   │ │ exporters  │
│ operations  │ │  svg-raster  │ │ motion-     │ │ lottie     │
│ store/hist. │ │ renderer-sdk │ │  design     │ │            │
│ sandbox     │ └──────┬───────┘ └──────┬──────┘ └─────┬──────┘
│ process     │        │                │              │
└──────┬──────┘ ┌──────▼────────────────▼──────────────▼──────┐
       │        │ animation-engine   evaluate(project, t) → render tree │
       │        │ text (opentype) · morph · particles · camera · masks  │
       │        └──────┬───────────────────────────────────────────────┘
┌──────▼───────────────▼──────┐   ┌──────────────────────┐
│ scene-schema · timeline     │   │ integrations/ffmpeg  │──▶ ffmpeg / ffprobe
│ (Zod SceneSpec, easing,     │   │ (allowlisted, no     │
│  colour, noise, tracks)     │   │  shell, timeouts)    │
└─────────────────────────────┘   └──────────────────────┘
```

## SceneSpec (`project.mgm.json`)

```jsonc
{
  "specVersion": "1.0.0",
  "id": "promo", "name": "Promo", "revision": 12,
  "compositions": [{
    "id": "main", "width": 1920, "height": 1080, "fps": 30, "duration": 5,
    "background": "#0b0b12",                // colour | gradient | "transparent"
    "camera": { "position": null, "zoom": 1, "rotation": 0, "tracks": {} },
    "motionBlur": { "enabled": false, "shutterAngle": 180, "samples": 8 },
    "audio": [{ "id": "music", "assetId": "track", "start": 0, "volume": 0.8, "fadeOut": 1 }],
    "markers": [{ "id": "hit", "time": 1.2, "label": "logo hit", "kind": "cue" }],
    "layers": [{
      "id": "title", "type": "text",
      "text": { "content": "Hello", "fontFamily": "Poppins", "fontWeight": 700, "fontSize": 120 },
      "transform": { "position": [960, 540], "anchor": [0, 0], "scale": [1, 1], "rotation": 0 },
      "opacity": 1, "inPoint": 0, "outPoint": null, "blendMode": "normal",
      "effects": [{ "type": "glow", "radius": 20, "color": "#7c3aed", "strength": 0.8 }],
      "mask": null, "parentId": null,
      "tracks": {
        "opacity": { "keyframes": [{ "time": 0, "value": 0, "easing": "easeOutCubic" }, { "time": 0.6, "value": 1 }], "loop": "none", "modifiers": [] },
        "transform.position": { "keyframes": [/* … */], "modifiers": [{ "type": "wiggle", "frequency": 2, "amplitude": 4, "seed": 1 }] }
      },
      "animators": [{ "unit": "char", "start": 0, "stagger": 0.04, "from": { "opacity": 0, "offset": [0, 40] } }]
    }]
  }],
  "scenes": [{ "id": "intro", "compositionId": "main", "duration": null, "transitionIn": { "type": "cut", "duration": 0 } }],
  "assets": [{ "id": "track", "kind": "audio", "path": "assets/audio/track.wav", "sha256": "…", "license": { "id": "CC-BY-4.0", "attribution": "…" } }]
}
```

### Conventions

- **Time** is in seconds, composition-absolute. Frames are derived as `round(t × fps)`.
- **Space** is composition pixels, origin top-left, +y down.
  - A layer's geometry is centred on `[0,0]` in its own space.
  - Its world matrix is: parent chain × T(position) × R(rotation) × S(scale) × T(−anchor).
- **Layer order** is back-to-front. Groups nest through `children`.
  - `parentId` is transform-only parenting between siblings, as in After Effects. It doesn't affect drawing order or opacity.
- **Tracks** are keyed by property path (`transform.position`, `fill`, `shape.d`, `stroke.trimEnd`, `camera.zoom`, …).
  - Value kinds: number, vec2, colour and path.
  - `list_capabilities` returns every path per layer type.
- **Easing** sits on the keyframe that *starts* a segment. `hold` freezes the value until the next keyframe.
- **Mattes:** `mask.layerId` points at a sibling layer, which becomes a matte and is not drawn itself.
- **Schema strictness:** Zod 4 `.default()` values are factories, so nested objects are never shared between documents (a regression test covers this).
- **Versions:** `specVersion` is checked on every load. Older documents are upgraded in memory by the ordered chain in `scene-schema/src/migrations.ts` and saved in the current version on the next edit; `open_project` warns when that happens. History snapshots go through the same chain when restored. Documents from a newer version are refused.

## Evaluation

`animation-engine/evaluate.ts` turns a project plus a time into a **render tree**: groups, paths, images and video frames, each with a matrix, opacity, blend mode, effects and mattes. It does this in stages:

1. **Resolve the target**:
   - `"sequence"` lays out scenes on a timeline (`sceneTimeline`) and applies transitions over overlapping ranges;
   - a composition id renders that composition alone.
2. **For each layer active at `t`**:
   1. Evaluate tracks (interpolate, loop, modifiers).
   2. Build the local matrix and resolve the parent chain.
   3. Produce geometry:
      - shapes become paths (morphing paths are normalised once and cached);
      - text is laid out into glyph outlines, and animators apply per unit;
      - particles are evaluated analytically from the seed (no simulation state).
3. **Camera**: the composition camera matrix wraps the content.
4. **Motion blur**: sub-frame evaluation, with `centerTime` keeping non-blurred layers fixed.

The tree is renderer-neutral. `bounds.ts` computes world bounding boxes from it, and QA uses those for clipping and motion analysis without rasterising.

## Rendering (`svg-raster`)

`frameToSvg` serialises the tree:

- gradients in user space;
- filters for blur, shadow and glow;
- luminance masks with colour matrices;
- `mix-blend-mode` (on a matted layer it sits outside the mask, so the matted result blends with the backdrop, as in After Effects and Lottie);
- data-URI images.

It also culls offscreen nodes, which avoids a resvg panic on fully offscreen translucent groups. resvg rasterises the result. `renderVideo` pipelines frames:

1. N frames rasterise concurrently.
2. They are written in order to FFmpeg's stdin, as raw RGBA with backpressure.
3. Audio is mixed by FFmpeg.
4. The output is verified with ffprobe (dimensions, fps, decoded frame count).

On cancel or timeout the FFmpeg process is killed and the partial output removed.

A `png-sequence` may be written into an existing folder. The renderer replaces only the `frame_NNNNNN.png` files in it, and on failure deletes only the frames it wrote (plus the folder, if it created it and the folder is now empty). It never deletes a folder recursively.

## Lottie export (`packages/lottie`)

`exportLottie(project, dir, { target })` maps the SceneSpec onto Lottie (bodymovin 5.12, Lottie 1.0):

- **Layers.** Shape and text layers become shape layers; all geometry is written as paths from the engine's own `shapeToPath` / `parsePath`, so start points and directions (which trim paths depend on) match. Text becomes glyph outlines.
- **Containers.** Groups and a moving camera become precompositions. Precomps clip to their size, so they are 32768 px square and a root null layer shifts their content to the middle.
- **Parenting.** Every layer used as a parent also gets a null layer carrying its transform, and children point at that null. Precomp transforms include the centring offset, and some players skip transforms of layers outside their time range; the null avoids both.
- **Mattes.** A copy of the matte, flagged `td: 1`, is written directly above each layer it masks (`tt`, plus `tp` for Lottie 1.0 players).
- **Animation.** `props.ts` turns each track into keyframes. A segment's easing is fitted with cubic-bezier pieces (`bezier-fit.ts`) within a per-property tolerance (`TOLERANCES`); every fitted segment is then evaluated the way players do and checked against the engine at each frame. Whatever fails, or has no Lottie equivalent, is sampled per frame and simplified: bounce, steps, clamped overshoot, loops, modifiers, motion paths, text animators, and colours (the engine blends in linear light, Lottie in sRGB).
- **Morphs.** `paths.ts` uses the engine's `prepareMorph` pairing per keyframe segment, subdivides every keyframe of an `sh` property to the same vertex count (subdivision commutes with interpolation, so the shapes stay exact), and holds for a moment where one segment's vertex matching hands over to the next.
- **Report.** The export report lists every omitted layer, effect or matte, every approximation and every sampled property. Nothing is dropped silently.

Verification has two parts:

- **Schema.** `validateLottie` checks the file against the official Lottie 1.0 JSON schema (`@lottie-animation-community/lottie-specs`). The bodymovin extensions players rely on (`v`, `td`, `bm`, `hasMask`, mask fields) are counted separately, not reported as warnings.
- **Pixels.** `verifyLottie` renders frames with Skottie (`canvaskit-wasm`, Skia compiled to WebAssembly, loaded once per process with its console output captured, so it never reaches the MCP stdout channel). It compares them (`compareRgba`) with `svg-raster` renders of a copy of the project without the omitted features.

The pixel comparison also checks the engine: it found that a fully trimmed stroke drew a round-cap dot, and that a blend mode on a matted layer had no effect. Both are fixed in the engine.

## Lottie import (`packages/lottie/src/import.ts`)

`importLottie(json, { name, taken, loadFile })` maps a Lottie file onto SceneSpec compositions. It returns them with the images to write and a report; the `import_lottie` tool adds them to a project. `lottie-eval.ts` evaluates Lottie properties and shapes as players do (old keyframes with `e` values, per-dimension easing, holds, spatial tangents by arc length, rectangles, ellipses and stars built like lottie-web, trim paths with offset and wrapping).

- **Layers.** Every Lottie layer becomes a group with its transform, timing, blend mode and parent; its content sits inside in layer coordinates. A group with one untransformed child is folded into that child, so simple files give simple layers.
- **Shapes.** A fill or stroke paints every path above it in its group, nested groups included. Each one becomes a shape layer over those paths: a rect or ellipse primitive when it is one, else path data with static group transforms baked in. A fill with the stroke drawn just above it, on the same geometry, shares one layer.
- **Time.** Container time 0 is the composition's in point; a layer's keyframe at frame `t` is at container frame `st + t·sr`. Precompositions become compositions referenced with `timeScale = 1/sr` and the matching `timeOffset`. Precompositions over 8192 px (the exporter's camera and groups) are inlined as groups, with frame maps composed. Times round down to a microsecond so that a layer or hold keyframe starting on a frame is never a frame late.
- **Keyframes.** Kept with their bezier easing where SceneSpec evaluates them identically. Otherwise sampled once per frame and simplified: colours (sRGB in Lottie, linear light in the engine), per-dimension easing, separate X/Y position with different keyframes, and paths under animated group transforms or trims that the stroke trim cannot express. Path keyframes use `morph: "direct"` (vertex N to vertex N, as players do).
- **Masks.** Each mask step is a region that may be negated; De Morgan's laws turn add, subtract, intersect and inverted masks into alpha mattes of the mask shapes themselves.
- **Report.** Omitted features, approximations and sampled properties are listed with the Lottie layer names.

Import is verified like export, the other way round: `compareWithSkottie` (shared with `verifyLottie`) renders the imported composition with `svg-raster` and the original file with Skottie. Writing the import surfaced an engine precision bug: SVG matrices were rounded to 3 decimals, which shifts content by several pixels at the 10^4 px offsets Lottie precompositions use. Scale and rotation now keep 6 decimals.

## Agent skills and MCP prompts

`skills/<name>/SKILL.md` holds the working guides (`motion-design`, `lottie-export`), with `name` and `description` in the front matter. Agent skill loaders read them directly. The server also offers each one as an MCP prompt (`apps/mcp-server/src/prompts.ts`):

- The prompt's description is the skill's description.
- Its text is the skill body, followed by a one-line request built from the prompt's optional arguments.
- The files are read from `skills/` at the repository root at startup, so there is a single copy. If a file is missing, the prompt is left out and a warning is logged.
- A prompt is offered only when the toolsets it relies on are on (`lottie-export` needs `lottie`).
- `tests/unit/prompts.test.ts` checks that every `tool_name` a skill mentions in backticks is a real tool.

## Edits, history and concurrency

- MCP mutations go through `Session.mutate(project, message, fn)`, which:
  1. takes a per-project promise lock;
  2. loads and clones the project;
  3. applies the pure operation from `core/operations.ts`;
  4. saves.
- `saveProject` validates, bumps `revision`, writes atomically (temp file + rename) and snapshots to `.mgm/history/r000012.json`.
- The promise lock only covers one process. Across processes (the CLI, a second server, the Phase 2 studio), `saveProject` checks that the revision on disk is still the one the edit was based on. If another process saved first, it writes nothing and returns `CONFLICT`; repeating the tool call applies the edit to the latest revision.
- `restore_project_revision` writes the old state as a **new** revision.
- Every tool call is appended to `.mgm/activity.jsonl`, which the Phase 2 studio will read. At 5 MB it is rotated to `activity.1.jsonl` (one previous file is kept).
- The render queue keeps the 100 most recent finished jobs for `get_render_progress`.

## QA and critique

| Tool | What it does |
| --- | --- |
| `validate_timeline` | Static checks: schema, references, cycles, value kinds, timing |
| `analyze_motion` | Samples world bounds every frame. Finds movement segments, abrupt starts and stops, constant speed, overshoot, opacity pops, simultaneous starts and idle spans. |
| `detect_clipping` | Partially or fully off-frame layers, and text outside the title-safe area |
| `compare_frames` | pixelmatch diff, MAE and PSNR between files, frames or revisions |
| `critique_animation` | Maps measurements to principles in `motion-design` and returns recommendations with concrete tool calls |
| `generate_qa_report` | All of the above, plus a contact sheet and optional render verification, written as a scored Markdown + JSON report |

## Security model

See [SECURITY.md](SECURITY.md). In short:

- **Workspace sandbox:** paths are resolved through `realpath` of the nearest existing ancestor, so `..` and symlink escapes are blocked.
- **Subprocess allowlist:** only ffmpeg, ffprobe, blender, manim and inkscape, enforced at runtime, with `shell: false`, timeouts and abort signals.
- **Destructive tools** need `confirm: true`.
- **Logs** never go to stdout.

## Adding a renderer

1. Implement `Renderer` from `@motion-graphics-mcp/renderer-sdk` in `packages/renderers/src/<id>/`.
2. Declare every feature's support level honestly in `capabilities()`.
3. Implement `status()`, reporting dependency detection and the formats available right now.
4. `registerRenderer()` it and remove it from `PLANNED_RENDERERS`.
5. Add tests that render, verify, and pixel-compare against `svg-raster` where the features overlap.
