# MVP (Phase 1): scope and acceptance

## Goal

A working MCP server that accepts instructions, creates an editable scene, renders a real animation, and returns a preview and the output file.

## In scope

| Area | Delivered |
| --- | --- |
| Scene format | Versioned SceneSpec (Zod → TypeScript types + JSON Schema), validated on every load/save |
| Engine | Shapes, text with per-unit animators, images and sprite sheets, partial video, nested comps, particles, groups, parenting, mattes, effects, blend modes, camera, motion blur, morphing, motion paths, trim paths, scene transitions, audio |
| Renderer | `svg-raster`: resvg + FFmpeg; mp4, webm (alpha), mov ProRes 4444 (alpha), gif, png-sequence, png, svg |
| MCP tools | 65 tools across project, scene, layer, animation, assets, render, QA, Lottie and utilities |
| Non-destructive editing | Revision history, restore as a new revision, confirmation for destructive tools |
| QA | Validation, motion analysis, clipping, frame comparison, contact sheets, scored reports, ffprobe verification of every render |
| Motion design | Principle knowledge base and measurement-based critique with fix suggestions |
| Presets | 15 layer presets and 15 templates, each with a parameter schema and a rendered preview |
| Assets | Import, integrity checks and licence tracking; seeded procedural generators |
| Hand-off | Export bundle, timing spec (CSS/Reanimated easing with measured error), SVG/PNG frames, sprite sheet, attribution; platform compatibility report |
| Tooling | `mgm` CLI, 50 automated tests including an MCP stdio integration test, docs |

## Out of scope (later phases)

| Phase | Work |
| --- | --- |
| 2 | Studio dashboard |
| 3 | 3D and the other renderer adapters |
| 4 | React Native code exporters (Lottie export has landed early); motion-design intelligence beyond rule-based critique |

See [ROADMAP.md](../ROADMAP.md).

## Acceptance criteria and results

Results below are from `npm run examples` on an Apple M3 Pro with Node 22.23 and FFmpeg 9.1.

**Build process.** Every example is built only through MCP tool calls over stdio: 46 calls in total across the five examples.

**Checks run on each example:**

1. validate the timeline;
2. preview;
3. render an MP4;
4. verify the MP4 with ffprobe;
5. generate a QA report;
6. inspect the contact sheet and a decoded MP4 frame by eye.

| # | Example | Output | Frames decoded / expected | Render time | QA score |
| --- | --- | --- | --- | --- | --- |
| 1 | Kinetic typography | 1920×1080 @30, h264 | 150 / 150 | 1.4 s | 95 |
| 2 | Floating bottom nav with animated notch | 540×960 @60 (half-scale render of a 1080×1920 comp), h264 | 276 / 276 | 5.4 s | 94 |
| 3 | Character emerging from a phone screen | 540×960 @30 (half-scale), h264 | 180 / 180 | 7.1 s | 81 |
| 4 | Logo reveal over a procedural background | 1920×1080 @30, h264 | 135 / 135 | 3.4 s | 89 |
| 5 | SVG shape morphing (low-level tools only) | 1280×720 @60, h264 | 300 / 300 | 3.6 s | 99 |

The exact numbers for the latest run are in [`examples/results.json`](../examples/results.json).

Each QA score is reduced by deliberate design choices that the QA engine still flags, for example:

- particles leaving the frame;
- the character's arm extending past the phone bezel;
- simultaneous starts in UI motion.

The reports list them in `examples/*/reports/`.

## Definition of done (Phase 1)

- [x] `npm run build` compiles every package under strict TypeScript.
- [x] `npm test` passes (unit tests plus an end-to-end MCP stdio test that renders and verifies video).
- [x] All five acceptance examples render to verified MP4s and were inspected visually.
- [x] No placeholder renderers. Planned renderers are reported as unavailable, with reasons.
- [x] Unsupported or partial features produce errors or warnings with alternatives.
- [x] Setup is documented for Claude Code and Cursor.
