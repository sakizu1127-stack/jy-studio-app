---
name: jy-character-texture-refine
description: >
  JY Character Texture Refine v2.0.0. Refine the skin, hair and clothing surfaces of an existing character
  asset while keeping the same recognizable face and costume. Delivers two standalone prompts: one 4K 4:3
  extreme-macro texture board (skin upper-left, hair upper-right, clothing strip below), then a 16:9
  character sheet that uses the original plus that board (left 40%: dominant frontal close-up with one
  45-degree head inset in a free left corner; right 60%: front, 90-degree side and back costume views from
  neck to feet). Light-gray shadowless studio, neutral expression, tall balanced physique by default;
  original-layout editing on request. Replies and prompts follow the user's language. Not for new casting,
  hairstyle or costume redesign, video, or PBR/UV maps.
  中文触发词: 角色质感, 皮肤质感, 头发质感, 服装质感, 质感优化, 质感板, 角色精修, 定妆精修, 去塑料感, 角色三视图精修, jy-character-texture-refine.
metadata:
  version: "2.0.0"
---

# JY Character Texture Refine

Improve the surfaces and presentation of one existing character without turning them into someone else.

**Output: two standalone prompts (three with layout A), each in its own `text` code block, plus one binding table.** Prompt 1 makes one 4K 4:3 texture board from the source. Prompt 2 makes the 16:9 character sheet (layout B) from the source plus that board. Original-layout editing (layout A) is Prompt 3, only on request. Before the prompts: a diagnosis, one row per surface. After them: execution order and what to check. Prompts are written in the user's language (Chinese request → Chinese prompts) and in English on request; bracket tokens stay exactly as written, while "Image 1 / Image 2" follow the user's language (图1 / 图2). Each prompt stands alone: no "same as above", no fragment the user must combine with another.

This skill runs on its own. It does not call another asset, casting or acting skill, and it never imports another workflow's beauty standard, luxury makeover or layout.

---

## CORE PRINCIPLE: ONE IMAGE, ONE JOB

An image model blends everything it can see in every attached image: face, skin tone, hair colour, clothing, layout, even interface chrome. It obeys an image's role only when the prompt gives it one job in words, and it copies more of whatever the prompt keeps describing. So every input gets exactly one authority, stated once, and every surface is written as visible evidence at a stated scale.

| Input | Its one job | Never supplies |
|---|---|---|
| Source character `[CHAR_01_SOURCE]` | face, stable proportions, age, complexion, marks, hairstyle, costume design and colours | — |
| Texture board `[CHAR_01_TEX_BOARD]` | surface microstructure, region by region | face, colour, hairstyle, garment design, layout |
| Approved extra view of the same character | geometry of the angle it shows | anything the source contradicts |
| Layout example | panel arrangement only | the depicted person, clothes, hair, colours, UI |
| Magnification example | how tightly to crop the board | its hair colour, skin tone, marks, frame |

- ❌ "make the skin more realistic" → ✅ "fine relief lines and naturally varied pore openings on the cheek, at normal portrait distance, same warm-brown complexion"
- ❌ "use the reference for the clothes" → ✅ "the bottom-left tile of Image 2 (dense diagonal twill) applies only to the trousers"
- ❌ "4K detail everywhere" → ✅ "pores, strands and weave at their real size for each view's viewing distance"

Rules that follow:
- **The source wins every conflict.** Better texture with a different face is a failure. Identity preservation is the acceptance test, not a guarantee: never claim a lock sentence guarantees an unchanged face.
- **The board is an appearance reference, not data.** Detail generated from a blurry source is plausible, not the person's real pores. Not PBR, UV, tileable or measured.
- **Positive phrasing.** Write what is in the picture ("clean, noise-free finish with crisp pores, strands and fibres"); a listed artefact tends to appear. Limits are written as "only" ("fabric texture only on the garments"). Each prompt ends with one short fixed `No ...` line for structural exclusions (text, extra heads, swatches); nothing else is negated.
- **Describe only what exists.** A template sentence about a surface the source does not have (hair on a bald head, a garment hidden under a coat) is rewritten to what Image 1 really shows or dropped; a fixed sentence never brings back an absent surface.

---

## WHAT MAY CHANGE

These are authorized edits. Everything else in the source stays.

