# Security

motion-graphics-mcp gives an AI agent file and process capabilities, so it is designed to contain them.

## Threat model

The MCP client, and any prompt that steers it, is treated as **untrusted input**.

- **Filesystem access** is limited to the workspace roots the user passes with `--root` / `MGM_WORKSPACE`.
- **Process execution** is limited to an allowlist of media tools, called without a shell.

## Controls

| Risk | Control | Where |
| --- | --- | --- |
| Path traversal, absolute paths, symlink escape | Every client path goes through `Workspace.resolve`. It resolves against the root and takes `realpath` of the nearest existing ancestor, so `../`, absolute paths outside the roots, and symlinks pointing outside are rejected with `PATH_OUTSIDE_WORKSPACE`. Null bytes are rejected. Asset paths stay inside the project directory (`resolveInside`). | `packages/core/src/workspace.ts` |
| Arbitrary command execution | Only `ffmpeg`, `ffprobe`, `blender`, `manim` and `inkscape` may be executed, enforced at runtime (not just by type). `spawn` uses `shell: false` with argument arrays, so there is no interpolation. Binary paths come from `PATH` or explicit `MGM_*_PATH` overrides, and arguments are validated. | `packages/core/src/process.ts` |
| Resource exhaustion | Timeouts on every subprocess and render (`MGM_RENDER_TIMEOUT_MS`). Capped subprocess output size. Bounded render concurrency. Limits on dimensions (≤ 8192), fps (≤ 120), particles (≤ 5000), contact sheets (≤ 64 frames) and exports (≤ 2000 frames). The activity log rotates at 5 MB, and the render queue keeps at most 100 finished jobs. | engine, renderer, tools |
| Data loss | Every edit is a new revision in `.mgm/history`. Removal tools require `confirm: true`. Restore writes a new revision. Saves check the revision on disk and refuse with `CONFLICT` if another process saved first. Renders refuse to overwrite existing files without `overwrite: true`; a PNG sequence written into an existing folder replaces only its `frame_NNNNNN.png` files and never deletes the folder or other files. | `apps/mcp-server`, `core/store.ts`, `renderers` |
| Partial outputs | Cancel, timeout or failure kills FFmpeg and deletes the partial file. A partial PNG sequence is removed file by file: only the frames that render wrote. | `integrations/ffmpeg`, `renderers` |
| Corrupted or spoofed assets | Signature sniffing (the extension must match the content), SHA-256 on import, and re-hashing in `detect_missing_assets`. | `packages/asset-manager` |
| Protocol corruption | Logs go to stderr or a file as JSON lines, never to stdout. | `packages/core/src/logger.ts` |
| Licence violations | Every asset records a licence. Unknown licences are flagged by QA. `export_project` produces attribution. Procedural assets are labelled procedural; nothing is presented as AI-generated. | `packages/asset-manager` |

## Limitations

- **Process isolation:** the server runs with the user's OS permissions. The sandbox restricts what the *tools* can do, not the Node process itself. Run it as a less-privileged user or in a container if you need stronger isolation.
- **Untrusted media:** images and SVGs are rasterised by resvg, and media files are parsed by FFmpeg. Keep FFmpeg up to date.
- **Untrusted fonts:** fonts are parsed by opentype.js.

## Reporting a vulnerability

Please open a private security advisory on the repository rather than a public issue. Include reproduction steps and the affected version.
