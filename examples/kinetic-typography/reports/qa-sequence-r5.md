# Visual QA report: Kinetic Typography

- Target: `sequence`
- Generated: 2026-12-09T16:05:40.950Z
- Score: **95/100**
- Errors: 0 · Warnings: 0 · Recommendations: 4

![contact sheet](qa-sequence-r5.png)

## Timeline validation

No issues.


## Assets

No issues.


## Framing / clipping

No clipping detected.


## Motion analysis

Time to first motion: 0.03s

| Layer | Moves | Peak speed (diag/s) | Abrupt starts | Constant-speed moves | Overshoot |
| --- | --- | --- | --- | --- | --- |
| accent-bar | 1 | 1.67 | 1 | 0 | no |
| local-first-deterministic-ed | 4 | 0.52 | 3 | 0 | no |
| line-1 | 3 | 0.47 | 2 | 0 | no |
| line-2 | 2 | 0.46 | 2 | 0 | no |
| line-3 | 1 | 0.01 | 1 | 0 | no |

## Motion design recommendations

- **minor** [slow-in-slow-out] `local-first-deterministic-ed`: Movement at 3.60s starts and stops at near-peak speed → Use an ease-in-out curve so the layer accelerates and settles.
- **minor** [reduced-motion]: Large movement or camera zoom without a reduced-motion alternative → duplicate_scene, replace slides/zooms with short cross-fades, and set reducedMotionCompositionId on the original composition.
- **suggestion** [follow-through] `accent-bar`: The 370px move ending at 3.43s stops dead without follow-through → Add a small overshoot-and-settle with easeOutBack or a spring easing for a livelier landing.
  - Suggested call: `set_easing {"compositionId":"main","layerId":"accent-bar","property":"transform.scale","time":1.3,"easing":{"type":"spring","stiffness":180,"damping":14,"mass":1,"velocity":0}}`
- **suggestion** [follow-through] `local-first-deterministic-ed`: The 415px move ending at 3.27s stops dead without follow-through → Add a small overshoot-and-settle with easeOutBack or a spring easing for a livelier landing.

## Render verification (ffprobe)

```json
{
  "ok": true,
  "problems": [],
  "probe": {
    "file": "renders/kinetic-typography.mp4",
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "codec": "h264",
    "width": 1920,
    "height": 1080,
    "fps": 30,
    "frames": 150,
    "duration": 5,
    "pixelFormat": "yuv420p",
    "hasAlpha": false,
    "audioCodec": null,
    "sizeBytes": 641226
  },
  "decodedFrames": 150,
  "expected": {
    "width": 1920,
    "height": 1080,
    "fps": 30,
    "frames": 150
  }
}
```
