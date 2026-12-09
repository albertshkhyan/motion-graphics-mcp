---
name: lottie-export
description: Use when a motion-graphics-mcp animation must ship as Lottie (lottie-web, lottie-ios, lottie-android, lottie-react-native, Skottie), or when checking, previewing or editing any Lottie JSON file. Covers designing for Lottie, export_lottie and how to read its report and frame-by-frame verification, validate_lottie, preview_lottie, import_lottie (Lottie into editable layers), keeping files small, and what to tell the user.
---

# Lottie export with motion-graphics-mcp

Lottie is the right delivery format for UI and web motion: vector, small, scriptable, and resolution-independent. Video is right for anything with photos, particles or effects. Decide which one before you build. If the user hasn't said, ask where the animation will play.

## Tools

| Tool | Use it to |
| --- | --- |
| `export_lottie` | Write one composition as Lottie JSON (bodymovin 5.12 / Lottie 1.0), check it against the official schema and compare it frame by frame with the engine |
| `validate_lottie` | Check any Lottie `.json` in the workspace: schema errors and warnings with JSON paths, the player extensions it relies on, and whether Skottie loads it |
| `preview_lottie` | See any Lottie `.json` in the workspace: a contact sheet rendered by Skottie (checkerboard = transparent) |
| `import_lottie` | Turn any Lottie `.json` into editable layers (new project, or added to one), checked frame by frame against Skottie playing the file |
| `get_export_compatibility` | Before building: which features of the project map to Lottie |

These tools need the `lottie` toolset. If the server was started with `--toolsets` and the tools are missing, tell the user to add `lottie`.

