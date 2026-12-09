"""Pure checks for the pipeline doors: stage exit checks, submit interlock, file acceptance, notices.

No CLI here. state.py calls these functions and owns all reads and writes of the state files.
Every problem or warning is {"code", "id", "message", "fix", "hint"}; fix is auto|owner|paid|user.
"""
import datetime
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import read_json, sha256_file  # noqa: E402

STAGES = [
    ("S0_setup", [], False),
    ("S1_asset_list", ["S0_setup", "G0"], False),
    ("S2_asset_prompts", ["G1"], False),
    ("S3_asset_images", ["G2"], False),
    ("S3b_director", ["G1"], False),
    ("S4_character_refine", ["S3_asset_images"], False),
    ("S5_review_gapfill", ["S4_character_refine", "S3b_director"], False),
    ("S6_segment_prompts", ["G3"], False),
    ("S7_samples", ["G4"], False),
    ("S7b_music_prompts", ["G4"], False),
    ("S8_rough_cut", ["S7_samples"], False),
    ("S9_music_edit", ["G5", "S7b_music_prompts"], False),
    ("S10_promote", ["G5"], True),
]
STAGE_DEPS = {sid: deps for sid, deps, _ in STAGES}
OPTIONAL = {sid for sid, _, opt in STAGES if opt}
SKIPPABLE = {"S7b_music_prompts", "S9_music_edit", "S10_promote"}
GATES = {"G0": "S0_setup", "G1": "S1_asset_list", "G2": "S2_asset_prompts", "G3": "S5_review_gapfill",
         "G4": "S6_segment_prompts", "G5": "S8_rough_cut", "G_final": "S9_music_edit"}
BUDGET_GATES = ("G2", "G4")
STAGE_STATUSES = ["pending", "in_progress", "awaiting_user", "done", "skipped", "stale"]
GATE_STATUSES = ["pending", "approved", "rejected"]
JOB_STATUSES = ["planned", "saved", "submitted", "done", "failed", "accepted", "rejected", "stale"]
ASSET_KINDS = ("scene", "character", "prop")
IMAGE_KINDS = ("scene", "character", "prop", "texture_board", "character_sheet", "posmap_frame", "posmap_lineart")
VIDEO_KINDS = ("segment", "final")
KIND_STAGE = {"scene": "S3_asset_images", "character": "S3_asset_images", "prop": "S3_asset_images",
              "texture_board": "S4_character_refine", "character_sheet": "S4_character_refine",
              "segment": "S7_samples", "posmap_frame": "S7_samples", "posmap_lineart": "S7_samples",
              "final": "S10_promote", "music": "S9_music_edit"}
STAGE_BUDGET = {"S3_asset_images": "G2", "S4_character_refine": "G2", "S5_review_gapfill": "G2",
                "S7_samples": "G4", "S10_promote": "promote"}
REFS_KINDS = ("texture_board", "character_sheet", "posmap_lineart", "segment")
DOWNLOAD_CODES = ("E_MISSING", "E_EMPTY", "E_DECODE")
SAMPLE_NOTICE = "platform keeps samples for a limited time (7 days at most when this was written)"

