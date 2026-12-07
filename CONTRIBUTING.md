# Contributing

Thanks for helping! The bar for changes is the same as for the project itself: real implementations, honest capability reporting, and tests.

## Setup

```bash
npm install
npm run build
npm test
node apps/cli/dist/index.js doctor
```

You need Node ≥ 20 and FFmpeg/FFprobe on `PATH`. The test suite encodes small videos and decodes audio.

## Layout

| Path | Contents |
| --- | --- |
| `packages/scene-schema` | SceneSpec (Zod). Changing the format means bumping `SCENE_SPEC_VERSION` and adding a migration in `core/store.ts`. |
| `packages/timeline` | Pure maths: easing, colour, noise, tracks |
| `packages/core` | Sandbox, subprocess, store and history, edit operations |
| `packages/animation-engine` | Evaluation into a render tree |
| `packages/renderer-sdk`, `packages/renderers` | Renderer contract and adapters |
| `packages/visual-qa`, `packages/motion-design` | QA and critique |
| `packages/presets` | Presets and templates (`npm run presets:previews` re-renders their previews) |
| `packages/exporters` | Export formats and the platform compatibility matrix |
| `apps/mcp-server` | MCP tools. Regenerate `docs/tools.md` with `node scripts/gen-tool-docs.mjs` after changing them. |
| `apps/cli` | `mgm` |
| `tests/` | vitest unit and integration tests (they import the built `dist/`) |

## Rules

- **Strict TypeScript.** No `any` in public APIs, and ESM imports end in `.js`.
- **Determinism.** The engine must not read clocks or `Math.random()`; use seeded generators from `timeline/random.ts`.
- **Zod defaults** for objects and arrays must be factories: `.default(() => ({...}))`.
- **Never silently downgrade.** If a renderer or exporter can't reproduce a feature, declare it in capabilities and return a warning or error with alternatives.
- **No placeholders.** Don't merge stub renderers, fake generators, or tools that pretend to do work. A planned feature belongs in `PLANNED_RENDERERS` or the roadmap.
- **External programs** run only through `core/process.ts` `runProcess` / `spawnSafe` (allowlist, no shell, timeout).
- **File paths from clients** go through `Workspace.resolve` / `resolveInside`.
- **Errors** are `MgmError` with a code and an actionable `hint`.
- **stdout** belongs to the MCP transport. Log with the `Logger`, which writes to stderr or a file.

## New tools

Use `defineTool` in `apps/mcp-server/src/toolkit.ts`. Give each tool:

1. a clear description written for an agent;
2. a Zod input shape with `.describe()` on non-obvious fields;
3. annotations, `readOnlyHint` or `destructiveHint` (destructive tools must require `confirm: true`);
4. a handler returning `{ data, warnings?, images?, summary? }`.

Then add it to the integration test.

## New presets

Use `definePreset` in `packages/presets`:

1. Declare the principles the preset demonstrates and give it preview parameters.
2. The preset must only write ordinary layers and keyframes, so the result stays editable.
3. Run `npm run presets:previews` and inspect the output.
4. `tests/unit/engine.test.ts` checks that every preset produces a valid timeline.

## Commits and PRs

- Keep PRs focused.
- Describe what you verified: tests, and renders you looked at.
- Include before/after contact sheets for visual changes.
