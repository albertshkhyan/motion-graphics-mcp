# Visual QA report: Bottom Nav Notch

- Target: `sequence`
- Generated: 2026-12-09T16:05:46.116Z
- Score: **94/100**
- Errors: 0 · Warnings: 0 · Recommendations: 9

![contact sheet](qa-sequence-r2.png)

## Timeline validation

No issues.


## Assets

No issues.


## Framing / clipping

No clipping detected.


## Motion analysis

Time to first motion: 0.90s

| Layer | Moves | Peak speed (diag/s) | Abrupt starts | Constant-speed moves | Overshoot |
| --- | --- | --- | --- | --- | --- |
| active-heart | 2 | 1.93 | 1 | 0 | yes |
| bubble | 3 | 1.93 | 0 | 0 | yes |
| active-bubble | 3 | 1.93 | 0 | 0 | yes |
| active-search | 1 | 1.93 | 1 | 0 | yes |
| active-user | 2 | 1.02 | 1 | 0 | yes |
| active-home | 1 | 0.79 | 0 | 0 | no |
| content-card-1 | 0 | 0.00 | 0 | 0 | no |
| content-card-2 | 0 | 0.00 | 0 | 0 | no |
| content-card-3 | 0 | 0.00 | 0 | 0 | no |
| nav-bar | 0 | 0.00 | 0 | 0 | no |
| icon-search | 0 | 0.00 | 0 | 0 | no |
| icon-heart | 0 | 0.00 | 0 | 0 | no |
| icon-user | 0 | 0.00 | 0 | 0 | no |
| icon-home | 0 | 0.00 | 0 | 0 | no |

Idle spans (>1s without motion): 3.15–4.60s

## Motion design recommendations

- **minor** [staggering]: 3 layers start moving at 0.90s simultaneously (bubble, active-home, active-bubble) → Offset their start times by 40–80 ms in order of importance (staging / visual hierarchy).
- **suggestion** [squash-stretch] `active-heart`: Fast movement (1.93 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [squash-stretch] `bubble`: Fast movement (1.93 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [squash-stretch] `bubble`: Fast movement (1.93 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [squash-stretch] `bubble`: Fast movement (1.93 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [squash-stretch] `active-search`: Fast movement (1.93 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [squash-stretch] `active-user`: Fast movement (1.02 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [squash-stretch] `active-user`: Fast movement (1.02 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.
- **suggestion** [squash-stretch] `active-home`: Fast movement (0.79 diagonals/s) with no squash/stretch → Stretch along the motion axis at peak speed (e.g. scale [0.9, 1.12]) and squash on landing.

## Render verification (ffprobe)

```json
{
  "ok": true,
  "problems": [],
  "probe": {
    "file": "renders/bottom-nav-notch.mp4",
    "container": "mov,mp4,m4a,3gp,3g2,mj2",
    "codec": "h264",
    "width": 540,
    "height": 960,
    "fps": 60,
    "frames": 276,
    "duration": 4.6,
    "pixelFormat": "yuv420p",
    "hasAlpha": false,
    "audioCodec": null,
    "sizeBytes": 57446
  },
  "decodedFrames": 276,
  "expected": {
    "width": 540,
    "height": 960,
    "fps": 60,
    "frames": 276
  }
}
```
