# Visual QA report: Character From Phone

- Target: `sequence`
- Generated: 2026-12-07T19:38:50.124Z
- Score: **81/100**
- Errors: 0 · Warnings: 0 · Recommendations: 32

![contact sheet](qa-sequence-r5.png)

## Timeline validation

No issues.


## Assets

No issues.


## Framing / clipping

No clipping detected.


## Motion analysis

Time to first motion: 0.00s

| Layer | Moves | Peak speed (diag/s) | Abrupt starts | Constant-speed moves | Overshoot |
| --- | --- | --- | --- | --- | --- |
| phone-buddy-belly | 1 | 3.26 | 0 | 0 | yes |
| phone-buddy-mouth | 4 | 3.23 | 3 | 0 | yes |
| phone-buddy-arm-l | 1 | 3.23 | 0 | 0 | yes |
| phone-buddy-arm-r | 7 | 3.23 | 1 | 0 | yes |
| phone-buddy-cheek-l | 1 | 3.22 | 0 | 0 | yes |
| phone-buddy-cheek-r | 1 | 3.22 | 0 | 0 | yes |
| phone-buddy-body | 7 | 3.21 | 0 | 0 | yes |
| phone-buddy-pupil-r | 5 | 3.19 | 0 | 0 | yes |
| phone-buddy-pupil-l | 5 | 3.19 | 0 | 0 | yes |
| phone-buddy-eye-l | 1 | 3.19 | 0 | 0 | yes |
| phone-buddy-eye-r | 1 | 3.19 | 0 | 0 | yes |
| phone-buddy | 8 | 3.19 | 1 | 0 | yes |
| phone-buddy-antenna | 8 | 3.11 | 2 | 0 | yes |
| phone-buddy-antenna-tip | 8 | 3.09 | 1 | 0 | yes |
| sparkles | 1 | 0.79 | 0 | 0 | yes |
| screen-glow | 0 | 0.00 | 0 | 0 | no |
| phone-body | 0 | 0.00 | 0 | 0 | no |
| phone-screen | 0 | 0.00 | 0 | 0 | no |
| dynamic-island | 0 | 0.00 | 0 | 0 | no |
| screen-ripple | 0 | 0.00 | 0 | 0 | no |

## Motion design recommendations

- **minor** [staggering]: 12 layers start moving at 0.40s simultaneously (phone-buddy-arm-l, phone-buddy-arm-r, phone-buddy-body, phone-buddy-belly, phone-buddy-eye-l, phone-buddy-eye-r) → Offset their start times by 40–80 ms in order of importance (staging / visual hierarchy).
- **minor** [reduced-motion]: Large movement or camera zoom without a reduced-motion alternative → duplicate_scene, replace slides/zooms with short cross-fades, and set reducedMotionCompositionId on the original composition.
- **suggestion** [squash-stretch] `phone-buddy-belly`: Fast movement (3.26 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-belly`: Long straight travel (1671px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-mouth`: Fast movement (3.23 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-mouth`: Long straight travel (1655px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-arm-l`: Fast movement (3.23 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-arm-l`: Long straight travel (1663px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-arm-r`: Fast movement (3.23 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-arm-r`: Long straight travel (1663px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [anticipation] `phone-buddy-arm-r`: Large move (404px) at 3.00s starts without anticipation → Precede it with a 5–15% counter-move or use easeInOutBack.
- **suggestion** [squash-stretch] `phone-buddy-arm-r`: Fast movement (3.23 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [follow-through] `phone-buddy-arm-r`: The 181px move ending at 4.70s stops dead without follow-through → Add a small overshoot-and-settle with easeOutBack or a spring easing for a livelier landing.
  - Suggested call: `set_easing {"compositionId":"main","layerId":"phone-buddy-arm-r","property":"transform.rotation","time":4.27,"easing":{"type":"spring","stiffness":180,"damping":14,"mass":1,"velocity":0}}`
- **suggestion** [squash-stretch] `phone-buddy-arm-r`: Fast movement (3.23 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [squash-stretch] `phone-buddy-cheek-l`: Fast movement (3.22 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-cheek-l`: Long straight travel (1656px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-cheek-r`: Fast movement (3.22 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-cheek-r`: Long straight travel (1656px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-body`: Fast movement (3.21 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-body`: Long straight travel (1647px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-pupil-r`: Fast movement (3.19 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-pupil-r`: Long straight travel (1638px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-pupil-l`: Fast movement (3.19 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-pupil-l`: Long straight travel (1638px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [arcs] `phone-buddy-eye-l`: Long straight travel (1636px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [arcs] `phone-buddy-eye-r`: Long straight travel (1636px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [arcs] `phone-buddy`: Long straight travel (1627px) at 0.40s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-antenna`: Fast movement (3.11 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-antenna`: Long straight travel (1602px) at 0.27s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `phone-buddy-antenna-tip`: Fast movement (3.09 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [arcs] `phone-buddy-antenna-tip`: Long straight travel (1601px) at 0.23s → Curve the path with create_motion_path for a more natural arc.
- **suggestion** [squash-stretch] `sparkles`: Fast movement (0.79 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.

## Render verification (ffprobe)

```json
{
  "ok": true,
  "problems": [],
  "probe": {
    "file": "renders/character-from-phone.mp4",
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "codec": "h264",
    "width": 540,
    "height": 960,
    "fps": 30,
    "frames": 180,
    "duration": 6,
    "pixelFormat": "yuv420p",
    "hasAlpha": false,
    "audioCodec": null,
    "sizeBytes": 224321
  },
  "decodedFrames": 180,
  "expected": {
    "width": 540,
    "height": 960,
    "fps": 30,
    "frames": 180
  }
}
```
