<h1 align="center">motion-graphics-mcp</h1>

<p align="center">
  <strong>Ask your AI agent for an animation. Get an editable project, a verified video and a Lottie file you can ship in an app.</strong>
</p>

<p align="center">
  <a href="https://github.com/albertshkhyan/motion-graphics-mcp/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/albertshkhyan/motion-graphics-mcp/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node 22+" src="https://img.shields.io/badge/node-%E2%89%A522-339933">
  <img alt="MCP" src="https://img.shields.io/badge/MCP-stdio-6E56CF">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue">
</p>

<p align="center">
  <img src="docs/media/kinetic-typography.gif" alt="Kinetic typography: IDEAS IN MOTION, built by an agent through MCP tool calls" width="600">
</p>

**motion-graphics-mcp** is a local [Model Context Protocol](https://modelcontextprotocol.io) server that gives Claude Code, Cursor and other MCP clients a real motion graphics engine. The agent builds scenes from layers, keyframes, easings and templates. It looks at its own previews, critiques the timing, and renders MP4, WebM, ProRes, GIF or Lottie. Everything runs on your machine: no browser, no cloud, no API keys.

```text
> Make a 5-second kinetic type intro that says "Ideas in motion", 1920×1080, and render it.

  create_project → apply_animation_preset (kinetic-typography) → animate_text
  → animate_property (camera.zoom) → validate_timeline → preview_scene
  → render_video ✓ 150/150 frames verified with ffprobe → generate_qa_report (95/100)
```

That's the GIF above: every frame came from MCP tool calls ([scripts/build-examples.mjs](scripts/build-examples.mjs)).

## Why it's different

- **🎬 Real output, checked.** Every render is decoded again with ffprobe: frame count, size and fps are compared with the project, and a contact sheet comes back so the agent can see the result.
- **📱 Lottie in and out, checked both ways.** `export_lottie` writes Lottie JSON for lottie-web, iOS, Android and React Native, validates it against the official schema, and plays it in Skottie, Skia's Lottie player, to compare it frame by frame with the engine. `import_lottie` turns a Lottie file from After Effects or LottieFiles into editable layers and runs the same comparison in reverse.
- **✏️ Editable source, not a one-shot render.** Scenes are a versioned JSON format you can read, diff and commit. Every edit is a revision you can undo.
- **👀 The agent reviews its own work.** Previews come back as images. Timeline validation, clipping detection, motion analysis and a measured motion-design critique return their fixes as concrete tool calls.
- **🔒 Local and deterministic.** The same project renders the same pixels every time. Files stay inside the folders you allow.

## Gallery

All five were built by an agent-style script through the MCP server, and each one rendered in under 6 seconds on an Apple-silicon Mac.

| Logo reveal | SVG shape morph |
| --- | --- |
| <img src="docs/media/logo-reveal.gif" alt="Logo reveal with trim-path ring, star morph, particle burst and staggered wordmark" width="420"> | <img src="docs/media/svg-shape-morph.gif" alt="A shape morphing through circle, star, heart, a custom path and hexagon" width="420"> |
| Procedural gradient, trim-path ring, morph, particles, glow | Morph through five shapes with spring easing |

| Floating bottom nav | Character from a phone | Same animation, two formats |
| --- | --- | --- |
| <img src="docs/media/bottom-nav-notch.gif" alt="Mobile bottom navigation with an animated notch following the selected tab" width="200"> | <img src="docs/media/character-from-phone.gif" alt="A rigged character rising out of a phone screen and waving" width="200"> | <img src="docs/media/lottie-vs-video.gif" alt="The bottom navigation as MP4 (left) and as exported Lottie played by Skottie (right)" width="400"> |
| Inverted-matte notch, spring bubble on an arc, 60 fps | Rigged character, matte, emerge, blink and wave | **Left:** MP4 from the engine (56 KiB). **Right:** the exported Lottie in Skottie (14 KiB of JSON) |

In the Lottie on the right the card shadows are missing: shadows are effects, which Lottie export leaves out and lists in its report. The project files, MP4s, contact sheets and QA reports are in [examples/](examples).

## Quick start

```bash
git clone https://github.com/albertshkhyan/motion-graphics-mcp.git
cd motion-graphics-mcp && npm install && npm run build
mkdir -p ~/motion-work
claude mcp add motion-graphics -- node "$PWD/apps/mcp-server/dist/index.js" --root ~/motion-work
```

Then ask your agent for an animation. For Cursor and other clients, see [Connect it to an agent](#connect-it-to-an-agent). For the agent's working guides, see [Skills and prompts](#skills-and-prompts).

## Requirements

- **Node.js ≥ 22.** (CI tests 22 and 24.)
- **FFmpeg and FFprobe** on `PATH`, needed for video output and render verification. PNG/SVG frames work without them.
  - macOS: `brew install ffmpeg`
  - Debian/Ubuntu: `sudo apt install ffmpeg`
  - Windows: `winget install Gyan.FFmpeg`
  - To use binaries that aren't on `PATH`, set `MGM_FFMPEG_PATH` / `MGM_FFPROBE_PATH`.

## Install and build

```bash
git clone https://github.com/albertshkhyan/motion-graphics-mcp.git
cd motion-graphics-mcp
npm install
npm run build
node apps/cli/dist/index.js doctor     # checks Node, FFmpeg, encoders
```

## Connect it to an agent

The server speaks MCP over **stdio**. Pass `--root <dir>` once per directory the agent may read and write; nothing outside those roots is accessible. Without `--root`, the server uses `$MGM_WORKSPACE` or its working directory.

### Claude Code

```bash
claude mcp add motion-graphics -- node /absolute/path/to/motion-graphics-mcp/apps/mcp-server/dist/index.js --root /absolute/path/to/your/motion-work
```

Or commit a project-scoped `.mcp.json`:

```json
{
  "mcpServers": {
    "motion-graphics": {
      "command": "node",
      "args": ["/absolute/path/to/motion-graphics-mcp/apps/mcp-server/dist/index.js", "--root", "/absolute/path/to/your/motion-work"],
      "env": { "MGM_LOG_LEVEL": "info" }
    }
  }
}
```

### Cursor

Put this in `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "motion-graphics": {
      "command": "node",
      "args": ["/absolute/path/to/motion-graphics-mcp/apps/mcp-server/dist/index.js", "--root", "${workspaceFolder}"]
    }
  }
}
```

### Other clients

Use the same command and arguments. Server options:

| Option / env | Meaning |
| --- | --- |
| `--root <dir>` (repeatable), `MGM_WORKSPACE` | Authorized workspace roots |
| `--toolsets <list>`, `MGM_TOOLSETS` | Tool groups to offer, comma-separated (default `all`); see below |
| `--log-file <file>`, `--log-level`, `MGM_LOG_LEVEL` | JSON logs go to stderr or a file, never to stdout |
| `MGM_RENDER_TIMEOUT_MS` | Per-render timeout (default 30 min) |
| `MGM_MAX_CONCURRENT_RENDERS` | Parallel render jobs (default 1; each job already uses all cores) |
| `MGM_FFMPEG_PATH`, `MGM_FFPROBE_PATH` | Explicit binaries |

### Toolsets

Clients put every tool's name, description and input schema into the model's context: about 19k tokens for all 68 tools. If an agent only needs part of the server, start it with fewer groups. `project` is always on.

| Toolset | Tools | Approx. tokens | Contents |
| --- | --- | --- | --- |
| `project` | 15 | 4,300 | Projects, revisions, scenes, compositions, markers |
| `layer` | 6 | 1,400 | Add, update, remove, group, parent and reorder layers |
| `animation` | 12 | 6,400 | Keyframes, easing, presets, morphs, text, particles, characters, audio sync |
| `assets` | 4 | 800 | Import, list, procedural generation, licences |
| `render` | 7 | 1,700 | Preview, render, progress, contact sheets, export |
| `qa` | 10 | 1,800 | Single-frame render and capture, comparison, validation, motion analysis, critique, reports |
| `lottie` | 6 | 2,300 | Lottie export with schema check and Skottie comparison, native text, slots (runtime-editable values), import, validation, preview, fonts for text layers |
| `utilities` | 8 | 1,000 | Renderers, capabilities, presets, dependencies, compatibility |

For example, a render-and-check agent working on finished projects needs `--toolsets render,qa` (about 7,800 tokens). The server's instructions tell the agent which groups are switched off, and `list_capabilities` reports them.

### Skills and prompts

Two working guides ship with the server. Each one is both an agent skill and an MCP prompt:

| Guide | Covers |
| --- | --- |
| [motion-design](skills/motion-design/SKILL.md) | The build, preview, critique and render loop; coordinates; timing and easing; recipes |
| [lottie-export](skills/lottie-export/SKILL.md) | Designing for Lottie, file size, runtime-editable values (slots), `export_lottie` and how to read its report and verification, checking and importing Lottie files from other tools |

- **As skills:** copy or symlink the folders into `.claude/skills/` (project) or `~/.claude/skills/` (all projects) for Claude Code, or into your agent's skills folder.
- **As prompts:** clients that support MCP prompts list them as `motion-design` (optional `brief`) and `lottie-export` (optional `project` and `target`). In Claude Code they are the slash commands `/mcp__motion-graphics__motion-design` and `/mcp__motion-graphics__lottie-export`. The prompts read the same `SKILL.md` files, so the two never drift apart.
- **Toolsets:** `lottie-export` is offered only when the `lottie` toolset is on.

## What an agent does with it

> "Make a 5-second 1080p logo reveal for LUMEN over an animated gradient, then render it."

Typical tool sequence:

1. `create_project` with `width`, `height`, `fps` and `duration`.
2. `generate_procedural_asset` (`gradient-mesh`), then `add_layer` (type `image`).
3. `apply_animation_preset` (`logo-reveal`, `{ wordmark: "LUMEN" }`).
4. `preview_scene`: the contact sheet comes back as an image, so the agent can look at it.
5. `critique_animation` / `validate_timeline`, then fixes such as `set_easing` or `update_layer`.
6. `render_video` (`format: "mp4"`) returns the file path, the ffprobe verification and a preview image.

All 65 tools, with their parameters, are listed in **[docs/tools.md](docs/tools.md)** (generated from the server):

| Group | Tools |
| --- | --- |
| Project | `create_project`, `open_project`, `inspect_project`, `save_project`, `duplicate_project`, `get_project_status`, `restore_project_revision` |
| Scenes | `create_scene`, `update_scene`, `duplicate_scene`, `remove_scene`, `create_composition`, `update_composition`, `set_scene_transition`, `add_marker` |
| Layers | `add_layer`, `update_layer`, `remove_layer`, `group_layers`, `set_layer_parent`, `reorder_layers` |
| Animation | `add_keyframe`, `update_keyframe`, `remove_keyframe`, `set_easing`, `animate_property`, `create_motion_path`, `morph_shape`, `apply_animation_preset`, `create_particle_system`, `animate_character`, `animate_text`, `synchronize_audio` |
| Assets | `import_asset`, `list_assets`, `generate_procedural_asset`, `update_asset_license` |
| Preview / render | `preview_scene`, `render_frame`, `render_frame_range`, `render_video`, `get_render_progress`, `cancel_render`, `generate_contact_sheet`, `export_project` |
| Lottie | `export_lottie`, `import_lottie`, `validate_lottie`, `preview_lottie` |
| QA | `capture_frame`, `compare_frames`, `inspect_animation`, `detect_clipping`, `detect_missing_assets`, `validate_timeline`, `analyze_motion`, `critique_animation`, `generate_qa_report` |
| Utilities | `list_renderers`, `get_renderer_status`, `list_capabilities`, `list_presets`, `check_dependencies`, `get_export_compatibility`, `check_render_compatibility`, `list_motion_principles` |

## Engine features (Phase 1)

### Layers

- Shape: rect, ellipse, polygon, star or SVG path.
- Text: per-character, word or line animators.
- Image: SVG/PNG/JPG/WebP, including sprite sheets.
- Video, which is **partial**: frames are extracted with FFmpeg.
- Nested compositions, with time offset and scale.
- Analytic particle emitters.
- Groups with clipping.

### Animation

- Keyframes on any property path.
- Easings:
  - 31 named curves (linear plus the Penner set);
  - cubic-bezier;
  - physical spring;
  - steps;
  - hold.
- Loops: cycle and ping-pong.
- Procedural `wiggle` and `oscillate` modifiers.
- Motion paths, with auto-orient.
- SVG path morphing between any two paths. Point counts are normalised and the paths are aligned.
- Trim paths.

### Compositing

- Transform-only parenting.
- Alpha, luma and clip mattes, with invert.
- 12 blend modes.
- Blur, drop shadow and glow.
- Linear and radial gradients.
- A 2D camera: pan, zoom and roll.
- Motion blur via temporal supersampling.

### Sequencing

- Scenes with transitions: cut, crossfade, slide, push, wipe, zoom and blur.
- Markers.
- Audio clips with fades.
- Local beat detection, which can place markers or pulse layers on the beat.

### Presets

There are 30, each with editable parameters and a rendered preview in [`packages/presets/previews/`](packages/presets/previews).

**15 layer presets:** fade-in, fade-out, slide-in, pop-in, bounce-in, spin-in, float-loop, pulse-loop, wiggle, draw-on, text-rise, text-slam, typewriter, text-tracking-in and glitch.

**15 templates:** logo-reveal, kinetic-typography, animated-gradient, particle-explosion, liquid-blob, shape-morph-loop, parallax-layers, glitch-title, cinematic-intro, social-ad, explainer-steps, ui-bottom-nav-notch, character-mascot, character-emerge-from-phone and liquid-wipe.

### Characters

A rigged vector character with the actions blink, wave, idle, jump, look, emerge and happy. Every action writes ordinary keyframes, so the result stays editable.

### Assets

- Import with signature sniffing, SHA-256, metadata and licence tracking.
- Integrity checks: missing files, modified files, unknown licences and dangling references.
- Seeded procedural SVG generators, recorded as procedural with CC0 licences. Nothing is presented as AI-generated.

### React Native and web hand-off

`get_export_compatibility` reports, per feature, what Lottie, Reanimated, Skia and CSS can reproduce.

- `export_lottie` writes one composition as Lottie JSON (bodymovin 5.12, Lottie 1.0) for lottie-web, lottie-ios, lottie-android, lottie-react-native and Skottie. See [Lottie export](#lottie-export).
- The `timing-spec` export maps every easing to CSS and Reanimated, with the **measured** curve error.
- Reanimated, Skia and CSS code exporters are **not implemented yet** (Phase 4). The report says so rather than pretending.

### Lottie export

`export_lottie` converts a composition, and reports what it could not convert:

| Exported | How |
| --- | --- |
| Shapes, paths, fills, strokes, dashes, linear and radial gradients | Shape layers; rects, ellipses, polygons and stars become paths with the engine's exact geometry |
| Shape morphs | The engine's own vertex matching, written as path keyframes |
| Trim paths | Trim modifier; the trimmed stroke gets its own group so the fill stays whole |
| Transforms, parenting, in/out points | Layer transforms; every parent becomes a null layer |
| Groups, group clip and opacity | Precompositions, with a mask for the clip |
| Track mattes (alpha, luma, inverted) and blend modes | `tt`/`td` mattes placed directly above their target |
| Text and text animators | Glyph outlines by default (no fonts needed on device); animators become per-glyph transforms. With `text: "native"`, static text is written as Lottie text layers, so the app can change it through a `text.content` slot; the report lists the font files the app must ship |
| Camera, motion paths, loops, wiggle/oscillate | Camera precomp; the rest sampled per frame |
| Easings | Cubic-bezier keyframes fitted within a set tolerance; springs, elastic and back easings take a few pieces; bounce and colour blending are sampled per frame |

**Not exported yet** (listed per layer in the report): image and video layers, particles, nested compositions, effects (blur, drop shadow, glow), motion blur and audio. A project whose sequence has several scenes is exported one composition at a time.

**Verified.** The file is validated against the official Lottie JSON schema ([lottie-specs](https://github.com/lottie/lottie-specs-js)). With `verify` (the default), sampled frames are rendered with Skottie ([canvaskit-wasm](https://www.npmjs.com/package/canvaskit-wasm), in-process, no browser) and compared with the engine's render of the same composition without the omitted features; the worst frame comes back as an image (reference | Lottie | difference). On the sampled frames of the five examples, the largest difference is below 0.01% of pixels.

`validate_lottie` and `preview_lottie` work on any Lottie JSON file in the workspace, including files from other tools.

### Lottie import

`import_lottie` turns a Lottie JSON file (After Effects/Bodymovin, LottieFiles, or `export_lottie`) into a project you can edit like any other: as a new project, or as compositions added to an existing one.

| Imported | As |
| --- | --- |
| Shape layers, groups, paths, rectangles, ellipses, stars and polygons | Shape and group layers; rectangles and ellipses stay rectangles and ellipses, with their size keyframed |
| Fills (even-odd too), strokes, dashes, linear and radial gradients, opacity | Fill, stroke and gradient paints; a fill and the stroke drawn over it on the same path share one layer |
| Path keyframes | `shape.d` keyframes that move vertex N to vertex N, as Lottie does (`morph: "direct"`) |
| Trim paths | Stroke trim keyframes when they map exactly; otherwise the trimmed path per frame |
| Transforms, parenting, null layers, in/out points | Layer transforms and `parentId`; curved motion becomes a motion path, with auto-orient |
| Keyframe easing | The same cubic-bezier easing and hold keyframes |
| Masks (add, subtract, intersect, inverted) and track mattes (alpha, luma, inverted) | Matte layers |
| Precompositions (time offset and stretch), solids, images (embedded or next to the file), blend modes, markers | Compositions and composition layers, rectangles, image assets, blend modes, markers |
| Text: font, size, line height, alignment, text boxes, fill and stroke, all caps, text that changes over time | Editable text layers, one per text document, with the first baseline where the file puts it. Font files passed in `fonts` become font assets; a missing family keeps its name and is drawn with Poppins |
| Slots | Slots of the main composition, when they drive fills, stroke colour or width, opacity, position, scale, rotation or static text; others keep their value |

**Not imported** (listed per layer in the report): text animators and text on a path, effects, layer styles, repeaters, merge paths and other shape modifiers, expressions, time remapping, 3D and skew. Colours of files older than Bodymovin 4.1.9 (stored as 0–255) are read the way lottie-web reads them. Colours, per-dimension easing and paths under animated group transforms have no exact SceneSpec equivalent, so they are sampled once per frame and listed. Text tracking is imported as After Effects shows it, but Skottie ignores tracking, so verification differs on such text (the report says so).

**Verified.** With `verify` (the default), the engine renders the imported composition and Skottie plays the original file; sampled frames are compared and the worst comes back as an image (engine | Skottie | difference). The five examples, exported and imported again, match Skottie on every sampled frame (at most 3 differing pixels in a 1080×1920 frame); hand-made files cover the features above, in the forms After Effects writes them ([tests/fixtures/lottie-import-fixtures.ts](tests/fixtures/lottie-import-fixtures.ts)). Of eight public After Effects files tried during development, the four whose features are all supported match Skottie; the other four differ where the report says they would (merge paths, time remapping, layer styles, feathered masks, effects).

The [lottie-export skill](skills/lottie-export/SKILL.md) tells an agent how to design for Lottie, keep files small, and read the report.

## CLI

```bash
mgm doctor
mgm init my-promo --template logo-reveal --params '{"wordmark":"ACME"}'
mgm validate my-promo
mgm preview my-promo --count 12
mgm render my-promo --format webm --scale 0.5
mgm qa my-promo
mgm presets
mgm schema > scenespec.schema.json
```

Run it as `node apps/cli/dist/index.js …`, or `npm link` the `apps/cli` workspace to get `mgm` on your `PATH`.

## Development

```bash
npm run build           # tsc -b over all packages
npm test                # build + vitest (unit + MCP stdio integration)
npm run examples        # rebuild the 5 acceptance examples via MCP, verify with ffprobe
npm run presets:previews
node scripts/gen-tool-docs.mjs
node scripts/build-readme-media.mjs   # README GIFs from the example renders
```

| Doc | Contents |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | The SceneSpec and the render pipeline |
| [docs/adr/](docs/adr) | Design decisions |
| [docs/mvp.md](docs/mvp.md) | MVP scope and acceptance status |
| [ROADMAP.md](ROADMAP.md) | Later phases |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to contribute |
| [SECURITY.md](SECURITY.md) | Security model |
| [skills/](skills) | Agent skills, also served as MCP prompts: `motion-design` and `lottie-export` |

## Known limitations

- **2D only.** 3D (Blender), shader effects and Motion Canvas / Remotion adapters are planned (see [ADR 0002](docs/adr/0002-renderer-strategy.md)) and are listed as such by `list_renderers`.
- **Video layers are slow.** FFmpeg extracts one frame per output frame, and the clip's own audio is not mixed.
- **Lottie export covers vector content.** Images, video, particles, nested compositions, effects and motion blur are reported, not exported. dotLottie (`.lottie`) is not supported yet.
- **No React Native or CSS code export yet.** Compatibility reports and timing specs are available.
- **Text needs the right font.** Text renders as glyph outlines, and characters missing from the font render as boxes. They are reported as warnings; import a font that covers them.
- **No studio UI yet.** That comes in Phase 2; the activity log (`.mgm/activity.jsonl`) and revision history are already written for it.

## Licence

MIT, see [LICENSE](LICENSE).

| Bundled third-party component | Licence |
| --- | --- |
| Poppins font | SIL Open Font License 1.1 |
| resvg-js | MPL-2.0 |

FFmpeg is an external program and is not bundled.
