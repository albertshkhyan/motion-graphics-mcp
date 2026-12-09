---
name: motion-design
description: Use when creating, editing, reviewing or rendering motion graphics with the motion-graphics-mcp server (logo reveals, kinetic type, UI micro-interactions, explainers, character animation, social clips). Covers the build → preview → critique → render loop, coordinates and timing conventions, easing choices, and how to verify output.
---

# Motion design with motion-graphics-mcp

## The loop

1. **Set the canvas first.** Call `create_project` with the delivery size and frame rate:
   - 1920×1080 @30 for video;
   - 1080×1920 @60 for mobile UI;
   - 1080×1080 for social.

   Sizes must be even.
2. **Start from a template when one fits.** Use `list_presets` and `apply_animation_preset`. Templates create ordinary, editable layers and keyframes, so customise them afterwards.
3. **Build or refine with low-level tools:**
   - `add_layer`;
   - `animate_property`, which sets a whole track in one call;
   - `set_easing`, `morph_shape`, `animate_text`, `create_particle_system`, `animate_character`.
4. **Look before you render.** `preview_scene` returns a contact-sheet image of evenly spaced frames. Check it every time you make structural changes. Even spacing can miss the moments that carry the piece, so also look at those with `render_frame { project, time }`: when the focal element lands, when the text is fully on, the final hold, and the seam of a loop.
5. **Check:** run `validate_timeline` (errors block), `critique_animation` (it returns fixes as concrete tool calls), and `detect_clipping`.
6. **Render:** `render_video` verifies the file with ffprobe and returns a preview. For long renders, pass `wait: false` and poll `get_render_progress`.
7. **Report honestly.** Give the output path, the verification result and any warnings. Never claim an effect rendered if the tool reported it as unsupported or partial.

## Conventions

- **Coordinates are composition pixels from the top-left.**
  - The centre is `[width/2, height/2]`.
  - A layer's geometry is centred on its `transform.position`.
  - Top-level layers added without a position land at the centre.
  - Children of a group are relative to the group origin.
- **Times are seconds.** An easing belongs to the keyframe that **starts** the segment.
- **Property paths:** `transform.position|scale|rotation|anchor`, `opacity`, `fill`, `stroke.width|trimStart|trimEnd`, `shape.d` (morph), `text.fontSize`, `camera.position|zoom|rotation` (omit `layerId`). `list_capabilities` has the full list.
- **Edits create revisions.** Use `restore_project_revision` to undo. Destructive tools need `confirm: true`; ask the user before passing it unless they asked for the removal.

## Timing and easing that read well

| Situation | Duration | Easing |
| --- | --- | --- |
| UI micro-interaction (tap, toggle) | 150–300 ms | `easeOutCubic`, or a spring (stiffness 300–500, damping 25–35) |
| Element entrance | 300–600 ms | `easeOutCubic` / `easeOutQuint`; `easeOutBack` for playful overshoot |
| Element exit | 200–400 ms (faster than the entrance) | `easeInCubic` |
| On-screen move | 400–900 ms | `easeInOutCubic` |
| Logo or hero reveal | 0.8–1.6 s, plus a hold of ≥ 1 s | Spring or `easeOutQuint` (`easeOutExpo` in video only: Lottie export writes it frame by frame) |
| Continuous loops (rotation, scroll) | — | `linear` with `loop: "cycle"` |

- **Stagger** related elements by 30–80 ms per item. Animate at most 2–3 primary things at once.

### Choose easing by what the element is doing

Choose by the motion, not by the kind of layer: a logo, a card and a word each pick by what they do in that beat.

