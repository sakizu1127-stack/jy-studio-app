---
name: jy-aigc-auto-pipeline
description: >
  JY AIGC Auto Pipeline v1.3.0. Runs a short drama from script (plus an optional reference film) to an
  edited cut in one chain: asset list and sheet -> asset prompts -> asset images on a Dreamina (即梦)
  canvas -> character texture refine -> director draft -> per-segment Seedance prompts -> 480p sample
  videos -> rough cut in DaVinci Resolve (XML for Premiere Pro) -> score prompts for Suno and automatic
  music edit -> optional sample-to-final promotion. A conductor, not a writer: every creative step is done
  by the installed skill that owns it (jy-series-assets-pipeline, jy-assets-prompt, jy-scene-realism,
  jy-character-texture-refine, jy-director-screenplay, jy-shortdrama-30s-pipeline-v4,
  jy-ai-music-for-suno-prompt, dreamina-canvas-cli), referenced by name and read fresh at its stage, so
  updating those skills never requires a change here. This skill owns the stage order, the user gates, the
  defaults (Seedream 5.5; scenes 21:9, characters 2:3, props 1:1; Seedance 2.5 sample mode, 480p, 9:16),
  the user's short-drama rhythm rules it hands to the director and segment skills (no shot over 3 s, a
  long line cut to a listener's reaction close-up, dialogue in close shots), credit budgets, project state
  and resume, downloads, the built-in checks that every stage, run and file has to pass, the edit plan,
  the timeline build and the music conform. Use when the user wants the whole chain run, continued or resumed, or names
  this skill. Not for one stage on its own (use that stage's skill). Replies follow the user's language.
  中文触发词: 全自动流水线, 自动化流水线, 精鹰流水线, 全流程, 一条龙, 剧本到成片, 一键成片, 流水线续跑, 继续流水线, jy-aigc-auto-pipeline.
metadata:
  version: "1.3.0"
---

# JY AIGC Auto Pipeline

Take one short-drama project from a script to an edited cut, stopping only where the user has to decide or pay.

**Output: one project folder** with the asset sheet, the asset images and refined character sheets, the director draft, one Seedance prompt and one sample video per segment, the rough cut (a DaVinci Resolve timeline, or an XML for Premiere Pro), the cue sheet with its Suno prompts and the music laid under the cut; **and a state file from which any later session resumes.** In chat, at each gate: what was made and where it is, what the next step costs, and one question card.

Work in English internally; talk to the user in their language (Chinese in, Chinese out). `<skill>` is the folder holding this SKILL.md, `<project>` the project folder. Scripts run as `python3 -B <skill>/scripts/<name>.py` (each has `--help`).

---

## CORE PRINCIPLE: CONDUCT, DON'T PLAY

Every creative step already has a skill tuned on real results: how a plate is written, how a character is cast, how a shot is directed, how a segment prompt is built. Those skills change often. A pipeline that copies their rules is stale the day one of them is updated, and a pipeline that does their work from memory produces the generic output they exist to prevent. So this skill conducts and never plays.

- It never writes an asset prompt, a director's paragraph, a segment prompt or a music cue, and never edits one that a skill delivered. A change goes back through the owning skill's revision rules.
- ❌ write the scene prompt "in jy-assets-prompt's format" from memory → ✅ read `jy-assets-prompt` now and run its scene line
- ❌ skip a skill's question because the pipeline is automatic → ✅ pass the user's run-mode answer to the skill and let its own rules decide what that waives
- ❌ put `21:9` or a model name into a prompt → ✅ pass them as the user's platform settings

What this skill owns is everything between the skills: order, gates, defaults, money, state, files, and the mechanical work a script does better than a model (bookkeeping, probing, timeline building, audio rendering). It also carries the user's short-drama rhythm rules (`references/rhythm.md`): they reach the director and segment skills as the user's instructions for the project, and those skills write; nothing they deliver is recut here to fit a rule.

---

## REFERENCED SKILLS (ONE WAY)

| Stage | Skill | It delivers |
|---|---|---|
| 1 | `jy-series-assets-pipeline` | the asset list, the sheet (Feishu or local CSV) and the sheet rules every later write follows |
| 2 | `jy-assets-prompt` | one prompt per scene, character and prop |
| 2 | `jy-scene-realism` | the realism layers inside each scene prompt |
| 3, 4, 7, 10 | `dreamina-canvas-cli` | every call to 即梦: canvas, nodes, quotes, runs, downloads, sample-to-final |
| 4 | `jy-character-texture-refine` | per character, a texture-board prompt and a character-sheet prompt |
| 3b | `jy-director-screenplay` | the director draft |
| 6 | `jy-shortdrama-30s-pipeline-v4` | one checked Seedance prompt per segment, and the position-map instruction |
| 7b | `jy-ai-music-for-suno-prompt` | the cue sheet and one Style per cue |

- **Read at the stage, in full, from disk.** Invoke the skill with the host's skill tool, or read `<root>/<name>/SKILL.md` (preflight prints each path). Then follow it: its workflow, formats, checks and stops are in force. In a resumed session read it again; a summary from an earlier session is not the skill.
- **Know only the interface.** `references/contracts.md` says, per skill, what this pipeline hands over, what it takes back, and which of the user's settings and authorizations it passes. Nothing else about a skill is written in this skill, so a skill's update changes that skill's behaviour and never this file. When a skill's current text and the contract disagree, the skill wins; tell the user the contract line is stale.
- **One way.** Never edit a referenced skill and never copy its text into a project as a rule. Nothing in those skills refers to this one. Skills they depend on themselves (the Lark skills, for one) are theirs to load.
- **Ledger, not lock.** Stage 0 records each skill's version and file hash in the project state. A change found later is reported in one line (`jy-assets-prompt 2.1.0 → 2.2.0 since this project started`) and the run continues on the installed version.
- **Missing means stop.** A required skill preflight cannot find: say which one, and wait. Never replace it from memory or with a similar skill.

---

## DEFAULTS

| Setting | Default |
|---|---|
| Image model | Seedream 5.5, 2K, one image per asset |
| Ratios | scenes 21:9 · characters 2:3 · props 1:1 |
| Texture board | 4:3 at the model's highest resolution (state the real pixel size; the default model has no 4K) |
| Character sheet | 16:9, 2K |
| Video | Seedance 2.5 sample mode (样片模式), 480p, 9:16, at most 30 s per segment, one take per segment, no re-rolls |
| Rhythm | short-drama rules on (`references/rhythm.md`): no shot over 3 s apart from the named holds, one action per shot, a long line cut to a listener, dialogue in close shots, a reaction chain after key information |
| Timeline | 1080×1920, frame rate read from the clips |
| Music bed | −20 LUFS, medium ducking, fades 0.5 s in and 1.5 s out (starting points; ears decide) |

- **Precedence:** what the user says in this run > the project's saved settings > this table > a referenced skill's own default. Save a change with `state.py set` the moment the user makes it, so a resumed session keeps it.
- **They are the user's settings.** Tell each skill these are the user's stated platform settings, so its own settings note agrees with what will be generated. They are platform parameters and never prompt text.
- **Model names are display names.** Resolve them through the platform's live model lookup at run time and confirm the mode offers the ratio, resolution and duration. Not offered → stop and show what is.

---

## RUN MODES

Asked once per project at Gate 0, with these option texts (translated for a non-Chinese user):

| Option | Meaning |
|---|---|
| `关键节点确认`（推荐） | Stops at the six gates. Each skill's proposals are shown at the gate that covers them, the segment plans and prompts all together at Gate 4; the director's judgments are asked as that skill asks them. |
| `全自动按推荐` | "我现在一次性授权按推荐执行：资产清单、角色与场景方案、写实走文字方案、角色未见视角保守补全、导演判断、逐段镜头方案、续接段的定位帧；事后在报告里列出。只在积分批准、登录或合规确认、素材硬冲突处停。" Gates 1, 3 and 5 become reports. |
| `逐项确认` | Every referenced skill asks all of its own questions. |

- The option names what it authorizes, word for word, because the skills waive exactly what the user named and nothing more. Never shorten it to "automatic".
- Pass the user's answer to each skill as their authorization, in the skill's own vocabulary where it has one. What a skill says a blanket authorization does not cover still stops.
- The user may change mode at any gate; save it with `state.py set run_mode=…`.

---

## GATES

| Gate | After | The card asks | Under 全自动按推荐 |
|---|---|---|---|
| 0 | setup | scope, run mode, Feishu or local sheet, what the reference film is for | asked |
| 1 | asset list | the list, as its skill confirms it | report |
| 2 | asset prompts | prompts fine? approve N credits for the asset images and the refine images | credits asked |
| 3 | images, refine, gap check | assets pass, or which IDs to redo; gap-fill assets to add | report |
| 4 | director draft, segment prompts | draft and prompts fine? approve N credits for the samples; re-roll allowance | credits asked |
| 5 | rough cut | cut passes, which segments to redo, or "I edited the timeline" | report |

One card per gate with the host's question tool (1–4 questions, 2–4 options, the recommended one first), after a short message saying what was made, where it is and what comes next; then end the turn. Only the user's own answer passes a gate; record it with `state.py gate`. Never re-ask what the user settled at an earlier gate or in their request.

A gate can be approved only once its stage is `done` and its checks still pass at that moment, so every card is asked about checked output, also after a redo. Gates 2 and 4 record the credits the user approved: `state.py gate <project> G2 approved --budget <credits>`.

---

## CHECKS AND REPAIR

Checking is not a step of its own. Three doors the run has to pass anyway do it, so nothing depends on remembering:

| Door | What it refuses |
|---|---|
| `state.py stage <id> in_progress` / `done` | entering before the gate or stage it depends on; leaving while an output is missing, unsaved, unquoted, changed on disk, or out of step with the stage before (a segment whose reference has no image, a shot lost between two segments, a shot over the length cap that is not a named hold, a plan built from a sample that was since replaced) |
| `state.py job submit` | the only way to get a submit ID. It refuses without an approved gate, a saved node on the project's canvas, a quote, room in the budget, references read back in the intended order, or when a re-roll is outside the allowance |
| `state.py job accept` | the only way a downloaded file becomes a result. It checks the file for its kind (format, frame, duration; black, frozen or silent output), then moves, names and records it, and draws the frame sheet for a sample |

`state.py verify` runs a stage's checks without changing anything: use it to see what is left to do.

Every problem comes back with a code, the job or file it concerns, a one-line hint and a fix class. Act on the class:

| Class | Meaning | Do |
|---|---|---|
| `auto` | free and mechanical | fix it now, without asking: download again, save or quote the node, bind again, rebuild the plan, run the script again |
| `owner` | the content is wrong | back through the owning skill's revision rules, one cause at a time |
| `paid` | needs a new generation | inside the re-roll allowance, run it; outside it, the job stays `failed` and goes to the gate |
| `user` | not yours to decide | stop (ALWAYS STOP) |

- **Fix, then pass the same door again.** That is the whole loop; there is no separate re-check.
- **Two fixes, then hand it over.** A problem seen a third time comes back marked `escalate`: stop retrying and take it to the next gate with what was tried. Never widen a fix beyond the reported cause.
- **`--force` is the user's word.** It exists for the case where the user, told of the problem, says to go on. Never use it to get past a check.
- **Report in one batch.** Nothing found and fixed is announced as it happens. `state.py report` gives, since the last gate, what was found and fixed, what is still open, the re-rolls used and the budget; the gate message carries it in a few lines.
- What the doors cannot judge is still yours to look at and to say: the look of an asset, acting, lip-sync, how the music sits.

---

## STAGES

Enter a stage with `state.py stage <project> <id> in_progress`, leave it with `done`; `done` runs the stage's checks (CHECKS AND REPAIR). Stage IDs are in `references/state.md`.

### 0 · Setup

1. Collect the script (pasted text, files, a Feishu link) and the reference film if there is one (a file or a title). No script → ask.
2. If the folder already holds a project (`state/pipeline_state.json`), do not start over: go to STATE AND RESUME.
3. `preflight.py`. Report only what matters to this run: a missing required skill (stop), a CLI that is missing or logged out (its owning skill's login flow, when the stage that needs it arrives and the user agrees), and which editor was found.
4. `state.py init` (default folder `<cwd>/<ProjectName>/`), then `preflight.py --json --out <project>/state/preflight.json` and `state.py skills <project> --preflight` that file. Put the script text in `00_input/script/`.
5. Reference film: a local file → `media.py sheet` for overview frames and `media.py cuts` for shot lengths, into `00_input/ref_film/`; look at the sheets as thumbnails and write `ref_notes.md` (palette, light, texture; the shot-length numbers). For a long film, measure cuts on a passage (`--start`, `--duration`: the part the user points at, else the first 15 minutes) and say which. A title only → hand the title to the skills that research references.
6. Gate 0, one card: scope when not stated; run mode; sheet in Feishu or local; what the reference film is for (look and colour / pacing / music mood, multi-select) when one was given. Above the card, state the defaults in two lines and the rhythm rules in one (`references/rhythm.md` has the line) so the user can correct them now, and say that a canvas named after the project will be created on their 即梦 account.

A reference is used only for what the user chose and at the strength they state: look → the asset skill's colour and look reference; pacing → reference for the director draft and for shot lengths in the edit; music → the score skill, as audible traits.

### 1 · Asset list and sheet — `jy-series-assets-pipeline`

Run its script, list, sheet and review steps by its rules. Scope and the sheet choice were answered at Gate 0, and the user's launch of this pipeline is their request for the sheet, the prompts and the images; tell that skill so, and let its gates accept that as far as its rules allow. Its list confirmation is Gate 1.

Its own image generation is not run: images are made on a canvas in Stage 3. Its rules for IDs, file names, reading the sheet before every write and writing results back stay in force through Stage 5.

Local route: the sheet is CSV in `01_assets/sheets/`; write cells with `sheet_local.py`, which addresses rows by key and refuses to overwrite a filled cell unless told.

### 2 · Asset prompts — `jy-assets-prompt`, `jy-scene-realism`

By the sheet: scenes through the scene line, asked for with realism so `jy-scene-realism` writes its layers as the prompt is written; characters through the character line; props through the general line. Proposals and stops follow the run mode.

Save each prompt exactly as delivered to `01_assets/prompts/<ID>.txt`, write it into the sheet by the sheet's rules, and register one job per asset with its prompt file and settings (`state.py job upsert --id <ID> --kind scene|character|prop --set prompt_file=… --set 'settings={"model":…,"ratio":…,"resolution":…}'`).

Then prepare Gate 2: create the project's canvas, save one node per asset without running it, get the quote and record it on each job (GENERATION). The card gives the prompt count and where to read them, the quoted total, and one proposed budget that also covers two refine images per character.

### 3 · Asset images — `dreamina-canvas-cli`

Run the saved nodes through `job submit`, and take each downloaded image in through `job accept` under the file name the sheet gives it; then write the result back to the sheet (GENERATION). Submit without blocking and go straight to Stage 3b; return to the batch when 3b reaches a question or ends.

### 3b · Director draft — `jy-director-screenplay` (while the images generate)

It needs only the script, so it starts as soon as Gate 1 passes. Hand it the rhythm rules as the user's rules for this project (`references/rhythm.md`), unless the user switched them off. The draft goes to `02_director/`. Its judgments follow the run mode: asked as that skill asks them, or under 全自动按推荐 taken as recommended and listed for review at Gate 4.

### 4 · Character texture refine — `jy-character-texture-refine`

For every produced character image, the skill inspects it and delivers a texture-board prompt and a character-sheet prompt. Generate the board from the character's node and check it the way that skill says to (a wrong board is fixed before going on). Then generate the sheet from the character node plus the board node, and compare the sheet with the source image, not with the board.

- The refined sheet becomes that character's reference for video. A character whose refine fails or is rejected keeps the original portrait as its reference: record it (`--set video_ref=portrait` on the character's job) and say so.
- A source that shows only the bust leaves the body and the back to conservative completion, which that skill asks about: one card for all characters under 关键节点确认; covered by the mode answer under 全自动按推荐.
- Jobs: `<CharacterID>.board` (kind `texture_board`, depends on the character) and `<CharacterID>.sheet` (kind `character_sheet`, depends on the board).

### 5 · Review and gap fill

1. Contact sheets with `media.py sheet` into `01_assets/review/`: scenes, characters (portrait beside refined sheet), props.
2. Gap check against the director draft: a reverse angle whose background no plate shows, a prop the draft handles that has no asset, a scene the draft plays in two different looks. List each gap with the shot that needs it.
3. Gate 3: pass / redo these IDs / add the gap-fill assets. A redo goes back through the owning skill's revision rules; `state.py job stale --id <ID> --include-self` opens the job and everything that depends on it for a new run. Gap-fill assets are new sheet rows, prompts and nodes like any other, inside the approved budget or with a new approval.

### 6 · Segment prompts — `jy-shortdrama-30s-pipeline-v4`

The director draft is the storyboard, and the script is the source of the exact lines. That skill works one segment at a time: ask it for the draft's segments in order, each within the duration cap and each starting where the one before ended, until the draft in scope is covered. Where a segment ends is its call. It writes one prompt per segment in `03_video/work/`, with its own check run and clean against the script's lines and the mounted references. Tell it the user's settings (sample mode, 480p, 9:16, the duration cap, and the shot-length cap with the holds the draft marks: `references/rhythm.md`), what the live model lookup returned for that mode, and which references are mounted for the segment, in what order and under which tags: the scene plate or plates, each present character's refined sheet, the props in play.

Register each segment: `state.py job upsert --id <Scene>_SEG<NN> --kind segment --order <n> --set prompt_file=… --set duration=… --set 'refs=["<asset IDs>"]' --set 'shots=[<first>,<last>]'`. `shots` is the range of the draft's shots the segment covers, numbered through the whole draft in order; record the draft's total once (`state.py set inputs.draft_shots=<N>`). The stage check uses them to prove that no shot was lost or doubled between segments. A prompt shot that runs over the shot-length cap is recorded as a hold (`--set 'long_shots={"<shot>":"<code>"}'`); the stage check refuses any other.

**Position map (定位帧 + 线稿), decided per segment.** The map is the previous segment's last frame turned into a line drawing that carries only who is where and in what pose. The segment skill gives the instruction for it (it calls it a placement image).

- Make one when the segment continues the same scene from the previous segment with no time jump, at least one person carries over, and what must match is something text tends to lose: who stands where, a pose in progress, a held object and its hand. More readily with three or more people in frame or an exchange that is sensitive to the axis.
- Skip it for the first segment of a scene, after a time jump, for inserts and empty views, and for one person with no carried pose. In doubt, skip: parallel generation is faster, and a map can be added on a redo.
- A mapped segment waits for the previous sample. Register `<prev>.tail` (kind `posmap_frame`, depends on `<prev>`) and `<prev>.lineart` (kind `posmap_lineart`, depends on `<prev>.tail`), and make the segment depend on `<prev>.lineart`. Its prompt is written now with planned continuity, labelled as planned, and issued again in Stage 7 once the real frame exists.
- That skill makes a map only with the user's agreement. The Gate 4 table marks the mapped segments, so that approval is the agreement; under 全自动按推荐 the run-mode answer is.

Then prepare Gate 4: save one video node per segment without running it, read its references back, and get the quote. The card shows where the draft is, the segment table (ID, scene, seconds, references, map or not, holds over the shot cap), the quoted total, the re-roll allowance, and the reminder that the platform keeps a sample for at most 7 days.

The re-roll question has two options: `自动重抽 1 次`（推荐）— a sample that fails its automatic check, or shows a gross fault on its frame sheet, is generated once more inside the budget — and `不重抽`, where such a sample waits for Gate 5. Save the answer (`state.py set settings.video.rerolls=1` or `0`).

### 7 · Samples — `dreamina-canvas-cli`

Run in waves: `state.py job ready --kind segment` lists the segments whose dependencies are done; run those, at most `settings.video.max_parallel` at a time.

For each finished sample: download it and `state.py job accept` it. A sample that passes lands in `03_video/samples/` with its frame sheet in `03_video/qc/`; take one look at that sheet for gross faults (head count, the wrong room, a broken face), and mark a sample that has one `failed` with the fault in its note. Say plainly that acting, lip-sync and emotion were not judged.

When a later segment maps from a finished sample: `media.py frame --at tail` into `03_video/posmap/`, upload it, generate the line art with the instruction the segment skill gives for it, look at the result, then have that skill issue the dependent prompt again by its continuation and revision rules (the opening state from the real frame, the line art bound as a position-only reference) with its check run again; bind it, update its node and run it.

A `failed` sample is run again when the allowance has room (`job submit` decides and counts); otherwise it stays `failed` and is listed at Gate 5.

### 7b · Music prompts — `jy-ai-music-for-suno-prompt` (while the samples generate)

Input: the director draft and the segment table with planned start times. It delivers the cue sheet and one Style per cue. Save them to `05_music/cue_sheet.md` and `05_music/prompts/<Cue>.txt`, and write `05_music/cues.json` with each cue's in and out anchored to segments (`references/edit.md`).

Tell the user, in their language: generate each cue in Suno, download it, put it in `05_music/inbox/` with the file name starting with the cue ID (`C01_….mp3`), then say the music is in. This pipeline does not operate Suno.

### 8 · Rough cut

`edit_plan.py build`; adjust `src_in` / `src_out` in the plan only where the director draft or the check calls for it (a dead head, a tail that runs past the last line), then `edit_plan.py ripple` to close the cut up; `edit_plan.py validate`; build the timeline (EDIT AND MUSIC).

Gate 5: where the cut is, the segments flagged in Stage 7, whether music has arrived. The card asks pass / redo these segments / I edited the timeline myself. A redo goes back through the segment skill's revision rules as a new version, regenerates that node, and marks the segments that mapped from it stale.

### 9 · Music edit

When the user says the music is in: read the timeline back if they may have edited it, resolve the cues against the real cut, conform each track, and lay it on its own track in a duplicate of the timeline (EDIT AND MUSIC). Report per cue: the file, where it enters and leaves, the tempo found, whether it ran short. Cues with no file are listed, never filled in. Levels, hits and ducking are starting points for the user's ears.

### 10 · Promote to final (optional, on the user's yes)

Samples are 480p and expire, and an expired sample cannot become a final. Offer promotion at Gate 5 and again when the cut is approved. On yes: quote and ceiling, promote the adopted samples by `dreamina-canvas-cli`'s sample-to-final procedure, download to `03_video/finals/`, register `<ID>.final` jobs (kind `final`, depending on the segment), then `resolve_build.py relink`, or rebuild the plan with `--use finals` and export the XML again. A final file is rendered with `resolve_build.py render` when the user asks for one.

---

## STATE AND RESUME

The project folder is the memory. Before a stage is marked done, everything a later stage needs is on disk; nothing is carried in chat, because a run lasts hours or days and outlives the session.

- **Resume** (a new session, "继续流水线", or a folder that already holds a project): `state.py status` and `state.py next`; a fresh `preflight.py --json` and `state.py skills --preflight` to see what changed; re-read the skill of the stage being resumed; for every job at `submitted`, query the platform by its recorded IDs before anything else. Then tell the user in three lines where the run stands and what happens next.
- **Two truths, each for its own thing:** the sheet for assets (as its skill says), the manifest for jobs. When they disagree, read both, say so, and correct the manifest from what the platform and the files show.
- **Stale is explicit.** A redo marks its dependents stale with `state.py job stale`; stale jobs show up again in `state.py job ready`.

Layout, IDs and fields: `references/state.md`.

---

## GENERATION (即梦)

Read `dreamina-canvas-cli` first; its checks, credit rules, recovery rules and stops govern every call. `references/generation.md` adds only this pipeline's conventions:

- One canvas per project, named after it, holding assets and videos, so videos reference asset nodes directly. Pass the project ID on every call rather than relying on the selected canvas.
- One node per job, titled with the job ID, one output.
- Save, quote, gate, run. The approved total is a budget kept in the project state: `job submit` hands out the submit ID and the ceiling for each run and refuses when the budget has no room. Over budget → stop and ask.
- A job at `submitted` is never submitted again; it is queried.
- Download into a raw folder; `job accept` checks the file, moves it and names it.
- A video prompt goes through `bind_refs.py`, which turns its reference tags into canvas placeholders and prints the reference order.

---

## EDIT AND MUSIC

`references/edit.md` has the plan format, the cue format and the commands. The rules:

- The edit plan (`04_edit/edit_plan.json`) is the one description of the cut; both routes are built from it.
- Resolve reachable (`resolve_build.py check`) → `resolve_build.py build`. Not reachable, or the user cuts in Premiere Pro → `export_xml.py`, and tell them to import the XML. Never change the editor's preferences; when scripting is switched off, say where the switch is.
- Never write into a timeline the user may have touched: music goes into a duplicate, a rebuild gets a new version name.
- Never pull Resolve away from the user's own open project. The scripts refuse when another project is open; ask the user, then pass `--switch-project`.
- Music follows the picture. The cut is not moved to fit a beat unless the user asks.

---

## ALWAYS STOP

No run mode passes these; save state, say what happened, and wait:

- a credit approval, or a price above the approved budget;
- a login, an expired session, or a compliance confirmation on any platform;
- a contradiction in the material that a skill treats as a hard question (script against image, an unknown speaker);
- a result that is unknown where a retry could charge twice;
- anything that deletes: canvas nodes, files the user may have changed, timelines, sheet rows;
- a required skill or tool that is missing.

---

## CHECKLIST

- [ ] Every creative text came from its owning skill, read in full at that stage; nothing rewritten here
- [ ] Defaults passed as the user's settings; no ratio, resolution or model name inside a prompt
- [ ] Rhythm rules handed to the director and segment skills as the user's rules, or switched off on the user's word; every shot over the cap a recorded hold, shown at Gate 4
- [ ] Run mode asked with its full option text; each skill given the user's answer, not an invented one
- [ ] Every gate asked once, answered by the user, recorded; nothing settled earlier asked again
- [ ] Every stage left through `stage … done`, every run through `job submit`, every file through `job accept`; no `--force` without the user's word
- [ ] Problems fixed by their class; nothing retried a third time; found-and-fixed reported once, at the gate
- [ ] Samples' 7-day limit stated before generating and when delivering; unknown results queried, not retried
- [ ] What was not judged (the look, acting, lip-sync, sound by ear) said plainly
- [ ] Position maps decided per segment by the rule; mapped segments waited for the real frame
- [ ] The user's timeline never overwritten; music in a duplicate; cues without a file listed
- [ ] State on disk matches what was done; a new session could continue from `state.py next`
