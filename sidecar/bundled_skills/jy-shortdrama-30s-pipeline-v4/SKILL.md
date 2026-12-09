---
name: jy-shortdrama-30s-pipeline-v4
description: >-
  精鹰短剧逐段制作 V4.2. Use when the user names V4 or jy-shortdrama-30s-pipeline-v4, or asks for the
  Higgsfield per-shot execution style for a short drama. A: one shot master for the current segment →
  B: one standalone Chinese per-shot Seedance prompt (nine labels including a dedicated Performance Controls
  layer — anti-melodrama "not A, but B" calibration, physiological-vocal chains, gaze and gesture arcs,
  fine observable facial micro-actions with progression caps, FACS AU intensity anchors, and cue-triggered
  interruption/overlap rules; every shot holds its camera, frame, background, timed acting and exact lines
  with word-level delivery and micro-reactions, with action-triggered cuts bound to sound switches) →
  C: actual results and same-scene continuation. No music and no subtitles by default. Default 30 s, 9:16;
  user settings win. Keeps director choice questions, the project ledger and a bundled structure checker;
  self-contained. Replies follow the user's language. 中文触发词：V4, 逐镜执行, 逐镜整合提示词, 镜内执行, 短剧逐段, 表演控制, 微表情, AU编码, 抢话重叠, jy-shortdrama-30s-pipeline-v4.
metadata:
  version: "4.2.0"
  method: "Higgsfield Timed Prompts, in-shot execution + performance controls, built in"
  operation: "standalone"
---

# JY 短剧逐镜执行 V4.2

Turn the current script, storyboard and assets into one segment prompt that can be submitted as is. Default 30 s, 9:16; duration, ratio, language, shot count and camera style follow the user. The real model entry, length limit, resolution and reference capacity must be verified; never present a default as a platform capability.

**Output: one standalone prompt per segment, in one `text` code block (or plain TXT), with nine top labels in fixed order.** Parameters, the upload list, unverified items and the check summary go outside the block. Default labels and prose are Chinese; English labels on request. Exact dialogue, names and locked voices are never translated with the instructions. Work only on the current segment; never run on into the next one unless asked. No image or video generation, credit spending or publishing without the user's request and authorization.

This skill runs on its own and loads no other skill; another method is discussed only if the user asks for it.

---

## CORE PRINCIPLE: WRITE THE VISIBLE, IN ORDER, WITH CALIBRATED MICRO-ACTING

The video model renders what it can see, at the time it is told. It cannot infer an unstated motive, and without an order and restraint limits it either plays flat or dumps soap-opera melodrama all at once: the reaction before the cause, the ending from the first second, mechanical turn-taking, or the cut before the action lands. So every segment calibrates **how each person executes emotion without melodrama** (`表演控制`), and every shot holds, in one place, everything visible in it: where the camera looks → who is in frame and where → what is behind them from this angle → timed events in which each micro-reaction, breath, line interruption and physical change follows the information or contact that causes it → how it hands over to the next shot.

- ❌ "她很震惊，眼神复杂" → ✅ "她的手停在杯沿，目光从屏幕移到他脸上，准备开口又等了一拍；下眼睑收紧，嘴唇轻抿"
- ❌ "她很难过" → ✅ "不是歇斯底里：眉毛内侧微扬、下眼睑紧绷含泪、鼻翼随换气轻颤，在“对不起”前先形成口型、一次失败吸气、喉结轻动"
- ❌ "叶宁看手机后点击" → ✅ `2.1–2.8秒：最后一个字落下后才低头读屏，右手食指尚未触屏。` then, on its own line, `4秒：食指接触屏幕，接触这一刻触发下一镜。`
- ❌ "镜头经过肩膀转到新地点" → ✅ old shot `3.6–4秒：摄影机贴近她的左肩，黑色外套盖满整个画面包括四角。` and `4秒：满幅遮挡成立，在遮挡内换景。`; next shot `4–5秒：摄影机继续右移，从肩部右缘露出庭院。`

Rules that follow everywhere:
- **Performance and the key event come first**; camera, light and optional sound decoration serve them. Performance controls (`表演控制`), exact lines, identity, space, contact, prop ownership and needed sound triggers are base facts and are never cut.
- **Write each fact once, where it happens.** Calibration rules and AU anchors live in `表演控制`; an action lives in its shot's timeline; a line appears once, in the shot where it starts; the cut line and the sound section only refer to that event. Three copies give three clicks at three times. The format's handover fields (首帧, 保持 / 改变, 保持一致) restate state; they never perform an action again. The only deliberate repetition is the default no-music rule closing `声音` and repeated with no-subtitles at the close of `保持一致`.
- **Timecodes are targets, not frames.** Written, submitted, observed and accepted are four different states; never claim a later one.
- **Motive becomes observable behaviour and calibrated micro-acting:** what the person looks at, hears, is doing with the hands, when it changes, what it leaves behind — paired with an anti-melodrama register ("不是 A，而是 B"), physiological-vocal chains, fine facial micro-actions where the face reads, and FACS AU intensity anchors. Never end on a hollow emotion adjective, and never write disconnected facial choreography untied to a dramatic trigger and restraint cap.

---

## WORKFLOW

**A0, once per project.** Fill from existing material first, then ask the gaps in one batch of at most 4 questions, most consequential first (identity, exact lines, key space before preferences); every other gap takes its default, stated as an assumption (granularity 骨架, camera work by recommendation, voice suggested not locked, model entry unknown, no music and no subtitles by default). The facts to cover: script and dialogue version and how far it may be rewritten · segment goal, ratio, references, real model entry (unknown stays unknown) · asset files, real tags and roles, which images were actually seen · scene and current part, with any accepted state to continue from · necessary character and prop constants, ongoing body states, voice lock · camera style · any in-scene music source the script itself names (radio, singer, stage band) or on-screen subtitles requested · confirmation granularity. Existing scripts, director drafts and ledgers are used as they are; never stop over folder names or temporary titles.

