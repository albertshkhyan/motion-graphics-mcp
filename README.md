# motion-graphics-mcp

A local-first [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI agents **create, edit, preview, validate and render motion graphics**. Clients include Claude Code, Cursor and any MCP client.

- **Editable source.** Scenes are an open, versioned JSON format (*SceneSpec*). Agents edit layers, keyframes, easings and presets through 65 validated tools, and humans can read and diff the same file.
- **Real output, verified.** Renders are real MP4 / WebM (alpha) / MOV ProRes 4444 (alpha) / GIF / PNG-sequence files. Every render is checked with ffprobe and returns a contact-sheet image.
- **Lottie for apps and the web.** `export_lottie` writes Lottie JSON, checks it against the official Lottie schema and compares it frame by frame with Skottie, Skia's Lottie player.
- **Local and deterministic.** No browser, no cloud, no API keys. The same file always renders the same pixels.
- **Undoable.** Every edit is saved as a revision, and destructive tools require explicit confirmation.
- **Visual QA built in.** Timeline validation, motion analysis, clipping detection, frame comparison, and a motion-design critique grounded in measurements.

| Kinetic typography | Logo reveal | SVG shape morph |
| --- | --- | --- |
| ![Kinetic typography contact sheet](examples/kinetic-typography/renders/kinetic-typography.contact.png) | ![Logo reveal contact sheet](examples/logo-reveal/renders/logo-reveal.contact.png) | ![SVG shape morph contact sheet](examples/svg-shape-morph/renders/svg-shape-morph.contact.png) |

| Floating bottom nav with animated notch | Character emerging from a phone |
| --- | --- |
| ![Bottom navigation notch contact sheet](examples/bottom-nav-notch/renders/bottom-nav-notch.contact.png) | ![Character emerging from phone contact sheet](examples/character-from-phone/renders/character-from-phone.contact.png) |

Each example was built entirely through MCP tool calls ([scripts/build-examples.mjs](scripts/build-examples.mjs)). The MP4s are in `examples/*/renders/`.

## Requirements

- **Node.js ≥ 22.** (CI tests 22 and 24.)
- **FFmpeg and FFprobe** on `PATH`, needed for video output and render verification. PNG/SVG frames work without them.
  - macOS: `brew install ffmpeg`
  - Debian/Ubuntu: `sudo apt install ffmpeg`
  - Windows: `winget install Gyan.FFmpeg`
  - To use binaries that aren't on `PATH`, set `MGM_FFMPEG_PATH` / `MGM_FFPROBE_PATH`.

## Install and build

```bash
git clone <this repo> motion-graphics-mcp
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

Clients put every tool's name, description and input schema into the model's context: about 18k tokens for all 65 tools. If an agent only needs part of the server, start it with fewer groups. `project` is always on.

| Toolset | Tools | Approx. tokens | Contents |
| --- | --- | --- | --- |
| `project` | 15 | 4,300 | Projects, revisions, scenes, compositions, markers |
| `layer` | 6 | 1,400 | Add, update, remove, group, parent and reorder layers |
| `animation` | 12 | 6,400 | Keyframes, easing, presets, morphs, text, particles, characters, audio sync |
| `assets` | 4 | 800 | Import, list, procedural generation, licences |
| `render` | 7 | 1,700 | Preview, render, progress, contact sheets, export |
| `qa` | 10 | 1,800 | Single-frame render and capture, comparison, validation, motion analysis, critique, reports |
| `lottie` | 3 | 900 | Lottie export with schema check and Skottie comparison, validation, preview |
| `utilities` | 8 | 1,000 | Renderers, capabilities, presets, dependencies, compatibility |

For example, a render-and-check agent working on finished projects needs `--toolsets render,qa` (about 7,800 tokens). The server's instructions tell the agent which groups are switched off, and `list_capabilities` reports them.

### Skills and prompts

Two working guides ship with the server. Each one is both an agent skill and an MCP prompt:

| Guide | Covers |
| --- | --- |
| [motion-design](skills/motion-design/SKILL.md) | The build, preview, critique and render loop; coordinates; timing and easing; recipes |
| [lottie-export](skills/lottie-export/SKILL.md) | Designing for Lottie, file size, `export_lottie` and how to read its report and verification, checking Lottie files from other tools |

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
| Lottie | `export_lottie`, `validate_lottie`, `preview_lottie` |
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
| Text and text animators | Glyph outlines (no fonts needed on device); animators become per-glyph transforms |
| Camera, motion paths, loops, wiggle/oscillate | Camera precomp; the rest sampled per frame |
| Easings | Cubic-bezier keyframes fitted within a set tolerance; springs, elastic and back easings take a few pieces; bounce and colour blending are sampled per frame |

**Not exported yet** (listed per layer in the report): image and video layers, particles, nested compositions, effects (blur, drop shadow, glow), motion blur and audio. A project whose sequence has several scenes is exported one composition at a time.

**Verified.** The file is validated against the official Lottie JSON schema ([lottie-specs](https://github.com/lottie/lottie-specs-js)). With `verify` (the default), sampled frames are rendered with Skottie ([canvaskit-wasm](https://www.npmjs.com/package/canvaskit-wasm), in-process, no browser) and compared with the engine's render of the same composition without the omitted features; the worst frame comes back as an image (reference | Lottie | difference). On the sampled frames of the five examples, the largest difference is below 0.01% of pixels.

`validate_lottie` and `preview_lottie` work on any Lottie JSON file in the workspace, including files from other tools.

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
