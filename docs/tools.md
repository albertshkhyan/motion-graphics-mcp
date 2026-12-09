# Tool reference

Generated from the server (68 tools) by `node scripts/gen-tool-docs.mjs`. Every tool returns the envelope `{ ok, data?, warnings?, error?: { code, message, hint?, details? } }` as structured content, mirrored as JSON text; tools that produce pictures also return PNG image content.

## Project, scenes & compositions

Toolset `project` (see `--toolsets` in the README).

### `create_project`

Create a new motion graphics project folder (project.mgm.json + assets/, renders/, reports/, .mgm/history) inside the workspace and open it. Creates one composition and one scene.

| Parameter | Type | Description |
| --- | --- | --- |
| `name` | string |  |
| `dir`? | string | Target directory (relative to the workspace root). Defaults to a slug of the name. |
| `description`? | string |  |
| `width`? | integer | Pixels; must be even for video encoding |
| `height`? | integer |  |
| `fps`? | number |  |
| `duration`? | number | Seconds |
| `background`? | union | Composition background: colour string, gradient object, or "transparent" |

### `open_project`

Open an existing project directory (or its project.mgm.json) so later tools can omit "project".

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project` | string | Project directory or project.mgm.json path |

### `inspect_project`

Return the project overview (scenes, compositions, layer tree, assets). Pass full: true for the complete SceneSpec JSON, or compositionId to get one composition in full.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `full`? | boolean |  |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |

### `save_project`

Every edit is already saved as a revision. This records an explicit named checkpoint (a new revision) that can be restored later.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `message` | string | Checkpoint label |

### `duplicate_project`

Copy a project (spec + assets, without renders or history) to a new directory inside the workspace.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `dir` | string | New directory |
| `name`? | string |  |
| `open`? | boolean (default `true`) |  |

### `get_project_status`

Revision history, render jobs, recent activity and output files of a project.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `historyLimit`? | integer (default `20`) |  |

### `restore_project_revision`

Restore an earlier revision. Non-destructive: the restored state is saved as a NEW revision, so the current state stays in history.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `revision` | integer |  |

### `create_scene`

Append a scene to the sequence. Creates a new composition (inheriting size/fps from the first one) unless compositionId is given.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `name` | string |  |
| `compositionId`? | string | Reuse an existing composition instead of creating one |
| `width`? | integer | Pixels; must be even for video encoding |
| `height`? | integer |  |
| `fps`? | number |  |
| `duration`? | number | Seconds |
| `background`? | union |  |
| `index`? | integer | Position in the sequence (default: end) |
| `transitionIn`? | object |  |

### `update_scene`

Rename, retime (duration overrides the composition duration; null to clear), reorder or re-point a scene to another composition.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `sceneId` | string |  |
| `name`? | string |  |
| `duration`? | union |  |
| `compositionId`? | string |  |
| `index`? | integer |  |

### `duplicate_scene`

Duplicate a scene and deep-copy its composition (new ids), inserted right after the original.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `sceneId` | string |  |
| `name`? | string |  |

### `remove_scene`

Remove a scene from the sequence (and optionally its composition if nothing else uses it). Destructive: requires confirm: true. The previous state remains restorable from history.

_**destructive: requires `confirm: true`**_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `sceneId` | string |  |
| `removeComposition`? | boolean (default `false`) |  |
| `confirm`? | boolean | Must be true to perform this destructive operation |

### `create_composition`

Create a composition not placed in the sequence: use it as a nested composition (precomp) layer, or as a reduced-motion alternative.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `name` | string |  |
| `id`? | string |  |
| `width`? | integer | Pixels; must be even for video encoding |
| `height`? | integer |  |
| `fps`? | number |  |
| `duration`? | number | Seconds |
| `background`? | union |  |

### `update_composition`

Change composition size, fps, duration, background, motion blur, camera base transform or reduced-motion alternative.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId` | string |  |
| `name`? | string |  |
| `width`? | integer | Pixels; must be even for video encoding |
| `height`? | integer |  |
| `fps`? | number |  |
| `duration`? | number | Seconds |
| `background`? | union |  |
| `motionBlur`? | object |  |
| `camera`? | object |  |
| `reducedMotionCompositionId`? | string,null |  |

### `set_scene_transition`

