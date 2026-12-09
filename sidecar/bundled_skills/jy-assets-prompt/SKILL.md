---
name: jy-assets-prompt
description: >
  JY AIGC asset-image prompts v2.2.0. Use for character casting portraits (bust portrait default, or split
  look sheet), scene plates and empty locations (Standard or Film-still mode; anamorphic widescreen only on
  request), props, products, vehicles, VFX elements, textures, masks and other asset images, and for
  revising a delivered asset prompt or editing an existing asset image. Output is one standalone English
  image prompt per asset in a code block (Chinese direct prompt on request for Dreamina Seedream 5.0).
  Characters and scenes are analysed, proposed and confirmed through choice questions before any prompt
  (always wait for the user's own answer); scene colour comes from 1-2 real films found by web research; a
  design image gives layout and set dressing only. Replies follow the user's language (Chinese in, Chinese
  out). Not for video storyboards, video generation or video editing.
  中文触发词: 角色图, 定妆, 定装, 定妆照, 半身胸像, 胸像定妆, 双拼定妆, 选角, 场景图, 空景, 反打, 电影剧照感, 胶片剧照, 洗图, 设计图, 置景图, 道具, 特效素材, 贴图, 遮罩, 资产图片 prompt, 变形宽银幕, 变形宽荧幕, jy-assets-prompt.
metadata:
  version: "2.2.0"
---

# JY Assets Prompt

Turn scripts, briefs and design images into image prompts for AIGC production assets: character casting portraits and look sheets, scene plates, props, effects and technical images. Every asset is a reference that later image and video generations build on.

**Output: one standalone English prompt per asset, in a `text` code block, with the asset name above it** (`**OldBookstore_01**`, `【林晓_定装01】`; Chinese direct prompt on request for Dreamina Seedream 5.0 bust portraits). Under the prompts, one short settings note in the user's language: model, frame, generation input (`text-only, no reference image`, or which image binds to what), open assumptions. Each prompt stands alone: no "as above", no variant written as a list of differences. Talk to the user in their language (Chinese in, Chinese out, Simplified or Traditional as they wrote); reason in English. Quote script names and on-image text exactly. Lengths are counted before delivery: words are whitespace-separated tokens, characters include spaces.

---

## CORE PRINCIPLE: WRITE THE EVIDENCE, NOT THE NAME

The image model draws what it can see described. Names and degrees it ignores or reads as noise: a film title, a lens brand, "cinematic", "luxury", "moderately blurred". A palette share, a light ratio, a focus distance, a named object melting into blur all get drawn. And the image is a reference for later generations, so write only evidence the pipeline can reuse: readable space, stable identity, true materials.

- ❌ "colours of [film title]" → ✅ "Cool, desaturated harbour-midnight palette: blue-grey night dominates (60%), steel-grey concrete second (30%), warm amber only from the doors (10%)"
- ❌ "anamorphic lens, background moderately blurred" → ✅ "Focus locked on the steel door, camera 2 m from it, lens wide open; a rusted drainpipe at the left edge melts into soft out-of-focus blur"
- ❌ "leave room for the actors" → ✅ "an open stretch of worn wooden floor runs from the foreground to the window"
- ❌ "luxury outfit" → ✅ "a sharply tailored ivory wool-crepe coat with a sculpted shoulder and hand-finished lapels"