FIX = {
    "E_DEPS": ("user", "Finish the stages or approve the gates this stage waits for."),
    "E_NO_SCRIPT": ("auto", "Put the script file under 00_input/script/."),
    "E_PREFLIGHT": ("user", "Fix the environment error preflight reported, then rerun it into state/preflight.json."),
    "E_NO_LEDGER": ("auto", "Record the skill versions with state.py skills."),
    "W_REF_NOTES": ("auto", "Write 00_input/ref_film/ref_notes.md describing the reference film."),
    "E_NO_SHEET": ("auto", "Create or attach the asset sheet and record it under sheet.*."),
    "E_NO_CANVAS": ("auto", "Set canvas.project_id to this project's Dreamina canvas."),
    "E_NO_ASSETS": ("owner", "Return to the asset list and add asset jobs."),
    "E_PROMPT": ("owner", "Revise the prompt through the owning skill and save it to the job's prompt_file."),
    "E_SETTINGS": ("auto", "Fill the job settings with model, ratio and resolution."),
    "E_NOT_SAVED": ("auto", "Save the node on the canvas and record node_id with status saved."),
    "E_NO_QUOTE": ("auto", "Record the platform quote for this job."),
    "E_PENDING": ("auto", "Finish or wait for this job before the stage can close."),
    "E_FILE": ("auto", "Accept the file again so it matches the recorded one."),
    "W_FAILED": ("paid", "Generate a replacement for this failed job."),
    "E_NO_DRAFT": ("owner", "Write the director draft through the director skill."),
    "W_FALLBACK": ("owner", "Attach a character sheet or keep the portrait fallback on purpose."),
    "E_NO_VIDEO_REF": ("owner", "Give this character a sheet or a video reference."),
    "E_NO_REVIEW": ("auto", "Draw the contact sheets with media.py sheet into 01_assets/review/."),
    "E_NO_SEGMENTS": ("owner", "Plan the segments through the segment prompt stage."),
    "E_ORDER": ("auto", "Give every segment a unique order."),
    "E_DURATION_CAP": ("owner", "Shorten the segment to the duration cap."),
    "E_REFS_PLAN": ("owner", "Give the segment refs that are good jobs (characters need a video reference)."),
    "E_POSMAP_CHAIN": ("auto", "Point the posmap chain at jobs that exist and come earlier in the order."),
    "E_COVERAGE": ("owner", "Fix the shot ranges so the draft is covered exactly once."),
    "W_COVERAGE_UNCHECKED": ("owner", "Add shots [first, last] to the segments to check coverage."),
    "E_NO_CUE_SHEET": ("owner", "Write the cue sheet through the music skill."),
    "E_CUES": ("auto", "Fix 05_music/cues.json to schema jy-cues/1 and existing segment ids."),
    "E_CUE_PROMPT": ("auto", "Save the music prompt for this cue under 05_music/prompts/."),
    "E_NO_PLAN": ("auto", "Run edit_plan.py build."),
    "E_PLAN": ("auto", "Fix the edit plan as validate reports, or rebuild it."),
    "E_PLAN_STALE": ("auto", "Rebuild the edit plan from the accepted segments."),
    "E_NO_TIMELINE": ("auto", "Build the timeline (resolve_build.py build) or export the XML (export_xml.py) from the current plan."),
    "E_NO_MUSIC_PLAN": ("auto", "Run edit_plan.py music with the cues."),
    "E_NOT_CONFORMED": ("auto", "Run music_conform.py conform."),
    "W_CUE_MISSING": ("owner", "Supply a music file for this cue or drop it."),
    "E_NO_MUSIC_TIMELINE": ("auto", "Lay the music (resolve_build.py music) or export the XML again."),
    "W_NO_FINAL": ("paid", "Generate the final for this segment if it should be promoted."),
    "E_GATE": ("user", "Approve the gate this stage waits for, after its stage is done."),
    "E_BUDGET": ("user", "Ask the user to approve more credit for this stage."),
    "E_STATUS": ("auto", "Follow the hint for the job's current status."),
    "E_REFS": ("auto", "Bind the references again and read the node back until refs match."),
    "E_JOB_DEPS": ("auto", "Wait until the jobs this one depends on are done."),
    "E_REROLL": ("user", "Ask the user before generating this job again."),
    "E_NO_NODE": ("auto", "Save the node on the canvas and record node_id and canvas_id."),
    "E_CANVAS": ("auto", "Save the node on the project's canvas."),
    "E_KIND": ("paid", "Generate a file of the expected kind."),
    "E_RATIO": ("paid", "Generate at the job's ratio."),
    "E_DURATION": ("paid", "Generate at the job's duration."),
    "E_SMALL": ("paid", "Generate at a larger resolution."),
    "E_MISSING": ("auto", "Download the file again; the job stays submitted."),
    "E_EMPTY": ("auto", "Download the file again; the job stays submitted."),
    "E_DECODE": ("auto", "Download the file again; the job stays submitted."),
    "W_BLACK": ("paid", "Generate again: the clip is almost black."),
    "W_FROZEN": ("paid", "Generate again: the clip does not move."),
    "W_NO_AUDIO": ("paid", "Generate again with audio, or set silent_ok on the job."),
    "W_SILENT": ("paid", "Generate again with audible sound, or set silent_ok on the job."),
}


def issue(code, id_, message):
    fix, hint = FIX[code]
    return {"code": code, "id": id_, "message": message, "fix": fix, "hint": hint}


def now_utc():
    return datetime.datetime.now(datetime.timezone.utc)


def jobs_of(manifest, kinds=None, stage=None):
    return [j for j in manifest["jobs"] if (kinds is None or j["kind"] in kinds)
            and (stage is None or j.get("stage") == stage)]


def job_by_id(manifest, ident):
    for job in manifest["jobs"]:
        if job["id"] == ident:
            return job
    return None