Set the transition INTO a scene from the previous one: cut, crossfade, slide, push, wipe, zoom or blur, with duration (overlap seconds), direction and easing.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `sceneId` | string |  |
| `type` | `cut` \| `crossfade` \| `slide` \| `push` \| `wipe` \| `zoom` \| `blur` |  |
| `duration`? | number |  |
| `direction`? | `left` \| `right` \| `up` \| `down` |  |
| `easing`? | union |  |

### `add_marker`

Add a named timeline marker (cue, beat, section or note) to a composition.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `time` | number |  |
| `label`? | string |  |
| `kind`? | `marker` \| `beat` \| `cue` \| `event` |  |

## Layers

Toolset `layer` (see `--toolsets` in the README).

### `add_layer`

Add a layer to a composition (or inside a group). Layers are ordered back-to-front. Coordinates are composition pixels from the top-left; geometry is centred on the layer and placed with transform.position. A top-level layer without transform.position is placed at the frame centre; children of groups default to [0,0] (the group origin).
Types and key fields:
- shape: shape {kind: rect{width,height,cornerRadius}|ellipse{width,height}|polygon{sides,radius}|star{points,innerRadius,outerRadius}|path{d}}, fill (colour/gradient/null), stroke {paint,width,trimStart,trimEnd,lineCap,lineJoin,dash}
- text: text {content,fontFamily(Poppins built in or an imported font),fontWeight,fontSize,lineHeight,letterSpacing,align,maxWidth}, fill, stroke, animators
- image: assetId (SVG/PNG/JPG/WebP), width, height, fit, spriteSheet
- video: assetId, width, height, sourceStart, playbackRate, loop
- composition: compositionId (nested comp), timeOffset, timeScale
- particles: emitter (see create_particle_system)
- group: clip, children
Common: name, transform {position,anchor,scale,rotation}, opacity, inPoint, outPoint, blendMode, effects {blur,dropShadow,glow}, mask {layerId,mode:alpha|luma|clip,invert}, parentId, motionBlur, tags.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `type` | `shape` \| `text` \| `image` \| `video` \| `composition` \| `particles` \| `group` |  |
| `layer`? | object (default `{}`) | Layer fields for the chosen type (validated against the SceneSpec schema) |
| `groupId`? | string | Insert inside this group layer |
| `index`? | integer | Position in the stack (0 = back). Default: front |

### `update_layer`

Deep-merge a patch into a layer (e.g. {"transform":{"position":[0,100]}}, {"fill":"#ff0055"}, {"text":{"content":"Hi"}}). Arrays are replaced. id, type and children cannot change. Animated properties are driven by tracks; use animate_property to change those.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId` | string |  |
| `patch` | object |  |

### `remove_layer`

Remove a layer (and its children if a group). Destructive: requires confirm: true. References from parentId/mask are detached and reported. Undo with restore_project_revision.

_**destructive: requires `confirm: true`**_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId` | string |  |
| `confirm`? | boolean | Must be true to perform this destructive operation |

### `group_layers`

Move sibling layers into a new group layer (keeps their stacking order). Transform the group to move them together.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerIds` | array |  |
| `name`? | string (default `"Group"`) |  |

### `set_layer_parent`

Parent a layer to a sibling (transform-only parenting, like After Effects pick-whip). Pass parentId null to unparent. Cycles are rejected.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId` | string |  |
| `parentId` | string,null |  |

### `reorder_layers`

Move a layer within its stack: front, back, forward, backward, or an explicit index (0 = back).

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId` | string |  |
| `to` | union |  |

## Animation

Toolset `animation` (see `--toolsets` in the README).

### `add_keyframe`

Add (or replace at the same time) one keyframe on a layer or camera property. Value type depends on the property: number, [x,y], colour string, or SVG path string.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId`? | string | Layer id. Omit for camera.* properties. |
| `property` | string | Property path, e.g. transform.position, opacity, fill, shape.d, stroke.trimEnd, camera.zoom. See list_capabilities for all. |
| `time` | number |  |
| `value` | union |  |
| `easing`? | union |  |

### `update_keyframe`

