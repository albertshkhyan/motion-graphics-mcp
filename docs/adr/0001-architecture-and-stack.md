# ADR 0001: Architecture and technology stack

- Status: accepted
- Date: 2026-12-07

## Context

We need an MCP server that lets AI agents create, edit, preview, validate and render motion graphics. The requirements that shape the architecture:

- **Local-first.** Everything runs offline on the user's machine, with no paid APIs and no cloud rendering.
- **Editable.** The scene is a source file that humans and agents can both read, diff and edit. Rendered pixels are an output, never the source of truth.
- **Non-destructive.** Every edit can be undone.
- **Deterministic.** The same file renders the same pixels on every run and every platform.
- **Renderer-independent.** Other back ends (Motion Canvas, Remotion, Blender, Manim) must be able to plug in later without changing the scene format.
- **Safe to expose to an agent.** The agent's file and process access is sandboxed.
- **Cross-platform.** macOS, Linux and Windows.

## Decision

### Language and packaging

- **TypeScript (strict) on Node.js ≥ 20, ESM**, in an **npm-workspaces monorepo** built with `tsc -b` project references.
  - npm workspaces ship with Node, so contributors don't need an extra tool.
  - pnpm would also work; nothing depends on npm-specific behaviour.
- **Zod 4** is the single source of truth for the scene format. It provides runtime validation, the TypeScript types, the JSON Schema (`sceneSpecJsonSchema()`) and the MCP tool input schemas.

### SceneSpec

A versioned JSON document, `project.mgm.json` with `specVersion` 1.0.0, holding:

- compositions;
- scenes in sequence, with transitions;
- layers: shape, text, image, video, nested composition, particles, group;
- keyframe tracks, keyed by property path;
- procedural modifiers (wiggle, oscillate);
- text animators, masks/mattes, effects, a 2D camera, motion blur, audio clips and markers;
- assets, with hash and license.

Design rules:

1. **Declarative and evaluable at any time `t`.** No state carries over between frames. Particles are analytic and seeded; wiggle is seeded noise. Any frame can therefore be rendered independently and in parallel, which is what makes rendering deterministic.
2. **Times are in seconds**, so frame-rate changes don't invalidate keyframes. Composition space is in pixels, with the origin at the top-left. Layer geometry is centred on the layer's position.
3. **Easings live on the keyframe** that starts a segment: named Penner curves, cubic-bezier, physical spring and steps. A spring is solved as a damped oscillator and forced to land on the next keyframe.
4. **Unknown fields are rejected** and every document is validated on load and save. Invalid states cannot be persisted.

### Packages

| Package | Responsibility |
| --- | --- |
| `scene-schema` | Zod schema, types, JSON Schema, property catalogue |
| `timeline` | easing (incl. spring), colour (linear-light interpolation), seeded noise, track evaluation |
| `core` | errors, workspace sandbox, safe subprocess, logger, project store and revision history, pure edit operations |
| `animation-engine` | evaluates a SceneSpec at time `t` into a render tree: transforms, parenting, masks, text layout (glyph outlines), morphing, particles, camera, transitions |
| `renderer-sdk` | renderer interface, capability model, feature detection, compatibility checks |
| `renderers` | `svg-raster` adapter and registry (see ADR 0002) |
| `integrations/ffmpeg` | probe, encode (stdin pipe), decode audio, extract frames |
| `asset-manager` | import with signature sniffing, SHA-256, metadata, licences; procedural SVG generators; beat detection |
| `visual-qa` | timeline validation, motion analysis, clipping, image comparison, contact sheets, QA reports |
| `motion-design` | principle knowledge base and measurement-based critique |
| `presets` | 15 layer presets, 15 templates, rigged character system |
| `exporters` | bundle, timing spec (CSS/Reanimated easing mapping with measured error), SVG/PNG frames, sprite sheets, platform compatibility |
| `apps/mcp-server` | MCP tools over stdio |
| `apps/cli` | `mgm` CLI |

### Edits

- **Edits are pure functions** in `core/operations.ts`. Each one mutates a draft `Project`, which is then validated.
- **Persistence goes through the server's session.** It takes a per-project lock, writes the file atomically, and snapshots every revision into `.mgm/history/` (keeping the last 200).
- **Undo is non-destructive.** Restoring an old revision creates a new revision, so no history is ever lost.

### MCP surface

- **Transport:** stdio, via `@modelcontextprotocol/sdk` `McpServer.registerTool`.
- **Validated input:** every tool has a Zod input schema.
- **Uniform output:** every tool declares the same output schema, `{ ok, data, warnings, error }`.
- **Annotations:** tools declare `readOnlyHint` or `destructiveHint`.
- **Actionable errors:** each error carries a machine-readable `code`, a message, and a `hint` that says what to do next, such as available ids or the flag to pass.
- **Visual results:** tools that produce pictures also return PNG image content, so multimodal agents can look at their work.

### Text

Text is laid out with opentype.js and drawn as **glyph outlines**, not `<text>`. This gives identical output on every OS with no system-font dependency, and makes per-character animation exact.

- **Bundled font:** Poppins (OFL), so text works out of the box.
- **Other fonts:** project fonts are imported as assets.
- **Missing glyphs** produce warnings.

## Consequences

- Rendering is CPU-bound and runs in parallel across cores.
  - Typical 1080p scenes render at about 40–110 fps on an Apple M3 Pro.
  - Heavy blur, glow or motion-blur supersampling is slower.
- Because the SceneSpec is renderer-neutral, every adapter must report its own capabilities. Unsupported features are errors with alternatives, never silent downgrades.
- Some effects are out of scope for an SVG pipeline and wait for later adapters:
  - true 3D;
  - shader effects;
  - per-pixel displacement.
