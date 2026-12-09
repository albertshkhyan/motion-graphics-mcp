# Visual QA report: Logo Reveal

- Target: `sequence`
- Generated: 2026-12-09T16:05:56.891Z
- Score: **89/100**
- Errors: 0 · Warnings: 1 · Recommendations: 3

![contact sheet](qa-sequence-r6.png)

## Timeline validation

No issues.


## Assets

No issues.


## Framing / clipping

- `partially-outside` from 0.07s: Layer "backdrop-2" is cut off by the frame edge for 133 frames (overflow up to 73px)

## Motion analysis

Time to first motion: 0.83s

| Layer | Moves | Peak speed (diag/s) | Abrupt starts | Constant-speed moves | Overshoot |
| --- | --- | --- | --- | --- | --- |
| logo-burst | 1 | 1.90 | 0 | 0 | no |
| wordmark | 2 | 0.30 | 1 | 0 | no |
| logo-mark | 2 | 0.06 | 0 | 0 | no |
| tagline | 1 | 0.00 | 1 | 0 | no |
| logo-ring | 0 | 0.00 | 0 | 0 | no |
| backdrop-2 | 0 | 0.00 | 0 | 0 | no |

Idle spans (>1s without motion): 3.30–4.50s

## Motion design recommendations

- **major** [cinematic-composition] `backdrop-2`: Layer "backdrop-2" is cut off by the frame edge for 133 frames (overflow up to 73px) → Reposition or rescale so the element is framed intentionally (or confirm the crop is deliberate).
- **minor** [reduced-motion]: Large movement or camera zoom without a reduced-motion alternative → duplicate_scene, replace slides/zooms with short cross-fades, and set reducedMotionCompositionId on the original composition.
- **suggestion** [squash-stretch] `logo-burst`: Fast movement (1.90 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.

## Render verification (ffprobe)

```json
{
  "ok": true,
  "problems": [],
  "probe": {
    "file": "renders/logo-reveal.mp4",
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "codec": "h264",
    "width": 1920,
    "height": 1080,
    "fps": 30,
    "frames": 135,
    "duration": 4.5,
    "pixelFormat": "yuv420p",
    "hasAlpha": false,
    "audioCodec": null,
    "sizeBytes": 1363341
  },
  "decodedFrames": 135,
  "expected": {
    "width": 1920,
    "height": 1080,
    "fps": 30,
    "frames": 135
  }
}
```