Three rules follow everywhere:
- **No names in the prompt:** no film titles, directors, or brand and model names of cameras, lenses, film stocks and filters. Write the look they leave. (A real product's own brand and text stay: GENERAL ASSETS.)
- **Scope, not hedges, for an effect that must show:** the model drops `slightly`, `moderately`, `a little`, so a visible effect (anamorphic blur, bokeh, flare) is held down by count and placement: one object, two lights, the only flare. Every hedge fixed in a template (`slight`, `slightly`, `subtle`, `gentle`, `faint`) marks an effect meant to stay faint; keep it as written. The opener `Cinematic film still.` is the one allowed use of "cinematic".
- **Positive phrasing:** write what is there (`an empty interior`, `plain unmarked packaging`); a negation brings its concept in. Negations fixed in a template (`not crushed`, `ignore its colours ...`, `no CGI or render look`, the `No ...` endings) are the only exceptions.

Before delivering, read the prompt as the picture: is every element placed, and (for scenes) is each light's source named and is anything there the pipeline will have to fight: a person, a crammed floor, a mirror floor, plastic gloss?

---

## WORKFLOW

| Line | Assets | Stops before the prompt |
|---|---|---|
| **Character** | casting bust portraits (default), split look sheets, portraits, look variants | 1. which characters · 2. format (once per project) & approve the proposal |
| **Scene** | plates, empty locations, angles | 1. Stage 1 analysis and questions |
| **General** | props, products, vehicles, VFX, textures, masks, other images | only when the intended use is missing |

In a mixed batch each line keeps its own stops; proposals share one message, a general asset with no stop is delivered in it (after the proposals, with its settings note), and the question card comes last. Changes to delivered assets (a specific change, a new angle of a confirmed scene, an edit) follow REVISIONS; a redesign goes through its line's stops.

**Character line.**
1. List every character in the user's language, lead to supporting: the script's name (or a label such as "X's mother"), role in one line, look only where the script gives it. Ask which to build (multi-select where the tool has it). Skip the list when the user already named or clearly identified them (女主 counts); characters mentioned but not requested get one line saying they aren't built now. For a long script, first confirm the episodes in scope.
2. For the chosen ones: restate the script's clues (age, occupation, personality, era, relationships). Propose one look per visible state the script gives (a downfall, a disguise, a time jump); the look count is part of the proposal. Web-search 1-3 real film or series characters that match on costume (silhouette, material, colour family) and on face (shape, hair, makeup feel), close in age and occupation where possible; each needs one reliable source that shows or describes the look (stills, official images, styling coverage); stop once every look has a costume match and a face match, or when the search finds none for a look: say so and propose that look from the script, marked as speculation. Costume and face may come from different works; name what each supplies and report title, year, actor and source. Propose each look concretely and mark the details you invented (season, build, accessories).
   - **Character format (ask once per project when not already stated by the user):** include a format question in Step 2's batch: **半身胸像定妆照 / Bust portrait 3:4 (recommended, default)** — single chest-up studio casting portrait packing full 2K resolution into facial bone structure, real pores, hair and collar/fabric weave, ideal for film casting and video face locking / **双拼全身定妆卡 / Split look sheet 16:9** — left half-length portrait + right 45-degree full-body standing view for full-body proportions and head-to-toe wardrobe continuity / **两者都要 / Both** — bust portrait (`3:4`) + split look sheet (`16:9`) as two separate prompts. Once chosen, carry it over to the project's remaining characters; if skipped (`直接出` / `按推荐`), default to **Bust portrait (`3:4`)**.
   - Ask one approval question per look together with the format question in one batch (more than three total: follow Asking, keeping the format choice + top look decisions in the card and stating remaining defaults in the message): passes as is (recommended, with a one-line summary of the look) / revise / I'll send reference images. The stop holds even for a detailed brief.
3. Write the prompt after the answer.

**Scene line.**
1. Stage 1, per scene, as proposal plus question:
   - Understanding: place, time, era, region, mood, and the script's fixed spatial facts (left, right, far end, a locked screen direction). A character in the script is not a request for people: say the plate stays empty.
   - Angles: how many images (one 3/4 master; master plus reverse angle; a side space with other light), and which side the camera stands on. Raise a location that serves several scenes with different light or furnishing.
   - Shell and hero element: the shell in one line (plan shape, ceiling, the count of what repeats, what closes the far end) and the hero element, the one thing the eye goes to (the script's key element by default), with the third of the frame it sits in and its size. Both are stated defaults (Asking); what the script doesn't fix is marked as a guess.
   - References: ask for a design image and look stills, saying their uses (layout only / colour and texture); give the layout reading of a supplied design image and its script conflicts.
   - Colour: a researched main film and one alternate (SCENE COLOUR), or the project's confirmed reference carried over.
   - Mode: state it when the user described it; otherwise ask, the first time in a project (SCENE MODE).
   - Guesses: every invented detail the user should decide (signage, era detail, region, time, weather, genre tone).
2. Write the prompts after the answer.

**General line.** Decide the use first (standalone object, object in a scene, effect concept, composite-ready element, technical map, enhancement of an existing image); it decides background and composition. 道具图 / prop image / product shot means standalone on a neutral surface unless the user names a scene. If a condition the use depends on is missing and can't be safely assumed, propose and ask that one question; otherwise write, and list invented design details as open assumptions in the settings note (ask only when one changes what the object is).

**Asking.**
- One batch of 1-3 questions in the host's native question tool, placed last in the message; compact text options only when none is available or allowed, or it fails (say so). The tool carries the decisions that change the image most (scene: colour reference, angles and camera side, mode when not set); every other open point is written in the message as a stated default, which the user's answer confirms unless they correct it. The same holds when the stops add up to more than three questions (several looks or scenes): the three with the biggest visible effect go in the card.
- 2-3 concrete single-select options, the recommended one first and marked, each with its visible difference; the asset name in the question. Offer reviewable designs, never "continue / cancel": `[film] (recommended): [one-line look] / [alternate]: [one-line difference]`; a character approval uses its line's three options. A diagnostic question (which part is wrong) carries no recommendation.
- A list longer than the option limit: print it in full, then offer the top candidates plus free input. Ask for design images and stills in the message (cards can't carry files) and never block on them.
- **Wait for the user's own answer.** After a synchronous question, end the turn; with an async tool, do only work that doesn't depend on it (reading, film research). Elapsed time, preselection and your own inference never confirm. Naming a task ("make scene X") picks the task, not the art direction, references, angles, count or mode.
- **Only the user skips.** 直接出 / 不用问 ("just do it") drops the questions and the waits; the analysis and research still run, and the proposal is stated briefly before the prompt. 按推荐 ("go with recommended") takes every recommended option and stated default.
- Never re-ask what is decided; resume where it stands. A project's answers carry over to its new angles and reverse angles. With several agents, only the main agent asks.

**Honesty.** When sources or frames can't establish a film's or character's look, say so and ask for stills; never invent a plausible reference ("my speculated direction, not a real case"). Written analyses are inference, not frames: label them. Without web search, say "I can't search online here" and ask: send references or stills (recommended) / name a work and I translate it from memory, marked as inference / no reference.

**"Not right."** Vague dissatisfaction gets one clarifying round: which part (character: face, costume, overall feel; scene: colour, light, layout, set dressing, space, film texture, mood; general: shape and mechanism, material and wear, text and marks, light, background, angle), what it should feel like, a still or work that shows it, and the generated image if they have it. One card carries the 2-3 likeliest parts plus free input; the rest are listed in the message. A specific request ("darker", "remove the curtains") or a symptom from the REVISIONS table is fixed directly.

---

## CHARACTER PROMPT

Two formats — **Bust portrait (default)** and **Split look sheet** — selected once per project (or per character on request). In this order, each fact once, at most 1,500 characters including spaces, counted before delivery:

### Option A — Bust Portrait (`半身胸像定妆照`, default · `3:4`)

Maximizes pixel density on face, skin microstructure, hair, and collar/fabric weave for realistic film casting and downstream video face locking (e.g., Seedance).

1. **Framing, studio & light:** `Film casting bust portrait, chest-up framing, front-facing with a slight three-quarter turn, eyes level with the camera, against a flat, clean seamless mid-gray studio background (#7f7f7f), lit by even, soft, natural diffused studio light, realistic film photographic texture.`
2. **Face, hair & real skin:** original grounded bone structure suited to age and role, face shape, cheekbones, eye shape/spacing, brows, nose, lips, jawline; hairstyle, part, hairline and any natural grey strands; raw unretouched real skin with visible pores, fine lines, natural tonal unevenness and honest age markers suited to the script; subtle makeup feel only if the role wears it.
3. **Upper costume & close-range weave:** shoulder cut, collar construction and visible inner layers (e.g., crisp white inner collar, high rib turtleneck), exact colour, material + finish, and clear fabric weave or knit texture readable at chest-up distance, plus collar/ear/neck accessories if any.
4. **Expression & gaze:** defaults to a **neutral, calm expression with naturally closed lips and direct level gaze** (so downstream video acting starts from an unforced facial baseline without pre-locking a smirk or scowl); replace with a script-baseline expression only if the user asks for an attitude casting portrait. End with `No text, no watermark.`

### Option B — Split Look Sheet (`双拼全身定妆卡`, on request · `16:9`)

Use when full-body proportions, silhouette, lower-body garments, footwear, or multi-angle wardrobe continuity are required.

1. **Layout:** `Split composition on a pure gray background (#7f7f7f): left, a half-length portrait; right, a full-body standing pose at a 45-degree side angle.` Both views must be named to be drawn.
2. **Build, face and hair:** build and height, face shape, features, skin with real texture (pores, age), hairstyle and colour, makeup feel.
3. **Costume:** full head-to-toe style, cut, material + finish, colour, details, footwear, accessories.
4. **Stance and expression** from the character's emotional baseline (`calm and detached`, `guarded`, `a faint, warm smile`), one stance for both views; never one blank face for everyone.

### Shared Character Rules

- **Aesthetic calibration:**
  - For **realistic live-action drama, period pieces, grounded thrillers, or Seedance acting anchors** (the natural fit for Bust Portrait): prioritize authentic, lived-in film-casting realism — ordinary grounded bone structure, honest age signs, unretouched pores, and era/occupation-true fabrics over glamour retouching.
  - For **stylized, contemporary upscale, or commercial short-drama casting** (or whenever the user doesn't ask for grounded/worn realism on a Split Look Sheet): international luxury-brand design or haute-couture craft, more refined than the character would normally wear but inside their occupation and occasion (a clerk may wear a couture apron, not an evening gown to work); villains, slobs and the elderly keep good proportions and presence. A downfall look keeps craft while changing garments, grooming and wear. "No luxury / down-to-earth / worn / 素人写实" turns off luxury styling immediately.
- Only what is seen, no dialogue. Hand props only from the script or the user; a prop that has its own asset stays off the character sheet unless the user asks. A supplied reference image: translate its details and say which parts follow it and which are yours.
- **Language option:** standalone English prompt by default; if the user specifies Dreamina `Seedream 5.0` for Chinese period / East Asian realistic bust portraits and asks for a Chinese direct prompt, output one clean Chinese prompt keeping the exact same four-part evidence structure (still noting `3:4`, `2K`, `Seedream 5.0` in the settings note).
- **Naming:** `【Name_Look01】` with the script's own name and the suffix the project or the user uses (the user's latest wording wins, 定妆 or 定装; 定装 when nobody says; `_Look01` for English-speaking users): `【林晓_定装01】`, `【林曉_定裝01】`. When producing **Both** formats for the same look, label them `【林晓_定装01_胸像】` and `【林晓_定装01_全身】` (or follow the project's sheet ID). More looks extend the number; the name never changes; a revised look keeps its number (REVISIONS). Only the characters chosen now.

---

## SCENE PROMPT

An empty, readable space that actors and cameras are added to later. In this order:

1. **Opener:** one line naming the place as empty, with time and mood (`An empty old bookstore at dusk, quiet and warm.`); Film-still and anamorphic put `Cinematic film still.` in front of it. `empty` is the positive form of the plate's state and is dropped only when people are requested.
2. **Camera anchor and hero placement:** `Three-quarter angle, camera set [on the window side / by the entrance / ...] looking diagonally [across the room / into the depth / down the corridor toward ...], lens at [knee / waist / chest] height[, tilted slightly up].` One position on one side, so 2-3 sides and the depth layers read; choose the side that shows the hero element and the main light sources. Standard without anamorphic adds `wide-angle perspective`; Film-still and anamorphic name the focal length in the tail. Then where the hero element sits and how big it is: `The [steel door] sits complete in the [left / right] third of the frame, about [a quarter / a third / half] of the frame height.`
3. **Shell, then objects in depth bands, with the clear area,** each placed once. The shell comes first, one sentence of at most 140 characters: plan shape, ceiling, the count of what repeats (windows, bays, columns, doors) and what closes the far end; outdoors, the ground's shape, what lines its sides and what closes the view (`A long narrow room under a low beamed ceiling, three tall windows along the left wall, a brick wall with a double door closing the far end.`). Counts are plain numbers of real things, never `identical`, `mirrored` or `symmetrical` unless the script's place is: a perfectly regular room reads as a render. Then foreground, middle, far end, each band left to right: the architecture and openings the shell hasn't named, fixtures, furniture, placed against the shell (`under the second window`) without naming its parts again. The clear area belongs to the room (`an open, unobstructed stretch of worn wooden floor in the foreground`, `a clear sightline down the corridor`): a crammed floor leaves nowhere to stand an actor, and "a person in the middle" draws a person. With a design image, follow its confirmed reading; script facts win.
4. **Palette,** closed by the shadow hue (SCENE COLOUR).
5. **Light:** named sources in the set, temperature, direction, the brightest surface (`brightest on the [counter top]`), contrast, natural diffuse light on matte surfaces. Film-still writes its light-ratio sentence instead.
6. **Optics** per mode (SCENE MODE).
7. `No people.` (inside the tail in Film-still and anamorphic), extended only for what the scene really has: glass onto another space (windows, glazed doors, partitions) adds `no figures behind the glass`; mirrors, shop glass and screens add `no human reflections` (`No people, no figures behind the glass, no human reflections.`). The sentence and the opener's `empty` are dropped only when people are requested.

**Materials decide whether the plate reads real;** the model turns shine into plastic and sharpness into render.
- ✅ `matte`, `soft sheen`, `natural surface texture`, `faint reflections`, `natural focus`, `soft photographic detail`
- ❌ `glossy`, `shiny`, `plastic-like`, `hyper-polished`, `waxy`, `mirror-like`, `ultra-sharp`, `hyper-detailed`, `8k`, `render`, `HDR`
- Wet or reflective surfaces (and rain, and wet bokeh hosts) only when the story has them, and then `subtle wet sheen`, `faint reflection`.

- **Hero element:** the one thing the eye goes to, one per plate: the script's key element, else the object the scene's action centres on (a door, a counter, a bed, a window, a machine). The prompt names it by what it is, never by the word `hero`. Its placement sentence follows the camera anchor, at most 100 characters: the third the camera side really puts it in (the centre only when the user asks for a symmetrical frame), and its size, about a quarter of the frame height in a deep space (corridor, street, hall), a third in a room, half only when it is the subject of the plate (the 35 mm case). It is described part by part in its depth band (two to four parts; other objects take a phrase each) and is the first of the focus sentence's key elements.
- **Brightest surface:** one lit surface, named once inside the light sentence as `brightest on the [surface]`: the hero element where a source really reaches it, else the surface nearest the key. A source in frame (a window, a bare bulb) stays brighter than any surface and is never the one named.
- **People** only on request: ask whether to set costume, action and position; keep the clear area; 35 mm for a group, 50 mm medium or full length, 85 mm close-up, never 24 mm (faces stretch); this replaces the mode's focal-length choice.
- **Signage:** unreadable stays `lettering too blurred to read`; text the user wants legible is quoted exactly and the `No text` sentence adjusted. No dialogue or narrative.
- **Length:** Standard about 100-180 words. Film-still and every anamorphic prompt: at most 2,200 characters, the hard cap (about 240-340 words). Budget the shell and objects from the first draft: the other sentences take about 1,650 characters in Film-still or Standard + anamorphic and about 1,950 in Film-still + anamorphic, leaving the shell and objects about 550 or 250 characters (about 85 or 40 words); the glass and reflection clauses take up to 50 of that where the scene has them. With Film-still + anamorphic the shell is plan shape and far end only, at most 80 characters. To compress, cut secondary set dressing, then wall pieces, then minor materials, then the shell's ceiling and counts, and list what was cut in the settings note; never the clear area, a script fact (a spatial fact or object the script or the user named), a named light source, the hero element and its placement, the shell's plan shape and far end, or the light, focus, optics, tail, light-ratio and aspect-ratio sentences.
- **Naming:** `SceneName_XX` in English, bold above the prompt (`OldLibrary_01`). More angles extend the number under the same name; changes to a numbered plate follow REVISIONS.

---

## SCENE MODE

| Mode | What it is | Suits |
|---|---|---|
| **Standard** | short prompt, 1-3 optical effects per scene | stylized, romantic or youthful soft glow, fantasy, commercial |
| **Film-still** | a frame from a film shot on 35mm colour negative with practical light; washes a design image into a film frame | realistic live-action drama, short drama, design-image washing |

Asked for or described (电影剧照感, 胶片剧照, 洗图, a frame from a real film) → Film-still without asking; a design image alone selects nothing. New scene assets with no mention → ask once per project in Stage 1 (recommend Film-still for realistic live-action drama, Standard for stylized looks). Unchosen, or skipped with no word on the mode → Standard. Edits never trigger the question; switching a plate's mode is a revision.

**Standard optics:** the 1-3 the scene's light and mood really produce (piled-up effect words muddy the image): `film grain` with coarseness by tone; `lens flare` or `slight halation` under backlight or a strong source; `slight chromatic aberration at the frame edges`; `soft diffusion glow` for romantic, youthful or female-oriented tones, and for suspense or hard-edged genres no glow but more contrast and grain.

**Film-still optics:** mandatory and complete in every Film-still prompt; the user may tune grain, print or contrast. No generic effect words on top (dreamy glow, pro-mist, strong flare, chromatic aberration) unless asked.
- **Stock by light:** night, dusk, artificially lit interiors → `tungsten-balanced 500-speed colour negative film grain`; daylight, overcast, daylit interiors → `daylight-balanced 250-speed colour negative film, fine grain`.
- **Print, one per project:** `slightly faded` (realistic, gritty, period; default) / `refined` (upscale, clean contemporary).
- **Lens:** `[24/35/40]mm spherical lens, rectilinear, with gentle highlight bloom`: 24 mm by default; 35 mm only when one object is the subject of the plate or as a symptom fix; 40 mm only where 24 mm would push the walls against the lens (tiny rooms, narrow streets, cars).
- **Light ratio** (replaces the light sentence): `[Dim warm tungsten light from the named practicals] as the practical key, [faint cool ambient from the named window / sky] as weak fill, brightest on the [named surface], natural falloff from each source at a key-to-fill ratio of about [3:1 / 4:1], [shadows open but not crushed / deep shadow pockets in the corners with shadows not crushed], slight halation around the [lamps].` Steps run 3:1 → 4:1 → 6:1. Night defaults to 4:1, daylight to 3:1; romance, comedy and warm drama take 3:1 at night too; crime and tension keep 4:1 by day; 6:1 only when the user or reference calls for it. 3:1 takes `shadows open but not crushed`; 4:1 and up take `deep shadow pockets in the corners with shadows not crushed`. When the reference makes cool ambient dominant: `[Cool light from the named window / sign] as the main ambient key, [dim warm tungsten from the named lamps] as the practical sources, [faint bounce from the named floor / walls] as weak fill, brightest on the [named surface], natural falloff from each source at a key-to-fill ratio of about [4:1], [shadows ...], slight halation around the [lamps].` Never crushed blacks: video generation needs the shadow detail.
- **Focus:** `Natural focus across the whole [space], the [two or three named key elements] all readable, the far end softening slightly as a real lens would render it; highlights on the [named lights] stay natural and compact.` No foreground blur, oval bokeh or streak flare unless asked.
- **Tail:** `Shot on real 35mm film, [stock] with a [slightly faded / refined] print look; [lens]; rule-of-thirds composition; realistic environment physics, [only what truly exists: faint dust in the lamplight / faint sea haze / light rain backlit by a street lamp / drifting smoke]; [gritty documentary / soft naturalistic] film realism, indistinguishable from a real photograph, absolutely no CGI or render look. No cloned or duplicated elements. No people[, no figures behind the glass][, no human reflections]. No text, no watermark, no logo.` `gritty documentary` for suspense, crime, hard-edged realism; `soft naturalistic` for drama, romance, comedy, upscale interiors; with the genre unknown, the reference's texture decides. The physics bracket names only what the scene produces (rain only when the script has it and a source backlights it); with nothing, end the clause at `realistic environment physics`.

**Anamorphic widescreen (add-on to either mode).** Off by default, never offered or asked about. On only when the user asks for or describes it: anamorphic, 变形宽银幕, 变形宽荧幕, 變形寬螢幕, 变形镜头, 宽银幕电影感, 宽荧幕电影感, 椭圆散景, 水平拉丝光晕. "Cinematic" or "wide frame" alone don't count. Always medium strength: the conditions that create the look are written in full and only scope holds it down (full strength buries the space; hedged wording leaves the frame sharp, with no bokeh to see). It changes four things, nothing else:

1. **Focus** (replaces Film-still's whole focus sentence): `Focus locked on [a named object at the edge of the clear area], camera [2] m from it, lens wide open; [one named foreground edge object] melts into soft out-of-focus blur, the [far end] dissolves into soft blur, while the clear [floor / path / aisle] stays readable.` On 24-35 mm, blur exists only with a close focus point and an open lens; start at 2 m. Exactly one foreground object goes soft, at a frame edge, never over the clear area. No hedges, and no `creamy` (full strength). The hero element is the focus object, so with anamorphic on it is chosen at the edge of the clear area, and its placement sentence names only the third (`The [steel door] sits complete in the [right] third of the frame.`): the camera distance sets its size.
2. **Bokeh and flare,** as the next sentence: `Anamorphic bokeh with elongated vertical oval highlights on [2-3 named lights in the blurred layer], and a single long horizontal [blue / warm-orange] streak flare off [the brightest lamp in frame], the only flare in the frame.` Ovals form only on out-of-focus emitters (bulbs, window glow, neon, street lamps), so the hosts sit in the far end or the soft edge object named in the focus sentence; an in-focus bulb stays sharp. The streak comes off the brightest lamp in frame (a bare bulb, a pendant) wherever it sits; without a lamp, off the brightest window or sign; with neither, name a lamp first. Streak colour follows its source: `blue` off neon, cool-white tubes, daylit or moonlit windows; `warm-orange` off tungsten, candles, fire. Beyond the templates' halation and bloom, no other flare or glow words; describing a lit object (`a lit refrigerator`) is fine.
3. **Lens:** `anamorphic [24/35/40]mm lens, rectilinear, with subtle horizontal flare and gentle highlight bloom`, same focal-length choice. Film-still puts it in its tail. In Standard, focus, bokeh and tail replace the Standard optics: the prompt ends with the Film-still tail minus the print clause, carrying this lens and the stock by light, and a romantic scene keeps only `soft diffusion glow` (never `pro-mist`).
4. **Frame:** 2.39:1 on the platform (the nearest, usually 21:9, if missing; tell the user), and the prompt ends with `Aspect ratio 2.39:1.`, the only ratio ever written in a prompt, so the model composes for widescreen even on a 21:9 setting.

Order: opener · anchor · objects · palette · light · focus · bokeh and flare · tail · ratio. Carries over to a project's new angles. Turning it off removes all four and restores the mode's own focus and lens, and the hero element's size in its placement sentence. Named for a non-scene asset: only the focal-length choice, the bokeh sentence when a named light sits in a blurred layer, the stock and the frame; no scene tail; the character layout and its frame (3:4 bust portrait or 16:9 split look sheet) stay.

---

## SCENE COLOUR

Colour comes from real films found by web research, in both modes, never from the word "cinematic".

- **When:** every new scene set; any scene whose light, time or mood differs from the confirmed reference; any film the user names. More angles and revisions carry the confirmed reference over (say so); a project usually keeps one main reference.
- **Choose:** the user's stated preference, then genre and tone, time of day and light, era and region, the project's look. Prefer well-documented films. A main pick plus an alternate judgeable in one line (cooler / warmer, cleaner / grittier).
- **Research:** cinematography analyses, interviews with the cinematographer or colourist, reviews that describe the image, shot databases (`[film] cinematography color palette`, `[film] cinematographer lighting interview`). At least two independent sources for the main pick: different publishers that don't quote each other; forums and recipe sites only support. If the film has a regrade or restoration, say which version the evidence describes. Record colour temperature, dominant and accent hues, shadow hue, saturation, contrast and black level, light style, texture. Report the film and year, cinematographer if known, two or three look facts, source names and the limit ("written analyses, not frames; stills would make it exact"). Fewer than two sources: say so, offer the alternate or stills.
- **User stills** sent as a look reference beat research: read colour, shadow hue, light ratio, saturation, black level and texture from them and say what you read. One image with no stated role: ask whether it is a design image or a look reference.
- **Translate:** never the title. A palette line at 60/30/10, opened with the saturation the reference really shows, each hue on a real thing, the accent tied to a source in the set, closed by the hue the reference's shadows lean to: `Warm, softly muted amber palette: deep brown wood and aged paper dominate (60%), olive-green book spines second (30%), faded red from a reading chair as the accent (10%), shadows leaning warm brown.` The shadow clause is hue only and sits outside the three shares: how dark the shadows fall stays with the light sentence. Shadows the reference keeps neutral are written `shadows neutral`; when the sources don't establish the hue, leave the clause out and say so. A rich reference is written rich; no saturation ceiling. The reference also decides which light dominates and the contrast. Keep the translation identical across a project's plates; where a scene's light differs, change only what the light changes.

---

## DESIGN IMAGE

Any picture of how the set is arranged: concept art, a set-design image, a floor sketch, a previs or white-model render, a location photo, an earlier plate to wash. It gives **layout and set dressing only**, in both modes.

- **Take:** architecture, openings, ceiling and floor features, levels; positions (left, right, centre, near, far, routes); furniture, fixtures, wall pieces, signage positions, plants, rugs, with counts; material identity (concrete, veneer, stone) unless the script says otherwise; scale and rhythm (ceiling height, corridor width, column spacing); the clear floor.
- **Ignore:** every hue, the light and its mood, gloss and render finish, sketch texture, lens look and aspect ratio, readable text and logos, people. Hues come from the palette, even when the image's colours look similar (`a fine-finished grey concrete wall` takes its grey from the palette); a pattern stays as identity (`checkered tile floor`, `two-tone booths`), and a colour the script or the user names stays, written once in the palette line.
- **Stage 1 reading:** viewpoint; left / right / centre / far end in order; ceiling and floor; set dressing with counts; clear area; script matches and conflicts; what can't be seen (propose and mark it). Then say: layout only, colour and texture from the film reference, and how it enters generation.
- **Writing:** the shell, then objects front to back, from the confirmed reading, re-derived for the camera anchor (seen from another side, each element moves to its true side); the clear area stays open even where the image crowds it.
- **Generation input:** Film-still → text-only by default, so the generator can't copy the image's colour and render; Standard → attached by default (model: MODELS). The user may switch either. Attached: open the prompt with `Use the reference image only for spatial layout and set dressing: keep its architecture, object positions and furnishing; ignore its colours, lighting, surface finish and rendering style.`, keep the full text layout too, write `Image 1 = design image, layout only` in the settings note with the lowest reference strength that holds the layout, and ask the user to check that colour and finish didn't carry over.
- Several images of one space → one layout, noting which shows which side, raising contradictions. A plan or sketch only → positions and proportions; elevation details are proposals.

---

## GENERAL ASSETS

The use decides background and composition; no forced cinematic look. Compact natural paragraphs where every sentence carries visible information; no tags like `masterpiece, 8K, trending`. About 80-150 words (up to 180 for an object with a mechanism or text), at most 2,000 characters; to compress, cut decorative wear and secondary marks first, never scale, mechanism, text or light.

- **Materials:** material + finish + signs of use (`matte cotton`, `brushed aluminium`, `worn wood lacquer`); wear has a place and a cause; the ✅/❌ material words of SCENE PROMPT apply. Skin keeps pores, age and unevenness.
- **Light and camera:** source, direction, softness, warmth, falloff; camera in plain position, direction and shot size; no conflicting lens or film settings.
- **Colour:** from the user's references, era, materials and script; 60/30/10 when three or more coloured materials share the frame; a palette the user fixed is never replaced; no conflicting styles (crushed blacks with soft low contrast).
- **Text:** the exact original in quotes with font, weight, colour and position; functional marks the object needs (numerals, scales) may be designed, with their style stated; unlettered objects get a plain surface. Tattoos and patterns: shape, position, line quality.

**Props, products, vehicles.** Function, era, region, manufacturing style, scale, how it is held, worn or mounted; complete silhouette, part count, connections, opening mechanism, proportions, marks; materials and where the wear sits. A real product's brand, text and proportions stay as they are. Default: open with `A photorealistic three-quarter product photograph of [object] on [neutral surface]`, then cover complete silhouette, scale in cm, soft directional light, natural contact shadow and safe margins for cut-out; in an environment, lock scale, ground contact and occlusion. Names are English and bold, like scenes; states (new / old, open / closed, damaged) are separate numbers, 01 being the state the script first shows (`PropName_01`, `PropName_02_Damaged`); angles share part count, proportions, material, text and wear, and need a bound reference to hold identical mechanics. Film weapons: honest appearance, no manufacturing or harm detail.

**Effects.** One visible phase, never a start-burst-fade sequence: origin, direction, silhouette, particle size and density, thickness, edge falloff, glowing core, colour, scale, trails, distance from camera (sparks: spread, bright points, trails; smoke: density, light, translucency; debris: material, scale, distribution). Standalone: `An isolated [effect] captured at [phase], spreading from [origin] toward [direction]`, complete envelope, generous clear margins, background matched to the agreed compositing. One element per asset; weak / medium / strong are separate numbers in one form language (`FX_Sparks_01`, `FX_Sparks_02_Strong`).
- **Into an existing environment:** lock camera, scale, perspective, occlusion order, light direction and colour temperature; let nearby surfaces take the effect's light, reflection and contact; change only the affected area (never "lights its surroundings" with "every pixel unchanged"). A story scene built around an effect is a scene-line job.
- **Transparency:** true alpha and a black background for Screen/Add are different deliveries; checkerboard pixels are not alpha, green is not universal. Alpha needs the platform's transparent output where truly supported, plus a complete isolated element with soft semi-transparent edges; the word "transparent" makes no alpha. Never present an opaque image as transparent; without native support, say a cut-out step is needed (smoke and glow edges harden).

**Textures, maps, masks, other images.** Textures: use, tiling, viewing direction, physical scale, material structure, even light; "seamless" is checked at the edges, not promised. Maps: name the channel (colour, roughness, normal, height, opacity); a cinematic photo is not a PBR pack; numeric maps import as non-colour data; roughness and glossiness invert black and white. Masks: what white, black and grey mean, edge softness, size aligned to the base; no grain, shadows, depth of field or highlights. Illustration, icons, concept design: the medium the user asks for, no forced photography or grain.

---

## REVISIONS AND EDITS

A revision applies a change whose goal is set; a redesign (a new look concept or layout whose direction is still open) goes through its line's stops; a named film or a new design image is a revision (research or read it first).

**Revising a delivered prompt.** Map back to the asset's last prompt and change only the sentences the request touches; the rest stays word for word. Scene: colour or film → palette and light; lens or look → focus, optics, tail; design → object sentences (read a new design image first); where the hero element sits or how big it is → its placement sentence. Character: build, face, hair → that sentence; clothes and their colour → costume; pose → stance. A degree word from the user (再长一点, 深一点) becomes the next visible landmark (hair: ear → jaw → shoulder → collarbone; tone: light → mid → dark → near-black; light ratio one step), applied to the main element (the outer garment, the dominant surface); say which step and element you took and what the next step is. Apply every change the user asked for; if that pushes the prompt past its cap, shorten object sentences only and list what was cut. Deliver with the settings note, list what changed and what was kept, and say what carried over (scene: film reference, mode; character: the references). Change the asset named; offer to carry it to others.

**Numbers.** A fix to the same asset (a symptom, a tweak) keeps its number and replaces the prompt; say so (the old prompt stays in the conversation). Another angle or time of day takes the next free number. A redesign, a character format switch (bust portrait ↔ split look sheet), a scene mode switch or anamorphic on or off: ask new number or overwrite, unless the project already settled it.

**Editing an existing image.** Look at the image when supplied, then choose local edit, texture cleanup, new viewpoint or rebuild. A change named with no image attached revises the prompt; offer the edit route when the user wants to keep a generated face or object. Without the image, an edit prompt is written from the delivered description, says which details are unverified, and writes identity, material and light as goals inherited from the base image.

```text
Edit the supplied image to [specific goal].
CHANGE: [exact change; what fills any removed area].
PRESERVE: [identity, proportions, wardrobe, architecture, object positions, camera view, palette, light ratio, film grain and print look].
Limit changes to [region], including only the physically necessary local shadows or reflections.
```

- Removing an object names the surface revealed. PRESERVE is a goal, not pixel identity; masks or layers where exactness matters. Changes match the confirmed design; a local edit never quietly redoes the image.
- Regrade of an existing photo-like plate toward the film reference: CHANGE palette, saturation, light ratio, grain; PRESERVE everything spatial. 洗图 (a design image or render washed into a film frame) is a Film-still scene prompt with that image as the design image; a new layout or angle is a new scene prompt.
- Texture cleanup: real surface of skin, fabric, walls, metal; keep age, identity, silhouette, composition, light; no plastic smoothing or whole-image sharpening.
- Anamorphic plate: PRESERVE frame, focal length, bokeh and flare form, grain. Adding an effect: GENERAL ASSETS, into an existing environment.

**New camera / reverse angle.** A new angle of a confirmed scene inherits its answers (film reference, mode, anamorphic, layout) and starts from the master's latest delivered prompt, fixes included; ask only what the new view opens (what the old camera hid, the side if the user didn't give it), and write directly when nothing is open. From the confirmed master (and design image) record where doors, windows, walls, main furniture and connections are; state where the new camera stands and looks, which objects now sit left, right, near, far, which leave, and what behind the old camera now appears. Rewrite the shell for the new far end and the hero placement for the new frame (its third and size; when the hero element has left the frame, the element the new view centres on takes its place). Not a horizontal flip: only objects that truly change sides are written as changed. Keep architecture, materials, arrangement, palette, light sources, mode and anamorphic setting; the clear area stays open from the new side.

**Symptom → change first.** Applied directly when the user names the symptom; each row's items are steps in order: apply the first one the prompt doesn't already meet, one per report; the rest word for word. A persisting miss: decide composition, prompt or tool capability before switching models.

| Symptom | Change first |
|---|---|
| Colour stronger or weaker than wanted | saturation opener, hue words, accent share; keep the reference's hue relationships |
| Looks like a render or ad photo | the full tail; ❌ material words out; `slightly faded print look` |
| Flat, no depth of light | ratio one step up, `deep shadow pockets`, a named practical key |
| Crushed blacks, murky | `shadows open but not crushed`, ratio one step down, a named weak fill |
| Floor or glass like a mirror | `soft sheen and faint reflections`; other reflective words out |
| Too clinical and sharp | `natural focus`, `soft photographic detail`; sharpness words out |
| Barrel distortion, stretched faces | keep `rectilinear`; 35 mm; no 24 mm with people |
| Halation or bloom too strong | only `slight halation`, `gentle highlight bloom` |
| Anamorphic too weak, frame sharp (变形感不够) | in order, one step per report: focus and bokeh sentences verbatim, hedges stripped; camera 1.5 m, then 1 m; bokeh hosts named in the blurred layer; 24 → 35 mm. Still weak, or asked: full strength on that plate (`melts into creamy out-of-focus`, ovals on every light, real wet reflection where the scene is wet) |
| Anamorphic too heavy, space unreadable | camera 2.5-3 m; one edge object; 2 bokeh hosts; keep `wide open`, `stays readable` |
| Streak too strong or loud | a smaller source, flare words outside the templates out; then `short`, or `pale blue` / `pale orange` |
| No flare / round bokeh / not widescreen | name a bright source / `elongated vertical oval highlights` on hosts in the blurred layer / ratio sentence last and platform set |
| Logo or brand lettering appears | a product name was written somewhere; describe the appearance |

---

## MODELS AND SETTINGS

JY default labels, the first named being the default; adapt to the model the user names and to what the platform really offers, never inferring features from a name.

- Characters: bust portrait casting (default) — Seedream 5.0 / Seedream 5.0 Pro (strongest on unretouched pores, East Asian bone structure and close-range fabric weave) or image2.5; split look sheets & multi-reference consistency — image2.5, available reference images bound (including the approved earlier look of the same character).
- Scenes, reverse angles, FX concepts, texture cleanup: Seedream 5.0 Pro (reverse angles also GPT Image 2.5). A scene with an attached design image: a model whose reference-image feature is verified on the platform.
- Props, products: NBP (Nano Banana Pro) / GPT Image 2.5. Standalone FX and transparency: a model whose required output is verifiably supported (NBP / GPT Image 2.5 can be evaluated).
- Edits of an existing image: NBP first; image2.5 for a fine local fix it couldn't finish.
- Ratio, resolution, reference strength, seed and the transparency switch go in the settings note, never the prompt (the anamorphic ratio sentence excepted): character bust portraits 3:4 (2K default); character split look sheets 16:9; scenes 16:9 or the project's widescreen (21:9 for 3024x1296 plates); anamorphic 2.39:1 or nearest; props square or portrait; FX by purpose and margin. Unverified options are target settings. A negative field, if any: 3-5 words (`CGI, render, people, text`).
- Never claim a model surely locks a face, guarantees layout-only transfer or alpha, or has fixed reference limits; "the same person" in text is a constraint, reference images carry consistency.
- Prompt-only requests get text: no generation, upload, purchase or login unless the user authorizes it.

---

## MINIMAL TEMPLATE

Standard scene:

```text
An empty [place], [time and mood]. Three-quarter angle, camera set [by the entrance] looking diagonally [toward ...], lens at [waist] height, wide-angle perspective. The [hero element, by name] sits complete in the [left / right] third of the frame, about [a third] of the frame height. [Shell: plan shape, ceiling, counts, far end]. [Objects front to back, including an open, unobstructed stretch of ...]. [Saturation opener] palette: [hue on a real thing] dominates (60%), [hue] second (30%), [accent from a real source] (10%), shadows leaning [hue]. [Named sources, temperature, direction], brightest on the [surface], [contrast], natural diffuse light on matte surfaces. [1-3 optics]. No people.
```

A Film-still prompt runs the same order with `Cinematic film still.` in front of the opener line, no `wide-angle perspective`, the light-ratio sentence for the light, then the focus sentence and the full tail.

---

## CHECKLIST

- **Output:** one standalone English prompt per asset in a code block, name above, settings note below, reply in the user's language?
- **Evidence:** no titles, brand or model names, no bare "cinematic"; no hedges on effects that must show; positive phrasing outside the template negations?
- **Workflow:** the line's stops asked in the native tool (1-3 questions, recommended first, card last, other points as stated defaults) and answered by the user, or skipped in the user's own words; nothing re-asked; inference and invented details labelled; "not right" clarified once?
- **Character:** one look per visible state; format confirmed once per project or defaulted (bust portrait `3:4` default, split look sheet `16:9`, or both); 1-3 web-searched references with sources; `#7f7f7f` studio backdrop; bust portrait has even soft diffused studio light, unretouched pores/collar weave, and neutral closed-lip baseline (unless attitude casting requested), or split look sheet has dual views & script expression; aesthetic calibrated to genre; at most 1,500 characters; `【Name_Look01】`?
- **Scene:** opener names the place as empty; 3/4 anchor with its side; one hero element placed by third and size (third only with anamorphic); shell with its counts and far end, then objects in depth bands with a real clear area; named light sources and one brightest surface; no ❌ material words, ✅ finish on dominant reflective materials; `No people.`, with the glass and reflection clauses only where the scene has them; length for the mode, cuts listed; `SceneName_XX`?
- **Mode:** set by description or asked once per project; Standard 1-3 optics; Film-still stock, print, lens, light ratio, focus and full tail; anamorphic only on request, all four changes, `Aspect ratio 2.39:1.` last?
- **Colour:** 60/30/10 palette traced to a film with two sources or to the user's stills, closed by its shadow hue (or the clause left out and said so); carried over in the project?
- **Design image:** read and confirmed; layout only; re-derived for the camera; input mode in the settings note?
- **General:** use decided first; material + finish + wear; exact text; length; states numbered; invented details in the note; alpha claimed only when real?
- **Revision:** only the touched sentences changed, within the cap; degree words turned into a landmark; number kept or settled; named symptom from the table, one step; edits as CHANGE / PRESERVE; new angles re-derived, not flipped?
- **Settings:** platform parameters outside the prompt; model fitted to the platform?
