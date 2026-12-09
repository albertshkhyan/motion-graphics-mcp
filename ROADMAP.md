# Roadmap

## Phase 1: MVP (done)

The SceneSpec, animation engine, `svg-raster` renderer, 62 MCP tools, QA and critique, 30 presets, asset pipeline, CLI, tests, and five verified acceptance examples. See [docs/mvp.md](docs/mvp.md).

## Phase 2: Studio (next milestone)

A local web dashboard (`apps/studio`) on top of the same project files:

- **Project browser:** scenes, compositions, layer tree and assets.
- **Timeline:** keyframes with easing-curve editing, scrubbing and markers. It writes through the same `core/operations.ts` functions, so human and agent edits share one history.
- **Live preview:** the `svg-raster` frame SVG streamed over WebSocket, with play, loop and range playback.
- **Agent activity feed:** a live view of `.mgm/activity.jsonl` and the revision list, with one-click restore and visual diff between revisions (`compare_frames`).
- **Render queue:** progress, cancel and history, plus QA report pages.
- **Security:** binds to localhost only, uses a per-session token, and keeps the same workspace sandbox.

## Phase 3: More renderers

- **Motion Canvas adapter:** a Puppeteer harness that exports SceneSpec to a Motion Canvas project; useful for code-level hand-off.
- **Blender adapter:** 3D layers (glTF assets are already imported and measured), cameras and lighting via `blender --background --python`.
- **Manim adapter:** equations and math explainers.
- **Remotion adapter:** opt-in only, because of its licence.
- **Cross-renderer pixel comparison tests** where the adapters' feature sets overlap.

## Phase 4: Platform exporters and deeper intelligence

- **Lottie export:** done for vector content (`export_lottie`, `validate_lottie`, `preview_lottie`; see the README). Next: image layers, nested compositions, drop shadow and blur effects, dotLottie (`.lottie`) packaging with themes and state machines, and size optimisation. The `lottie-export` agent skill (also an MCP prompt) is done.
- **Lottie import:** done (`import_lottie`, verified against Skottie). Next: text layers (glyph outlines or fonts), time remapping, repeaters and round corners, dotLottie archives.
- **React Native code export:**
  - Reanimated for UI micro-interactions, such as the bottom-nav notch, which maps to shared values and `withSpring`;
  - Skia for paths and masks.
  - Cinematic scenes stay video. The report says so instead of generating unmaintainable code.
- **Motion-design intelligence:** learned critique on top of today's measurements, a style-consistency check across scenes, and automatic reduced-motion variants (`reducedMotionCompositionId` already exists).
- **Audio:** stem-aware beat and phrase detection, and automatic cut-to-beat for scene transitions.
