# ADR 0003: Lottie slots and native text

- Status: accepted, implemented (see [Implementation](#implementation))
- Date: 2026-12-10

## Context

Two gaps stand between `export_lottie`/`import_lottie` and what app teams expect from a Lottie file:

1. **Editable values.** Apps re-theme an animation at runtime: brand colour, accent, opacity, a position. Lottie does this with *slots*: a property carries a slot id (`sid`) and the file's top-level `slots` table holds the value. The exporter writes no slots today (there is no `sid` anywhere in `packages/lottie/src`).
2. **Text.** The exporter writes text as glyph outlines, which needs no fonts on the device but cannot be edited. The importer drops text layers: each becomes an empty group with an omission note (`import.ts`, the `default:` case of `layer()`), and embedded glyphs (`chars`) are dropped too.

### What we measured

Before deciding, we ran the questions against the players we ship: canvaskit-wasm 0.42.0 (Skottie) and the lottie-specs 0.3.2 schema. The spike scripts are not in the repo. The results:

| Question | Result |
| --- | --- |
| Does the Lottie 1.0 schema accept `slots` and `sid`? | Yes, no errors and no warnings. Slottable: scalar, vector, position and colour properties, and image assets. |
| Does Skottie apply slots? | Yes. `getSlotInfo()` lists them, the slot value replaces the inline value, and `setColorSlot`/`setScalarSlot` change the frame. |
| What does a player see if it ignores the slots table? | The inline value. With `sid` kept and `slots` removed, Skottie drew the inline colour. |
| What does `import_lottie` do with a slot today? | **Bug:** it reads the inline value and ignores the slot, silently. Skottie draws the slot value, so the import differs from the file and nothing says why. |
| Is a text layer (`ty: 5`) in the Lottie 1.0 schema? | No. It is valid, with two warnings: unknown property `fonts` and unknown layer type 5. Text slots are a bodymovin/Skottie extension too. |
| Does Skottie draw native text? | Yes, when the font bytes are passed to `MakeManagedAnimation` (any asset key; it matches the font's embedded family name to `fFamily`). Without them it draws nothing. |
| Does Skottie's native text match the engine's glyph outlines? | Yes, within the verification thresholds (differentRatio ≤ 0.005, MAE ≤ 1.5) for Poppins Bold: one line and three lines, left/centre/right, kerning pairs (`AVATAR Toy`), 18 px. Worst: differentRatio 0.0002, MAE 0.63. |
| …with letter spacing? | Skottie ignored the document's tracking (`tr`): 0×, 1× and 2× rendered identically. A tracking text animator in pixels matched **left**-aligned text, one line and three (MAE 0.30 and 0.50). Centre and right just missed: differentRatio 0.0044 for both, MAE 1.84 and 1.52. |

The placement rule that matched: Lottie point text sits on its first baseline. The engine centres the text block on `y = 0`, so the first baseline is at `−(lh·n)/2 + lh/2 + emCenter`, where `n` is the number of lines and `emCenter = (ascender + descender) / 2` in pixels.

## Decision

### Slots are part of the scene, not an export option

A composition gains `slots`: named values that can drive one or more properties. Declaring them in SceneSpec, not only in `export_lottie`'s arguments, means:

- they survive edits and re-exports;
- they round-trip through `import_lottie`;
- `validate_timeline` can check them before export.

The exporter writes each target property with its `sid` **and** its inline value, equal to the slot's default, so players without slot support draw the same frame.

Slots in v1 hold static values only, and only for properties the spec makes slottable: solid colours, scalars and 2D vectors. A slot on an animated property is an error.

### Native text: import first, export opt-in

Importing text removes the importer's biggest omission and needs no fonts on any device, so it comes first. Native text export follows as an option (`text: "native"`). Glyph outlines stay the default, because native text needs the app to ship the fonts and falls outside the Lottie 1.0 schema.

Native text export also unlocks text slots (editable strings).

### Verification stays the rule

Every new path keeps the current guarantee: the file is rendered by Skottie and compared with the engine, frame by frame, with the same thresholds. For slots this extends to a probe: set a slot to a different value in Skottie and in a copy of the project, and compare those too. That shows the slot reaches the right properties, not just that the default frame matches.

## Plan

Five pieces, each one pull request with its own tests. 1 and 2 are independent of 3–5.

### 1. Slots on export (SceneSpec 1.2.0)

**Schema** (`scene-schema/src/project.ts`, `migrations.ts`)

- Add `slots` to `CompositionSchema`, defaulting to `[]`. Each slot has:
  - `id`: `^[A-Za-z_][A-Za-z0-9_]*$`, safe as a key in app code;
  - `label`;
  - `targets`: at least one `{ layerId, property }`.
- Slottable properties in v1: `fill`, `stroke.paint` (solid colours), `opacity`, `stroke.width`, `transform.position`, `transform.scale`, `transform.rotation`.
- Add a 1.1.0 → 1.2.0 migration that is a no-op (empty default), with a fixture test, as the comment in `migrations.ts` asks.

**Checks** (`visual-qa/src/validate.ts`)

- Errors:
  - a target that doesn't exist;
  - a target with keyframes;
  - targets of different kinds (colour vs scalar vs vector);
  - targets whose current values differ (a slot has one default);
  - duplicate ids.
- Warning: a target on a layer type that is not exported, such as an image or particles.

**Tools** (`apps/mcp-server/src/tools`)

- `set_slot { project, composition?, id, label?, targets }`: creates or replaces a slot.
- `remove_slot { project, composition?, id }`.
- `inspect_project` lists slots, and `list_capabilities` names the slottable properties.

**Exporter** (`lottie/src/props.ts`, `export.ts`)

- Attach `sid` where the property is written: in `vectorProperty`, which already knows `layerId` and `property`, and in the static-colour path of `paint()`, which bypasses it.
- That covers every place a property is repeated: parent null layers, and fills copied into each subpath or glyph group.
- Write the top-level `slots` table from the defaults. Colour slots carry RGB; a paint's alpha stays in the fill's opacity.
- Add `slots` to the report: id, label, type, default, and how many properties use it.

**Verification** (`lottie/src/verify.ts`, `skottie.ts`)

- `SkottiePlayer` gains `setSlot`.
- For each slot, pick a probe value:
  - colour: the complement;
  - scalar: half the default, or +45°;
  - vector: default + `[20, 10]`.
- Set the probe in Skottie and in a copy of the project, render one mid-animation frame of each, and compare them.
- Add `verification.slots: [{ id, passed, worst }]`. Export passes only if every probe passes.

**Docs:** a "slots" section in `skills/lottie-export/SKILL.md` and `docs/tools.md`.

**Done when:**

- an exported file with slots passes the schema with no warnings;
- default verification and every slot probe pass;
- with the `slots` table deleted, the file still draws the defaults.

### 2. Slots on import (fixes the bug above)

- A pre-pass, like `normalizeLegacyColors`, replaces every property that has a `sid` with that slot's value, so the import draws what players draw.
- Slots whose targets map one-to-one to SceneSpec properties become `composition.slots`. The rest are applied as plain values, with an `approximated` note ("slot X kept as its value; not editable").
- `validate_lottie` lists the file's slots.
- **Done when:** a fixture whose slot differs from its inline value imports, passes verification, and keeps its slot; and export → import → export keeps slot ids and values.

### 3. Fonts for Skottie (shared plumbing for 4 and 5)

- `SkottiePlayer.open(json, { fonts })` passes font bytes to `MakeManagedAnimation`.
- `compareWithSkottie` supplies the built-in Poppins weights and the project's font assets.
- `validate_lottie`, `preview_lottie` and `import_lottie` gain `fonts: [paths]` for files from elsewhere.
- No output changes for existing files.

### 4. Native text import

Map each text document to a text layer:

| Lottie | SceneSpec |
| --- | --- |
| `t` | `content` (`\r` → `\n`) |
| `s` | `fontSize` |
| `f` → `fonts.list` `fFamily`/`fStyle` | `fontFamily`, `fontWeight` (style name → weight, as `readFontInfo` does) |
| `lh` | `lineHeight = lh / s` |
| `tr` | `letterSpacing = tr · s / 1000`; see open question 3 |
| `j` 0 / 1 / 2 | `align` left / right / centre; 3–6 (justified) → nearest, with a note |
| `fc`; `sc` + `sw` | `fill`; `stroke` (note when the stroke-over-fill order differs) |
| `sz`, `ps` | `maxWidth = sz[0]`, positioned from `ps`; note that the box height doesn't clip |
| `ls`, `ca` | note (baseline shift, all caps) |

- **Placement:** inside the group the importer already makes for each Lottie layer, offset the text layer by the first-baseline formula above.
- **Document keyframes** (text that changes over time): one text layer per document, with in and out points at the keyframe times.
- **Fonts**, in order:
  1. a project font asset with the family;
  2. files passed in `fonts`, imported as font assets;
  3. otherwise Poppins, with a note naming the missing family. Verification is then expected to differ, and the report says so.
- **Embedded glyphs (`chars`)** with no font file: import the glyphs as shape layers. That's exact, but not editable as text. Depends on open question 4.
- **Text animators (`t.a`) and path text (`t.p`):** omitted per layer, with a note. Mapping After Effects range selectors onto SceneSpec's animator model is separate work.
- **Done when:** fixtures for point text, three lines, each alignment, box text, stroke, document keyframes, a missing font and `chars` each import, and pass verification against Skottie with fonts, except where a note says why not.

### 5. Native text export (opt-in) and text slots

- `export_lottie { text: "outlines" | "native" }`, defaulting to `outlines`.
- Native writes `ty: 5` layers and `fonts.list`, with `fFamily` set to the font's embedded family name (`readFontInfo`). The report lists the font files the app must bundle: the file is no longer self-contained.
- `validate.ts` counts `fonts` and layer type 5 as player extensions, not warnings.
- **Per-layer fallback to outlines,** reported with the reason:
  - text animators;
  - animated `fontSize` or `letterSpacing`;
  - letter spacing on centred or right-aligned text, which missed the thresholds.

  Left-aligned letter spacing is written as a tracking animator in pixels, which passed.
- **Text slots:** `text.content` becomes slottable for native text layers, probed with `setTextSlot`.
- **Done when:** native text verifies like outlines on the fixtures from 4, and the report names every font to ship.

## Implementation

All five pieces are built, each on its own branch, stacked in plan order:

| Step | Branch | Commit |
| --- | --- | --- |
| 1. Slots on export | `feat/lottie-slots` | 9676a9f |
| 2. Slots on import | `feat/lottie-slots-import` | 63c8282 |
| 3. Fonts for Skottie | `feat/lottie-fonts` | 18a478a |
| 4. Native text import | `feat/lottie-text-import` | 74d3431 |
| 5. Native text export and text slots | `feat/lottie-native-text-export` | 30ee9f5 |

### What we learned while building

These are measured with canvaskit-wasm 0.42.0, like the spike.

| Question | Result |
| --- | --- |
| Where does Skottie put box text (`sz`, `ps`)? | The first baseline is at `ps[1] + ascent / 100 · s`, where `ascent` comes from the font's `fonts.list` entry. Without `ascent`, it uses the font's own ascender. Horizontally, `j` aligns each line inside `[ps[0], ps[0] + sz[0]]`. |
| Does Skottie wrap box text like the engine? | No. It breaks lines slightly earlier, so the same `maxWidth` can give a different number of lines. |
| What if `lh` is missing? | Skottie stacks the lines anyway. The importer uses 1.2 × the font size and adds a note. |
| How does Skottie pick a font? | By the embedded family name, with the style name choosing the weight. A missing weight falls back to the nearest one. A missing family is drawn silently with some other supplied font, so the tools warn about it rather than trusting the frame. |
| Does Skottie draw embedded glyphs (`chars`)? | No. It ignores them and draws with the supplied fonts, or draws nothing. |
| Does `setTextSlot` change the frame? | No. In 0.42 it stores the new value (`getTextSlot` returns it) but does not redraw. A value written into the file's `slots` table is drawn when the file loads. |

### Where the build departs from the plan

- **Embedded glyphs (step 4).** Skottie can't draw `chars`, so glyph shapes could never be verified against it. Text with embedded glyphs is imported as editable text instead, with a note ("embedded glyphs") that the shapes are approximated by the font. Supply the font file for an exact match.
- **Box text on export (step 5).** Because Skottie wraps earlier, the exporter writes the engine's own line breaks into the text (`\r`). It also widens the box by two space widths so Skottie doesn't break those lines again. The exported frame matches. A string the app sets at runtime wraps in that slightly wider box, by the player's rules.
- **More fallbacks to outlines (step 5).** Besides the three in the plan, text stays outlines when its fill or stroke is a gradient, semi-transparent or animated, when its stroke width is animated or has dashes or trim, or when a fill or stroke slot targets it. Each fallback is reported with its reason.
- **Text slot probes (step 5).** Because `setTextSlot` doesn't redraw, the probe writes the probe string into the `slots` table of a copy of the file and compares that with the project copy. This shows the slot drives the right layer. It does not show that a player redraws when the app changes the slot; that is left to each player (open question 6).
- **Text slots on import (step 5).** A `text.content` slot stays editable when its layer has one text document. A layer whose text changes over time becomes several text layers, so its slot keeps only its value.
- **`text.content` in SceneSpec 1.2.0.** 1.2.0 was not yet released when step 5 added the property, so the version did not change again.
- **Font names (step 3).** `readFontInfo` read the file name as the family and always gave weight 400 under opentype.js 2. It now reads the typographic family across the name tables, and the weight from OS/2 `usWeightClass`, or from the subfamily name when that is missing.

## Out of scope

- dotLottie (`.lottie`) archives. Its themes may later map onto slots.
- Image slots, gradient slots, and animated slot values.
- Mapping After Effects text animators.

## Open questions

1. **Slots outside Skottie.** lottie-web, lottie-ios, lottie-android and the dotLottie players were not tested. The inline fallback means a player without slot support shows the defaults. Docs and tool descriptions must say "verified in Skottie" until each player is checked.
2. **Fonts on devices.** Each player finds fonts differently. Document where each one expects them only after checking it.
3. **Tracking in Skottie.** In the spike, Skottie ignored the document's `tr`. A file from After Effects that uses tracking may then differ in Skottie from what lottie-web shows. Decide whether import verification treats that as the player's limitation (a note) or a failure.
   *Decided (step 4):* the player's limitation. Tracking is imported as After Effects shows it, and the report notes that Skottie ignores it, so verification is expected to differ on that text.
4. **`chars` in Skottie.** Does Skottie draw text from embedded glyphs? If not, imports of such files can't be verified against it.
   *Answered (step 4):* no. Such text is imported as editable text with a note (see [Implementation](#implementation)).
5. **Tracking on centred and right-aligned text.** The mismatch (MAE 1.84 and 1.52, against a limit of 1.5) is not a constant offset: shifting the layer by half or all of the spacing made it worse. Find whether the engine or Skottie measures the line differently before relaxing the fallback.
   *Still open:* step 5 keeps the fallback.
6. **Runtime text in players.** Skottie 0.42's `setTextSlot` doesn't redraw, so runtime text changes are untested in every player. Check each player the app uses, along with open question 1.

## Consequences

- SceneSpec goes to 1.2.0. Older projects migrate with no change.
- App teams get re-themable Lottie files with no new runtime, and players without slots still draw the defaults.
- Imports stop losing text, and a silent slot mismatch on import is fixed.
- Native text export trades a self-contained file for editable text, so it stays opt-in, and the report always lists the fonts to ship.