def is_good(job):
    return job["status"] in ("done", "accepted")


def is_pending(job):
    return job["status"] in ("planned", "saved", "submitted", "stale")


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def sort_key(job):
    return (job.get("order") is None, job.get("order") or 0, job["id"])


def file_problem(project, job):
    rel = job.get("file")
    if not rel:
        return issue("E_FILE", job["id"], "no file recorded for this job")
    path = os.path.join(project, rel)
    if not os.path.isfile(path):
        return issue("E_FILE", job["id"], "file missing: %s" % rel)
    stat = os.stat(path)
    if job.get("file_size") == stat.st_size and job.get("file_mtime") == stat.st_mtime:
        return None
    if job.get("sha256") and sha256_file(path) == job["sha256"]:
        return None
    return issue("E_FILE", job["id"], "file changed since it was accepted: %s" % rel)


def status_problems(project, job, problems, warnings):
    if is_pending(job):
        problems.append(issue("E_PENDING", job["id"], "job %s is %s" % (job["id"], job["status"])))
    elif is_good(job):
        problem = file_problem(project, job)
        if problem:
            problems.append(problem)
    elif job["status"] in ("failed", "rejected"):
        warnings.append(issue("W_FAILED", job["id"], "job %s is %s: %s" % (job["id"], job["status"],
                                                                         job.get("note") or "")))


def check_stage(project, state, manifest, stage):
    handler = STAGE_CHECKS.get(stage)
    problems, warnings = handler(project, state, manifest) if handler else ([], [])
    return problems, warnings


def _s0(project, state, manifest):
    problems, warnings = [], []
    script_dir = os.path.join(project, "00_input", "script")
    has_script = any(os.path.getsize(os.path.join(root, f)) > 0
                     for root, _, files in os.walk(script_dir) for f in files)
    if not has_script:
        problems.append(issue("E_NO_SCRIPT", "S0_setup", "no non-empty script file under 00_input/script/"))
    preflight = os.path.join(project, "state", "preflight.json")
    if not os.path.isfile(preflight):
        problems.append(issue("E_PREFLIGHT", "S0_setup", "state/preflight.json is missing"))
    else:
        report = read_json(preflight)
        errors = [p["code"] for p in report.get("problems", []) if p.get("level") == "error"]
        if errors:
            problems.append(issue("E_PREFLIGHT", "S0_setup", "preflight errors: %s" % ", ".join(errors)))
    if not state.get("skills"):
        problems.append(issue("E_NO_LEDGER", "S0_setup", "no skill versions recorded (state.skills is empty)"))
    notes = os.path.join(project, "00_input", "ref_film", "ref_notes.md")
    if state["inputs"].get("ref_films") and not (os.path.isfile(notes) and os.path.getsize(notes) > 0):
        warnings.append(issue("W_REF_NOTES", "S0_setup", "reference films recorded but no ref_notes.md"))
    return problems, warnings


def _s1(project, state, manifest):
    sheet = state.get("sheet") or {}
    kind = sheet.get("kind")
    if kind is None:
        return [issue("E_NO_SHEET", "S1_asset_list", "sheet.kind is not set")], []
    if kind == "local" and not (sheet.get("path") and os.path.isfile(os.path.join(project, sheet["path"]))):
        return [issue("E_NO_SHEET", "S1_asset_list", "local sheet file missing")], []
    if kind == "feishu" and not sheet.get("url"):
        return [issue("E_NO_SHEET", "S1_asset_list", "feishu sheet has no url")], []
    return [], []


def _s2(project, state, manifest):
    problems, warnings = [], []
    if not (state.get("canvas") or {}).get("project_id"):
        problems.append(issue("E_NO_CANVAS", "S2_asset_prompts", "canvas.project_id is not set"))
    assets = jobs_of(manifest, ASSET_KINDS)
    if not assets:
        problems.append(issue("E_NO_ASSETS", "S2_asset_prompts", "no asset jobs"))
    for job in assets:
        problems += prompt_problems(project, job, "S2_asset_prompts")
        settings = job.get("settings") or {}
        if not all(k in settings for k in ("model", "ratio", "resolution")):
            problems.append(issue("E_SETTINGS", job["id"], "settings lack model, ratio or resolution"))
        if job["status"] == "planned" or not job.get("node_id"):
            problems.append(issue("E_NOT_SAVED", job["id"], "job %s is not saved on the canvas" % job["id"]))
        if not is_number(job.get("quote")):
            problems.append(issue("E_NO_QUOTE", job["id"], "no numeric quote recorded"))
    return problems, warnings