**Asking.** A few plain sentences of understanding and recommendation, then the host's question tool: 1–4 questions, 2–3 options with real visible differences, the recommended one marked; text options only when no tool exists or the user wants text, saying why. Ask only what changes the scene (keep looking at her or at the prop on the key line; confirm first or act at once after the reveal; end waiting or with the action done); never acting levels, reaction counts or internal terms. Wait for the answer; independent work may continue. Preselection, silence and your own recommendation never confirm; "按推荐" is a choice but never fills a missing identity or line.

| Granularity | Flow |
|---|---|
| 骨架 (default, recommended) | key choices for this segment → skeleton confirmed → camera work by recommendation |
| 逐镜 | skeleton confirmed, then per-shot options on how each shot is seen, each with visible content |
| 全推荐 | brief report of the segment's approach, confirm, then the plan directly |

Keep the start gate and the plan → prompt gate. "直接出提示词 / 按推荐 / 一起出 / 后面不用问" skips repeated gates within the range said; a gap in identity, an exact line or key space is still resolved. Skill maintenance and testing never trigger these gates.

**A1, skeleton.** Start state, who changes after what information, end state; then shots sized to the time the action and lines need:

```text
镜头1｜0–4秒｜走廊：两人对话，插话落在对方手势尚未结束时。
镜头2｜4–8秒｜走廊：承接转向门口的注意，关门后声场变弱，等待回应。
```

The skeleton is a short view of the master, never a second timeline to maintain. If time is short, name which line or operation does not fit and cut decoration first; never silently drop a word, skip a contact or make someone gabble.

**A2, the shot master: one per segment.** Shot ID, absolute timecodes, location, first frame, camera, frame, background, behaviour and lines, cut and sound boundary. It doubles as the director's plan; character constants, asset map and confirmed fixes live in the ledger. An existing storyboard keeps its order, lines and explicit camera; fill in only the missing background, gaze, grip, action order and sound boundary. Filling execution detail adds no plot: no new contact, injury, secret, third person or outcome unless the user asks to strengthen the story. Clear proposal options from the delivered prompt. Plan done and no B authorization yet → ask: adjust or write the prompt.

**B.** Deliver the full prompt (PROMPT FORMAT), parameters and asset map, then run the checker (CHECKER) and the manual check. Stop at this segment.

**Next requests.** A concrete fix request authorizes re-issuing the affected prompt. "接着拍 / 下一段" with its content passes the start gate for the next segment; its plan → prompt gate still applies unless the request names the prompt ("写第2段提示词", "write the segment-2 prompt") or another authorization covers it. A revision and a continuation in one message: continue from the revised plan, marked planned, and say so. Shots the user did not mention stay unchanged; that is not "accepted".

**C.** Separate planned, observed, accepted. With a video, log deviations by shot and time; a screenshot proves only that frame's look and composition, never camera motion, speed or sound. Text-only feedback can be acted on, without claiming to have watched. The next same-scene segment starts from the accepted state (CONTINUITY).

---

## READING IMAGES

Asset originals are often 4–10 MB PNGs; a few at once trigger HTTP 413, after which the platform caps visible images at 2 and rereading never converges.

- Read thumbnails, never originals: the user's `_view/` JPEGs if present, else `mkdir -p /tmp/view && sips -s format jpeg -s formatOptions 75 -Z 1280 "<原图>" --out "/tmp/view/<名>.jpg"`. Bindings and `@` references still point at the user's originals.
- At most 3 images per read, each image once per session. Right after reading, write the anchors into the ledger: for a scene, the positions of doors, windows, pillars, tables; for a person, at most 5 identifying features and the costume. From then on use only the text.
- A tag with no local file (only `@图片1`) cannot be seen: ask for the file or a one-line description of what it shows, and mark it unverified.
- On a 413 or image-cap message, or when about to reread an image, stop reading and continue from the anchors; ask the user for one sentence if something is missing. Never describe an image that did not load.

---

## PROMPT FORMAT

Each top label on its own line, each once, in this order (the checker enforces it):

| 中文 | English | Holds |
|---|---|---|
| 片段概述 | OVERVIEW | `时长：8秒` / `DURATION: 8s`, ratio, one sentence of premise and event order with no reactions, `首帧：…` / `FIRST FRAME: …` |
| 素材职责 | REFERENCES | each real reference, what it supplies and what to ignore ("取身份服装，忽略棚拍背景"); none → say text only |
| 视觉基调 | LOOK | the agreed texture and each location's light; no list of camera specs |
| 人物与道具 | CHARACTERS & PROPS | brief tendencies, speech traits (timbre, breath/choke/stutter texture), ongoing body states, key prop rules; no people → objects only |
| 空间关系 | GEOMETRY | per location: world positions, viewing reference, landmarks, real movement rules |
| 表演控制 | PERFORMANCE CONTROLS | per principal: anti-melodrama register ("不是 A，而是 B"), physiological-vocal chain, gaze rule & continuous limb arc, fine facial micro-actions & progression caps, FACS AU anchors (paired with natural-language cues); plus the segment's interruption/overlap rules when 2+ people speak. No people → `本段无人物表演。` / `No human performance in this segment.` |
| 镜头 | SHOTS | the only shot, micro-reaction, behaviour and verbatim dialogue timeline |
| 声音 | SOUND | voices, ambience / foley and their boundaries; no dialogue copy; closes with the fixed no-music line by default |
| 保持一致 | KEEP CONSISTENT | error-prone facts, skin realism (pores, fine lines, no beauty-smoothing), cut discipline, optional high-risk acting guardrails, the natural eye-engagement line when characters perform; closes with the fixed no-music / no-subtitle line by default |