Change the time, value or easing of an existing keyframe (selected by keyframeId or time).

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId`? | string | Layer id. Omit for camera.* properties. |
| `property` | string | Property path, e.g. transform.position, opacity, fill, shape.d, stroke.trimEnd, camera.zoom. See list_capabilities for all. |
| `keyframeId`? | string |  |
| `time`? | number | Select the keyframe at this time if keyframeId is not given |
| `newTime`? | number |  |
| `value`? | union |  |
| `easing`? | union |  |

### `remove_keyframe`

Remove a keyframe (selected by keyframeId or time). The previous state remains in history.

_**destructive**_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId`? | string | Layer id. Omit for camera.* properties. |
| `property` | string | Property path, e.g. transform.position, opacity, fill, shape.d, stroke.trimEnd, camera.zoom. See list_capabilities for all. |
| `keyframeId`? | string |  |
| `time`? | number | Select the keyframe at this time if keyframeId is not given |

### `set_easing`

Set the easing of one keyframe (by id/time) or all segments of a property (all: true). Easing: a named curve (linear, easeInOutCubic, easeOutBack, easeOutElastic, easeOutBounce, hold, …), {type:"cubicBezier",points:[x1,y1,x2,y2]}, {type:"spring",stiffness,damping,mass,velocity} or {type:"steps",count,position}.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId`? | string | Layer id. Omit for camera.* properties. |
| `property` | string | Property path, e.g. transform.position, opacity, fill, shape.d, stroke.trimEnd, camera.zoom. See list_capabilities for all. |
| `easing` | union |  |
| `all`? | boolean |  |
| `keyframeId`? | string |  |
| `time`? | number | Select the keyframe at this time if keyframeId is not given |

### `animate_property`

Set a whole keyframe track in one call (mode replace by default, or merge). Supports loop (none|cycle|pingpong) and procedural modifiers: {type:"wiggle",frequency,amplitude,seed,octaves,start,end} or {type:"oscillate",frequency,amplitude,phase,start,end}.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId`? | string | Layer id. Omit for camera.* properties. |
| `property` | string | Property path, e.g. transform.position, opacity, fill, shape.d, stroke.trimEnd, camera.zoom. See list_capabilities for all. |
| `keyframes`? | array (default `[]`) |  |
| `mode`? | `replace` \| `merge` (default `"replace"`) |  |
| `loop`? | `none` \| `cycle` \| `pingpong` |  |
| `modifiers`? | array |  |

### `create_motion_path`

Move a layer along an SVG path (in parent coordinates) between start and end times, optionally auto-orienting it to the path tangent.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId` | string |  |
| `d` | string | SVG path data, e.g. "M-400 0 C-200 -300 200 300 400 0" |
| `start` | number |  |
| `end` | number |  |
| `autoOrient`? | boolean |  |
| `easing`? | union |  |

### `morph_shape`

Morph a shape layer through a sequence of paths. Each step is a time plus an SVG path (centred on 0,0) or a built-in shape name (circle, square, star, heart, triangle, hexagon, blob, drop). Rect/ellipse/polygon/star layers are converted to paths first. Paths with different point counts are resampled and aligned automatically; pass match "direct" to move vertex N to vertex N instead (Lottie / After Effects behaviour, for paths with the same structure).

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId` | string |  |
| `steps` | array |  |
| `easing`? | union |  |
| `loop`? | `none` \| `cycle` \| `pingpong` |  |
| `match`? | `auto` \| `direct` | Vertex matching between steps: "auto" (default) aligns for the smallest movement; "direct" keeps vertex order |

### `apply_animation_preset`

Apply a preset by id. Layer presets (fade-in, pop-in, bounce-in, draw-on, text-rise, typewriter, float-loop, …) animate an existing layer: pass layerId. Template presets (logo-reveal, kinetic-typography, ui-bottom-nav-notch, character-emerge-from-phone, shape-morph-loop, …) build editable layers. Use list_presets for ids and parameter schemas.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `presetId` | string |  |
| `layerId`? | string |  |
| `params`? | object (default `{}`) |  |

### `create_particle_system`

Add a deterministic (seeded, analytic) particle emitter layer. Start from a preset (confetti, sparks, snow, dust, bubbles, fireworks) and override any emitter field: burst, rate, emitDuration, area, lifetime, speed, angle (0=right, 90=down), gravity, drag, size, sizeEnd, spin, colors, shape (circle|square|triangle|star|line), fadeOut, seed.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `preset`? | `confetti` \| `sparks` \| `snow` \| `dust` \| `bubbles` \| `fireworks` |  |
| `emitter`? | object (default `{}`) |  |
| `name`? | string |  |
| `position`? | array | Emitter origin in composition pixels (default: frame centre) |
| `inPoint`? | number (default `0`) |  |
| `outPoint`? | number |  |
| `index`? | integer |  |