| The element is… | Easing |
| --- | --- |
| entering and landing | `easeOutCubic`, or `easeOutQuint` for a longer, softer landing |
| settling into its final place (logo lockup, a count-up's last digits) | `easeOutQuint` or a well-damped spring; no overshoot |
| travelling between two states | `easeInOutCubic` |
| moving the camera | `easeInOutSine`: calmer than the objects in the shot |
| exiting | `easeInCubic`, shorter than the entrance |
| exiting into a hard cut | `easeInQuart`, cut before it settles |
| the one focal flourish | `easeOutBack` on scale only, position stays controlled |
| moving mechanically (spinners, scanners, progress) | `linear`; `steps` for counters and typewriter text |

Start from the nearest row and change one quality (how fast it starts, how softly it lands, how much it overshoots) with `{type:"cubicBezier",points:[x1,y1,x2,y2]}`. Don't give every layer the same curve.

### Choreography

- **One focal element** gets the strongest motion: overshoot, snap, the longest travel. Supporting elements use the calmer rows above and arrive 2–8 frames after it in UI, 4–14 frames in expressive pieces.
- **Coordinate properties on purpose.** Lock them together for UI (buttons, panels, toggles). For logos and hero moments, let one property lead and the others follow by a few frames. Let opacity finish before the move settles, so the element is readable while it lands.
- **Stagger from a meaningful origin:** reading order, outward from the focal element, or along a path. Repeated elements that move in lockstep look mechanical: offset their phase by index or distance.
- **Leave things still.** Not every layer needs every property animated, and stillness is what makes motion read.
- **Scale time with distance.** A long travel needs more time and a gentler acceleration; a small UI move stays short.
- **Land on the strongest frame.** The last 10–20 % of a move decides how it feels, and the final frame should be the best composition, not just where the motion stopped.
- **Text must stay readable:** hold it for at least 0.3 s per word, plus 1 s.
- **Accessibility:** no more than 3 flashes per second (WCAG 2.3.1). Keep text contrast ≥ 4.5:1. For UI motion, consider a reduced-motion composition.

## Typical recipes

- **Kinetic typography:** the `kinetic-typography` template, then `animate_text` for supporting lines (`unit: "char"`, `stagger: 0.03`), then a slow `camera.zoom` 1 → 1.06 over the whole duration.
- **Logo reveal:** use `generate_procedural_asset` (`gradient-mesh`) and add it as an image at index 0, then apply the `logo-reveal` template. A marker at the hit frame helps audio sync later.
- **Morphing:** `morph_shape` with built-in names (`circle`, `square`, `star`, `heart`, `triangle`, `hexagon`, `blob`, `drop`) or SVG paths centred on 0,0. Use a spring easing for organic settle, and animate `fill` alongside it.
- **Mobile UI:** the `ui-bottom-nav-notch` template. Use `get_export_compatibility` to tell the user what can become Reanimated/Skia code and what should stay video.
- **Lottie for apps and the web:** follow the `lottie-export` skill (also the `lottie-export` prompt). Design for it from the start: vector layers only, a transparent background, cubic easings.
- **Character:** `animate_character` with `create`, then `wave`, `blink`, `idle` and `happy`. To appear from a device, use the `character-emerge-from-phone` template.
- **Music sync:** `import_asset` the track, then `synchronize_audio` (beat markers, `mode: "pulse"` or `"align-keyframes"`).

## Verifying output

- Trust `render_video`'s `verification` block: decoded frame count, size and fps compared against the spec. If `ok` is false, say so.
- To check the encoded file itself (not the spec), use `capture_frame` on the MP4 at a key moment and look at it.
- `generate_qa_report` writes a scored Markdown report to `reports/`; point the user to it.

## Things not to promise

- 3D, shaders and generated React Native code are not available yet (see `list_renderers` → `planned`).
- Lottie export (`export_lottie`) covers vector content only: image and video layers, particles, nested compositions, effects (blur, shadow, glow) and motion blur are left out and listed in its report. Tell the user what was left out; don't call the Lottie identical to the video when the report lists omissions.
- Procedural assets are algorithmic. Don't describe them as AI-generated images.
- A cinematic scene usually cannot become interactive app code. Use `get_export_compatibility` to explain what can.