A missing item is stated briefly (`无参考图，纯文本定义`, `本段无人物表演。`); never invent story to fill a label. Ratio and UI settings must match the real request; a sentence in the prompt never replaces the tool setting.

**Fixed default closing lines (no music, no subtitles):**
- `声音` (`SOUND`) closes with:
  - 中文：`全程无配乐、无背景音乐，只有对白、现场环境声与动作声。`
  - English: `No score and no background music for the full timeline; only dialogue, location ambience and action sounds.`
- `保持一致` (`KEEP CONSISTENT`) closes with:
  - 中文：`全程无配乐、无背景音乐；画面不出现字幕与水印。`
  - English: `No score or background music at any point; no subtitles or watermarks on screen.`
- Whenever characters perform in the segment, `保持一致` also carries once (before the closing line):
  - 中文：`所有人物的视线始终投入各自的任务，目光清醒聚焦；自然眨眼，演员不时眨眼润湿眼睛。`
  - English: `Every character's gaze stays engaged in their task, clear and focused; natural blink cadence, actors blink now and then to moisten their eyes.`
- Drop the music half or the subtitle half only when the user explicitly asks for music or on-screen subtitles (and pass `--music` / `--subtitles` to the checker). A script's 配乐 / BGM / 字幕 / 花字 / 弹幕 note is not carried over unless confirmed; diegetic text belonging to the set (signs, phone screens, scoreboards, paper) is unaffected.

**Shot grammar:**

```text
镜头1｜0–4秒｜中景｜旧地点
摄影：从哪个位置和方向看；固定或运动的起止、速度与终点；对白期间持续、转焦或收住。
画面：本镜开头可见的人、屏幕位置、朝向、哪只手持什么，以及必要的画外人物。
背景：这个角度人物身后的地标；运动时背景怎样经过、落在哪里。
0–1秒：已有任务与注意力。
1–2.5秒｜说话者：{原句} 说给谁、看哪里、气息与节奏。
2.5–4秒：接续行为与必要停顿，关键先后用条件句写清。
4秒：触发转场的动作或遮挡在此成立。
接续：4秒｜动作匹配切→镜头2｜触发：本镜4秒的事件；保持：必要人物与摄影状态；改变：新地点和获准改变的物件。
镜头2｜4–8秒｜中近景｜新地点
摄影：……
画面：实际承接的姿态、视线、持物和画外关系。
背景：新地点本角度的地标。
4–8秒：先接住切点状态，再按实际获得的信息观察或回应。
接续：8秒｜结束｜末态和余韵。
```

English: `SHOT1 | 0–4s | medium shot | room`, `CAMERA:`, `FRAME:`, `BACKGROUND:`, `1–2s | Name: {Exact line.} word-level delivery, breath and gaze`, `CUT: 4s | MATCH CUT -> SHOT2 | TRIGGER: …; KEEP: …; CHANGE: …`; sound `VOICES: …`, `0–4s | AMBIENCE: …`, `4s | SWITCH: …`, `4s | FOLEY: …`, closing with `No score and no background music for the full timeline; only dialogue, location ambience and action sounds.`

- The heading is shot ID｜range｜shot size｜location. IDs like `4_a` are stable; inserting a shot never forces renumbering. A location keeps one spelling across angles (the checker reads a changed name as a location change; an unchanged name with a changed time or sound still needs its sound boundary written).
- 摄影, 画面, 背景, 接续: one line each, once per shot. Behaviour and lines in timed lines between them; a still wait can be one valid line.
- All timecodes count from this request's zero. Shot ranges are contiguous and cover the target length; parallel behaviour inside a shot may overlap but never leaves it.
- A line crossing a cut is written once in its starting shot with `（跨镜延续至镜头2）` / `(CONTINUES TO SHOT2)`, its full range inside this request; the next shot shows off-screen continuation and the listener, without the line. Across requests the platform does not continue the same audio; that needs editing.
- The skeleton block is a format, never a deliverable placeholder: shot count, sizes, places, actions and lines come from the master.

**Cut types:**

| 中文 | English | Use |
|---|---|---|
| 硬切 | HARD CUT | ordinary change of view or time; a clear cut point, no forced matching composition |
| 动作匹配切 | MATCH CUT | the action at the cut and the shape or camera state that must carry over |
| 全遮挡隐藏切 | HIDDEN CUT | the place changes inside a full-frame occlusion |
| 前景擦拭 | FOREGROUND WIPE | a partial foreground edge reveals the new picture |
| 结束 | END | last shot of the request, with its end state; no invented cut to black |

A non-final cut points at the real next shot and its time equals the shot's end. **Event cuts** are 动作匹配切, 全遮挡隐藏切 and 前景擦拭 (硬切 and 结束 are not). An event cut needs a point-time behaviour line at the same second in the same shot, and its cut line carries 触发 / 保持 / 改变 (`TRIGGER / KEEP / CHANGE`), referring to that one event, never a second click or collision.

**Sound grammar:**

```text
声音
声线：叶宁，女，二十多岁，平稳偏低的普通话，句尾轻，情绪绷紧时带轻微气声。
0–4秒｜环境：旧地点的实际声场。
4秒｜切换：旧地点声音结束，新地点声场接入。
4秒｜拟音：对应已发生的接触声，不增加新动作。
4–8秒｜环境：新地点声场。
全程无配乐、无背景音乐，只有对白、现场环境声与动作声。
```

