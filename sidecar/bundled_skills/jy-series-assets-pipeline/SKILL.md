---
name: jy-series-assets-pipeline
description: >
  JY series asset pipeline v2.0.0. Script -> confirmed asset list -> Feishu sheet -> prompts from
  jy-assets-prompt -> one round of generated images. Use when the user wants to list, plan, organize or
  batch-produce the AIGC assets of a series from a script: main scenes (English IDs), character looks,
  recurring continuity props; build the scene / character / prop asset spreadsheet in Feishu through
  lark-cli; write the prompts into the sheet; optionally generate the images with Dreamina (即梦) CLI, LibTV
  CLI or Higgsfield, save them under the sheet's file names and upload them back into it. Replies follow the
  user's language (Chinese in, Chinese out). Not for storyboards, video generation, or a single asset prompt
  on its own (use jy-assets-prompt directly for that).
  中文触发词: 剧集资产, 资产清单, 资产表, 列资产, 场景角色道具清单, 飞书资产表, 批量出资产图, 资产流水线.
metadata:
  version: "2.0.0"
---

# JY Series Assets Pipeline

Run one series-asset job from script to finished images.

**Output: one Feishu workbook `<ProjectName>_资产表` (or a local CSV) where every confirmed asset is one row: its ID, script basis, the prompt from `jy-assets-prompt`, its file name and its embedded image; plus a folder of images named exactly as the sheet, with `manifest.json`.** This skill owns the scope, the list, the sheet, the write-back and the generation. It never writes an asset prompt: every prompt comes from `jy-assets-prompt` (scene line, character line, general line), whose own rules and stops stay in force.

Work in English internally; talk to the user in their language. IDs of scenes and props and all prompts are English; character IDs keep the script's name (`林晓_定装01`); sheet headers follow the user's language (Chinese set below; for another language translate once and keep the mapping for the project).

---

## CORE PRINCIPLE: THE SHEET IS THE TRUTH, THE ID IS THE KEY

Every tool in this chain is literal. The user edits the sheet between your steps (rows added, names fixed, columns inserted); lark-cli writes exactly the cell you name; a generation platform charges for every submission and returns an unnamed file. Your memory of the table goes stale the moment the user opens it. So:

- **One asset = one ID = one row = one job = one file `<ID>.png` = one image cell.** A confirmed ID never changes and nothing renames it, `jy-assets-prompt` included.
- **Read before every write.** Find columns by header text and rows by `编号`, never by letter, position or memory.
- **Targeted writes only.** Write the cells you mean; never rewrite a table, never touch a cell the user filled.
- **Record before you wait.** A job ID goes into the manifest right after submission, so a rerun never pays twice.

- ❌ write row 5, column G from the list you made earlier → ✅ re-read `场景`, find the row whose `编号` is `OldLibrary_01` and the column headed `Prompt`, write that cell
- ❌ regenerate the batch after an interruption → ✅ skip every ID whose manifest status is `done` or whose `资产图` is filled

---

## GATES

| # | Stage | Moves on only when |
|---|---|---|
| 0 | Script and scope | the user chose which script content to cover |
| 1 | Asset list | the user confirmed the scenes, characters and props |
| 2 | Sheet | the user said yes to Feishu; the sheet is created and read back (or a local CSV on no) |
| 3 | Review | the user says the sheet is checked; you re-read it, summarize changes, then ask about prompts |
| 4 | Prompts | the user said yes; references asked; `jy-assets-prompt` ran; prompts written and read back |
| 5 | Generation | the user chose automation; a tool found; platform, models, folder and count confirmed |

Never skip or merge a gate: stages 3, 4 and 5 are three separate asks. Ask with the host's question tool (1–4 questions, 2–4 options, the recommended one first and marked, one line of consequence each; free input always open), then end the turn and wait. Only the user's own answer confirms. A pre-authorization ("直接做 / 不用问 / 全部按推荐") skips exactly what it names, and a request that names a stage's outcome ("做成飞书表", "generate the images") answers that stage's first question; state the assumption you took. Stage 5's confirmation card (platform, models, folder, count) is always asked, because it spends credits. Silence, preselection and your inference never count. Never re-ask what is decided.