def prompt_problems(project, job, stage):
    rel = job.get("prompt_file")
    if not rel:
        return [issue("E_PROMPT", job["id"], "prompt_file is not set")]
    path = os.path.join(project, rel)
    if not os.path.isfile(path) or os.path.getsize(path) == 0:
        return [issue("E_PROMPT", job["id"], "prompt file missing or empty: %s" % rel)]
    return []


def _s3(project, state, manifest):
    problems, warnings = [], []
    for job in jobs_of(manifest, ASSET_KINDS):
        status_problems(project, job, problems, warnings)
    return problems, warnings


def _s3b(project, state, manifest):
    folder = os.path.join(project, "02_director")
    has_draft = any(f.endswith(".md") and os.path.getsize(os.path.join(root, f)) > 0
                    for root, _, files in os.walk(folder) for f in files) if os.path.isdir(folder) else False
    if not has_draft:
        return [issue("E_NO_DRAFT", "S3b_director", "no non-empty director draft under 02_director/")], []
    return [], []


def _sheet_ok(manifest, job):
    sheet = job_by_id(manifest, job["id"] + ".sheet")
    return sheet is not None and is_good(sheet)


def _s4(project, state, manifest):
    problems, warnings = [], []
    for job in jobs_of(manifest, ("texture_board", "character_sheet")):
        status_problems(project, job, problems, warnings)
    for job in jobs_of(manifest, ("character",)):
        if not is_good(job):
            continue
        if _sheet_ok(manifest, job):
            continue
        if job.get("video_ref") == "portrait":
            warnings.append(issue("W_FALLBACK", job["id"], "character %s uses the portrait fallback" % job["id"]))
        else:
            problems.append(issue("E_NO_VIDEO_REF", job["id"], "character %s has no good sheet and no fallback"
                                  % job["id"]))
    return problems, warnings


def _s5(project, state, manifest):
    problems, warnings = [], []
    review = os.path.join(project, "01_assets", "review")
    has_review = os.path.isdir(review) and any(os.path.isfile(os.path.join(review, f)) for f in os.listdir(review))
    if not has_review:
        problems.append(issue("E_NO_REVIEW", "S5_review_gapfill", "no review file under 01_assets/review/"))
    for job in jobs_of(manifest, ASSET_KINDS + ("texture_board", "character_sheet")):
        if is_pending(job):
            problems.append(issue("E_PENDING", job["id"], "job %s is %s" % (job["id"], job["status"])))
    return problems, warnings


def _segments(manifest):
    return sorted(jobs_of(manifest, ("segment",)), key=sort_key)


def _s6(project, state, manifest):
    problems, warnings = [], []
    segments = _segments(manifest)
    if not segments:
        return [issue("E_NO_SEGMENTS", "S6_segment_prompts", "no segment jobs")], []
    cap = (state.get("settings") or {}).get("video", {}).get("max_duration")
    orders = [s.get("order") for s in segments]
    for seg in segments:
        if seg.get("order") is None or orders.count(seg.get("order")) > 1:
            problems.append(issue("E_ORDER", seg["id"], "segment %s has a missing or duplicate order" % seg["id"]))
        problems += prompt_problems(project, seg, "S6_segment_prompts")
        duration = seg.get("duration")
        if not is_number(duration) or (is_number(cap) and duration > cap):
            problems.append(issue("E_DURATION_CAP", seg["id"], "segment %s duration %s is not within %s s"
                                  % (seg["id"], duration, cap)))
        problems += refs_plan_problems(manifest, seg)
        problems += posmap_problems(manifest, seg)
        if seg["status"] == "planned" or not seg.get("node_id"):
            problems.append(issue("E_NOT_SAVED", seg["id"], "segment %s is not saved on the canvas" % seg["id"]))
        if not is_number(seg.get("quote")):
            problems.append(issue("E_NO_QUOTE", seg["id"], "no numeric quote recorded"))
    cov_problems, cov_warnings = coverage(segments, state.get("inputs", {}).get("draft_shots"))
    return problems + cov_problems, warnings + cov_warnings