Timed sound lines are `环境 / 拟音 / 音乐 / 切换 / 跨切` (`AMBIENCE / FOLEY / MUSIC / SWITCH / BRIDGE`); `音乐 / MUSIC` layers are used **only** when the user explicitly requests music (`--music`). Layers use ranges and may overlap, 切换 and 跨切 use point times. Every location change and every event cut, same place included, needs a same-second 切换 (the soundscape changes) or 跨切 (it carries across: `4秒｜跨切：画面匹配切，海风声持续不断。`); an ordinary same-place hard cut lets the ambience run across without one. The 声线 line describes the voice and any breath/choke/stutter acoustic texture; whether it is locked lives in the ledger, never in the prompt. All silence is declared as a range too. Lines and their delivery exist only inside shots. By default, 声音 always closes with the fixed no-music line (`全程无配乐、无背景音乐，只有对白、现场环境声与动作声。`).

**References.** Local file name, logical ID and platform tag are different things: keep the user's names and suffixes and use the verified mapping; a real `@图片1` stays `@图片1`. An unbound reference is exactly `待绑定:CHAR_A` (half-width colon; the checker misses other forms), flagged outside the block as not yet submittable. A file existing locally is not an upload. A placement image supplies geometry only; colour in it identifies people and changes no costume.

---

## WRITING A SHOT

**First frame.** State the place, size, visible people and states already under way. A continuation opens with "开场已经……": already holding the file, already seated, the hand still on the cup rim; nothing is picked up, sat down or discovered again. An establishing shot exists only if the user wants one, inside the duration. A reference photo's original angle is not the first angle unless chosen. The first frame holds only who is actually visible; others are off screen in an evidenced direction, never a wide shot inserted to list the cast.

**Camera, frame, background.** From which side and height, toward what, what size; fixed, or the start, path, speed change and end of a move. Whether the camera keeps going, racks or settles during a line is decided per shot; there is no rule that cameras never stop. Build real positions once in 空间关系, then derive screen left and right per shot: clock positions, top view, screen side and body side are different references. A person's right hand stays the right hand in the reverse; a new angle is not a new seat. 背景 names the landmarks actually behind the people from this angle, never the whole room.

**Five questions behind every performance** (for the writer, never output as a table):
1. Where is the attention? Talking to someone and looking at them can differ; name the target and when the eyes leave, hold or return.
2. What is the body doing? A real task (reading, wiping, waiting, holding, avoiding) carries the line; no invented prop business.
3. What information changes the behaviour? Tie it to the word heard, the change seen, the contact felt; nobody plays an outcome they do not know yet.
4. How does the change show? The hand stops, the eyes check the target, the action slows, the voice drops, ready to answer and waiting a beat — backed by calibrated facial micro-actions where the face reads. Inner pressure is not outer size; face, voice and body need not all rise together.
5. What does it leave? After the line the person may still wait; after the action there is momentum, breath, an unfinished task, and the reached facial/breath state. The next shot enters from there, never from a neutral reset.

Natural blinks, a smile fading, closed eyes and tears are used as the scene needs; never blanket rules like "eyes always open" or "body moves first". Living eyes come from real attention and task, never from catch-lights or glowing eyes.

**Performance Controls (`表演控制`).** Immediately before `镜头`, write one compact calibration block for the segment's principals (in order of entrance, starting each person with their name: `叶宁：…`), followed by the segment's interruption/overlap rules; omit only what the segment does not need (no overlap rules in a solo segment, no tear cap without tears; pure object/environment segments write `本段无人物表演。`):

1. **反脸谱定位 (Anti-melodrama register — "不是 A，而是 B").** Steer the model off soap-opera defaults by naming what the person is *not* playing and what actually drives the body: `"周远不是冷漠，也不是压抑愤怒，而是怕被看穿，只能靠语速和礼貌撑住"` / `"老板前半段不是凶神恶煞，而是像哄小孩吃饭般过分温和，靠笑意施压"`. The register follows the script/storyboard: comedy and 爽点 may run big, but stay specific and physical, never generic mugging.
2. **生理-语言耦合链 (Physiological-vocal chain).** Break hesitation, choking, stuttering, suppressed crying or a failing voice into observable steps: `先形成口型 → 无声气流或失败吸气 → 喉结轻动 → 吞咽或改换句子`. A repeated word in the source (`"我、我、我"` / `"咸！咸！"`) gets a distinct physiological execution on each attempt so it never turns into mechanical or comic stuttering unless scripted for comedy.
3. **眼神轨迹与贯通肢体弧线 (Gaze rule & continuous limb arc).** State each person's recurring eye-contact/avoidance boundary (`眼神偶尔靠近对方，总在接触前后落向肩膀或桌面；不持续直视，也不始终低头`) and any limb arc that runs across shots and cuts (`右手的抬起、悬停、失力下降是一条完整动作线，跨切承接，不反复挥动`).
4. **精细五官微动作与递进边界 (Fine facial micro-actions & progression caps).** Specify how local cues behave under pressure (`眉毛内侧轻扬、下眼睑紧绷含泪、鼻翼随换气轻颤、嘴唇轻抿、闭眼半秒、下颌微移吞咽`) and lock progression milestones by timestamp (`眼周红意自开场恒定；泪水逐步积聚，至 15.2 秒才滑落一滴`). Tears, trembling and outbursts appear only when the script/storyboard supports them; never add crying to fill the block.
5. **FACS AU 强度锚点 (Always, for every acting segment).** State each principal's active Action Units, intensity ceiling and progression — **always paired with natural-language facial cues** so any model can execute them: `男方保持低强度 AU1、AU4、AU7、AU15、AU23（内眉轻抬、皱眉、眼睑收紧、抿唇），不形成明显哭脸；女方随情绪递进加强 AU1、AU4、AU7、AU15、AU17、AU25（眉眼收紧、下巴微颤、双唇微张），克制渐进不哭喊。` Use only these 16 standard codes, never invented numbers: `AU1` 内眉上扬 / `AU2` 外眉上扬 / `AU4` 皱眉聚拢 / `AU5` 上睑提拉睁大 / `AU6` 颊肌上提与眼尾真笑纹 / `AU7` 眼睑收紧 / `AU9` 皱鼻 / `AU10` 上唇提拉 / `AU12` 嘴角上提 / `AU15` 嘴角下拉 / `AU17` 下巴上推微颤 / `AU20` 嘴角水平拉扯 / `AU23` 抿唇收紧 / `AU25` 双唇微张 / `AU26` 下颌放松张口 / `AU27` 大张口.
6. **抢话与叠声规则 (Cue-driven interruption & overlap rules).** Whenever two or more people speak interactively:
   - state which lines are cut off (only where the source shows `—`, `——`, `…`, or a 打断/抢话/插话 note, or the user asks; otherwise propose in A0/assumptions) and that the interrupted speaker holds the unfinished mouth shape and breath and never auto-completes the line;
   - name the exact emotional trigger word for each interruption (`听见"金额"便判断对方在敷衍，于是在"我—"处提前切入`);
   - specify the **0.15–0.35 s** overlap window: the first voice tails off rather than hard-muting, the second enters on the trigger word rather than waiting for a clean turn, both mouths move independently to their own words, and spatial audio matches screen position.