---

## STAGE 0: SCRIPT AND SCOPE

1. Get the script: pasted text, local files, or a Feishu doc or wiki link (read it with `lark-doc` / `lark-drive` if installed and connected). None given → ask.
2. Scope is the user's choice: whole script / an episode range / scenes or passages. Not stated → ask once; never guess and never start listing before it is settled.
3. An existing asset sheet for the series: read it first, continue its numbering, append only new assets.

Read the in-scope text in full before listing.

---

## STAGE 1: ASSET LIST

Index the scope as the script numbers it (`E1S3` = episode 1, scene 3; unnumbered → story order, and say how you labelled it). Per scene note the location (INT/EXT, time), the named characters, the objects handled or clearly shown. Long scope: episode by episode, then merge; skip none; state what you read ("E1-E5, 23 scenes read"). Facts come from the script; an unstated field stays empty or reads `剧本未写`.

| Asset | Is an asset when | Default | Hint only (opt-in) |
|---|---|---|---|
| **Scene** | action or dialogue happens there on screen; the same location across episodes is one asset; rooms that look different and INT vs EXT are separate | 1 master plate (`jy-assets-prompt`'s 3/4 plate); ID `SceneNameInEnglish_01` (PascalCase letters and digits: `OldLibrary_01`); later angles `_02` | day/night, weather, season, before/after, re-dressed set; places only mentioned; transit inserts |
| **Character** | every named character, lead → major → minor supporting; an unnamed character who speaks, acts on screen or is tied to a principal gets a label ("林晓的母亲"); no passers-by | `Look01` = primary look (most screen time; tie → first appearance) is produced; other looks listed with `制作` = `仅提示` | further looks only for a real reason in the script (costume or uniform change, occasion, disguise, time jump, transformation); outfit-free states (injured, drenched, drunk, aged makeup) go to `备注` as 状态提示 |
| **Prop** | handled or shown in 2+ scenes or episodes; or plot-critical and must match in every shot (clue, gift, weapon, letter, device, signature vehicle); or a signature accessory the look sheet does not cover | 1 plate; ID `PropNameInEnglish_01`; `连戏要点` = what must stay identical (shape, colour, text, damage, usual position) | one-off set dressing; a state change (intact → torn) |

Character IDs follow `jy-assets-prompt`: script name + the project suffix (`林晓_定装01`, `林晓_定装02`), never renamed. `剧本依据` quotes what the script states (space, era, time, light, set pieces; age, role, costume, temperament with its scene), never invented detail. Order scenes by first appearance.

**Confirmation message**, in chat: one line on scope and counts; three compact tables `ID | 名称 | 出现集/场 | 依据` (characters show every look, marked 制作 / 仅提示); a short 提示 list (unproduced looks and states, scene variants, what was left out and why); one question batch: list fine (recommended) / add, remove or rename · primary looks only (recommended) / also make these looks · 1 master plate per scene (recommended) / add angles or variants. The batch also states the project name used for `<ProjectName>` (the script's title, or one you propose; the user may change it). Apply the answers, reprint only what changed, move on when confirmed. No Feishu and no prompts yet.

---

## LARK-CLI GROUND RULES

- **Skills first:** invoke `lark-shared`, then `lark-sheets`, and follow their rules (identity, auth, high-risk gate, flag syntax). Missing → look under the project's `.agents/skills/` or `~/.agents/skills/`; missing everywhere → tell the user `npx -y skills add https://open.feishu.cn --skill -y -g` installs them, and wait.
- **Binary:** `command -v lark-cli`, else `~/.local/node/bin`, `$(npm prefix -g)/bin`, `/opt/homebrew/bin`. Not installed → offer, and only on yes: `npm install -g @larksuite/cli` (npm 11+ blocks its postinstall: if `lark-cli --version` then fails, rerun with `--allow-scripts=@larksuite/cli`).
- **Auth:** `lark-cli auth status --json --verify` must show the user identity ready. Otherwise `lark-cli config init --new` (background; show its URL with a QR code) and `lark-cli auth login --domain sheets --domain drive --no-wait --json`, using the split flow in `lark-shared` (send URL and QR, end the turn, run `--device-code` after the user confirms).
- **Every sheets and drive command gets `--as user`** (with `auto` the sheet can end up owned by the bot, invisible to the user). Run in the user's working directory; `--image` and `@file` paths are relative to the cwd.
- **Success is `ok: true`** (or exit 0), not a missing `code`. Exit 10 is the high-risk gate: stop and ask; this pipeline needs no high-risk command, so never add `--yes`. Permission error → `lark-shared` rules (re-login with the missing scope, `--no-wait --json`).
- Never print tokens or secrets; authorization URLs go out with a QR code (`lark-cli auth qrcode`).

---

## STAGE 2: SHEET

Ask: connect Feishu and build the sheet (recommended) / no, keep a local CSV. On no: one CSV per sub-sheet, or one with a `类型` column, same headers, UTF-8 with BOM, at the user's path; later stages update it in place by `编号` and header; skip image embedding.

**Layout:** workbook `<ProjectName>_资产表`, three sub-sheets, exact headers:

- **场景:** `编号` · `场景名` · `出现集/场` · `剧本依据` · `状态` · `参考` · `Prompt` · `设置` · `文件名` · `资产图` · `备注`
- **角色:** `编号` · `角色名` · `重要度` · `造型/状态` · `出现集/场` · `剧本依据` · `制作` · `状态` · `参考` · `Prompt` · `设置` · `文件名` · `资产图` · `备注`
- **道具:** `编号` · `道具名` · `出现集/场` · `出现次数` · `连戏要点` · `状态` · `参考` · `Prompt` · `设置` · `文件名` · `资产图` · `备注`

At creation: `编号` = confirmed ID; `状态` = `待检查`; `制作` = `制作` for primary looks, `仅提示` otherwise; `文件名` = `<编号>.png` for every scene, prop and `制作` character row (empty for `仅提示`), with `\ / : * ? " < > |` and `【】` removed and spaces → `_`; `Prompt`, `设置`, `参考`, `资产图` empty; `备注` = variant hints and state reminders. `状态` runs `待检查` → `已确认` → `Prompt已写` → `已生成` / `生成失败`.

**Create** with the payload on stdin (no temp file in the user's project) and `--styles` inline; style items match the sheets in name, count and order, with ranges computed from each sheet's header order:

```bash
lark-cli sheets +workbook-create --as user --title "<ProjectName>_资产表" \
  --sheets - --styles '{"styles":[
    {"name":"场景","freeze":{"rows":1,"cols":1},
     "cell_styles":[{"range":"A1:K1","font_weight":"bold","background_color":"#F2F4F7","horizontal_alignment":"center","vertical_alignment":"middle"},
                    {"range":"A2:K200","vertical_alignment":"top","word_wrap":"auto-wrap"}],
     "col_sizes":[{"range":"A:A","type":"pixel","size":150},{"range":"D:D","type":"pixel","size":320},{"range":"G:G","type":"pixel","size":460},{"range":"H:H","type":"pixel","size":200},{"range":"I:I","type":"pixel","size":170},{"range":"J:J","type":"pixel","size":260}],
     "row_sizes":[{"range":"1:1","type":"pixel","size":32}]},
    {"name":"角色", ...same shape, that sheet's letters...},
    {"name":"道具", ...same shape, that sheet's letters...}]}' <<'JSON'
{"sheets":[
  {"name":"场景","columns":["编号","场景名","出现集/场","剧本依据","状态","参考","Prompt","设置","文件名","资产图","备注"],
   "data":[["OldLibrary_01","旧图书馆","E1S3 / E2S1","夜晚，木质书架，台灯","待检查","","","","OldLibrary_01.png","",""]]},
  {"name":"角色","columns":[...],"data":[...]},
  {"name":"道具","columns":[...],"data":[...]}
]}
JSON
```

String columns stay text, so IDs and file names stay literal. `--dry-run` first for an unusual payload; `--folder-token <token>` only when the user names a Drive folder. The first sub-sheet replaces the default `Sheet1`. Take the URL and token from the result JSON.

**Read back before the link goes out:** `+workbook-info` shows exactly the three sub-sheets; `+csv-get` on each shows the right headers and a row count equal to the confirmed list. Fix any mismatch, then send the link and ask the user to review: add or remove rows, fix names, adjust `制作`, fill `参考`.

---

## STAGE 3: REVIEW

When the user says the sheet is checked, re-read all three sub-sheets:

```bash
lark-cli sheets +csv-get --as user --url "<url>" --sheet-name "场景"
```

Rows come back prefixed `[row=N]`; map columns from the header row and match rows by `编号`. Summarize in a few lines what differs from your last version (added, removed, renamed, `制作` edits, new `参考`) and carry it forward. A required header (`编号`, `Prompt`, `设置`, `文件名`, `资产图`, `状态`) removed or renamed → add it back at the first free column on the right and tell the user. Set `状态` = `已确认` on rows still at `待检查`; a row switched from `仅提示` to `制作` gets `文件名` = `<编号>.png`. Then ask whether to create the prompts.

---

## STAGE 4: PROMPTS

On yes, one card about references: 全部按推荐 (recommended: filled `参考` cells are used, and the plate, scene mode, film colour and look all take the recommended option without further confirmation) / I'll provide more references (images, a film or series, a style note), and `jy-assets-prompt` asks its own stops as usual. That answer is the authorization `jy-assets-prompt` needs:

- A filled `参考` cell is the user's reference for that asset and outranks 按推荐 for it; a named film, director or style ("王家卫风格") is a research target for `jy-assets-prompt`'s colour and look rules, translated into visible palette and light, never a word in the prompt.
- More references: collect them (images through the host's attachment channel), pass them per asset or for the whole project as the user says, and note them briefly in `参考` ("图片见附件", a film, a style note).
- 按推荐 for the rest: `jy-assets-prompt` takes each recommended option (3/4 master plate, recommended scene mode, proposed film colour, look; anamorphic off unless asked), still runs its analysis and research, and states its assumptions.

Invoke `jy-assets-prompt`, read it in full, and run its line per asset: scenes → scene line, characters with `制作` = `制作` → character line, props → general line. IDs and names come from the sheet. Under 全部按推荐 its stops become stated defaults (proposals shown briefly, no waiting); otherwise its proposals and stops happen in chat as usual. The finished prompts go into the sheet, with a compact summary in chat. Write each asset's settings in short form into `设置` (model role · frame · generation input, from its settings note: `Seedream 5.0 Pro · 21:9 · text-only`).

Write in batches of up to 100 targeted cells (column letters below assume the default layout; always compute them from the current header row):

```bash
lark-cli sheets +cells-set --as user --url "<url>" --writes - <<'JSON'
[{"sheet_name":"场景","range":"G2","cells":[[{"value":"<prompt text>"}]]},
 {"sheet_name":"场景","range":"E2","cells":[[{"value":"Prompt已写"}]]}]
JSON
```

The `Prompt` cell holds the English prompt exactly as delivered: one plain paragraph, no `【Name】` label, markdown or platform parameters. A `Prompt` cell the user already filled → ask before overwriting. Read back `Prompt` and `状态` and compare (row count; first, middle and last rows; exact text of the last); fix mismatches. Then show a compact summary and the link.

---

## STAGE 5: GENERATION

This spends real credits on a third-party platform; nothing starts without the user's yes.

**Ask:** auto-generate, 1 round, no repeats (recommended) / let me check or edit the prompts first (stop; they come back) / I'll make the images myself (manual path). One round = one submission and one image per asset, no re-rolls, no second round unless asked.

**Detect** (read-only, run together, report found / logged in / credits):

| Tool | Installed | Logged in / credits |
|---|---|---|
| Dreamina (即梦) CLI | `command -v dreamina` or `~/.local/bin/dreamina` | `dreamina user_credit` |
| LibTV CLI | `command -v libtv` or `~/.libtv/libtv` | `libtv account info` exits 0 |
| Higgsfield CLI | `command -v higgsfield` | `higgsfield account` |
| Higgsfield MCP or another image MCP | the host's MCP servers and tools (`https://mcp.higgsfield.ai/mcp`, or any image-generation tool) | its own account call, if any |

Never install or log in on your own. Nothing usable → say so and offer, on yes (login always needs the user, by phone or browser): Dreamina `curl -fsSL https://jimeng.jianying.com/cli | bash`, `dreamina login --headless` (scan with Douyin), `dreamina login checklogin --device_code=<code> --poll=30` · LibTV `curl -fL "https://liblibai-web-static.liblib.cloud/cli/latest/install-libtv-cli.sh" | sh`, `libtv login web --open` · Higgsfield `npm i -g @higgsfield/cli`, `higgsfield auth login` (paid plan), or add the MCP URL in the host's settings · or the manual path.

**Platform and settings.** One usable tool → propose it; several → ask (recommend the one with credits and the best model fit). Model and frame per asset come from its `设置` cell, mapped to the closest model the platform really lists (`dreamina text2image -h`, `libtv model search --type image`, `higgsfield model list`); tell the user each mapping. Default resolution 2K. Design-image binding follows the settings note (Film-still text-only unless the user asked; Standard attaches the supplied design image). Ratio, resolution and model are platform settings, never prompt text. Then one card: start generating N images on `<platform>` with `<models>` into `<folder>` (recommended; default `./<ProjectName>_assets`, created if missing) / change platform, models or folder.

**Job list:** re-read the sheet. A job is a row with `编号` and `Prompt` filled, `制作` ≠ `仅提示` (scenes and props always count), `资产图` empty and `状态` neither `已生成` nor `生成失败` (failed rows come back only when the user asks to retry them). An ID whose manifest status is `submitted` is not resubmitted: query its saved job ID and download the result. Report rows skipped for an empty `Prompt`.

**Run.** Flags change between versions: run `<cli> <subcommand> --help` before the first call and trust it over these examples. Pass prompts from a file or variable, never inline (they contain quotes). One image per job: set the count flag to 1 where `--help` shows one; if several come back, keep the first as the asset and leave the rest in `_raw/<ID>/`, telling the user. Submit without wait or poll flags where the CLI allows, record the returned ID, then poll or query it; if a CLI returns the ID only after waiting, record it the moment it returns.

```bash
# Dreamina: success = a submit_id with gen_status querying or success; model from -h (Seedream 5.0 Pro = 5.0Pro)
dreamina text2image --prompt="$(cat prompt.txt)" --ratio=16:9 --resolution_type=2k --model_version=<v>
dreamina query_result --submit_id=<submit_id> --download_dir=<folder>/_raw/<ID> --poll=30
# LibTV: tell the user it creates a canvas on their account; keep the UUID and pass -p on every call
libtv project create "<ProjectName>_assets"
libtv node create "<ID>" -t image --prompt "$(cat prompt.txt)" --set "model=<model>" --set ratio=16:9 --set quality=2K -p <UUID> --run
libtv download --help
# Higgsfield CLI: job types include gpt_image_2_5, nano_banana_2 (Nano Banana Pro), seedream_v5_lite
higgsfield generate create <job_set_type> --prompt "$(cat prompt.txt)" --aspect_ratio 16:9 --resolution 2k --wait --json
```

Higgsfield CLI or any MCP tool: read the result URL (`higgsfield generate get <job_id> --json` if needed) and download with `curl -fL -o`.

**Run rules.**
- `<folder>/manifest.json`: a list of `{id, type, platform, model, job_id, status, file, uploaded}`, status `submitted` / `done` / `failed`; write `job_id` right after submitting, before waiting.
- Before each submission check the manifest and the sheet; never resubmit an ID that is `submitted` or `done` (an interrupted run resumes safely). A timeout or a job still querying → query the same job ID again. Resubmit once only when the platform reports the job failed or no ID came back, writing the new `job_id` before waiting; a second failure → `生成失败`, and go on.
- Sequential, or at most 3 in parallel; use the platform's own wait or poll flags.
- Stop and ask on exhausted credits, an expired login, or a compliance confirmation (Dreamina `AigcComplianceConfirmationRequired`).

**Name and verify.** Each job downloads into its own `<folder>/_raw/<ID>/`. Check it there: larger than 0, opens as an image (`file`, or `sips -g pixelWidth -g pixelHeight`), roughly the asked ratio, and its real format; a format that differs from the planned extension (`.jpg` for `.png`) keeps its bytes and takes the real extension, updating the row's `文件名` and the manifest's `file`. Then move it to `<folder>/<文件名>` exactly and remove the empty `_raw`. No two assets share a file name.

**Upload,** one image per cell, cwd = the download folder:

```bash
lark-cli sheets +cells-set-image --as user --url "<url>" --sheet-name "场景" --range "J2" --image "./OldLibrary_01.png"
lark-cli sheets +rows-resize --as user --url "<url>" --sheet-name "场景" --range "2:<lastRow>" --height 180
lark-cli sheets +cols-resize --as user --url "<url>" --sheet-name "场景" --range "J" --width 260
```

The range is that row's `资产图` cell (letter from the current header row, row by `编号`; `J2` is the default layout); resize once per sheet after the first uploads. Verify with `+cells-get` that the cell holds an embedded image (ambiguous → rely on `ok: true` and ask the user to look at the first one). Set `状态` = `已生成` (or `生成失败` with the reason in `备注`, without overwriting user text) and mark `uploaded` in the manifest. Re-read the sheet: every generated row has image, name and status.

**Manual path:** the user saves images into one folder named exactly as `文件名`. When ready: scan, match by name (exact, then case-insensitive), report unmatched and extra files, verify and upload as above.

**Report** in the user's language: done / failed / skipped counts, folder path and ID → file list, sheet link, credits used if shown, each failure with its reason. Offer next steps (revise one asset through `jy-assets-prompt` and regenerate it, produce `仅提示` looks, add angles or variants); any new generation needs the user's yes.

---

## SAFETY

Creating the sheet, writing prompts, uploading, spending credits, installing or logging in: each only after the user's own yes, given in their request or at that stage's question (GATES). Never delete sheets, rows or cells; never clear or overwrite a user-filled cell without asking.

---

## CHECKLIST

- [ ] Scope chosen by the user; in-scope text read in full; counts stated; project name stated
- [ ] List confirmed before Feishu; scene / character / prop rules and ID formats followed; nothing invented
- [ ] Each gate asked separately and answered by the user, in their request or at the question; 全部按推荐 waives only what its option names
- [ ] lark-cli rules: skills read, `--as user` on sheets and drive commands, `ok: true` checked, no `--yes`
- [ ] Sheet layout and headers exact; `文件名` filled for every produced row; read back after creation
- [ ] Sheet re-read after review and before every write; cells found by header and `编号`; no user cell overwritten
- [ ] Prompts came from `jy-assets-prompt` (filled `参考` cells honoured), written as plain paragraphs with `设置` filled, read back
- [ ] Detection read-only; nothing installed or logged in without a yes; confirmation card before spending; stop on credits, login or compliance
- [ ] One submission and one image per asset; ID recorded before waiting; timeouts re-queried; `submitted`, `done` and `生成失败` IDs never resubmitted without the user
- [ ] Files verified in `_raw`, real extension kept; names identical in the sheet, the folder and the manifest; images embedded and statuses set
- [ ] Report with counts, folder, ID → file list, link, credits, failures; manual path matched by file name when used
