# Visual QA report: SVG Shape Morph

- Target: `sequence`
- Generated: 2026-12-07T19:38:59.890Z
- Score: **99/100**
- Errors: 0 · Warnings: 0 · Recommendations: 2

![contact sheet](qa-sequence-r7.png)

## Timeline validation

No issues.


## Assets

No issues.


## Framing / clipping

No clipping detected.


## Motion analysis

Time to first motion: 0.40s

| Layer | Moves | Peak speed (diag/s) | Abrupt starts | Constant-speed moves | Overshoot |
| --- | --- | --- | --- | --- | --- |
| circle-star-heart-custom | 1 | 2.92 | 0 | 0 | no |
| morph | 3 | 0.29 | 1 | 0 | yes |

Idle spans (>1s without motion): 3.88–5.00s

## Motion design recommendations

- **suggestion** [follow-through] `circle-star-heart-custom`: The 297px move ending at 1.95s stops dead without follow-through → Add a small overshoot-and-settle with easeOutBack or a spring easing for a livelier landing.
- **suggestion** [squash-stretch] `circle-star-heart-custom`: Fast movement (2.92 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.

## Render verification (ffprobe)

```json
{
  "ok": true,
  "problems": [],
  "probe": {
    "file": "renders/svg-shape-morph.mp4",
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "codec": "h264",
    "width": 1280,
    "height": 720,
    "fps": 60,
    "frames": 300,
    "duration": 5,
    "pixelFormat": "yuv420p",
    "hasAlpha": false,
    "audioCodec": null,
    "sizeBytes": 252401
  },
  "decodedFrames": 300,
  "expected": {
    "width": 1280,
    "height": 720,
    "fps": 60,
    "frames": 300
  }
}
```