`表演控制` never quotes a full source line (lines live once, inside `镜头`), never repeats blocking or camera, and never contradicts any shot. Every micro-reaction calibrated here must actually execute in `镜头` at its trigger — and **facial micro-actions go only into shots where the face reads** (近景 / 特写 / 大特写, front or three-quarter view); in 中景 or wider, in profile or from behind, carry the same beat through breath, a head turn, shoulders or the hand on the task.

**Order with time and condition together:**

```text
0.6–2.1秒｜叶宁：{我找到地方了。} 说给画外同伴，整句仍看同伴，“找到”略压低，句尾带短停顿。
2.1–2.8秒：最后一个字落下后才低头读屏，下眼睑微收、鼻翼随换气轻动，右手食指尚未触屏。
2.8–4秒：目光停在读到的目标上，嘴角紧绷微松，食指到达屏幕上方。
4秒：食指接触屏幕，接触这一刻触发下一镜。
```

(An illustration, not a default plot: the point is "说完才看, 读过才按, 接触即切", with observable micro-acting tied to triggers.) Important looks, takes, micro-reactions, hand-overs, presses, sitting up, reveals and reactions get a range or point; routine blinks and cloth sway do not. Budget lines at their real delivery speed first, then time for the action, reading, judgement and aftermath. Sequential tasks add up; truly parallel ones (including 0.15–0.35 s overlapping speech) share a range, and nothing the body cannot do at once counts as parallel.

**Lines, interruptions, listening.**
- Each line belongs to its speaker, in script order and count, verbatim inside `{...}`; no added interjections, stutters, laughs or new sentences for "naturalness". Preserve `—` / `——` truncations verbatim and never auto-complete a cut-off line. Intentional repeats keep the script's count (with distinct physiological grading on each attempt in the delivery).
- One line per utterance: `起–止秒｜说话者：{原句} 演法`; the word-level delivery (target, gaze, speed, volume, breath, stress, voice break, swallow, unfinished mouth-shape hold, body condition) sits right there and nowhere else.
- A listener may react on the key word, or wait for the end when the meaning needs it; neither is a blanket rule.
- An interruption lands on the other's ongoing action or exact trigger word, typically overlapping the interrupted line by **0.15–0.35 s** (e.g., `1.0–2.6秒｜周远：{金额是对的，我——} …` followed by `2.4–4.0秒｜林岚：{我问的是你核对过没有。} …`): name the cut-off point outside `{}` in delivery, note that the interrupted speaker holds the unfinished mouth shape and breath, and bind a rack focus to the interrupting entry if needed. Across a cut, an interrupting voice may enter up to 0.35 s before the cut with `(跨镜延续至镜头N)`. Never drop words that must be said to make the interruption.
- Speaking while eating, running or crying fits that body. Voice identity is separate from the delivery. No dialogue is not a ban on breathing or drinking.

**Actions and props.** Start from current ownership, then write the operation most likely to be misread:

> whose hand or body part → aimed at what → when it touches → how the object or both people change → who lets go when → whose it is and where it ends.

A hand-over: the receiver holds the weight before the giver releases. Push or pull: contact before movement. Landing and stopping have support and inertia. Name contact faces, orientation and counts; no mechanics essay for lifting a cup. The contact and result of an important operation stay in frame. A phone's screen faces someone and the finger works on that face. Something that vanishes at a scene change vanishes at that change point, not earlier. A new shot opens with the inherited state: no re-grabbing, no hand swap. Too complex: first remove unnecessary simultaneity and give the key operation time; then change size or split.

**Groups and long takes.** Background people have real activity, a zone and a facing; "keeps playing in frame" or "holds this area" when needed; never "all extras never move" in a walking scene. Reactions spread by who hears, sees or understands first; only a designed synchronous effect is simultaneous. A one-take is one shot ID; changes happen in its timeline, entrances and exits with time, direction and background change, without resetting the camera each beat.