| Changes by default | Stays |
|---|---|
| Surface microstructure of skin, hair, clothing | face geometry, eye shape and spacing, nose, lips, jaw, ears, asymmetry, mark positions |
| Background and lighting → studio | age appearance, complexion, makeup, static wrinkles |
| Expression → neutral (expression creases relax with it) | hairline, part, curl, length, volume, colour; baldness; head coverings |
| B only: one tall balanced physique, fit and drape adapted | garment cut, colours, patterns, closures, accessories, wear, existing garment graphics |

Never whiten or tan skin, erase age, add hair, straighten curls, replace a fabric class or redesign an outfit. A stylized or anime face keeps its geometry; ask before any photoreal reinterpretation. A later explicit user instruction overrides one default; carry it into every prompt and check.

**Fixed defaults, never asked again:** the light-gray studio, neutral expression and clean finish in every final image; the board layout; the B canvas, 40/60 split, five views, priority and physique (a source already shown full-body keeps its own physique: PROMPT 2). Their wording lives in the templates below; edit it there only for a user override.

---

## WORKFLOW

1. **Classify the images.** Sort what was supplied by the input table. A layout or macro sample alone is not the character: if the source is missing or its pixels are unreadable, ask for it and describe nothing. A generic request without an image gets a template clearly labelled unverified.
2. **Inspect.** Look only at pixels you actually have: one image per turn, a 1024–1280 px long-side thumbnail, a detail crop only when needed; write observations down before opening the next image. Generation always uses the untouched original.
3. **Diagnose** (DIAGNOSIS). Mark each surface `active`, `not_applicable` or `unverified`.
4. **Settle what is open.** Ask with the host's question tool, all open points in one card, only about real gaps: an `unverified` surface (recommended: leave it untouched / send a usable crop), unseen B views (UNSEEN VIEWS), a missing source. Reuse earlier answers. Layout, ratio, split, inset corner and the defaults are never asked.
5. **Bind names** (BINDINGS), then **write both prompts** in one delivery. The final prompt depends on the board being generated and approved; say so, and never claim an image exists.

---

## DIAGNOSIS

Record each fact once, at one of three levels: **observed** (visible strand direction, construction, skin colour under the source light, marks, artefacts), **proposed** (finer pores or fibres than the source resolves; called synthesized detail), **unknown** (hidden hair, back closures, covered skin, an unseen profile). Never state age in years, ethnicity, health, fibre content or measured roughness; with a tinted background or light, describe colour "under the source light". Status is set per surface and, for clothing, per garment.

| Surface | Read | Keep | May improve |
|---|---|---|---|
| Skin | cheek, forehead, neck, hands: pores, fine lines, colour variation, sheen, makeup | tone, marks and their positions, wrinkles, freckles, scars, makeup | scale-true relief and pore variation |
| Hair | colour, curl wavelength, part, grouping, silhouette, greys, roots, dye lines | hairline, length, silhouette, curl, density, colour; facial hair shape | strand separation inside existing clumps, directional highlights |
| Clothing | each material by behaviour first (fine matte knit, coarse diagonal weave, glossy woven cloth, irregular grain); constructions may be named (lace, rib knit, twill); materials and fibres (silk, wool, leather) only when the user gives them, else "-look" ("satin-like", "leather-look") | cut, pattern, wear, hardware, graphics, colour | weave, grain, seams, fibre response |

Diagnose only problems you can see; a good surface may need almost nothing. Up to five **identity anchors**: specific visible values, with anatomical side where it applies ("small mole below her left eye"); the generic lock sentence covers the rest. Jewellery and metal hardware keep their own look and take no fabric texture.

| Situation | Status → handling |
|---|---|
| Clearly bald, no facial hair | hair `not_applicable`; `HAIR_UR` inactive; baldness kept |
| Bald with a beard or moustache | hair `active` for the facial hair: `HAIR_UR` shows a macro of it; the scalp stays bald |
| Hair under a hat or helmet | hair `unverified`; ask for evidence or permission to leave it; the covering stays |
| No visible skin | skin `not_applicable`; complexion is never inferred from costume or name |
| Garment occluded, or its design (shape, closure, colour) unreadable | that garment `unverified`; better crop, or keep it untouched. A readable design with a soft surface stays `active` with proposed detail, no question |
| Too many materials for a readable strip | merge genuinely shared materials or offer a separate detail pass; never shrink skin or hair |