### `animate_character`

Create a rigged vector character (action "create") or apply an action to an existing one (groupId): blink, wave, idle, jump, look, emerge, happy. Actions write ordinary keyframes onto rig parts, so the result stays editable.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `action` | `create` \| `blink` \| `wave` \| `idle` \| `jump` \| `look` \| `emerge` \| `happy` |  |
| `groupId`? | string | Character group id (required for actions other than create) |
| `params`? | object (default `{}`) | create: {name, position (feet; default lower middle of frame), scale, bodyColor, bodyColor2, accentColor, inPoint}. blink: {times[], duration}. wave: {start, cycles, arm, period}. idle: {start, period, amount}. jump: {start, height, duration}. look: {start, direction, duration, hold}. emerge: {start, from, to, duration}. happy: {start, duration}. |

### `animate_text`

Per-character, per-word or per-line text animation. Adds a text animator to an existing text layer (layerId) or creates a new text layer (content). Animator: unit (char|word|line), direction (in|out), start, duration (per unit), stagger, order (forward|reverse|center|edges|random), easing, from {opacity, offset:[x,y], scale, rotation}.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId`? | string |  |
| `content`? | string | Create a new text layer with this content |
| `style`? | object | Text style for a new layer: fontSize, fontWeight, fontFamily, letterSpacing, align, maxWidth, lineHeight |
| `fill`? | string |  |
| `position`? | array | Composition pixels (default: frame centre) |
| `animator`? | object (default `{}`) |  |
| `replace`? | boolean (default `false`) | Replace existing animators instead of appending |

### `synchronize_audio`

Place an imported audio asset on a composition, detect beats/onsets locally (FFmpeg decode + spectral-flux onset detection, no network), add beat markers, and optionally snap animation: "pulse" adds a scale pulse on each beat to the given layers, "align-keyframes" shifts each listed layer's first keyframes so motion starts on the nearest beat.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `assetId` | string | Audio asset id (import it with import_asset first) |
| `start`? | number (default `0`) | Composition time where the audio starts |
| `volume`? | number (default `1`) |  |
| `fadeIn`? | number (default `0`) |  |
| `fadeOut`? | number (default `0`) |  |
| `sensitivity`? | number (default `1`) | Higher finds more onsets |
| `minGap`? | number (default `0.12`) | Minimum seconds between onsets |
| `addMarkers`? | boolean (default `true`) |  |
| `maxMarkers`? | integer (default `64`) |  |
| `layerIds`? | array (default `[]`) |  |
| `mode`? | `none` \| `pulse` \| `align-keyframes` (default `"none"`) |  |
| `pulseScale`? | number (default `1.08`) |  |

## Assets

Toolset `assets` (see `--toolsets` in the README).

### `import_asset`

Copy a local file (inside the authorized workspace) into the project's assets/ folder. Verifies the file signature, records SHA-256, size, dimensions/duration (via resvg/ffprobe/font parser) and license. Supported: .svg, .png, .jpg, .jpeg, .webp, .gif, .mp4, .mov, .webm, .wav, .mp3, .m4a, .ogg, .gltf, .glb, .ttf, .otf. Fonts become usable by fontFamily in text layers.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `source` | string | Path to the file inside the workspace |
| `name`? | string |  |
| `id`? | string |  |
| `license`? | object |  |
| `origin`? | string | Where the file originally came from (URL or description) |

### `list_assets`

List project assets with kind, path, size, dimensions, source (imported/procedural) and license. attribution: true also returns the credits text.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `kind`? | `image` \| `svg` \| `video` \| `audio` \| `model3d` \| `font` |  |
| `attribution`? | boolean (default `false`) |  |

### `generate_procedural_asset`

Generate an SVG asset with a deterministic, seeded algorithm (no AI, no network): gradient-mesh, dot-grid, blobs, waves, noise-grain. Recorded with source.type "procedural", the generator name and parameters, and license CC0-1.0. Use it as an image layer (assetId).

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `generator` | `gradient-mesh` \| `dot-grid` \| `blobs` \| `waves` \| `noise-grain` |  |
| `params` | object | Generator parameters; width and height are required |
| `name`? | string |  |
| `id`? | string |  |

### `update_asset_license`

Record or correct an asset's license (SPDX id), attribution text and source URL. License data feeds attribution exports and QA warnings.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `assetId` | string |  |
| `license` | string |  |
| `attribution`? | string,null |  |
| `url`? | string,null |  |

## Preview, render & export

Toolset `render` (see `--toolsets` in the README).

### `render_video`

Render the sequence or a composition to mp4 (H.264), webm (VP9, alpha), mov (ProRes 4444, alpha), gif or a png-sequence. Unsupported features fail with alternatives (never silently downgraded). Every render is verified with ffprobe (size, fps, decoded frame count) and returns a contact-sheet preview.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `format`? | `mp4` \| `webm` \| `mov` \| `gif` \| `png-sequence` (default `"mp4"`) |  |
| `output`? | string | Output path inside the workspace (default: <project>/renders/<name>-r<revision>-<time>.<ext>) |
| `overwrite`? | boolean | Required to replace an existing output file |
| `startFrame`? | integer |  |
| `endFrame`? | integer | Inclusive |
| `scale`? | number | Output scale, e.g. 0.5 for a half-size draft |
| `quality`? | `draft` \| `standard` \| `high` (default `"standard"`) |  |
| `includeAudio`? | boolean (default `true`) |  |
| `renderer`? | string (default `"svg-raster"`) |  |
| `wait`? | boolean (default `true`) | Wait for completion (default). false returns a jobId immediately: poll get_render_progress. |
| `preview`? | boolean (default `true`) | Attach a contact sheet of the rendered range |

### `render_frame_range`

Render a range of frames as a PNG sequence (default) or short video clip. Same verification as render_video.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `format`? | `png-sequence` \| `mp4` \| `webm` \| `gif` \| `mov` (default `"png-sequence"`) |  |
| `output`? | string | Output path inside the workspace (default: <project>/renders/<name>-r<revision>-<time>.<ext>) |
| `overwrite`? | boolean | Required to replace an existing output file |
| `startFrame` | integer |  |
| `endFrame` | integer |  |
| `scale`? | number | Output scale, e.g. 0.5 for a half-size draft |
| `quality`? | `draft` \| `standard` \| `high` (default `"standard"`) |  |
| `includeAudio`? | boolean (default `true`) |  |
| `renderer`? | string (default `"svg-raster"`) |  |
| `wait`? | boolean (default `true`) | Wait for completion (default). false returns a jobId immediately: poll get_render_progress. |
| `preview`? | boolean (default `true`) | Attach a contact sheet of the rendered range |

### `get_render_progress`

Status, progress (frames done, ETA) and result of a render job. Omit jobId to list all jobs of this server session.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `jobId`? | string |  |

### `cancel_render`

Cancel a queued or running render job. Partial output files are removed.

_**destructive**_

| Parameter | Type | Description |
| --- | --- | --- |
| `jobId` | string |  |

### `preview_scene`

Fast visual preview without encoding video: a labelled contact sheet of evenly spaced frames (default 8) returned as an image and saved under renders/previews/.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `count`? | integer (default `8`) |  |
| `columns`? | integer (default `4`) |  |
| `thumbWidth`? | integer (default `360`) |  |

### `generate_contact_sheet`

Render chosen frames (explicit list or evenly spaced count) into one labelled PNG grid at a given path.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `frames`? | array |  |
| `count`? | integer (default `12`) |  |
| `columns`? | integer (default `4`) |  |
| `thumbWidth`? | integer (default `320`) |  |
| `output`? | string |  |
| `overwrite`? | boolean |  |

### `export_project`

Export project data: bundle, timing-spec, svg-frames, sprite-sheet, png-sequence, attribution. bundle = portable folder (SceneSpec + assets + attribution); timing-spec = JSON of every keyframe with CSS/Reanimated easing equivalents and measured error; svg-frames / png-sequence = per-frame files; sprite-sheet = PNG grid + JSON atlas; attribution = license/credits markdown.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `kind` | `bundle` \| `timing-spec` \| `svg-frames` \| `sprite-sheet` \| `png-sequence` \| `attribution` |  |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `output`? | string | Output directory (default <project>/exports/<kind>-r<revision>) |
| `overwrite`? | boolean |  |
| `startFrame`? | integer |  |
| `endFrame`? | integer |  |
| `step`? | integer |  |
| `scale`? | number |  |
| `columns`? | integer |  |
| `transparent`? | boolean |  |

## Visual QA

Toolset `qa` (see `--toolsets` in the README).

### `render_frame`

Render one frame from the SceneSpec as PNG (returned as an image) or SVG source. Optionally save it to a file.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `frame`? | integer |  |
| `time`? | number | Seconds; used when frame is omitted |
| `scale`? | number (default `1`) |  |
| `format`? | `png` \| `svg` (default `"png"`) |  |
| `transparent`? | boolean |  |
| `output`? | string |  |
| `overwrite`? | boolean |  |

### `capture_frame`

Decode a frame from a RENDERED video file with FFmpeg (checks the actual output, not the spec). Returns the PNG image; optionally saves it.

| Parameter | Type | Description |
| --- | --- | --- |
| `file` | string | Rendered video path inside the workspace |
| `time` | number |  |
| `width`? | integer |  |
| `output`? | string |  |
| `overwrite`? | boolean |  |

### `compare_frames`

Pixel-compare two images: two PNG files (a.file/b.file), two frames of the project (a.frame/b.frame), or the same frame across two revisions (a.revision/b.revision). Returns changed-pixel ratio, mean absolute error, PSNR and a diff image.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `a` | object |  |
| `b` | object |  |
| `threshold`? | number (default `0.1`) | Per-pixel colour distance threshold (pixelmatch) |
| `scale`? | number (default `0.5`) |  |

### `inspect_animation`

Show every keyframe, easing, loop, modifier and sampled values of a layer's animated properties at chosen times (default: 11 evenly spaced samples).

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `layerId` | string |  |
| `times`? | array |  |

### `detect_clipping`

Find layers cut off by the frame edge, visible layers fully off-screen, and text outside the title-safe area (by evaluating world bounds every frame). Optionally checks audio peaks of a rendered file for clipping (> -0.1 dBFS).

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `safeArea`? | number (default `0.05`) |  |
| `persistFrames`? | integer (default `3`) |  |
| `renderedFile`? | string | Also check audio levels of this rendered file |

### `detect_missing_assets`

Check assets: missing files, hash mismatch (modified outside the tool), corrupted files, unknown licenses, unreferenced assets, and layers referencing unknown assets.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `deep`? | boolean (default `true`) | Re-hash files and re-read metadata |

### `validate_timeline`

Static validation: schema, duplicate ids, broken parent/mask/asset/composition references, cycles, keyframes outside the composition, value types, empty tracks, scene/transition timing.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |

### `analyze_motion`

Measure motion: movement segments per layer (distance, peak speed, abruptness of start/stop, speed variation, overshoot), opacity pops, simultaneous starts, idle spans and time to first motion.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `layerIds`? | array |  |

### `critique_animation`

Motion-design critique grounded in measurements: easing, anticipation, follow-through, staging, timing, readability (text on screen long enough, contrast), flashing (WCAG 2.3.1), reduced-motion support. Each recommendation names the principle and, when possible, a concrete tool call that applies the fix.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |

### `generate_qa_report`

Run all QA checks (timeline, assets, clipping, motion analysis, critique), render a contact sheet, optionally verify a rendered file with ffprobe, and write a scored Markdown + JSON report to reports/.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `renderedFile`? | string | Verify this rendered video too |

## undefined

Toolset `lottie` (see `--toolsets` in the README).

### `set_slot`

Make a value editable at runtime in the exported Lottie file (a Lottie slot), so an app can change it without a new file: a brand colour, an opacity, a position. One slot drives one or more properties of the same kind: fill or stroke.paint (solid colours), opacity, stroke.width, transform.rotation, transform.position, transform.scale, or text.content (the string of a text layer; exported only with export_lottie text: "native"). The targets must not be animated and must hold the same value now (it becomes the default). Creates the slot, or replaces the one with the same id. export_lottie writes each target with the slot id and its value, so players without slot support draw the default, and checks each slot by changing it in Skottie. Checked in Skottie only; test other players before relying on them.

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `id` | string | Slot id apps use in code: letters, digits and underscores, starting with a letter or underscore |
| `label`? | string | Human-readable name, e.g. "Brand colour" |
| `targets` | array |  |

### `remove_slot`

Remove a slot: the next export_lottie writes its targets as plain values. Apps that set the slot by id will no longer change anything. Destructive: requires confirm: true. Undo with restore_project_revision.

_**destructive: requires `confirm: true`**_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `compositionId`? | string | Composition id. Defaults to the first scene's composition. |
| `id` | string |  |
| `confirm`? | boolean | Must be true to perform this destructive operation |

### `export_lottie`

Export one composition to Lottie JSON (bodymovin 5.12 / Lottie 1.0) for lottie-web, lottie-ios/android, lottie-react-native and Skottie. Exports shapes, paths and morphs, fills, strokes, gradients, trim paths, dashes, transforms and parenting, groups (with clip and opacity), track mattes (alpha/luma, inverted), blend modes, text (as glyph outlines by default, text animators included; or, with text: "native", as native text layers that need the fonts shipped with the app), camera, motion paths, loops and modifiers. Easings become cubic-bezier keyframes within a measured tolerance; what has no Lottie equivalent (springs that need too many pieces, bounce, colour blending, loops) is sampled per frame. Images, video, particles, nested compositions, effects (blur, shadow, glow) and motion blur are not exported: the report lists every omission per layer. The file is checked against the official Lottie schema, and with verify (default) frames are rendered with Skottie and compared with the engine; the worst frame comes back as an image (reference | Lottie | difference).

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | Composition id, or "sequence" when the project has a single scene |
| `output`? | string | Output .json path inside the workspace (default <project>/exports/<target>-r<revision>.json) |
| `overwrite`? | boolean | Required to replace an existing file |
| `verify`? | boolean (default `true`) | Render frames with Skottie and compare them with the engine |
| `verifyFrames`? | integer (default `8`) | Frames compared, spread evenly over the animation |
| `pretty`? | boolean (default `false`) | Indent the JSON (larger file) |
| `text`? | `outlines` \| `native` (default `"outlines"`) | outlines (default): text becomes glyph shapes, self-contained. native: text layers stay text (smaller, editable at runtime with text slots), but the app must ship the font files listed in the report, and the file uses the text layer extension outside Lottie 1.0. Layers native text cannot express (text animators, gradients, trims, animated size or spacing, letter spacing on centred or right-aligned text) fall back to outlines, each with the reason |

### `import_lottie`

Turn a Lottie JSON file (After Effects/Bodymovin, LottieFiles, or export_lottie) into an editable project: layers, shape groups, paths, rectangles, ellipses, stars, fills, strokes, gradients, dashes, trim paths, masks, track mattes (alpha/luma), parenting, precompositions (time offset and stretch), solids, images, text (editable text layers: font, size, line height, alignment, text boxes, fill and stroke, and text that changes over time), blend modes, markers and slots (each slot is read with its value; slots on fills, stroke colour and width, opacity, position, scale and rotation stay editable). Keyframes keep their bezier easing; curved motion becomes a motion path; what SceneSpec cannot express exactly (colour blending, per-dimension easing, animated group transforms under a shared fill) is sampled per frame and listed. Text animators, text on a path, effects, layer styles, repeaters, expressions and time remapping are not imported: the report lists every omission and approximation. Text needs its fonts: pass the font files in fonts and those the text uses become font assets; a family the project lacks keeps its name and is drawn with Poppins until the font is imported. Creates a new project (dir) or adds the compositions to an existing one (project). With verify (default) the imported composition is rendered by the engine and compared frame by frame with Skottie playing the original file, and each editable slot is changed in both and compared again (Skottie gets the built-in fonts, the project's font assets and any files passed in fonts); the worst frame comes back as an image (engine | Skottie | difference).

| Parameter | Type | Description |
| --- | --- | --- |
| `file` | string | Path to a Lottie .json file inside the workspace |
| `project`? | string | Add the compositions to this existing project instead of creating one |
| `dir`? | string | Directory for the new project (relative to the workspace root; default: a slug of the name) |
| `name`? | string | Name of the new project and main composition (default: the file's name) |
| `addScene`? | boolean (default `false`) | When adding to an existing project, also append a scene that plays the imported composition |
| `verify`? | boolean (default `true`) | Render frames with the engine and with Skottie and compare them |
| `verifyFrames`? | integer (default `8`) | Frames compared, spread evenly over the animation |
| `fonts`? | array | Font files (.ttf/.otf) in the workspace for the file's text layers. The built-in Poppins weights are always supplied; Skottie draws a family it is not given with another font |

### `validate_lottie`

Check a Lottie JSON file against the official Lottie 1.0 JSON schema (lottie-specs) and load it in Skottie. Returns schema errors and warnings with JSON paths and spec links, the bodymovin extensions it relies on, size, frame rate and duration, and its slots (id, value type, how many properties use each, and the value). For text layers it lists which font Skottie uses for each of the file's fonts: the built-in Poppins weights and any files passed in fonts. Works on any Lottie file in the workspace, not only exported ones.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `file` | string | Path to a Lottie .json file inside the workspace |
| `fonts`? | array | Font files (.ttf/.otf) in the workspace for the file's text layers. The built-in Poppins weights are always supplied; Skottie draws a family it is not given with another font |

### `preview_lottie`

Render frames of a Lottie JSON file with Skottie (Skia's Lottie player) and return them as one contact-sheet image, so you can see what a Lottie file actually shows. Transparent areas appear as a checkerboard. Text layers are drawn with the built-in Poppins weights and any font files passed in fonts; a family not supplied is drawn with another font, and a warning says so. Works on any Lottie file in the workspace.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `file` | string | Path to a Lottie .json file inside the workspace |
| `frames`? | array | Frame numbers to render (default: evenly spaced) |
| `count`? | integer (default `6`) | Number of evenly spaced frames when frames is not given |
| `thumbWidth`? | integer (default `360`) |  |
| `columns`? | integer (default `3`) |  |
| `fonts`? | array | Font files (.ttf/.otf) in the workspace for the file's text layers. The built-in Poppins weights are always supplied; Skottie draws a family it is not given with another font |

## Utilities & capabilities

Toolset `utilities` (see `--toolsets` in the README).

### `list_renderers`

Renderers that are implemented and usable now, plus planned adapters with the reason they are not available yet.

_read-only_

### `get_renderer_status`

Check whether a renderer can run right now: dependency versions, formats available given installed encoders, and problems.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `renderer`? | string (default `"svg-raster"`) |  |

### `list_capabilities`

What the engine and a renderer support: per-feature support level (full/partial/none) with notes, output formats, layer types, animatable property paths per layer type, easings, transitions, blend modes, and the tool catalogue. schema: true adds the full SceneSpec JSON Schema.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `renderer`? | string (default `"svg-raster"`) |  |
| `schema`? | boolean (default `false`) |  |

### `list_presets`

Animation presets and templates with category, the motion principles they demonstrate, JSON-Schema parameters, and paths to their rendered preview (contact sheet + MP4) in the repository.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `category`? | string |  |
| `kind`? | `layer` \| `template` |  |

### `check_dependencies`

Detect optional external programs (FFmpeg, FFprobe, Blender, Manim, Inkscape) with versions and install hints. Only allowlisted binaries are ever executed, without a shell.

_read-only_

### `get_export_compatibility`

Report which features of a scene can go where: each video format (alpha/audio), and platforms (Lottie, React Native Reanimated, React Native Skia, CSS) with per-feature support, blockers and recommendations. Also maps each keyframe easing to CSS / Reanimated with the measured curve error. Cinematic scenes are often NOT convertible to interactive code; the report says so instead of pretending.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `easings`? | boolean (default `true`) |  |

### `list_motion_principles`

The motion-design knowledge base used by critique_animation: classic animation principles, choreography, hierarchy, timing, UI motion, accessibility (reduced motion, flashing), performance; each with guidance, how it is detected and which tools implement it.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `category`? | `classic` \| `choreography` \| `ui` \| `accessibility` \| `performance` \| `storytelling` |  |

### `check_render_compatibility`

Before rendering: which features the scene uses and whether a renderer + format supports them (errors block rendering; warnings explain partial support), with alternatives.

_read-only_

| Parameter | Type | Description |
| --- | --- | --- |
| `project`? | string | Project directory (or its project.mgm.json). Defaults to the open project. |
| `target`? | string (default `"sequence"`) | "sequence" (all scenes with transitions) or a composition id |
| `renderer`? | string (default `"svg-raster"`) |  |
| `format`? | `mp4` \| `webm` \| `mov` \| `gif` \| `png-sequence` \| `png` \| `svg` (default `"mp4"`) |  |

