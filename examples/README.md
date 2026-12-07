# Acceptance examples

Each folder is a complete project (`project.mgm.json` plus assets) created **only through MCP tool calls** by [`scripts/build-examples.mjs`](../scripts/build-examples.mjs). Each folder contains:

- `renders/<name>.mp4`: the final render, verified with ffprobe;
- `renders/<name>.contact.png`: a contact sheet of 12 frames;
- `reports/qa-sequence-r*.md`: the QA report.

Results of the latest run are in [`results.json`](results.json).

| Example | What it exercises |
| --- | --- |
| [`kinetic-typography`](kinetic-typography) | Template + per-character text animator + camera push-in + markers |
| [`bottom-nav-notch`](bottom-nav-notch) | Mobile UI: inverted alpha-mask notch, spring bubble travelling on an arc, 60 fps portrait |
| [`character-from-phone`](character-from-phone) | Rigged character, matte (screen ∪ above-screen), emerge + blink + wave + happy actions |
| [`logo-reveal`](logo-reveal) | Procedural SVG asset (CC0, recorded as procedural), trim-path ring, morph, particle burst, glow, staggered wordmark |
| [`svg-shape-morph`](svg-shape-morph) | Low-level tools only: path morph through 5 shapes (built-in + custom), spring easing, colour + rotation tracks, pop-in preset |

Rebuild all five:

```bash
npm run build
npm run examples
```

Open any example in an agent with `open_project` (`examples/<name>`) and keep editing; every change becomes a new revision.
