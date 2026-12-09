# Output rubric: motion-design

For maintaining and testing the skill. The agent does not read this during normal work.

## The loop

- Sets the canvas size and fps for the delivery target before adding layers.
- Starts from a template when one fits, then edits its layers.
- Previews after structural changes, and also looks at the moments that matter (focal element landing, text fully on, final hold, loop seam) with `render_frame`.
- Runs `validate_timeline`, `critique_animation` and `detect_clipping` before rendering.
- Reports the output path, the verification result and any warnings, and never claims an unsupported effect rendered.

## Easing and timing

- Chooses easing by what each element is doing (entering, settling, travelling, exiting), not one curve for every layer.
- Gives the strongest motion to one focal element. Supporting elements are calmer and arrive a few frames later.
- Staggers from a meaningful origin, and offsets the phase of repeated elements.
- Leaves some layers and properties still.
- Lets opacity finish before the move settles.
- Gives camera moves smoother easing than the objects in the shot.
- Ends on a held, strong final frame.
- Uses Lottie-safe easings (no expo, elastic or bounce) when the piece will ship as Lottie.

## Accessibility

- No more than 3 flashes per second. Text contrast ≥ 4.5:1. Text held long enough to read.
- Offers a reduced-motion composition for UI motion.