**Complex scenes** (contact, fights, chases, effects). Find the one event that must not be lost (the object changes hands, the way is blocked, someone loses balance); it comes from the script, and stronger acting adds no injury, contact, prop or winner. Write how both start, which visible move changes the situation, who receives it when, where bodies and objects end; for direction changes, airborne moments, occlusions and hand-overs, add facing, support, motion trend and ownership at that phase. A stated count stays (one block never becomes a flurry); impact reads through framing, reaction and environment, not just shake or full-screen effects. Multi-person: one main event, others receive, wait, watch, dodge or hold, each with position, facing and visible parts; unreadable crowding → reframe, group or split, never delete story people. Split when the key contact needs another scale, the route leaves coverage, independent events fight for one moment, identity is lost behind occlusion, the operation does not fit, or repeated generations fail; not one shot per action. Effects: cause, onset, target, visible result, fade, the peak never hiding the key event; glowing eyes only as an explicit effect.

---

## CUTS AND SOUND

One change point has three layers: when it happens in the shot, how the picture carries over, what the sound does. Write the event once in the shot; the cut line and the sound line refer to it.

- **Hard cut:** may change size, angle, focus of information or skip non-key time. State the state at the cut and the stage the next shot is already in. Same-place reverses keep the ambience; the speaker may continue off screen, the line written once with its full range; the listener never lip-syncs it. An ellipsis never skips a contact the story needs.
- **Match cut:** choose the action that really carries it (touching the screen, a bite, a door closing, setting down) and cut on it, never after a wait. For "the action continues, the world changes": keep lens, angle, figure size, screen position, pose, grip and gaze at the cut; a moving camera keeps direction and speed and the new shot joins the move. Only the approved place, light, props or world state, and any pose the script requires, change at the cut, each listed under 改变; nothing vanishes early or comes back. The next shot first receives the contact just made; the person reacts to the new place only after noticing it; lines that belong to the new place never start in the old one. Matching a shape or rhythm may change size; name only what must carry over.
- **Hidden cut:** the camera path makes a near object cover the whole frame, edges and corners included; the place changes inside the cover, then the camera continues the same way out and reveals the new place. Write which side the cover is on, how the camera approaches, the second full cover holds, the side it exits, the new place's people and background. Derive the foreground's screen motion from camera position and direction; camera moving right does not mean the pillar moves right; exiting never re-enters from the entry side. The cover never hides a contact the audience must see. Never swap an approved hidden cut for an easier cut without consent.
- **Foreground wipe:** an opaque silhouette passes in a direction, covers part of the frame, the rest stays visible, the new place appears at the edge. Not a full cover. No dissolves, flashes, morphs or light bursts to hide an unsolved join.
- **Sound with picture:** a location change or event cut has a same-second line: `4秒｜切换：室内雨声在此结束，庭院风声从此接入。` A sound bridge (J/L cut): `0–4.6秒｜环境：旧地点雨声，末段逐渐退去。` · `3.6–8秒｜环境：新地点风声，先于画面进入。` · `4秒｜跨切：画面换地点；雨声延续至4.6秒，风声已从3.6秒进入。` Overlapping sound ranges are a design, not overlapping shots; a declaration plays nothing twice. A sound change may also come from an action in the shot (the door closes, the wind drops) without a cut. Foley belongs to existing actions; never add knocks, steps or clicks for sound. **No music and no subtitles by default:** `声音` closes with `全程无配乐、无背景音乐，只有对白、现场环境声与动作声。` and `保持一致` closes with `全程无配乐、无背景音乐；画面不出现字幕与水印。` Script/storyboard mood-music, BGM, transition-sting, laugh-track, or flower-text/subtitle notes are NOT carried over. Music (score or an established in-scene live source with its range) or on-screen subtitles enter only when the user explicitly requests them (`--music` / `--subtitles`); if the script itself has an in-scene music source (radio, singer, stage band), ask once in A0. Studio-dry voice is an optional style that never overrides distant shouting, documentary space or story echo.
- **Reaction order:** people react only to information they have. The world changing at a cut does not mean the person understands at once; they may keep looking at the screen, hear the new space, then look up. Off-screen sound may arrive first, and they may hear before they see. Write "同一镜内", "揭晓后、下一动作之前" so the model keeps the reaction in a visible shot; the camera leaves readable time for it.

---

## CONTINUITY

| Source | Supplies | Never overrides |
|---|---|---|
| Character reference | identity, costume, look state | its studio background, neutral face, the film's acting |
| Location photo | landmarks, materials, structure, agreed light | passers-by, a new camera position the user set |
| Product or prop reference | geometry, operating face, orientation, fixed features | unproven performance, unseen ports |
| Accepted frame | visible positions, poses, grips, looks at that moment | unseen layout; motion a single frame cannot prove |
| Placement image | geometry, counts, poses, facings for its location | costume colour, faces, final style |

Record what each source supplies and ignores and its version; reference only what this request needs; follow the entry's real upload order (no universal "placement image last").

**Handing over to the next segment.** If the result differs from the plan, ask which the user adopts first. The next first frame states: place and landmark relation, pose and body condition, what each hand holds and touches, attention, how far the action got, the unfinished task, continuing dialogue or ambience, and where the micro-acting stands (eye redness, fallen tears, uneven breath, the AU level reached). The next segment's `表演控制` caps continue from the reached level, never resetting to zero. Write it out, never "同上". No result yet → continue from the plan, marked unverified. Someone who left frame does not come back to fill the first frame. A new scene carries no old landmarks or placement image, but keeps ongoing injuries, costume and held props. Same scene: by default no forced establishing wides at the start or end and no forced freezes; a single frame proves only the pose, so speed and direction need video evidence or a stated design.

