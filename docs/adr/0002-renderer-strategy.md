# ADR 0002: Renderer strategy

- Status: accepted
- Date: 2026-12-07

## Context

The scene format must render to real video files locally, deterministically and without a browser or cloud service. We evaluated the candidates as of December 2026.

| Option | Strengths | Problems for Phase 1 |
| --- | --- | --- |
| **Motion Canvas** | Excellent code-driven 2D animation, MIT licence | Renders inside a browser through its Vite editor. Headless rendering needs a Puppeteer harness and a Chromium download. No stable release since 3.17.2 (Dec 2024). Scenes are TypeScript generators, not data, so an agent's edits would be code edits. |
| **Remotion** | Mature React-based video, good tooling | Source-available licence that requires a paid company licence for some organisations. Needs Chromium. Scenes are React code. |
| **Lottie (lottie-web/rlottie)** | Ubiquitous playback format | A playback format with no authoring engine. Headless rendering needs a browser or rlottie native builds. Text and effects are limited. |
| **Blender (bpy)** | Real 3D, physically based rendering | Large install, slow, overkill for 2D motion design. |
| **Manim** | Mathematical animation | Python + LaTeX + Cairo stack, domain-specific. |
| **Own evaluator + resvg + FFmpeg** | Data-driven scene and deterministic Rust rasteriser with prebuilt binaries for all platforms (npm `@resvg/resvg-js`). FFmpeg is the universal encoder. No browser. | We must implement the evaluator ourselves: transforms, text, morphing, masks, particles, camera, transitions. |

## Decision

Phase 1 ships one fully implemented renderer, **`svg-raster`**:

```
SceneSpec ──evaluate(t)──▶ render tree ──serialize──▶ SVG ──resvg──▶ RGBA ──stdin──▶ FFmpeg ──▶ mp4 | webm | mov | gif
                                                                            └────────────▶ PNG sequence / PNG / SVG
```

**Rasterising:**

- Frames are rasterised in parallel, up to `availableParallelism() - 1` at a time.
- They are written to FFmpeg in order through a backpressured pipe.
- resvg's premultiplied output is converted to straight alpha.

**Encoding:**

| Format | Encoding |
| --- | --- |
| mp4 | H.264, yuv420p |
| webm | VP9, yuva420p, keeps alpha |
| mov | ProRes 4444, keeps alpha |
| gif | uses a generated palette |

**Audio clips** are mixed by FFmpeg, with delays, volume, fades and trimming.

**Motion blur** uses temporal supersampling: the renderer averages sub-frames across the shutter interval.

**Video layers** are partially supported. FFmpeg extracts the frame for each output frame. This is reported as `partial` in the capabilities.

**Verification:** every MCP render is checked with ffprobe for dimensions, fps and decoded frame count. The result is returned with the render.

**Planned adapters** are listed by `list_renderers` as `planned`, with the reason they aren't available. Requesting one returns `UNSUPPORTED_FEATURE`. We do not ship placeholder or fake renderers.

| Adapter | Phase | Approach |
| --- | --- | --- |
| `motion-canvas` | 3 | Puppeteer harness; export SceneSpec to a Motion Canvas project |
| `remotion` | 3 | Opt-in only because of its licence |
| `blender` | 3 | 3D via `blender --background --python` (bpy) |
| `manim` | 3 | Math/explainer scenes |

## Rules for every adapter

1. Implement the `Renderer` interface in `@motion-graphics-mcp/renderer-sdk`: `capabilities()`, `status()`, `renderFrame()`, `renderVideo()`.
2. **Declare support for every feature** as `full`, `partial` or `none`, with notes. `checkCompatibility()` turns `none` into a blocking error and `partial` into a warning, each with alternatives.
3. **Never silently approximate.** If an effect can't be reproduced, fail or warn.
4. **Run external programs only through `core/process.ts`**: an allowlist, no shell, timeouts and abort signals.
5. **Be deterministic** for identical input, or declare `deterministic: false`.

## Consequences

- Phase 1 renders real MP4/WebM/MOV/GIF/PNG output on any machine with Node and FFmpeg, with no browser.
- The evaluator is the most complex part of the codebase and needs a strong test suite, which it has: unit tests for easing, tracks, morphing and rendering, plus end-to-end MCP tests.
- 3D and shader effects need the Phase 3 adapters.
