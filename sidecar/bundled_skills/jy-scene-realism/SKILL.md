---
name: jy-scene-realism
description: >
  JY Scene Realism v1.1.0. Makes an AIGC scene plate read as a photographed real place instead of a
  too-perfect render. The customer picks one of two routes before any work. Route 1 writes five kinds
  of evidence into the scene prompt: tone (one exposure, light that dies with distance, true black in
  small places, a dense print; never an HDR look), uneven light sources, traces of use, functional
  fixtures, and the air the place really has. Route 2 searches Xiaohongshu for 3-5 real, non-AI
  photographs of the same kind of place (asking the user to authorize a login when the search is
  blocked), shows them, and fuses the chosen one into the plate, by default with the photograph as
  the base image. Use it (1) whenever a generated scene image or a scene prompt is called not real
  enough, fake, too perfect, too clean, too new, too tidy, too bright, grey in the blacks, HDR-like,
  or like a render or a showroom, (2) whenever a new scene, plate or location is asked for with
  realism, a lived-in feel or a real-footage look, and (3) whenever real reference photographs or a
  photo fusion are asked for a scene. Works on top of jy-assets-prompt's scene line, which keeps its
  workflow, camera, palette and caps, and on any other scene prompt in its own format. For scene
  plates this skill takes the "not real enough" complaint ahead of jy-assets-prompt's "Not right"
  round and its "Looks like a render" row. Output is the full standalone scene prompt, or the fusion
  prompt with its image bindings, in a code block. Replies follow the user's language. Not for
  characters, props, video prompts, or lens and grain looks.
  中文触发词: 场景不够真, 不真实, 太假, 太完美, 太干净, 太新, 太整齐, 太亮, 没有暗部, 黑不够黑, 发灰, HDR感, 像渲染,
  像效果图, 像样板间, 没有生活感, 真实感, 生活感, 烟火气, 写实, 实拍感, 使用痕迹, 瑕疵感, 实拍参考, 找实拍图, 真实照片参考,
  小红书实拍, 实拍融合, 融合实拍, 极限真实, jy-scene-realism.
metadata:
  version: "1.1.0"
---

# JY Scene Realism

An AI scene plate reads as fake because it is even: every object new and squared up, every lamp lit at the same colour, the far corner as bright as the lamp, the air empty. This skill writes the unevenness of a real, used place into a scene prompt, in five layers: **tone, light sources, traces, fixtures, air**. It has two routes, and the customer picks one before any work: **Route 1** writes the five layers into the prompt in words; **Route 2** finds real photographs of the same kind of place and fuses one into the plate (ROUTE 2: REAL PHOTOS).

It supplies those five layers, written or taken from a photograph, and nothing else. The scene itself (workflow and stops, camera, objects, palette, optics, naming, length cap, settings) belongs to the host: the scene line of `jy-assets-prompt`, or whatever scene prompt the user brings, in its own format. Before working on a `jy-assets-prompt` prompt or a new scene, read that skill in full; its templates are quoted here only where this skill rewrites them.

**Output: the full scene prompt, standalone, in one `text` code block with the asset name above it,** in the host prompt's language (English for `jy-assets-prompt`). Never a diff or a list of additions. Under it, in the user's language, the host's settings note (in a Fix or a re-fit also its changed / kept list) plus this skill's lines: the wear class; one line per layer quoting what was written; what was cut or left out to fit; the character count; two or three marks to look for in the generated image. Route 2 delivers in two turns: the photo report, then the fusion prompt with its own note (ROUTE 2, Delivery). Realism is judged on the image, never promised from the prompt. Talk to the user in their language; reason in English.

---

## CORE PRINCIPLE: ONE PLACE, ONE CAUSE

The image model knows two rooms, and both are even. Left alone it draws the untouched one. Given a room-wide word (`worn`, `cluttered`, `moody`, `hazy`) it lays that word over every surface, and the plate turns into a derelict set or a fog bank. A real place is uneven because each cause acts in one place: hands on the handle, feet between the door and the desk, water under the leak, sun on the side by the window, light near its lamp. So every piece of realism is written as **one mark at the one named place where its cause acts**; the place tells the model the mark's shape and where it stops.

- ❌ "a worn, lived-in room" → ✅ "floorboards worn pale in a path from the door to the desk"
- ❌ "everyday clutter" → ✅ "two cardboard boxes on top of the wardrobe"
- ❌ "moody low light, deep contrast" → ✅ "one exposure, set for the desktop: beyond two metres from the lamp the bed and the ceiling sink into deep shadow"
- ❌ "volumetric light, atmospheric haze" → ✅ "dust motes drift only inside the shaft of window light"
- ❌ "no HDR" → ✅ "the window glass burns out to soft white while the room stays dim"