def refs_plan_problems(manifest, seg):
    refs = seg.get("refs")
    if not refs or not isinstance(refs, list):
        return [issue("E_REFS_PLAN", seg["id"], "segment %s has no refs" % seg["id"])]
    out = []
    for ref in refs:
        target = job_by_id(manifest, ref)
        if target is None:
            out.append(issue("E_REFS_PLAN", seg["id"], "ref %s is not a job" % ref))
        elif not is_good(target):
            out.append(issue("E_REFS_PLAN", seg["id"], "ref %s is %s, not good" % (ref, target["status"])))
        elif target["kind"] == "character" and not (_sheet_ok(manifest, target) or target.get("video_ref") == "portrait"):
            out.append(issue("E_REFS_PLAN", seg["id"], "character ref %s has no video reference" % ref))
    return out


def posmap_problems(manifest, seg):
    out = []
    own_order = seg.get("order")
    for dep in seg.get("depends_on") or []:
        if not dep.endswith(".lineart"):
            continue
        lineart = job_by_id(manifest, dep)
        if lineart is None or lineart["kind"] != "posmap_lineart":
            out.append(issue("E_POSMAP_CHAIN", seg["id"], "%s is not a posmap_lineart job" % dep))
            continue
        frames = [job_by_id(manifest, d) for d in lineart.get("depends_on") or []]
        frames = [f for f in frames if f is not None and f["kind"] == "posmap_frame"]
        if not frames:
            out.append(issue("E_POSMAP_CHAIN", seg["id"], "%s does not depend on a posmap_frame" % dep))
            continue
        for frame in frames:
            for src_id in frame.get("depends_on") or []:
                src = job_by_id(manifest, src_id)
                if src is None or src["kind"] != "segment" or src.get("order") is None \
                        or own_order is None or src["order"] >= own_order:
                    out.append(issue("E_POSMAP_CHAIN", seg["id"],
                                     "posmap source %s does not come earlier in the order" % src_id))
    return out


def coverage(segments, draft_shots):
    shotted = [s for s in segments if "shots" in s]
    if not shotted:
        return [], [issue("W_COVERAGE_UNCHECKED", "S6_segment_prompts", "no segment has shots; coverage not checked")]
    if len(shotted) < len(segments):
        missing = [s["id"] for s in segments if "shots" not in s]
        return [issue("E_COVERAGE", "S6_segment_prompts", "segments without shots: %s" % ", ".join(missing))], []
    problems = []
    expected = 1
    for seg in segments:
        shots = seg["shots"]
        if not (isinstance(shots, list) and len(shots) == 2 and all(isinstance(x, int) for x in shots)
                and shots[1] >= shots[0]):
            problems.append(issue("E_COVERAGE", seg["id"], "shots of %s must be [first, last]" % seg["id"]))
            continue
        first, last = shots
        if first > expected:
            problems.append(issue("E_COVERAGE", seg["id"], "gap before %s: shots %d-%d not covered"
                                  % (seg["id"], expected, first - 1)))
        elif first < expected:
            problems.append(issue("E_COVERAGE", seg["id"], "overlap at %s: shot %d covered twice"
                                  % (seg["id"], first)))
        expected = last + 1
    if draft_shots is not None and expected - 1 != draft_shots:
        problems.append(issue("E_COVERAGE", "S6_segment_prompts", "shots end at %d, draft ends at %s"
                              % (expected - 1, draft_shots)))
    return problems, []


def _s7(project, state, manifest):
    problems, warnings = [], []
    for seg in _segments(manifest):
        status_problems(project, seg, problems, warnings)
    for job in jobs_of(manifest, ("posmap_frame", "posmap_lineart")):
        if is_pending(job):
            problems.append(issue("E_PENDING", job["id"], "job %s is %s" % (job["id"], job["status"])))
    return problems, warnings


def _cues(project, manifest):
    path = os.path.join(project, "05_music", "cues.json")
    if not os.path.isfile(path):
        return None, [issue("E_CUES", "S7b_music_prompts", "05_music/cues.json is missing")]
    try:
        doc = read_json(path)
    except ValueError:
        return None, [issue("E_CUES", "S7b_music_prompts", "05_music/cues.json is not valid JSON")]
    if doc.get("schema") != "jy-cues/1" or not isinstance(doc.get("cues"), list):
        return None, [issue("E_CUES", "S7b_music_prompts", "cues.json does not have schema jy-cues/1")]
    segment_ids = {j["id"] for j in jobs_of(manifest, ("segment",))}
    problems = []
    for cue in doc["cues"]:
        ident = cue.get("cue", "?")
        if "in" not in cue or "out" not in cue:
            problems.append(issue("E_CUES", "S7b_music_prompts", "cue %s lacks in or out" % ident))
        anchors = [cue.get("in", {}), cue.get("out", {}), (cue.get("hit") or {}).get("at", {})]
        for anchor in anchors:
            for key in ("segment", "start_of", "end_of"):
                if key in anchor and anchor[key] not in segment_ids:
                    problems.append(issue("E_CUES", "S7b_music_prompts",
                                          "cue %s names unknown segment %s" % (ident, anchor[key])))
    return doc, problems