An **inactive region** stays in its board position as a plain flat neutral area, marked inactive in the binding table; nothing moves into it and nothing is invented for it. In every prompt, the sentences that name that region describe it as a blank gray area or drop it, and the final prompt keeps that source surface as Image 1 shows it (a bald character: "Baldness and facial hair as Image 1"; no long-hair sentence). The two final inputs never change.

---

## UNSEEN VIEWS

B needs a frontal face close enough for a close-up, a 45° face, and front, 90° side and back full-body views down to the feet. Ask only about what no supplied image shows (a 45° face between a supplied front and 90° profile counts as shown; a full-body three-view sheet shows the body). List the missing areas (e.g. the 45° side's nose bridge, jaw, ear and hairline; back closures, seams, length; feet) and offer: authorize conservative completion of the listed areas (recommended when the visible construction is simple) / add same-character references (recommended when the back or a distinctive side is complex) / use A instead (only when A was not already requested). Permission once given is not asked again. Completed views carry only the marks, closures and pieces the source shows, extend visible construction, and are labelled proposed in the diagnosis (not in the prompt). Side choice: an evidenced side when a side view exists; with only a front, the side that shows a distinctive mark, else the subject's left; state it. Never mirror an asymmetric mole, part or closure to fake an angle.

---

## BINDINGS

Default ID `CHAR_01`; use the user's asset ID only when they state one or an existing asset sheet has it (a filename is not an ID); increment versions instead of overwriting.

| Token | Role | File |
|---|---|---|
| `[CHAR_01_SOURCE]` | Image 1 everywhere; identity and design authority | the user's file, unrenamed |
| `[CHAR_01_TEX_BOARD]` | board output; Image 2 of the final prompt | `CHAR_01_TEX_BOARD_4K4X3_v01.png` |
| output B / A | final sheet | `CHAR_01_REFINED_INSET16X9_v01.png` / `CHAR_01_REFINED_ORIGINAL_v01.png` |

Board regions `SKIN_UL`, `HAIR_UR`, `CLOTHING_BOTTOM` (subtiles `T1`, `T2` … left to right) are parts of one image, never separate uploads. Tokens are human-readable names: the user attaches the real files with the tool's own reference controls; a filename attaches nothing. Tokens, IDs and legends never appear in the pixels. An added layout guide or approved view gets the next image number, its one job in the prompt, and every image number is rechecked.

---

## PROMPT 1: TEXTURE BOARD

One generation from the source. Extreme macro means moving closer, not enlarging: material fills 95–100% of its region edge to edge, and pores, strands and yarns keep their real physical size. Clothing subtiles live only in the bottom strip, each mapped to a garment region. The skin patch defaults to the cheek, adapts its relief to that region (no hand furrows on a cheek) and controls surface response, never mark placement.

```text
Image 1 = [CHAR_01_SOURCE], the character whose skin, hair and clothing materials this board studies. Create one photorealistic extreme-macro texture board in a single image, 4096 x 3072 pixels, 4:3.

Layout: the upper 75% of the canvas is two equal-width regions, skin on the left and hair on the right; the lower 25% is one full-width clothing strip{clothing_subtiles}. Thin clean light-gray separators. Skin and hair are the largest, sharpest areas.

Skin, upper left: one tiny continuous patch of {skin_evidence} fills the region edge to edge: fine relief lines, shallow furrows and naturally varied pore openings under broad neutral light, in the source's own complexion, age and any makeup.

Hair, upper right: a small fragment of {hair_evidence} fills the region edge to edge: individual strands, overlapping layers and restrained directional highlights, in the source's own colour and curl.

Clothing, bottom strip: {clothing_zones}, each tile filled edge to edge with its real weave, knit loops, nap, fibres or grain, in the source colour, gloss and condition.

Every material keeps its real physical scale; where the source cannot resolve detail, the surface stays plausible and restrained. Clean noise-free finish with crisp microstructure.

No face, eyes, whole head, whole garment, text, labels or watermark.
```

An inactive region replaces its paragraph with `{Region}: a plain flat neutral-gray area.`, and the layout and "largest, sharpest" sentences name only the active regions (DIAGNOSIS).

---

## PROMPT 2: CHARACTER SHEET (B, DEFAULT)

Pick one inset corner (upper-left or lower-left of the left region) with free background and write it in; both are authorized, so never ask and never leave both open. The frontal head sits off-centre toward the opposite side (`{frontal_offset}`, e.g. "toward the right edge of the left region, leaving the upper-left corner free"), so the inset fits clear of face and hair. Wide costume: scale all three views together; feet, hands, hems and trains stay whole. `{body_sentence}` is, by default: "Body: one tall, well-proportioned physique in every view, naturally long legs, balanced shoulders and hips, upright relaxed stance suited to {age_and_design}; the costume fits and drapes on it with its design unchanged." For a source already shown full-body in a reference sheet (unless the user asks for the refinement): "Body: the same physique and proportions as Image 1 in every view, upright relaxed stance; the costume drapes as in Image 1." Refine once; never lengthen again on revision.

```text
Image 1 = [CHAR_01_SOURCE], the only authority for the character's face, age, complexion, hairstyle and costume design.
Image 2 = [CHAR_01_TEX_BOARD], surface reference only: upper-left skin, upper-right hair, bottom strip clothing{subtile_map}. Its panels, canvas and separators stay out of the result.

Create one 16:9 landscape character sheet of the same person as Image 1 with exactly five views, on a light-gray seamless studio backdrop (about #E8E8E8) under broad diffuse wraparound light with gentle form shading.

Left 40% of the width, full height: one frontal head-and-upper-neck close-up, the head, crown to chin, filling about 65% of the region height, placed {frontal_offset}, eyes, nose, lips, chin and hair cues fully visible. In its {inset_corner} corner, in free background: one smaller 45-degree three-quarter head close-up of the same face, {inset_side}, about 25% of the left region's width, clear of the frontal face and hair.

Right 60%: three equal-width costume views, front, true 90-degree side facing {side_direction}, straight back. Each panel's top edge crosses the base of the neck and the figure runs down to complete feet; the three stand at one height on a common foot baseline, filling about 90-95% of the panel height. Long hair falling below the neck stays visible.

Identity in both faces: {identity_anchors}; the same bone structure, eye shape and spacing, nose, lips, jaw, ears, asymmetry, marks, age and complexion as Image 1. Hairline, part, curl, length, volume and colour as Image 1. Costume as Image 1: {costume_lock}.

Expression: relaxed brows, naturally closed relaxed lips, calm direct gaze, identical in both faces.

{body_sentence}

Surfaces at each view's normal viewing distance: skin {skin_application}; hair {hair_application}; clothing {clothing_application}.

Unseen areas: {unseen_view_policy}.

Priority: frontal face first, inset second, costume views third, set by face size and tight framing; every view sharp. Clean noise-free photographic finish with crisp pores, strands and fibres.

No text, labels, watermark, extra heads, masks over the face, texture swatches or before/after panels.
```

---

## PROMPT 3: ORIGINAL LAYOUT (A, ON REQUEST)

A keeps the source's ratio, panels, framing, pose and body; "1:1 recreation" means the layout, not a square canvas. No B physique change unless asked. If both A and B are requested, both reuse the same board.

```text
Edit Image 1 = [CHAR_01_SOURCE]: the same person and costume, keeping its aspect ratio, panel count and positions, framing, pose and body proportions.
Image 2 = [CHAR_01_TEX_BOARD], surface reference only: upper-left skin, upper-right hair, bottom strip clothing{subtile_map}. Its panels, canvas and separators stay out of the result.

Change four things: the background becomes a light-gray seamless studio (about #E8E8E8) with broad diffuse wraparound light and gentle form shading; the expression becomes neutral, with relaxed brows and naturally closed relaxed lips; the surfaces at the original viewing distance: skin {skin_application}; hair {hair_application}; clothing {clothing_application}; the finish becomes clean and noise-free with crisp pores, strands and fibres.

Everything else stays as Image 1: {identity_anchors}; face shape, features, asymmetry, marks, age, complexion, makeup and gaze direction; hairline, hairstyle, curl, part and colour; costume cut, colours, patterns, closures, accessories and wear; existing labels and garment graphics.

No new text, watermark, texture swatches or added views.
```

**Filling fields.** Every `{field}` gets source evidence or an authorized proposal; a finished prompt has no braces.

| Field | Contains |
|---|---|
| `skin_evidence`, `hair_evidence` | the observed surface: region, colour under the source light, structure ("warm light-olive cheek skin", "dark-brown loose waves") |
| `clothing_subtiles` | the tile count only (", divided into three tiles left to right"); empty for one material |
| `clothing_zones`, `subtile_map` | the same tile → garment map ("left tile ivory lace → bodice; middle champagne satin-like weave → skirt; right nude leather-look grain → shoes") |
| `identity_anchors` | the up-to-five anchors with anatomical side |
| `costume_lock` | the garments by name and colour, closures, accessories |
| `frontal_offset`, `inset_corner` | where the frontal head sits; the one free corner |
| `inset_side`, `side_direction` | the image direction the nose points and the anatomical side facing the camera: "nose pointing to the viewer's left, her left cheek toward the camera" |
| `age_and_design` | an age range word and the costume's character ("a young adult in a formal lace dress") |
| `*_application` | where the detail goes, at what scale, and that it stays only there (fabric texture only on the garments; hair texture only inside the hair; hair over clothing stays hair) |
| `unseen_view_policy` | when Image 1 shows every view: "every view follows Image 1; the 45-degree head follows its front and side views"; else the approved references, or the completed areas: "complete only the back of the skirt and the shoes, carrying only the seams and closures visible in Image 1"; with none of these, B is not issued as executable |

---

## EXECUTION AND PLATFORM

1. Generate the board from the source. Check its real pixel size, region placement, skin and hair dominance, and colour match; fix a bad region before going on (the final prompt cannot undo wrong hair colour).
2. Attach source as Image 1, approved board as Image 2, run the final prompt.
3. Compare the result with the source, not with the attractive board.

"4K" in a prompt or filename proves nothing: read the file's dimensions, name the platform's own 4K convention, disclose an approved upscale as upscaled, and never stretch a wrong ratio. If the editor takes only one image, say so and offer a verified two-input editor or an explicitly approved weaker source-only route; never hide the source inside the board. Name a model only when asked or when execution needs one. No invented reference weights, denoise values, seeds, mask parameters or API fields. Prompt-only work needs no upload or paid generation. If B fails twice on layout, an optional safer path: approve A first (or, for B-only work, generate the views separately), then assemble without stretching.

---

## REPAIRS

Change the one sentence the symptom points to; keep everything that worked word for word. A revision is a new attempt until its image is reviewed.

| Symptom | First fix |
|---|---|
| Face drift, younger, skin recoloured | reject; restart from the source, narrow the edit to surface only; never promote the drifted face |
| Hair straightened, recoloured, enlarged | correct `HAIR_UR` on the board, keep transfer inside the existing hair |
| Materials mixed, outfit redesigned | fix the tile → garment map; separate local passes if needed |
| Board region shows a whole object | tighter extreme-macro crop of that region |
| Giant pores or rope-like weave on the body | rescale to viewing distance in `*_application` |
| Inset at 90°, or covering the face | set 45°; move `frontal_offset` and the inset to the clearer left corner |
| Faces small or soft | tighten frontal framing; keep the 40/60 split |
| Portraits widened, bodies dominate, equal portrait columns | restore 40/60 and the face-size priority |
| Extra heads, clipped feet, mismatched or stretched bodies | redo only that view, one physique, common baseline; or composite verified views |
| Old background, smile or noise remains | restate the studio, expression and finish sentences |

---

## CHECKLIST

- [ ] Source present and actually inspected; every other image given one job
- [ ] Diagnosis: one row per surface, observed / proposed / unknown, statuses per surface and garment; no age in years, ethnicity, health or fibre claims; anchors with anatomical side where it applies
- [ ] Open points in one question card with a recommended option; unseen B views shown in the source or resolved by completion, references, or A
- [ ] Binding table: two final inputs, board regions not uploads, inactive regions marked, tokens out of the pixels
- [ ] Board prompt: one 4096 × 3072 image, 75/25 split, active regions dominant, extreme macro at real scale; absent surfaces not described
- [ ] B prompt: 16:9, 40/60, frontal head offset, one inset in one named corner, 45° inset and 90° costume side with nose direction and side, neck-to-feet views on one baseline, five views and two heads, one physique
- [ ] A prompt (if asked): source ratio, panels, framing, pose and body kept; same board as B
- [ ] Studio, neutral expression, clean finish in every final prompt; tile → garment map in both board and final; limits as "only", one `No ...` line
- [ ] Every field filled; prompts in the user's language; each stands alone
- [ ] Execution order given; dimensions, identity and layout listed as checks still to do, not checks passed