Four rules follow everywhere:
- **Count and place, never a room-wide word.** `one`, `the second of three`, `only inside`, `from the door to the desk`. Words that cannot be given a place stay out of the whole prompt: for wear, `worn`, `aged`, `distressed`, `grungy`, `dirty`, `dusty`, `lived-in`, `cluttered`, `weathered` on their own; for exposure and mood, `HDR`, `evenly lit`, `well-lit`, `bright and airy`, `balanced exposure`, `detailed shadows`, `lifted blacks`, `soft low contrast`, `moody`, `dramatic lighting`; for air, `volumetric`, `god rays`, `atmospheric`, `hazy`, `misty`, `foggy`, `smoky`.
- **A trace sits on something the prompt already places.** A mark goes inside that object's own phrase; a thing left behind lies on that object or against its wall. Nothing new stands on the host's clear area.
- **Durable before momentary.** The plate is the reference for every later shot in this location, so whatever is written into it shows in every shot. Wear, fade, stains, dust, misalignment and things left for weeks are durable. A steaming cup, a lit cigarette, food on the table belong to one moment: only when the script's scene has them.
- **Positive phrasing,** as in the host: a negation brings in what it names, so write the state that is there.

---

## WHEN IT RUNS

**The route question comes first.** Each time the skill starts on a plate, the first reply ends with one question, asked as the host's Asking rules say, before any prompt or photo search, with no recommended option:
- **Route 1, written (方案一 文字写实):** the five layers written into the prompt, no reference image, one delivery.
- **Route 2, real photos (方案二 实拍融合):** 3-5 real photographs from Xiaohongshu to look at, then one of them fused into the plate. Closest to a photograph; it costs one more round and a Xiaohongshu login when the search is blocked (with web search and page fetch alone it always is), and with the default fusion the plate takes the photograph's camera and layout.

Above the question stands only the host's own proposal (a Build in) or the reading of a supplied image (a Fix). Wait for the user's own answer. No card when the request names the route (只改 prompt / 找实拍图, 用小红书的图, 融合). Under the host's 直接出 or 按推荐 with no route named, Route 1 runs; with Route 2 named, the best photo and the recommended fusion are taken and said, and only a blocked search still stops to ask; a 按推荐 said of one thing (the camera) covers that thing only. The answer holds for that plate and its angles, so later reports on it are not asked again; every Route 1 note ends with one line saying Route 2 is open.