def _s7b(project, state, manifest):
    problems = []
    cue_sheet = os.path.join(project, "05_music", "cue_sheet.md")
    if not (os.path.isfile(cue_sheet) and os.path.getsize(cue_sheet) > 0):
        problems.append(issue("E_NO_CUE_SHEET", "S7b_music_prompts", "05_music/cue_sheet.md is missing or empty"))
    doc, cue_problems = _cues(project, manifest)
    problems += cue_problems
    if doc:
        for cue in doc["cues"]:
            prompt = os.path.join(project, "05_music", "prompts", "%s.txt" % cue.get("cue", ""))
            if not (os.path.isfile(prompt) and os.path.getsize(prompt) > 0):
                problems.append(issue("E_CUE_PROMPT", "S7b_music_prompts",
                                      "no music prompt for cue %s" % cue.get("cue", "?")))
    return problems, []


def newer_than(path, reference):
    return os.path.isfile(path) and os.path.getmtime(path) >= reference


def _plan_path(project):
    return os.path.join(project, "04_edit", "edit_plan.json")


def _s8(project, state, manifest):
    from edit_plan import check_plan
    plan_file = _plan_path(project)
    if not os.path.isfile(plan_file):
        return [issue("E_NO_PLAN", "S8_rough_cut", "04_edit/edit_plan.json is missing")], []
    plan = read_json(plan_file)
    problems = []
    plan_problems, _ = check_plan(plan)
    for item in plan_problems:
        problems.append(issue("E_PLAN", "S8_rough_cut", "%s: %s" % (item["code"], item["message"])))
    good = [j for j in _segments(manifest) if is_good(j)]
    video_ids = [it["id"] for it in plan.get("video", [])]
    if video_ids != [j["id"] for j in good]:
        problems.append(issue("E_PLAN_STALE", "S8_rough_cut", "plan segments %s differ from accepted segments %s"
                              % (video_ids, [j["id"] for j in good])))
    else:
        for item, job in zip(plan["video"], good):
            if job.get("sha256") and job["sha256"] not in (item.get("origin_sha256"), item.get("sha256")):
                problems.append(issue("E_PLAN_STALE", "S8_rough_cut",
                                      "plan item %s was built from another file" % item["id"]))
    plan_mtime = os.path.getmtime(plan_file)
    build_result = os.path.join(project, "04_edit", "build_result.json")
    timeline_ok = False
    if os.path.isfile(build_result) and os.path.getmtime(build_result) >= plan_mtime:
        timeline_ok = not read_json(build_result).get("mismatches")
    edit_dir = os.path.join(project, "04_edit")
    if not timeline_ok and any(f.endswith(".xml") and newer_than(os.path.join(edit_dir, f), plan_mtime)
                               for f in os.listdir(edit_dir)):
        timeline_ok = True
    if not timeline_ok:
        problems.append(issue("E_NO_TIMELINE", "S8_rough_cut", "no timeline built from the current plan"))
    return problems, []


def _s9(project, state, manifest):
    problems, warnings = [], []
    doc, _ = _cues(project, manifest)
    plan_file = _plan_path(project)
    plan = read_json(plan_file) if os.path.isfile(plan_file) else {"music": []}
    entries = plan.get("music", [])
    if doc and doc.get("cues") and not entries:
        problems.append(issue("E_NO_MUSIC_PLAN", "S9_music_edit", "cues exist but the plan has no music"))
    conformed = []
    for entry in entries:
        cue = entry.get("cue", "?")
        if entry.get("source") is None:
            warnings.append(issue("W_CUE_MISSING", "S9_music_edit", "cue %s has no source file" % cue))
            continue
        path = os.path.join(project, entry["file"]) if entry.get("file") and not os.path.isabs(entry["file"]) \
            else entry.get("file")
        if not path or not os.path.isfile(path):
            problems.append(issue("E_NOT_CONFORMED", "S9_music_edit", "cue %s is not conformed" % cue))
        else:
            conformed.append(os.path.getmtime(path))
    if conformed:
        newest = max(conformed)
        music_result = os.path.join(project, "04_edit", "music_result.json")
        ok = os.path.isfile(music_result) and os.path.getmtime(music_result) >= newest \
            and not read_json(music_result).get("mismatches")
        edit_dir = os.path.join(project, "04_edit")
        if not ok and any(f.endswith(".xml") and newer_than(os.path.join(edit_dir, f), newest)
                          for f in os.listdir(edit_dir)):
            ok = True
        if not ok:
            problems.append(issue("E_NO_MUSIC_TIMELINE", "S9_music_edit", "no music timeline newer than the conformed files"))
    return problems, warnings