**Optional placement image**, only when the user chooses it or agrees it is needed. First check the frame shows the needed people, grips, facings and anchors without identity, shape or position errors; a wrong frame never becomes authority. Tracing an accepted frame keeps its angle, crop, ratio and visible body extent (no completing cropped people); designing a new layout is labelled as new design; a top shot can use a top-view plan. Thin coloured outlines, low-saturation identity colours, simplified furniture, no names or letters in the image; a text key binds colours to characters; personal places, shared dishes and props counted separately. Until the real image returns it is a planned asset. Edit-prompt skeleton (filled from the actual frame; preservation is a target, not a guarantee):

```text
Edit the supplied accepted frame as a placement reference.
Change only the rendering to thin colored figure outlines on white, with simple light-grey furniture and architectural outlines.
Preserve the source framing, camera angle, crop, each visible person's position, scale, pose and facing direction, and the exact visible number of people.
Keep each prop at the same anatomical height and relative position. Preserve the existing crop of any body cut by the frame.
Figures: [one identity-color assignment per visible figure, with pose and prop].
Anchors: [only visible geometry needed for placement].
Aspect ratio: [actual requested ratio, preserving the source crop for tracing].
```

Check positions, counts, props and crop on return, then register the real file and tag. If the clip is usable but the frame cannot make a reliable placement image, hand over in text and list what is unverified; never ask to regenerate a segment for a screenshot's sake.

**Change impact.** Check real dependencies (body, grip, pose, attention, action stage, space, sound), not an "end position" string. A changed line may change the listener's state; a changed sound may cause an early reaction. Mark only truly affected shots, requests or placement references; independent shots and re-established spaces stay valid. Regenerating existing clips follows the user's authorization.

---

## REVISION