**Fix:** the user calls a generated scene image or a delivered scene prompt not real enough (不够真, 太假, 太干净, 太亮, 发灰, 像样板间 and the like). On Route 1 the asset's latest prompt is revised; on Route 2 the search starts (ROUTE 2).
- The complaint is not vague here. A prompt with no exposure sentence (`One exposure, set for ...`, or its translation) has never had a first pass and lacks all five layers: on Route 1, run the first pass with no further question, with or without the image. It answers every symptom named in that complaint, and the host's "Not right" clarifying round is skipped for this complaint on a scene plate.
- A prompt that has had its pass takes the symptom table: for each symptom the report names, the next step of its row. A complaint that names no symptom gets one diagnostic question (which layer: light and dark, traces of use, light sources, air; no recommended option) and a request for the generated image.
- With the generated image supplied, look first and report one line per layer, above the route question when it is asked: is anything truly black, and is the far end as bright as the source's own patch; are all fittings lit at one colour; is there any mark of use, or is everything parallel; are the walls bare; is the air the same near and far.
- The host's row "Looks like a render or ad photo" treats another cause (shine, sharpness, a missing tail). Check it in the same revision: an incomplete tail or a ❌ material word is repaired as that row says, except its `slightly faded print look` step, which this skill replaces (TONE).
- Only the sentences a layer touches change, and the asset keeps its number (the host's REVISIONS).

**Build in:** a new scene is asked for with realism (真实感, 生活感, 实拍感 and the like). The host runs its own line, and the first pass is written into the prompt as it is written.
- The host's stops, research and questions run unchanged. The route question rides in the Stage 1 card; when that card already holds three questions it takes the mode question's place, and Film-still becomes a stated default; with no mode question in the card it takes the place of the angles question, whose recommended master becomes the stated default. On Route 2 the search follows the Stage 1 answer, or starts in the same reply when Stage 1 has no question left. On Route 1 the wear class and the planned traces are invented details: one stated default line in the Stage 1 proposal (under 直接出 or 按推荐, in the brief proposal the host states before the prompt); a fixture or light-source item is added only if the count allows, and is then named in the note.
- The tone layer writes into Film-still's light-ratio sentence and tail, so when the host asks its mode question Film-still is the recommended option.
- A design image attached as a generation input pulls its clean render finish back into the plate: recommend the host's text-only input and say so in the note.
- Details the user names (a stain on a wall they point at) are written as asked and count toward the numbers below.

**New angles.** Traces and fixtures are part of the layout: a reverse angle keeps each at its real place, re-derived for the new camera side as the host re-derives objects. Tone and print carry over.

**Another prompt format** (a `higgsfield-locations` prompt, the user's own): keep its blocks, order and language, and import none of the host's templates. Each layer goes with the block that holds its subject; this skill's sentences are translated with every count and place kept.

---

## THE FIRST PASS

All five layers in one revision. The pieces are spent in this order, and the host's cap decides where the list stops:

| | Piece | At most |
|---|---|---|
| 1 | Tone: black clause, exposure sentence, print | exposure sentence 150 characters plus its clip clause; black clause 110 |
| 2 | Two traces, from two causes | 60 each |
| 3 | Air, where the place makes it | 100 |
| 4 | A third trace, from a third cause | 60 |
| 5 | One fixture | 90 |
| 6 | One light-source item | 80 |

Limits count the added words only and apply to the first pass. Pieces 1 and 2 are always written. Pieces 3-6 follow in order: a piece the scene has no use for (clear air, no visible practical) is skipped, and the first piece that does not fit ends the list.

Where the pieces go. This is the minimal template; everything else is the host's:

```text
[inside the host's object sentences, each piece in its own depth band:]
  [object], [mark at its place] / [thing left] on [object] / [object] [turned / pulled] [by a number]
  [fixture] with its [cable / pipe] running [to / down ...]
  [light-source item on its fitting or surface]
[inside the host's light-ratio sentence, replacing its shadow bracket:]
  true black only [under the ... and in the ...], the larger shadow areas dark but readable
[a new sentence between the light-ratio sentence and the focus sentence:]
  One exposure, set for [the lit surface]: [beyond two metres from the lamps / on the camera side of the sofa] the [two or three named zones] [sink into deep shadow / lie in dim shade][, and the [window glass] burns out to soft white].
[inside the host's tail:]
  [stock] with a dense, true-black print look
  realistic environment physics, [air] only inside the [named light]
```

- **Three host templates are rewritten in place, and only these:** the shadow bracket, the print word, the content of the physics bracket. The host's rule that its light, focus, optics and tail sentences are never cut still holds. A prompt without a light-ratio sentence or tail (Standard) takes the black clause and the air at the end of its light sentence, then the exposure sentence, and no print.
- **Count with a tool.** The host's cap holds (Film-still and anamorphic 2,200 characters; Standard 180 words). Count the finished prompt wherever a tool exists (`wc -m`, a one-line script): estimates by eye run 300-550 characters short. Without a tool, say the count is an estimate.
- **Making room: words before things.** First adjectives and positions of minor objects, then duplicate furniture (a second chair, a stool). That is all pieces 3-6 may cost; a piece that would need more does not fit. Tone, the two traces and a symptom step may also cost the small things that show who lives or works here, smallest first (a mug before a kettle, a kettle before a jacket on a hook) and two at most in one revision: they are what a showroom lacks. If more would be needed, word the piece shorter, or name the trade and let the user choose. List every cut. Never cut what the host protects (the clear area, a script fact, a named light source), an object the focus or exposure sentence names, or a thing the palette line puts a hue on. On a plate this skill works on, this order replaces the host's.
- **The room left for objects,** traces included, measures about 550-600 characters in Film-still after tone and about 300 with anamorphic on. On a Build in there is nothing to cut: plan pieces 1-4, write the host's objects to that budget, and add 5 and 6 only if the count allows.
- **Never add what the prompt already holds** (bars on a barred window, a second calendar). Upper limits on what this skill adds to one plate: 5 traces, 2 fixtures, 2 light-source items.
- **After the first pass,** changes come from the SYMPTOM table, or from a re-fit when the host's mode changes (anamorphic on or off). In a re-fit, after the host's own changes, pieces go from 6 back toward 3 until the cap holds. If it still does not: tone shrinks inside its ranges (two zones, one recess); then objects go by the cut order; then adjectives and positions of any object; then the clip clause. A zone or recess that loses its object is renamed. A trace left in a band that goes soft moves into the in-focus band. When room opens, pieces return in order. List every change.

---

## TONE

The model exposes like an HDR photograph: it fills every shadow, holds detail in the window and in the room together, and lights the far corner like the lamp. A film frame has one exposure, light that dies with distance, and a black that is really black. Three pieces.

**1. Exposure sentence** (template above). It names what is exposed for, where the light stops, and what falls dark:

| Light | Lit | Large and still readable: `deep shadow` at night, `dim shade` by day | Clip clause |
|---|---|---|---|
| Night interior, lamps | each lamp's patch, about 2 m around: the surface under it, the wall behind it | what lies farthest from every lamp: ceiling, far corners, the far wall | none |
| Day interior, window | the window zone and the sun patch if sun enters | the back of the room, the ceiling, the entrance corner | the window glass, or the view through it |
| Night street | a pool under each lamp; the pavement before a lit shopfront | road between pools, upper storeys, side lanes | a lit shop interior |
| Day exterior, sun | sunlit ground and walls | the shaded side of the street, under awnings and trees | none |
| Overcast exterior | everything: the one light that is even, so no exposure sentence | under awnings and arcades | none |

- **Zones are two or three things in frame that the prompt places, or the ceiling, a wall or a corner,** chosen farthest from every source (`the bed, the right wall and the far corner`), never `the rest of the room`. `[the lit surface]` is one surface: the one the strongest key lights. Light from a lamp falls to a quarter each time the distance doubles; window light dies more slowly but still dies.
- **Two zones and one recess by default;** three zones and two recesses when the complaint that starts the first pass names 太亮 or 发灰.
- **Deep shadow is dark with detail:** the key elements the host's focus sentence calls readable stay readable.
- **The clip clause** is written only with an opening brighter than the room in frame: a daylit window, a doorway to a lit space. Sky or an unscripted view `burns out to soft white`; a view the script names stays and washes out: `the river beyond the glass washes out pale`.
- **The first pass leaves the key-to-fill ratio where the host set it;** only the symptom table raises it.

**2. Black clause.** It replaces the host's shadow bracket (`shadows open but not crushed` / `deep shadow pockets in the corners with shadows not crushed`):

`true black only [under the dining table and under the shoe cabinet], the larger shadow areas dark but readable`

One or two small recesses that no source reaches: under low furniture, inside an open cupboard, a doorway to an unlit room, under a parked vehicle. Never a wall, a ceiling or a band of the frame: true black anchors the contrast as in a graded film frame, but video generation can draw nothing from a black area.

**3. Print.** `dense, true-black` replaces `slightly faded` / `refined`: `[stock] with a dense, true-black print look`. A faded print lifts black to grey, the opposite of this layer. The realism request decides the print even when the project confirmed another one or the same message carries the project's settings over. The host keeps one print per project: this is the project's print for new plates, and when earlier plates carry another print, say that this plate changed and offer to carry it to them.

---

## LIGHT SOURCES

The model switches every fitting on at one colour and one brightness. The item uses the fittings and openings the prompt already places and is written on the fitting or on the surface its light lands on:

| Item | Needs | ✅ |
|---|---|---|
| One source of another colour | a second space or source in frame: corridor, kitchen, street, screen | `a bar of greenish-white light from the corridor tube lies across the threshold` |
| One fitting unlit or weaker | three or more fittings of a kind; or lamps as the key, and then the room's own ceiling fitting may be added, unlit | `the second of the three ceiling tubes is dark` · `under an unlit ceiling fitting` |
| Pools and gaps | a row of lamps: street, corridor, car park | `each wall lamp makes its own pool on the floor, unlit floor between pools` |
| Cast shadow shape | direct sun or one hard lamp | `the window frame's shadow lies across the floor and climbs the cabinet's side` |
| Filtered light | glass, a curtain, a door gap | `light through the thin curtain arrives pale and colourless` · `a wedge of light from the door gap crosses the floor` |
| The fitting itself | a visible practical | `the tube blackened at both ends` · `a yellowed paper shade, tilted a few degrees` |

- **Take the first row the scene's sources allow;** the last row fits wherever a practical is visible, and counts as this layer's item, not as a trace. With no practical, write no item and say so.
- **Colour anchors:** tungsten 2700-3000 K, amber; fluorescent tube 4000 K, greenish white; daylight 5500-6500 K, blue-white beside tungsten; sodium street lamp 2000 K, orange.
- **The host's 60/30/10 palette holds:** the other-colour source is a small patch (a bar, a wedge, a glow in a doorway), never a second wash. If the light sentence already sets a cool source against a warm one, the colours are mixed already: pick another row.
- **Never switch off or weaken a source the host names as key or fill,** and with anamorphic never a bokeh host or the streak's lamp.
- **Fill has an origin:** every `ambient` or `fill` in the light sentence is tied to a named window, sky or lit surface.

---

## TRACES

A trace is a mark on a surface or a thing left behind. Each has one of seven causes, and each cause acts in its own kind of place.

| Cause | Where it acts | ✅ |
|---|---|---|
| **Use:** hands and feet | what is touched or walked goes dark, polished, pale or bare | `the paint around the switch plate darkened by fingers` · `floorboards worn pale in a path from the door to the desk` |
| **Dust and time** | what no hand reaches collects | `a film of dust on the top of the wardrobe` · `a cobweb in the ceiling corner above the pipe` |
| **Gravity** | soft things sag, loaded things bow, hung things tilt | `the seat cushion nearest the lamp dented` · `the middle picture frame a few degrees off level` |
| **Water** | it runs down, leaves an edge, gathers low | `a tide-marked water stain on the ceiling above the window` · `a rust streak down the wall below the window bar` |
| **Sun and heat** | the side facing the window fades; above a heat source the wall yellows | `the sofa arm nearest the window faded paler by the sun` · `a darker rectangle on the wallpaper where a frame once hung` |
| **Placing and repair** | nothing set down by hand is square; a repair never matches | `one chair pulled out and turned 30 degrees from the table` · `one floor tile replaced in a paler grey` |
| **Habit** | things are left where they are used: by the door, over a chair back, on top of tall furniture, under the bed, beside a socket | `a jacket over the chair back` · `two cardboard boxes on top of the wardrobe` · `a phone charger trailing from the socket to the sofa arm` |

**The wear class** decides which causes a place may use. The script sets it (owner, income, age of the building, years lived in); name it in the note. The class follows the place, not the complaint: a showroom complaint about a new upscale home is answered inside Kept new.

| Class | Places | Causes |
|---|---|---|
| **Kept new** (保持新净) | upscale home, hotel, new office, clinic, boutique | placing; habit; gravity on soft things (a dented cushion); light use (fingerprints at hand height) |
| **Used** (日常使用) | family flat, school, restaurant, working office, most streets | the above, plus use wear, dust above reach, sun fade, one repair |
| **Tired** (老旧) | old dormitory, cheap rental, warehouse, back alley, disused site | all seven, water and mismatched repairs included |

- **Short:** the mark and its place, or the thing and what it lies on. Name the cause in a few words only when the place alone does not tell it (`a path from the door to the desk` needs no feet).
- **Largest carrier first.** A mark on the floor, a wall or the sofa is drawn; a mark on a cup is lost at plate scale.
- **One trace per object,** over at least two depth bands; with anamorphic on, all in the band that stays in focus instead.
- **Misalignment is a number:** `turned 30 degrees`, `a few degrees off level`, `pulled 20 cm out from the wall`. It counts as a placing trace.
- **The clear area** may carry a mark of its own surface (a worn path, a dulled patch) and no object.
- **A lettering carrier** (a calendar, notes on a fridge door, layered posters) is a habit trace: at most one added, with the host's `lettering too blurred to read`.

---

## FIXTURES

The model leaves walls bare, and a design image leaves the same things out. A fixture sits at the room's edge the camera sees (a wall, the ceiling, the foot of a wall), written once in its depth band, **with its cable or pipe where it has one**: the run of the cable is what makes it read as installed.

| Place | Fixtures |
|---|---|
| Home | a switch plate beside the door; a wall socket with the lamp's cable running to it; a wall air conditioner with its drain hose running down beside the window; a wall fan; surface wiring clipped along the wall; in an upscale home, an intercom panel beside the door or a linear air vent in the ceiling |
| Public interior | a green exit sign above the door; a red fire extinguisher at the foot of the wall; a vent grille; a ceiling camera dome; a notice board, lettering too blurred to read |
| Street | air-conditioner units on the facade with a drip stain below each; window security bars; a downpipe; a meter box; cables crossing overhead between the buildings; a drain grate at the kerb |

- **Region and era:** choose the fixture that puts the scene in its country and decade, and only what the script's place has. For a present-day mainland Chinese home or lane: window security bars, a laundry pole across the balcony, an electric scooter charging from a cable dropped from a window, a meter box in the stairwell.
- **A new surface material is layout, not a fixture or a trace:** a painted dado or a terrazzo floor is proposed in Stage 1 on a Build in and never added in a Fix.
- **Real colour:** a fixture keeps its real colour off-palette (a red extinguisher, a green exit sign, an orange extension lead). It is the one hue allowed outside the host's palette line: one small object, written once, the palette line untouched.
- **Out of true** counts as a fixture in an old building: `the door's top corner stands a finger's width proud of its frame`, `one ceiling panel beside the vent sags at its corner`.

---

## AIR

The model draws air either clear to the back wall or as an even fog with rays. Air is written only when the place makes it, and only where one named light crosses it.

| The place | Its air | ✅ |
|---|---|---|
| Workshop, warehouse, attic, old library | dust | `dust motes drifting only inside the shaft of window light, against the dark shelving behind it` |
| Bar, mahjong room, where the script has smoking | smoke (momentary) | `a thin flat layer of smoke at lamp height under the pendant` |
| Bathroom, kitchen with the script's cooking, a window in cold weather | humidity on a surface | `the lower half of the mirror fogged` · `condensation on the lower panes, with run lines` |
| Coast, river at dawn | haze | `faint sea haze paling the far end of the quay` |
| A space deeper than about 20 m: hall, street, warehouse | aerial depth | `the far end of the street paler and greyer than the near kerb` |
| Any other place: a flat, an office, a hospital, a mall, an upscale home | clear | nothing: the physics clause ends at `realistic environment physics` |

- **A visible beam needs three things together:** particles the place makes, a hard source (direct sun through an opening, a bare lamp; never an overcast window or a shaded lamp), and a darker surface behind it. One missing, no beam.
- **Air on a surface or in the far band** (a fogged mirror, aerial depth) is written with that object, not in the tail.
- **Wet surfaces** only when the story has them (the host's rule), and then water sits low: `puddles only in the wheel ruts and along the kerb`.

---

## ROUTE 2: REAL PHOTOS

The model copies the finish of any image it is given: a render gives back a render (the reason the host keeps a design image out of Film-still generation), and a photograph gives back a photograph. So the most real plate starts from a real photograph of the same kind of place. This route finds 3-5 on Xiaohongshu, shows them, and fuses the one the customer picks. The five layers become the test a photograph must pass and the list of what the fusion keeps. A photograph found or sent for this route is not the host's design image: it gives the finish, and as a base the layout too.

**Search: a real search, on Xiaohongshu.**
- **Only notes found and opened in this session.** Nothing from memory, no link that was not opened, no other site in its place; a search engine's thumbnail or cached copy is another site. A web search limited to xiaohongshu.com may give links, but a note counts only once its photographs were looked at.
- **Blocked** means the site's own search shows no notes, or two notes in a row do not open (a login wall, an empty result page, a "note unavailable" page). Then stop and ask the user to authorize a login, every time, in one card with no recommendation: authorize a login / send 3-5 saved photos / Route 1. In the login option say what would hold the login here (an installed browser the agent can open with its own profile, a connected browser or Xiaohongshu tool), or that nothing can yet and what the user would have to connect. The login is the user's own QR scan; no password or cookie is typed into the chat.
- **Photos the user sends beat the search.** Their own location photos pass Real on their word. A photo saved from someone's note arrives without the note: Real then rests on the title, author and date the user gives, reported as unverified. Someone else's watermark on a sent photo is reported once.
- **Search with the words posters use for unstyled places,** in Chinese, built from the script's place, region and wear class: Tired `改造前`, `老破小`, `出租屋实拍`; Used `入住三年`, `真实的家`, `探店 原相机`; Kept new `入住实拍`, `业主实拍`; streets `扫街`, `街拍 胶片`. Never `效果图`, `样板间`, `设计案例`: they return renders and staged rooms.
- **Open notes one at a time, as a reader does,** and look at the photographs themselves. Save the ones that pass, at the size the note serves, into one folder and give the paths: the user attaches files in the generator, and a link attaches nothing.

**Four tests per photograph,** the evidence stated for each:

| Test | Passes | Out |
|---|---|---|
| **Real** | the note is dated before 2022, the year photoreal generators became public; or its photos show the same place from two or more positions with the fixed things agreeing (the window, the stain, the socket); and nothing from the Out column | the platform's AI notice or the author's AI declaration (wording varies: `内容可能使用AI技术生成`, `笔记含AI生成内容`); AI, 效果图, 渲染, 3D or 建模 in the text or tags; a designer's portfolio account |
| **One exposure** | brightness falls with distance from the source, in frame or out of it: what the source lights head-on is clearly brighter than what lies far from it; something small is truly black; a window or lamp in frame is the brightest thing. In doubt, fail: the regrade then sets the exposure | an agent's wide-angle listing photo with every corner bright; a heavy filter; a beauty glow |
| **Same kind of place** | the script's place type, region and era; the same key light (lamps, or daylight; mixed light goes by the stronger); the wear class, or one step from it and reported | a styled shoot for a Used or Tired place |
| **Works as a plate** | a wide view of two or three sides of the space, sharp front to back, with open floor at least a door's width, and still so when cropped to the plate's ratio; 1,000 px or more on the long side | a detail or close-up; a view past a blurred foreground; a person over more than about a fifth of the frame; solid black over more than about a tenth |

Real is read from the note: the look of a picture can fail it and never pass it. It is evidence, not proof; say so. A photo that fails One exposure can still be the base when it is the best plate there is: say so, and the fusion regrades it. A photo that fails Works as a plate is listed for finish only, and only when a crop free of people and lettering still shows a lit surface, a dark one and a worn one. A photo that fails Real or Same kind of place gets one line, with the test it failed.

**The report: 3-5 photographs, best first** (the plate test, then the place, then the exposure), in the user's language. Per usable photo: note title, author, date, link and saved path (for a photo the user sent, its file path alone); the evidence for each test; one line per layer it shows, each mark at its place; what differs from the script; people, lettering or a watermark in frame; its ratio. Show the pictures where the interface can. Fewer than three usable: give the true count, offer other search words or more photos, and still offer the card for what is usable; never pad the list. For a poster's photograph say once that using it in the production, and removing its watermark, is the user's decision. Then one card: which photo (the recommended first) and which fusion.

**Fusion: three ways,** recommended by what must be kept:

| Fusion | Recommended when | Images |
|---|---|---|
| **Photo as base** (default) | a photo works as a plate and the layout is free: no design image, no plate that must stay, no spatial fact of the script the photo contradicts (what is at the far end, which side the window is on) | Image 1 = the photo, edited |
| **Words for layout, photo for finish** | a design image exists, the photo contradicts a spatial fact, or no photo works as a plate | the Route 1 prompt, with Image 1 = a crop of the photo |
| **Plate as base, photo for finish** | shots already use this plate, so it must stay | Image 1 = the plate, edited; Image 2 = the photo. The weakest: the plate keeps its render finish |

**Photo as base** is an edit prompt in the host's CHANGE / PRESERVE form, with a REGRADE line of its own:

```text
Edit Image 1, a real photograph of [place], into the empty scene plate of [scene].
CHANGE: [each person removed with what they hold, the surface behind shown]; [the watermark removed; lettering on the ... too blurred to read]; [script fact: an object added or swapped at its place]; [the floor between the ... and the ... cleared, what lay on it moved under the ...][; the frame widened sideways, the same walls and floor continuing left and right].
[REGRADE, colour and density only, every surface keeping its marks: [one exposure, set for [the lit surface]: [zones] [sink into deep shadow / lie in dim shade], true black only [recesses], the larger shadow areas dark but readable;] a dense, true-black print look with fine 35mm grain; [palette line].]
PRESERVE: the camera view, the architecture and every surface as photographed: [three to five of the photo's own marks, each at its place]; the light sources[ and where their light stops].
Limit redrawing to the regions CHANGE names, with only the physically necessary local shadows and reflections.
```

- **Redraw little.** A region the edit redraws comes back as clean as the model's own rooms. CHANGE holds people and what the shoot left in frame (a tripod, a bag), the watermark, lettering, script facts, the clear area and a widening, nothing else; an occupant's thing on the clear area is moved, not deleted. A script fact is an object or a spatial fact the script names. How the household lives (tidy, poor, new) is the wear class: it is judged in the place test and never redrawn.
- **Name what must survive.** An edit tidies what the prompt does not name, so PRESERVE lists three to five of the photo's real marks, largest first, one place each, read from the picture and never invented.
- **REGRADE is a line of its own,** so that a surface it names is not a region to redraw. Its exposure and black pieces are TONE's (the clip clause too, where TONE calls for one), written when the photo failed One exposure; PRESERVE then ends at `the light sources`. With the source behind the camera, the exposure is set for the surface it lights head-on. Its print and palette are written when the project has a confirmed film reference: the palette line's hues and shares, each hung on a surface the photo has, the photo's other colours left as they are. With neither, no REGRADE line: the photo keeps its own light and colour; say so in the note.
- **Never add or swap a light source:** its light would redraw every surface it reaches. The photo's lamp stands for the script's lamp of the same kind; a script source outside the frame stays outside and is named in the note. When the script fixes a source in view (the river window, the lamp she switches on) and the photo lacks it, this is the wrong base.
- **The photo decides camera and layout.** A camera side settled in Stage 1 gives way to it; say so in the photo card. A script object the photo lacks goes in CHANGE; when CHANGE would redraw more than about a third of the frame, this is the wrong base: take the next photo, or *Words for layout*.
- **Ratio.** The plate's ratio is cut out of the photo, nothing drawn: make the cropped file when a tool is at hand (else the generator's ratio setting), cutting where no script fact and the least open floor is lost. Widen in the same edit only when the crop would lose a script fact and the widened sides stay under a third of the frame; the note names them as drawn, not photographed.
- **Revise on the photo.** A corrected edit runs on the photo again, never on the result: each pass over a result cleans it further.
- **Number and angles.** A new layout of an existing asset is the host's number question, asked in the photo card (overwrite recommended while no shot uses the plate). A reverse angle is its own *Photo as base*, on another photo of the same room (the same note or set) that works as a plate; without one it is the host's new-angle prompt, written from the generated plate and the photos, with a crop of the base photo attached for finish.

**Words for layout, photo for finish** is the Route 1 prompt (THE FIRST PASS) with one sentence in front:

`Image 1 is a real photograph: take from it only exposure, black level and surface wear. The text below sets the layout, every object and the palette.`

- **One photo, two at most, each given its own job in that sentence:** the model blends everything it sees in every attached image. Attach a crop, never the whole photo: the part that shows a lit surface, a dark one and a worn one, with no person, lettering or watermark. Make it with a tool when the file is at hand, else ask the user to.
- **Never attach the too-clean plate or a design image beside it:** the render finish comes back.
- **The sentence counts with tone.** Its 150 characters (the space after it included) are reserved when the first pass is planned, or paid for by THE FIRST PASS's cut order (words before things) when the prompt already had its pass.

**Plate as base, photo for finish** is the same edit form on the plate. It opens `Edit Image 1, the scene plate. Image 2 is a real photograph, a finish reference only: its exposure, black level and surface wear; its layout, objects, people and lettering stay out.` CHANGE: two or three surfaces, each with the mark it takes from Image 2. REGRADE with TONE's pieces. PRESERVE: the plate's architecture, object positions, camera view and palette.

**Delivery.** An edit (*Photo as base*, *Plate as base*): the prompt in one `text` code block, asset name above, within the host's cap. Under it, only: the bindings (`Image 1 = Photo_02.jpg, [note link]`); the host's settings note (its edit model in place of the project's text-only setting, said once); what REGRADE holds and why; what the edit draws that the photo does not show; what was moved or left out; the character count; two or three of the photo's marks to look for in the result; in a revision the host's changed / kept list. *Words for layout*: the Route 1 delivery and its note without the Route 2 line, plus the binding and a model whose reference-image input is verified, its strength starting at the middle as a target setting.

---

## SYMPTOM → CHANGE FIRST

After the first pass or the first fusion. For each symptom the report names, take the next step of its row: the first one the prompt does not show yet. One step per row per report; the rest stays word for word. A step on an attachment or a setting counts as taken once a reply has asked for it. On a Route 2 plate the Route 2 rows come first; the rows above them apply only to *Words for layout*, whose text they edit. A step that adds characters is paid for by the cut order of THE FIRST PASS, and the cut is listed. When a row has no step left (its limit is reached, nothing was cut), say so, ask for the generated image, and offer Route 2 (on a Route 1 plate) or to write what the user names.

| Symptom | Steps, in order |
|---|---|
| Still bright everywhere, flat (太亮, 没有暗部) | one more named zone in the exposure sentence, four at most; then the host's ratio one step up (3:1 → 4:1 → 6:1), which the report itself calls for; then offer the user one key instead of two |
| HDR look: window and room both hold detail, glowing edges (HDR 感) | the clip clause on the brightest opening; then any exposure word of the principle's list out |
| Blacks grey or milky (发灰, 黑不够黑) | a second recess in the black clause; then any `faded` or `soft` contrast word out; then the host's ratio one step up |
| Too dark, space unreadable (太黑, 死黑) | one zone fewer in the exposure sentence; then the black clause down to one recess; then the host's row "Crushed blacks, murky" |
| Derelict, dirty, over-aged (太脏, 太破) | a room-wide wear word out; then one trace fewer; then the wear class one step cleaner |
| Still showroom-clean (太干净, 像样板间) | one more thing left behind (Habit), on the largest object that carries no piece yet; then one more trace from an unused cause; then an occupant's object that was cut, restored |
| A trace is not drawn | move it into its object's own phrase; then onto a larger carrier; then name its cause |
| Too tidy, everything parallel (太整齐) | one misalignment as a number on the object nearest the clear area; then one row of repeated objects varied |
| Floor crowded, nowhere to stand | whatever stands on the clear area moved onto an object or against a wall; then the host's clear area restated |
| Lights all alike (光太均匀) | a light-source item; then a second from another row |
| Walls bare, like a 3D set (墙太空) | a fixture with its cable or pipe; then a wall piece that was cut, restored; then a second fixture |
| Fog or rays over the whole frame (雾太大) | room-wide air words out; then `only inside the [named light]`; then the air removed |
| Far end reads like a flat backdrop | the aerial-depth clause on the far band |
| Gibberish lettering shows | `lettering too blurred to read` on the carrier; then the carrier removed |
| Route 2, photo as base: the photo's wear came back clean | the lost mark (the largest on the surface the report names) into PRESERVE, in place of one that survived; then REGRADE taken out and run afterwards as an edit of its own; then the next photo as base |
| Route 2, photo as base: a person, lettering or a watermark remains | each named in CHANGE with the surface revealed; then cropped out of the photo before it is attached |
| Route 2, photo for finish: the photo's people, objects, lettering, watermark or layout show in the plate | the crop attached, not the whole photo; then a crop of wall and floor alone; then reference strength one step down; then one photo instead of two |
| Route 2, photo for finish: the finish did not carry | reference strength one step up; then *Photo as base*, with a photo that works as a plate |
| Route 2, an edit: bright and flat, like a phone snapshot | REGRADE's exposure and black pieces; then one more named zone in it, four at most; then a second recess |
| Route 2, photo as base: a widened side cleaner than the centre | a mark of the centre continued into the side by name (the dado, the cable run); then the crop in place of the widening |

---

## CHECKLIST

- **Output:** full standalone prompt in a code block, name above; the host's note plus wear class, each layer's sentences, cuts, character count, marks to look for; on Route 2 the photo report, then the fusion prompt with its bindings and its own note; reply in the user's language?
- **Principle:** every mark at one named place; no room-wide wear, exposure, mood or air word; every trace on something the prompt places, nothing new on the clear area; nothing momentary without the script; no new negation?
- **Route:** asked first on a new plate, no option recommended, the user's own answer waited for; no card only when the request names the route or the user skips questions; a full Stage 1 card gave up its mode question, else its angles question; a Route 1 note ends with the Route 2 line?
- **Entry:** Fix on Route 1 ran the first pass with no further question, or the symptom table; the host's render row checked without its print step; number kept, or asked when a photo brings a new layout. Build in ran the host's stops and stated the realism details as a default?
- **First pass:** tone and two traces written; pieces 3-6 in order, ended by the first that does not fit; each piece where the template puts it and within its limit; words cut before things, every cut listed, nothing protected cut; nothing added that the prompt already held; counted with a tool, within the host's cap; a mode change re-fitted in order?
- **Tone:** exposure sentence between light and focus, with named zones; clip clause only with a brighter opening in frame, a scripted view washed out; black clause on one or two small recesses; `dense, true-black` print; ratio untouched in the first pass?
- **Light sources:** an item the scene's sources allow, on fittings the prompt has; another colour only as a small patch; no key, fill, bokeh host or streak lamp weakened; every fill tied to an origin?
- **Traces:** from different causes the wear class allows; largest carriers; one per object; misalignment as a number; clear area free of objects; an added lettering carrier blurred?
- **Fixtures:** at the room's edge, with cable or pipe, true to region and era; no new surface material in a Fix; one small off-palette colour at most?
- **Air:** only what the place makes, only inside a named light; a beam only with particles, a hard source and a dark ground; nothing for a clear place?
- **Real photos:** found on Xiaohongshu in this session and opened, or sent by the user; a blocked search answered by asking the user for a login, never by another site or memory; each photo with its four tests and their evidence; 3-5, or the true count; the decision line said once for a poster's photo; the user chose photo and fusion?
- **Fusion:** recommended by what must be kept and by the plate test; photo as base redraws only people, watermark, lettering, script facts, the clear area and a widening; REGRADE on its own line, only the pieces called for, PRESERVE's light clause shortened beside an exposure piece; no light source added or swapped; PRESERVE names 3-5 of the photo's own marks; cropped to the ratio before widened; a finish photo as a crop with one job, never beside the clean plate, its sentence counted with tone; bindings, drawn parts, count and marks to look for in the note; a revision run on the photo?
- **Symptom:** for each named symptom, the next step of its row and no more; added characters paid by the cut order and listed; a row with no step left said so?
