# Output rubric: lottie-export

For maintaining and testing the skill. The agent does not read this during normal work.

## Before building

- Asks where the animation will play when the user hasn't said, and picks Lottie or video from the answer.
- Uses a transparent background for UI, and a canvas the size the app lays the animation out at.
- Avoids features that are not exported (images, particles, effects, motion blur, nested compositions) or says up front that they will be dropped.
- Builds SVG artwork as path shape layers, not as an imported image, and sets `fillRule` when the artwork has holes.

## Export and report

- Calls `export_lottie` with verification on.
- Reports the file path and size, frames and fps, the schema result, the verification result with the worst frame's numbers, and every omission by layer name.
- Does not call the Lottie identical to the video when `omitted` is not empty.
- Does not describe `sampled` entries as a problem unless file size matters for the use.

## Motion that survives export

- Prefers cubic easings to expo, elastic and bounce for UI, and says why when the file is large.
- For a loop: the closing keyframe sits at the composition's end time, and the seam is checked with `preview_lottie` on frames 0, 1, N-2 and N-1.
- Looks at the frames where something lands, not only the evenly spaced verification frames.

## Failures

- On a failed verification: looks at the difference image, checks `approximated`, previews around the worst frame, and reports the numbers honestly if it can't fix it.
- For a file from elsewhere: runs `validate_lottie` and `preview_lottie` before changing anything, and reads `omitted` and `approximated` after `import_lottie`.