def _s10(project, state, manifest):
    problems, warnings = [], []
    for job in jobs_of(manifest, ("final",)):
        if is_pending(job):
            problems.append(issue("E_PENDING", job["id"], "final %s is %s" % (job["id"], job["status"])))
    for seg in _segments(manifest):
        if not is_good(seg):
            continue
        finals = [f for f in jobs_of(manifest, ("final",)) if seg["id"] in (f.get("depends_on") or []) and is_good(f)]
        if not finals:
            warnings.append(issue("W_NO_FINAL", seg["id"], "segment %s has no good final" % seg["id"]))
    return problems, warnings


STAGE_CHECKS = {
    "S0_setup": _s0, "S1_asset_list": _s1, "S2_asset_prompts": _s2, "S3_asset_images": _s3,
    "S3b_director": _s3b, "S4_character_refine": _s4, "S5_review_gapfill": _s5, "S6_segment_prompts": _s6,
    "S7_samples": _s7, "S7b_music_prompts": _s7b, "S8_rough_cut": _s8, "S9_music_edit": _s9,
    "S10_promote": _s10,
}


def stage_budget_key(job):
    return STAGE_BUDGET.get(job.get("stage") or KIND_STAGE.get(job["kind"], ""))


def submit_problems(project, state, manifest, ids, budgets, reroll_setting):
    """Return (problems, plan) for an all-or-nothing submit over ids. plan maps id -> job and quote."""
    problems = []
    jobs, plan = {}, {}
    for ident in ids:
        job = job_by_id(manifest, ident)
        if job is None:
            problems.append(issue("E_STATUS", ident, "no job %s" % ident))
            continue
        jobs[ident] = job
    for ident, job in jobs.items():
        problems += _submit_one(project, state, manifest, job, budgets, reroll_setting)
    if problems:
        return problems, {}
    totals = {}
    for ident, job in jobs.items():
        key = stage_budget_key(job)
        totals[key] = totals.get(key, 0) + job["quote"]
    for key, extra in totals.items():
        if key is None:
            continue
        entry = budgets.get(key) or {}
        approved = entry.get("approved")
        committed = entry.get("committed") or 0
        if approved is None or committed + extra > approved:
            problems.append(issue("E_BUDGET", key, "budget %s: approved %s, committed %s, this call %s"
                                  % (key, approved, committed, extra)))
    if problems:
        return problems, {}
    return [], {ident: {"job": job, "quote": job["quote"], "key": stage_budget_key(job)}
                for ident, job in jobs.items()}


def _submit_one(project, state, manifest, job, budgets, reroll_setting):
    ident = job["id"]
    out = []
    if job["status"] != "saved":
        out.append(issue("E_STATUS", ident, status_hint(ident, job["status"])))
    if not job.get("node_id") or not job.get("canvas_id"):
        out.append(issue("E_NO_NODE", ident, "job %s has no node_id or canvas_id" % ident))
    elif job["canvas_id"] != (state.get("canvas") or {}).get("project_id"):
        out.append(issue("E_CANVAS", ident, "job %s is on canvas %s, not the project canvas"
                         % (ident, job["canvas_id"])))
    stage = job.get("stage") or KIND_STAGE.get(job["kind"])
    if stage in STAGE_DEPS:
        waiting = [d for d in STAGE_DEPS[stage] if not _dep_ok(state, d)]
        if waiting:
            out.append(issue("E_GATE", ident, "stage %s waits for %s" % (stage, ", ".join(waiting))))
    for dep in job.get("depends_on") or []:
        target = job_by_id(manifest, dep)
        if target is None or not is_good(target):
            out.append(issue("E_JOB_DEPS", ident, "depends on %s, which is not done" % dep))
    if job["kind"] not in ("posmap_frame", "final"):
        out += prompt_problems(project, job, stage)
    if not is_number(job.get("quote")):
        out.append(issue("E_NO_QUOTE", ident, "no numeric quote recorded"))
    refs_needed = job["kind"] in REFS_KINDS or job.get("refs_expected") is not None
    if refs_needed:
        expected = job.get("refs_expected")
        saved = job.get("refs_saved")
        if not isinstance(expected, list) or not expected:
            out.append(issue("E_REFS", ident, "refs_expected is not a non-empty list"))
        elif saved != expected:
            out.append(issue("E_REFS", ident, "refs_saved %s does not equal refs_expected %s" % (saved, expected)))
    if job["kind"] == "segment":
        cap = (state.get("settings") or {}).get("video", {}).get("max_duration")
        duration = job.get("duration")
        if is_number(duration) and is_number(cap) and duration > cap:
            out.append(issue("E_DURATION_CAP", ident, "duration %s is above the cap %s" % (duration, cap)))
    out += reroll_problems(job, reroll_setting, ident)
    return out