Everything runs locally. Skottie (Skia's Lottie player, the one used in Chrome and Android tooling) renders the frames. Nothing is uploaded.

## Design for Lottie from the start

Exported exactly:

- shapes, SVG paths and morphs (`morph_shape`);
- fill rules (`fillRule: "evenodd"` for holes);
- solid fills, linear and radial gradients;
- strokes, including dashes, caps, joins and trim paths;
- transforms, anchors, parenting, opacity;
- groups with clip and opacity;
- alpha and luma mattes, inverted or not;
- blend modes;
- the 2D camera;
- motion paths with auto-orient;
- text, as glyph outlines (no fonts needed on the device), including `animate_text` animators;
- markers (use them for segments the app plays, such as `intro`, `loop`, `outro`).

Not exported, and listed in the report per layer:

- image and video layers;
- particles;
- nested compositions;
- effects (blur, shadow, glow);
- motion blur;
- audio;
- animated `text.fontSize` or `text.letterSpacing` (the whole text layer is left out).

If the design needs any of these, either drop them for the Lottie version or deliver video instead. Don't export and hope.

Other rules:

- **One composition per file.** A multi-scene sequence is refused. Export each scene's composition separately.
- **Frame rate.** The Lottie plays at the composition's fps. 30 is enough for most UI; 60 doubles the size of every per-frame property.
- **Canvas.** Use the size the app will lay the animation out at (often a square such as 512×512 or a component's own size), not 1920×1080.
- **Background.** The composition background is exported as a full-frame layer, and new projects default to black. For UI, set `background: "transparent"` (`create_project` or `update_composition`) so the app's own background shows through; then no background layer is written.
- **Reduced motion.** For UI motion:
  1. Build a second, calmer composition (`create_composition`) with fades instead of moves and no loops.
  2. Link it as the original's `reducedMotionCompositionId` (`update_composition`).
  3. Export both, so the app can choose the calmer file when the user has reduced motion turned on.

### Artwork from SVG

An SVG brought in with `import_asset` becomes an image layer, and image layers are not exported. For Lottie, rebuild the artwork as shape layers with `path` shapes (`add_layer`), one layer per part that moves:

- **Split by meaning.** For a logo, separate the mark, the wordmark and the accents. For an icon, animate its semantic parts, not arbitrary path fragments.
- **Resolve the SVG's own styling first.** Classes, CSS variables, inherited styles, filters and web fonts have no Lottie equivalent: put the colours on the layers and turn text into paths.
- **Holes.** A shape whose subpaths cut holes needs the SVG's own fill rule: set `fillRule: "evenodd"` when the SVG uses it. If a shape relies on overlapping subpaths cancelling each other, consider splitting it into simpler shapes. Check the holes on the first frame, during the reveal and on the settled frame.
- **Strokes.** Keep a stroke as a stroke when drawing it on (trim) is the animation.
- **Morphs.** Lottie players move vertex N to vertex N. With `morph: "auto"` (the default) the exporter lines the paths up for you. If you set `morph: "direct"`, give every keyframe the same structure: the same commands in the same order, starting at the same point and drawn in the same direction. If two shapes have little in common, a crossfade or a mask reveal often reads better than a morph.

## Keep the file small

Easings become Lottie cubic-bezier keyframes when the curve can be reproduced within the tolerances below. Anything else is written frame by frame. That is exact, but larger. The report's `sampled` list says what was sampled and why:

| `reason` | Cause | Smaller alternative |
| --- | --- | --- |
| `easing` | bounce, elastic, `easeInExpo`/`easeOutExpo`, or a spring that needs too many pieces | a cubic easing (`easeOutQuint` instead of expo, `easeOutBack` for overshoot), or a stiffer, more damped spring |
| `clamp` | the fitted curve overshoots where the engine clamps (opacity, trim) | an easing without overshoot on that property |
| `color-space` | any colour animation: the engine blends in linear light, players blend in sRGB | animate opacity of two layers instead, or accept it (colour tracks are short) |
| `loop` | a track with `loop` set that keeps going after its last keyframe | write out the keyframes for the whole duration |
| `modifier` | wiggle and other modifiers | keep them short, or on one property |
| `motion-path` | position along a path | usually fine; keep the path simple |
| `derived` | text animators (per glyph, per frame), animated primitive sizes | fewer animated characters (`unit: "word"`), or `shape.d` morphs instead of animated rect/ellipse sizes |

Bezier keyframes per eased segment, measured on a 0.5 s move of 200 px at 30 fps (the counts grow with distance and duration):

- 1 keyframe: `{type:"cubicBezier"}`, always exact;
- 1 keyframe: `linear`, `easeInSine`, `easeInQuad`/`easeOutQuad`, `easeInBack`/`easeOutBack`;
- 2–4 keyframes: the other Sine, Quad, Cubic, Quart, Quint, Circ and Back curves;
- 3–5 keyframes: springs (fewer when stiffer and more damped); 7: `easeInOutExpo`;
- written frame by frame: `easeInExpo`, `easeOutExpo`, every elastic and every bounce.

Text animators are the biggest cost: each glyph gets its own sampled transform. Two of the bundled examples with animated text are about 150 KB, while `bottom-nav-notch` is 14 KB. For UI, aim for tens of KB; the `export_lottie` summary gives the size.

## Export

```
export_lottie { project, target: "<compositionId>" }
```

Options:

- `output` defaults to `<project>/exports/<target>-r<revision>.json`. Exporting the same revision again needs `overwrite: true`.
- `verify` is on by default. Keep it on.
- `verifyFrames` defaults to 8. Raise it, up to 60, for long or fast animations.
- `pretty` indents the JSON, for reading only.

## Read the result

1. **`validation`** is the schema check against Lottie 1.0. `valid: false` means some players may reject the file: report the errors. `playerExtensions` lists bodymovin fields outside spec 1.0 (`td`, `bm`, `hasMask`, mask `inv`/`x`/`nm`). Every major player reads them, so they are not errors.
2. **`verification`** compares the engine against Skottie on `frames`. Each frame reports `differentRatio`, `meanAbsoluteError` (0–255) and `psnr`. A frame passes when `differentRatio ≤ 0.005` and `meanAbsoluteError ≤ 1.5`. The returned image is the worst frame: reference | Lottie | difference. Look at it when `passed` is false.
   - The reference is the project **without** the omitted layers, effects and motion blur. So `passed: true` means "the file matches what Lottie can show", not "the Lottie looks like the video". Read `omitted` too.
3. **`omitted`** has `layerId`, `scope` (`layer`, `effect`, `mask`, `composition`), `feature` and `detail`. Each entry is something the user won't see in the Lottie. Tell them, per layer.
4. **`approximated`** lists small known differences between the engine and players:
   - one trim across several subpaths, which players trim per subpath;
   - dashes on a trimmed stroke;
   - a stroke width animated to 0, which some players draw as a hairline;
   - gradients that move with each animated glyph;
   - a dropped parent cycle.

   Mention the ones that matter visually.
5. **`sampled`** is about file size, not correctness (see the table above).

Tolerances, which bound the error of every fitted keyframe at every frame:

- position 0.05 px;
- scale 0.05 %;
- rotation 0.05°;
- opacity 0.1 %;
- colour 0.002;
- stroke width 0.02;
- trim 0.05 %;
- path points 0.05 px.

## Look at the loop seam and the key moments

Verification compares frames spread evenly over the animation. It proves the file matches the engine, not that the motion reads well at the moments that matter. After a passing export:

- **Loops.** A player shows the last frame, then frame 0. For a seamless loop, put the closing keyframe (equal to the first) at the composition's end time, not at the last frame's time. Then the last frame is one step before the start, as any other step is. A closing keyframe on the last frame shows the same pose twice in a row, a visible hitch. Check with `preview_lottie { file, frames: [0, 1, N-2, N-1] }`, where N is the frame count: the step from N-1 to 0 should look like the step from 0 to 1.
- **Key moments.** Pass the frames where something lands to `preview_lottie { file, frames: [...] }` (up to 16): the focal element settling, the text fully on, a marker's segment boundary, the final hold. With `verifyFrames` you can also compare more frames, but it still spreads them evenly.

## When verification fails

1. Look at the difference image (right-hand panel) to see where the frames differ.
2. Check `approximated` for that layer. Most failures are one of the listed differences. Change the design to avoid it, for example by trimming one subpath, or by not combining a dash with trim.
3. Run `preview_lottie` on the file with `frames` around `worst.frame` to see the player's output over time.
4. Otherwise, report it honestly with the numbers, and don't call the file correct. If you can reduce it to a small project, it is an exporter bug worth filing.

## Checking Lottie files from elsewhere

For a file the user brings (from After Effects/bodymovin, LottieFiles or another tool):

1. `validate_lottie { file }` shows schema problems, the extensions the file uses, and whether Skottie loads it, with size, fps and duration.
2. `preview_lottie { file, count: 9, columns: 3 }` shows what it actually draws. Pass `frames: [...]` to inspect specific moments.
3. To change it, `import_lottie { file }` creates a project from it (`dir` to choose the folder), or `import_lottie { file, project, addScene: true }` adds it to an existing one. Then edit the layers like any others, and `export_lottie` again.

Reading an import:

- `verification.passed` means the engine's render of the imported composition matches Skottie playing the original file on the sampled frames. Look at the image (engine | Skottie | difference) either way.
- `omitted` lists what is not in the project, per Lottie layer: text layers, effects, layer styles, repeaters, merge paths, expressions. A failed verification is usually one of these; say which.
- `approximated` lists simplifications (3D flattened, skew dropped, feathered masks drawn hard, time remapping dropped). A "0-255 colours" note means an old Bodymovin file: colours are read as lottie-web shows them, and verification compares against a copy with scaled colours, because Skottie draws them white.
- `sampled` lists properties stored once per frame instead of as the file's keyframes (colours, per-dimension easing, paths under animated groups). They look the same but are harder to retime: re-key them with `animate_property` if the user wants to change their timing.
- Images embedded in the file, or stored next to it inside the workspace, become image assets.

Limits:

- Only `.json` files, up to 50 MB.
- dotLottie (`.lottie`) archives are not supported yet.
- A file that passes validation can still use features a given player lacks, such as expressions, or some effects in lottie-web's canvas renderer. Skottie loading it is a strong signal, not proof for every player.

## What to tell the user

Report:

- the file path and size;
- frames and fps;
- whether the schema check passed;
- the verification result, with the worst frame's numbers;
- every omission, by layer name.

Don't:

- call the Lottie identical to the video when `omitted` is not empty;
- promise behaviour in a player you haven't checked;
- describe sampled properties as a problem unless file size matters for their use.