First decide: was the approach or story choice wrong (change the master, then re-issue), or did the generation fail to execute (locate it in the shot's first frame, gaze, operation, background, cut or sound)? Record the version, affected shots and times, the user's words and what stays. Not watched → mark as user-reported, no invented cause. Keep everything that passed and every earlier fix; deliver the complete affected prompt, never a patch or "其余同上". Lighten load by removing repetition and decoration before simplifying secondary simultaneous actions. Never by default strip face wording, force movement or add camera moves; with a persistent failure and no new evidence, reduce simultaneity, change angle, add a needed reference or rebalance durations, never pile up prohibitions.

| Symptom | Check first |
|---|---|
| Wrong opening | is the first frame explicit; any old establishing shot or previous version's scene left |
| Blank face, glassy eyes or early reaction | what is looked at or heard; when the information arrives; is the reaction in a visible shot; does 片段概述 announce the outcome early; add concrete physiological-vocal steps, gaze-contact rules and AU anchors in 表演控制 / 镜头, plus the eye-engagement line in 保持一致 (never catch-lights) |
| Line said to the wrong person | target, gaze and body facing mixed into one |
| Mechanical, soap-opera melodrama or overplayed | tighten the "不是 A，而是 B" register and lower the FACS AU intensity ceiling in 表演控制; replace stacked loud channels with one observable micro-mechanic (swallow, failed breath, half-second eye contact); keep timed beats clean instead of chopping up time |
| Robotic turn-taking or auto-completed cut-off lines | explicit `—` truncation kept verbatim, interruption trigger word, 0.15–0.35 s overlap between dialogue lines, unfinished mouth-shape hold in delivery, and a guardrail line in 保持一致 |
| Music or subtitles appear | both fixed closing lines present (声音 close and 保持一致 close); no stray music, BGM or subtitle cues anywhere else in the body |
| Seat swapped, wrong background | world geometry vs this angle; does 背景 match this side |
| Operation fails, hand swaps | opening grip, contact face, weight, release, count, result; if the prompt was already right, make the fact visible where it is lost: the hand's screen side and an identifying detail (the ring on the right index finger) in that shot's 画面 and in 保持一致, fewer simultaneous hand tasks |
| Action done long before the cut | event time = cut time; leftover wait or second operation |
| Early surprise, new-place line in the old place | when the information arrives; which shot owns the line |
| Match cut morphs or dissolves | cut type explicit; KEEP and CHANGE conflict |
| Hidden cut leaks the old place | full cover holds; exit side and new geometry explicit |
| Wipe becomes a black cover | full-cover rules wrongly applied |
| Picture changes, sound does not | same-second 切换 / 跨切; ranges consistent |
| Sound arrives first, "early" reaction | a designed bridge? keep a reasonable hearing reaction |
| Old error returns after a fix | edited from an outdated text or translation; fix not in the master |

**Deleting, shortening, partial re-shoots.** Fix which events and lines stay, then update every affected heading, internal time, line, cut target, sound range and first frame together; never shift heading numbers by regex and miss the body, and never global-replace digits that are lenses or asset suffixes. A partial request counts from zero, and the ledger keeps its mapping to the master timeline. Actions and grips already under way at its start are written out; nothing is rediscovered. Not enough time → propose a concrete trade; never drop words or speed up delivery silently.

**Delivery.** Chat text if asked; a TXT, HTML or existing document only when that is the target (escape HTML; a partial replacement must hit exactly once, else stop and fix the locator). Bilingual versions, a separate dialogue sheet or a sound sheet are exported from the same master, never edited separately.

---

## CHECKER

`scripts/check_prompt.py` (Python 3 standard library) checks what is deterministic. Run it from the skill root on plain UTF-8 text or one `text` block; no Python → check by hand and never claim the script passed:

```bash
python3 -B scripts/check_prompt.py /abs/path/prompt.txt --duration 8
python3 -B scripts/check_prompt.py /abs/path/prompt.txt --duration 8 --dialogue-json /abs/path/lines.json --assets-json /abs/path/assets.json --require-bound
python3 -B scripts/check_prompt.py /abs/path/new.txt --duration 8 --compare /abs/path/old.txt
```

Pass `--music` or `--subtitles` only when the user explicitly asked for music or on-screen subtitles in this segment. Without files: import it and call `inspect_prompt(text, duration, dialogue=None, assets=None, max_chars=None, require_bound=False, old_text=None, allow_music=False, allow_subtitles=False)`. `--max-chars N` caps the body length.

- `--dialogue-json` comes from the script or ledger, never copied back from the prompt under test: `{"lines": [{"id": "L01", "speaker": "叶宁", "text": "我找到地方了。", "start": "0.6", "end": "2.1"}]}`. One unique ID per utterance (repeats get new IDs); `start` and `end` may be omitted together; no dialogue → `{"lines": []}`.
- `--assets-json` lists the real platform tags, e.g. `["@图片1", "@char_alex2"]`, `[]` for text only; `--require-bound` turns `待绑定` items and a missing list into errors (it never checks uploads or image content).

It checks the nine labels, duration and first frame; `表演控制` calibration, valid FACS AU codes (16 standard codes only, living in `表演控制` / `镜头`) and no full source lines leaked into `表演控制`; shot IDs, contiguous ranges, total length; the four fields and timed lines per shot; cross-shot lines and dialogue overlap windows (flagging > 0.35 s); cut times, targets and END; event cuts' same-second line and 触发/保持/改变; same-second 切换/跨切 on location changes and event cuts; sound inside the request; the default no-music closing line in `声音`, no stray music/subtitle cues, the eye-engagement line when characters perform, and the no-music / no-subtitle closing line in `保持一致`; the optional dialogue lock, asset list, length; `--compare` reports changed shots (also supporting comparison against legacy 8-label V4.1 prompts). It reads only lines that start with a timecode for shot/sound rows. `structure_ok` means no deterministic errors, never good acting, upload, platform support or a working clip. Fix errors first, then handle or explain each warning.

**Manual check, every shot:** who is in frame; whom they look at and listen to; what is in their hands; which information arrives first; when each operation lands; do micro-reactions match `表演控制` and appear only where the face reads; can camera and background prove this position; is there time for the lines, overlaps and reactions; what carries over and what changes at the cut; does each sound have a source compatible with the change point; does the next shot avoid re-starting or resetting.

---

## LEDGER

Keep one current ledger (a file in the existing workspace, or a short copyable record in chat; never claim a disk write that did not happen): project facts (script and dialogue version, fixed items, granularity, question authorizations in the user's words and their range, languages and accents, duration, ratio, resolution, verified model limits, camera style, music/subtitle exceptions if any, master version) · scene and request (part range, same scene or new, local-to-master timecode mapping, handover mode) · assets (per logical ID: source and version, real tag or `待绑定`, takes / ignores, seen or unverified, shots covered) and geometry (per location: landmarks and positions with a viewing reference, camera side per shot, background anchors per side, placement-image colour key) · characters and props (traits, current task, voice locked / suggested, ongoing body states and reached micro-acting/AU state; per prop: holder and hand, orientation, count, operating face, state) · current segment (versions, first frame, dialogue master with IDs, sound boundaries, end state, planned / observed / accepted with file, time and scope, what the next segment must carry) · confirmed fixes and cancellations (the user's words, shot, change, scope, downstream to recheck) · delivery and next step (where the text went, check results, generation status and spending authorization, what is awaited).

---

## CHECKLIST

- [ ] Current segment only; defaults vs user settings and unverified capabilities stated outside the block
- [ ] A0 facts filled; at most 4 questions per batch, other gaps as stated defaults; answers waited for; authorizations used only within their range
- [ ] One shot master; skeleton only as its view; no added plot on an existing storyboard
- [ ] Nine labels in order (`片段概述` → `素材职责` → `视觉基调` → `人物与道具` → `空间关系` → `表演控制` → `镜头` → `声音` → `保持一致`); one `text` block; standalone, no "同上"
- [ ] `表演控制`: per principal "不是 A，而是 B" register, physiological-vocal chain, gaze rule & limb arc, micro-action progression caps, valid FACS AU anchors paired with natural-language cues; interruption/overlap rules when 2+ people talk; no full source lines; nothing the script/storyboard doesn't support (or `本段无人物表演。` for object-only segments)
- [ ] Every shot: heading, 摄影, 画面, 背景, timed behaviour, 接续; contiguous absolute times; facial micro-actions only where the face reads
- [ ] First frame explicit; continuation opens from the accepted or planned state (including reached micro-acting/AU state)
- [ ] Each change follows its information or contact; actions and props as an ownership chain; each action and line once, handover fields restate state only
- [ ] Exact lines once each, right speaker, order and count; `—` truncations kept verbatim and never auto-completed; word-level delivery & 0.15–0.35 s overlap timing where applicable; cross-shot lines marked
- [ ] Event cuts (match, hidden, wipe) with same-second event and 触发/保持/改变; location changes and event cuts, same place included, with same-second 切换/跨切
- [ ] `声音` closes with the no-music line and contains no music cue (unless user asked); `保持一致` has skin realism, natural eye-engagement line (when characters perform), optional high-risk acting guardrails, and closes with the no-music / no-subtitle line (unless user asked)
- [ ] References with real tags or `待绑定`; images read as thumbnails, once each, anchors in the ledger; tag-only images described by the user and marked unverified
- [ ] Revisions: approach vs execution decided, complete affected prompt, earlier fixes kept; continuation from the adopted (or marked planned) state
- [ ] Ledger updated: versions, fixes, end state, what the next segment carries
- [ ] Checker run (or manual check stated); planned / observed / accepted never mixed