def status_hint(ident, status):
    if status in ("planned", "stale", "failed", "rejected"):
        return ("job %s is %s: save the node again and set the job to saved, then submit" % (ident, status))
    if status == "submitted":
        return "job %s is already submitted: query it by its submit ID" % ident
    if status in ("done", "accepted"):
        return "job %s already has a result: a redo starts with job stale --include-self" % ident
    return "job %s is %s; only saved jobs can be submitted" % (ident, status)


def _dep_ok(state, dep):
    if dep in GATES:
        return state["gates"].get(dep, {}).get("status") == "approved"
    return state["stages"].get(dep, {}).get("status") in ("done", "skipped")


def reroll_allowance(job, settings):
    if job["kind"] in ("segment", "posmap_lineart", "final"):
        return (settings.get("video") or {}).get("rerolls", 0)
    return (settings.get("image") or {}).get("rerolls", 0)


def reroll_problems(job, settings, ident):
    if (job.get("attempts") or 0) == 0:
        return []
    if job.get("redo_granted"):
        return []
    if int(job.get("auto_rerolls") or 0) < reroll_allowance(job, settings):
        return []
    return [issue("E_REROLL", ident, "job %s was submitted before and has no redo or reroll left" % ident)]


def accept_expectations(job, settings):
    kind = job["kind"]
    media_kind = "image" if kind in IMAGE_KINDS else "video" if kind in VIDEO_KINDS else "audio"
    ratio = (job.get("settings") or {}).get("ratio")
    min_d = max_d = None
    if kind == "segment" and is_number(job.get("duration")):
        min_d, max_d = job["duration"] - 1.0, job["duration"] + 1.0
    return {"kind": media_kind, "ratio": ratio if isinstance(ratio, str) else None,
            "min_duration": min_d, "max_duration": max_d}


def classify_media(job, media_problems):
    """Split media.check_file problems into download (auto), content (paid) and warnings."""
    download, content, warnings = [], [], []
    kind = job["kind"]
    silent_ok = bool(job.get("silent_ok"))
    for item in media_problems:
        code, message = item["code"], item["message"]
        if code in DOWNLOAD_CODES:
            download.append(issue(code, job["id"], message))
        elif code.startswith("E_"):
            content.append(issue(code, job["id"], message))
        elif code in ("W_BLACK", "W_FROZEN", "W_NO_AUDIO", "W_SILENT"):
            if kind == "music" and code == "W_SILENT":
                content.append(issue(code, job["id"], message))
            elif code == "W_BLACK" or (kind in VIDEO_KINDS and code in ("W_FROZEN",)):
                content.append(issue(code, job["id"], message))
            elif code in ("W_NO_AUDIO", "W_SILENT") and kind in VIDEO_KINDS and not silent_ok:
                content.append(issue(code, job["id"], message))
            else:
                warnings.append(issue(code, job["id"], message))
    return download, content, warnings


def sample_notices(project, state, manifest, now=None):
    now = now or now_utc()
    notices = []
    finals = jobs_of(manifest, ("final",))
    oldest = None
    for seg in _segments(manifest):
        if not is_good(seg):
            continue
        if any(seg["id"] in (f.get("depends_on") or []) and is_good(f) for f in finals):
            continue
        stamp = seg.get("done_at")
        if not stamp:
            continue
        when = datetime.datetime.fromisoformat(stamp)
        if when.tzinfo is None:
            when = when.replace(tzinfo=datetime.timezone.utc)
        oldest = when if oldest is None else min(oldest, when)
    if oldest is not None:
        days = (now - oldest).days
        notices.append("%s; oldest unpromoted sample is %d days old" % (SAMPLE_NOTICE, days))
    return notices


def notices(project, state, manifest):
    return sample_notices(project, state, manifest)
