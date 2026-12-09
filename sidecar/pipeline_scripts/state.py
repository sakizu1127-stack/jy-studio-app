"""Pipeline state, stage/gate graph, budgets and the job doors for a jy-aigc auto project.

Usage:
  state.py init <project_dir> --name NAME [--script PATH]... [--ref-film PATH]... [--run-mode standard|auto|step]
  state.py status <project_dir> [--json]
  state.py next <project_dir> [--json]
  state.py set <project_dir> KEY=VALUE...        (roots: settings.*, canvas.*, sheet.*, inputs.*, run_mode)
  state.py stage <project_dir> <stage_id> <pending|in_progress|awaiting_user|done|skipped|stale> [--note T] [--force] [--json]
  state.py verify <project_dir> [STAGE...] [--json]
  state.py gate <project_dir> <gate_id> <pending|approved|rejected> [--budget N] [--note T] [--json]
  state.py budget <project_dir> [--set KEY=N]... [--json]
  state.py report <project_dir> [--json]
  state.py skills <project_dir> --preflight FILE [--update] [--json]
  state.py job upsert <project_dir> --id ID [--kind K] [--stage S] [--order N] [--depends-on ID]... [--no-depends]
                      [--status ST] [--set k=v]... [--force]
  state.py job get <project_dir> --id ID [--json]
  state.py job list <project_dir> [--kind K] [--status ST] [--stage S] [--json]
  state.py job ready <project_dir> [--kind K] [--json]
  state.py job stale <project_dir> --id ID [--include-self] [--note TEXT] [--json]
  state.py job submit <project_dir> --id ID [--id ID]... [--json]
  state.py job unsubmit <project_dir> --id ID --reason TEXT [--json]
  state.py job accept <project_dir> --id ID --file RAW_PATH [--to REL_PATH] [--json]

Exit codes: 0 ok, 1 door refused or problems found, 2 usage or input error.
"""
import argparse
import datetime
import json
import os
import re
import shutil
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import atomic_write_json, emit, fail, read_json, sha256_file  # noqa: E402
import checks  # noqa: E402
from checks import (BUDGET_GATES, GATE_STATUSES, GATES, JOB_STATUSES, KIND_STAGE, SKIPPABLE, STAGE_DEPS,  # noqa: E402
                    STAGE_STATUSES, STAGES, STAGE_BUDGET, submit_problems, stage_budget_key)

SCHEMA = "jy-pipeline-state/1"
MANIFEST_SCHEMA = "jy-pipeline-manifest/1"
STATE_FILE = os.path.join("state", "pipeline_state.json")
MANIFEST_FILE = os.path.join("state", "manifest.json")
LOG_FILE = os.path.join("state", "log.jsonl")
LAYOUT = ["00_input/script", "00_input/ref_film", "01_assets/prompts", "01_assets/sheets",
          "01_assets/refined", "01_assets/review", "01_assets/images/scenes", "01_assets/images/characters",
          "01_assets/images/props", "01_assets/images/_raw", "02_director", "03_video/prompts",
          "03_video/work", "03_video/samples", "03_video/posmap", "03_video/finals", "03_video/qc",
          "04_edit", "05_music/prompts", "05_music/inbox", "05_music/conformed", "state"]
SECRET_RE = re.compile(r"(?i)token|secret|signed|cookie|password")
DEFAULT_BUDGET_KEYS = ["G2", "G4", "promote"]
LOOP_LIMIT = 3
SETTINGS_DEFAULT = {
    "image": {"model": "Seedream 5.5", "resolution": "2K", "count": 1, "rerolls": 0,
              "ratio": {"scene": "21:9", "character": "2:3", "prop": "1:1"}},
    "refine": {"board_ratio": "4:3", "board_resolution": "max", "sheet_ratio": "16:9", "sheet_resolution": "2K"},
    "video": {"model": "Seedance 2.5 样片模式", "resolution": "480p", "ratio": "9:16", "max_duration": 30,
              "count": 1, "rerolls": 0, "max_parallel": 3},
    "edit": {"nle": "auto", "width": 1080, "height": 1920, "fps": "auto"},
    "music": {"target_lufs": -20, "duck": "medium", "fade_in": 0.5, "fade_out": 1.5},
}


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def paths(project):
    return {k: os.path.join(project, v) for k, v in
            (("state", STATE_FILE), ("manifest", MANIFEST_FILE), ("log", LOG_FILE))}


def require_project(project):
    if not os.path.isfile(os.path.join(project, STATE_FILE)):
        fail("no pipeline state at %s (run init first)" % project)


def load(project):
    p = paths(project)
    return read_json(p["state"]), read_json(p["manifest"])


def save_state(project, state):
    atomic_write_json(paths(project)["state"], state, mode=0o600)


def save_manifest(project, manifest):
    atomic_write_json(paths(project)["manifest"], manifest, mode=0o600)


def log(project, op, ident, changes):
    p = paths(project)["log"]
    line = json.dumps({"t": now(), "op": op, "id": ident, "changes": changes}, ensure_ascii=False)
    with open(p, "a", encoding="utf-8") as handle:
        handle.write(line + "\n")
    os.chmod(p, 0o600)


def read_log(project):
    p = paths(project)["log"]
    if not os.path.isfile(p):
        return []
    with open(p, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def window_entries(entries):
    start = 0
    for index, entry in enumerate(entries):
        if entry.get("op") == "gate" and entry.get("changes", {}).get("status", {}).get("new") == "approved":
            start = index + 1
    return entries[start:]


def loop_seen(project, stage, key):
    verify = [e for e in window_entries(read_log(project)) if e.get("op") == "verify" and e.get("id") == stage]
    seen = 0
    for entry in reversed(verify):
        keys = {(p["code"], p["id"]) for p in entry["changes"].get("problems", [])}
        if key not in keys:
            break
        seen += 1
    return seen


def record_verify(project, stage, problems, warnings, forced=False):
    changes = {"problems": [{"code": p["code"], "id": p["id"]} for p in problems],
               "warnings": [{"code": w["code"], "id": w["id"]} for w in warnings]}
    if forced:
        changes["forced"] = True
    log(project, "verify", stage, changes)
    for item in problems:
        item["seen"] = loop_seen(project, stage, (item["code"], item["id"]))
        item["escalate"] = item["seen"] >= LOOP_LIMIT
    return problems, warnings


def print_issues(title, problems, warnings):
    lines = [title] if title else []
    for p in problems:
        lines.append("  PROBLEM %s [%s] %s: %s -> %s" % (p["code"], p["fix"], p["id"], p["message"], p["hint"]))
        if p.get("escalate"):
            lines.append("    escalate: seen %d times in a row" % p["seen"])
    for w in warnings:
        lines.append("  warning %s [%s] %s: %s" % (w["code"], w["fix"], w["id"], w["message"]))
    return lines


def parse_value(raw):
    try:
        return json.loads(raw)
    except ValueError:
        return raw


def split_assignment(item):
    if "=" not in item:
        fail("expected KEY=VALUE, got %r" % item)
    key, raw = item.split("=", 1)
    if not key or any(not part for part in key.split(".")):
        fail("bad key %r" % key)
    if SECRET_RE.search(key):
        fail("refusing to store credential-like key %r" % key)
    return key, parse_value(raw)


def assign(root, dotted, value):
    parts = dotted.split(".")
    node = root
    for part in parts[:-1]:
        if part not in node:
            node[part] = {}
        if not isinstance(node[part], dict):
            fail("%s is not an object" % part)
        node = node[part]
    old = node.get(parts[-1])
    node[parts[-1]] = value
    return old


def dep_satisfied(dep, state):
    if dep in GATES:
        return state["gates"].get(dep, {}).get("status") == "approved"
    return state["stages"].get(dep, {}).get("status") in ("done", "skipped")


def job_by_id(manifest, ident):
    for job in manifest["jobs"]:
        if job["id"] == ident:
            return job
    return None


def sorted_jobs(jobs):
    return sorted(jobs, key=lambda j: (j.get("order") is None, j.get("order") or 0, j["id"]))


def cmd_init(args):
    project = os.path.abspath(args.project_dir)
    if os.path.exists(os.path.join(project, STATE_FILE)):
        fail("state already exists at %s; refusing to overwrite" % project)
    inputs = {"scripts": [], "ref_films": []}
    for key, items in (("scripts", args.script or []), ("ref_films", args.ref_film or [])):
        for item in items:
            path = os.path.abspath(item)
            if not os.path.exists(path):
                fail("input not found: %s" % path)
            inputs[key].append(path)
    for rel in LAYOUT:
        os.makedirs(os.path.join(project, rel), exist_ok=True)
    state = {"schema": SCHEMA,
             "project": {"name": args.name, "dir": project, "created_at": now()},
             "run_mode": args.run_mode,
             "settings": json.loads(json.dumps(SETTINGS_DEFAULT)),
             "inputs": inputs, "skills": {},
             "canvas": {"project_id": None, "name": None, "web_url": None},
             "sheet": {"kind": None, "url": None, "path": None},
             "budgets": {},
             "stages": {sid: {"status": "pending", "updated_at": None, "note": ""} for sid, _, _ in STAGES},
             "gates": {gid: {"status": "pending", "updated_at": None, "note": ""} for gid in GATES}}
    save_state(project, state)
    save_manifest(project, {"schema": MANIFEST_SCHEMA, "jobs": []})
    open(paths(project)["log"], "a").close()
    os.chmod(paths(project)["log"], 0o600)
    log(project, "init", "project", {"name": args.name, "run_mode": args.run_mode})
    emit({"project": project, "created": True}, args.json, "initialised %s" % project)
    return 0


def compute_next(project, state, manifest):
    stages, gates = state["stages"], state["gates"]
    result = {"in_progress": [], "ready": [], "awaiting_user": [], "blocked": [], "optional": []}
    for sid, deps, optional in STAGES:
        status = stages[sid]["status"]
        if status == "in_progress":
            result["in_progress"].append(sid)
        if status == "awaiting_user":
            result["awaiting_user"].append(sid)
        if status not in ("pending", "stale"):
            continue
        waiting = [d for d in deps if not dep_satisfied(d, state)]
        if optional:
            result["optional"].append({"id": sid, "waiting_for": waiting})
        elif waiting:
            result["blocked"].append({"id": sid, "waiting_for": waiting})
        else:
            result["ready"].append(sid)
    for gid, sid in GATES.items():
        if stages[sid]["status"] == "done" and gates[gid]["status"] == "pending":
            result["awaiting_user"].append(gid)
    result["notices"] = checks.notices(project, state, manifest)
    return result


def cmd_status(args):
    require_project(args.project_dir)
    state, manifest = load(args.project_dir)
    summary = {"project": state["project"]["name"], "run_mode": state["run_mode"],
               "stages": {k: v["status"] for k, v in state["stages"].items()},
               "gates": {k: v["status"] for k, v in state["gates"].items()},
               "jobs": len(manifest["jobs"])}
    lines = ["project %s  run_mode=%s  jobs=%d" % (summary["project"], summary["run_mode"], summary["jobs"])]
    lines += ["  %-22s %s" % (k, v) for k, v in summary["stages"].items()]
    lines += ["  %-22s %s" % (k, v) for k, v in summary["gates"].items()]
    emit(summary, args.json, "\n".join(lines))
    return 0


def cmd_next(args):
    require_project(args.project_dir)
    state, manifest = load(args.project_dir)
    result = compute_next(args.project_dir, state, manifest)
    lines = ["in_progress: %s" % result["in_progress"], "ready: %s" % result["ready"],
             "awaiting_user: %s" % result["awaiting_user"],
             "blocked: %s" % ["%s<-%s" % (b["id"], ",".join(b["waiting_for"])) for b in result["blocked"]],
             "optional: %s" % ["%s<-%s" % (o["id"], ",".join(o["waiting_for"])) for o in result["optional"]]]
    lines += ["notice: %s" % n for n in result["notices"]]
    emit(result, args.json, "\n".join(lines))
    return 0


def cmd_set(args):
    require_project(args.project_dir)
    state, _ = load(args.project_dir)
    changes = {}
    for item in args.assignments:
        key, value = split_assignment(item)
        if key == "run_mode":
            if value not in ("standard", "auto", "step"):
                fail("run_mode must be standard|auto|step")
        elif key.split(".")[0] not in ("settings", "canvas", "sheet", "inputs") or "." not in key:
            fail("key %r not allowed; roots: settings.*, canvas.*, sheet.*, inputs.*, run_mode" % key)
        old = assign(state, key, value)
        changes[key] = {"old": old, "new": value}
    save_state(args.project_dir, state)
    log(args.project_dir, "set", "state", changes)
    emit(changes, args.json, "\n".join("%s: %s -> %s" % (k, v["old"], v["new"]) for k, v in changes.items()))
    return 0


def cmd_stage(args):
    require_project(args.project_dir)
    project = args.project_dir
    state, manifest = load(project)
    sid, status = args.id, args.status
    if sid not in dict((s, None) for s, _, _ in STAGES):
        fail("unknown stage id %r" % sid)
    if status not in STAGE_STATUSES:
        fail("stage status must be one of %s" % "|".join(STAGE_STATUSES))
    if status == "skipped" and sid not in SKIPPABLE and not args.force:
        fail("stage %s cannot be skipped (only %s)" % (sid, ", ".join(sorted(SKIPPABLE))), 1)
    result = {"id": sid, "old": state["stages"][sid]["status"], "new": status}
    if status == "in_progress":
        waiting = [d for d in STAGE_DEPS[sid] if not dep_satisfied(d, state)]
        if waiting and not args.force:
            result["problems"] = [checks.issue("E_DEPS", sid, "waiting for %s" % ", ".join(waiting))]
            emit(result, args.json, "\n".join(print_issues("%s refused" % sid, result["problems"], [])))
            return 1
    if status == "done":
        problems, warnings = checks.check_stage(project, state, manifest, sid)
        record_verify(project, sid, problems, warnings, forced=args.force)
        result["problems"], result["warnings"] = problems, warnings
        if problems and not args.force:
            emit(result, args.json, "\n".join(print_issues("%s refused: %d problem(s)" % (sid, len(problems)),
                                                          problems, warnings)))
            return 1
    bucket = state["stages"]
    bucket[sid] = {"status": status, "updated_at": now(), "note": args.note or ""}
    save_state(project, state)
    changes = {"status": {"old": result["old"], "new": status}}
    if args.force:
        changes["forced"] = True
    log(project, "stage", sid, changes)
    emit(result, args.json, "stage %s: %s -> %s%s" % (sid, result["old"], status,
                                                      " (forced)" if args.force else ""))
    return 0


def cmd_verify(args):
    require_project(args.project_dir)
    state, manifest = load(args.project_dir)
    stages = args.stages or [s for s, st in state["stages"].items() if st["status"] == "in_progress"]
    out, failed = {}, False
    for sid in stages:
        if sid not in dict((s, None) for s, _, _ in STAGES):
            fail("unknown stage id %r" % sid)
        problems, warnings = checks.check_stage(args.project_dir, state, manifest, sid)
        record_verify(args.project_dir, sid, problems, warnings)
        out[sid] = {"problems": problems, "warnings": warnings}
        failed = failed or bool(problems)
    lines = []
    for sid, item in out.items():
        lines += print_issues("%s: %d problem(s), %d warning(s)" % (sid, len(item["problems"]), len(item["warnings"])),
                              item["problems"], item["warnings"])
    emit({"stages": out}, args.json, "\n".join(lines) or "no stages to verify")
    return 1 if failed else 0


def cmd_gate(args):
    require_project(args.project_dir)
    project = args.project_dir
    state, _ = load(project)
    gid, status = args.id, args.status
    if gid not in GATES:
        fail("unknown gate %r" % gid)
    if status not in GATE_STATUSES:
        fail("gate status must be one of %s" % "|".join(GATE_STATUSES))
    stage = GATES[gid]
    if status == "approved":
        if state["stages"][stage]["status"] != "done":
            result = {"id": gid, "problems": [checks.issue("E_GATE", gid, "stage %s is %s, not done"
                                                           % (stage, state["stages"][stage]["status"]))]}
            emit(result, args.json, "\n".join(print_issues("gate %s refused" % gid, result["problems"], [])))
            return 1
        if gid in BUDGET_GATES and args.budget is None:
            fail("gate %s is a budget gate: pass --budget N" % gid, 2)
        manifest = load(project)[1]
        problems, warnings = checks.check_stage(project, state, manifest, stage)
        record_verify(project, stage, problems, warnings)
        if problems:
            result = {"id": gid, "problems": problems, "warnings": warnings}
            emit(result, args.json, "\n".join(print_issues("gate %s refused: stage %s has %d problem(s)"
                                                           % (gid, stage, len(problems)), problems, warnings)))
            return 1
    if args.budget is not None:
        if status != "approved" or gid not in BUDGET_GATES:
            fail("--budget only applies when approving G2 or G4", 2)
        if args.budget < 0:
            fail("--budget must be >= 0", 2)
        entry = state.setdefault("budgets", {}).get(gid, {})
        state["budgets"][gid] = {"approved": args.budget, "committed": entry.get("committed", 0),
                                 "updated_at": now()}
    old = state["gates"][gid]["status"]
    state["gates"][gid] = {"status": status, "updated_at": now(), "note": args.note or ""}
    save_state(project, state)
    log(project, "gate", gid, {"status": {"old": old, "new": status},
                               **({"budget": args.budget} if args.budget is not None else {})})
    emit({"id": gid, "old": old, "new": status}, args.json, "gate %s: %s -> %s" % (gid, old, status))
    return 0


def budget_view(state):
    budgets = state.get("budgets", {})
    view = {}
    for key in sorted(set(DEFAULT_BUDGET_KEYS) | set(budgets)):
        entry = budgets.get(key, {})
        approved = entry.get("approved") or 0
        committed = entry.get("committed") or 0
        view[key] = {"approved": approved, "committed": committed, "remaining": approved - committed}
    return view


def cmd_budget(args):
    require_project(args.project_dir)
    project = args.project_dir
    state, _ = load(project)
    for item in args.assignments or []:
        key, value = item.split("=", 1) if "=" in item else (None, None)
        if not key or not re.match(r"^[A-Za-z0-9_]+$", key):
            fail("--set expects KEY=N")
        try:
            amount = float(value)
        except ValueError:
            fail("budget amount must be a number")
        if amount < 0:
            fail("budget amount must be >= 0")
        entry = state.setdefault("budgets", {}).get(key, {})
        state["budgets"][key] = {"approved": amount, "committed": entry.get("committed", 0), "updated_at": now()}
        log(project, "budget", key, {"approved": {"old": entry.get("approved"), "new": amount}})
    save_state(project, state)
    view = budget_view(state)
    emit(view, args.json, "\n".join("%-8s approved %s  committed %s  remaining %s" % (k, v["approved"], v["committed"],
                                                                                     v["remaining"])
                                    for k, v in view.items()))
    return 0


def cmd_report(args):
    require_project(args.project_dir)
    state, manifest = load(args.project_dir)
    entries = window_entries(read_log(args.project_dir))
    by_stage = {}
    for entry in entries:
        if entry.get("op") == "verify":
            by_stage.setdefault(entry["id"], []).append(entry)
    fixed, open_items = [], []
    for sid, rows in by_stage.items():
        earlier = set()
        for row in rows[:-1]:
            earlier |= {(p["code"], p["id"]) for p in row["changes"].get("problems", [])}
        latest = {(p["code"], p["id"]) for p in rows[-1]["changes"].get("problems", [])}
        for key in sorted(earlier - latest):
            fixed.append({"stage": sid, "code": key[0], "id": key[1]})
        for key in sorted(latest):
            open_items.append({"stage": sid, "code": key[0], "id": key[1],
                               "seen": loop_seen(args.project_dir, sid, key),
                               "escalate": loop_seen(args.project_dir, sid, key) >= LOOP_LIMIT})
    counts = {}
    for job in manifest["jobs"]:
        counts.setdefault(job["kind"], {}).setdefault(job["status"], 0)
        counts[job["kind"]][job["status"]] += 1
    rerolls = [{"id": j["id"], "attempts": j.get("attempts", 0), "auto_rerolls": j.get("auto_rerolls", 0)}
               for j in manifest["jobs"] if (j.get("auto_rerolls") or 0) > 0 or (j.get("attempts") or 0) > 1]
    failed = [{"id": j["id"], "status": j["status"], "note": j.get("note", "")}
              for j in manifest["jobs"] if j["status"] in ("failed", "rejected")]
    result = {"stages": {k: v["status"] for k, v in state["stages"].items() if v["status"] != "pending"},
              "gates": {k: v["status"] for k, v in state["gates"].items()}, "jobs": counts,
              "fixed": fixed, "open": open_items, "rerolls": rerolls, "failed": failed,
              "budgets": budget_view(state), "notices": checks.notices(args.project_dir, state, manifest)}
    lines = ["stages: %s" % result["stages"], "gates: %s" % result["gates"]]
    lines += ["jobs %s: %s" % (k, v) for k, v in counts.items()]
    lines += ["fixed: %s" % ["%s %s %s" % (f["stage"], f["code"], f["id"]) for f in fixed] or "none"]
    lines += ["open: %s" % ["%s %s %s (seen %d%s)" % (o["stage"], o["code"], o["id"], o["seen"],
                                                      ", escalate" if o["escalate"] else "")
                            for o in open_items] or "none"]
    lines += ["rerolls: %s" % [r["id"] for r in rerolls] or "none"]
    lines += ["failed: %s" % ["%s (%s) %s" % (f["id"], f["status"], f["note"]) for f in failed] or "none"]
    lines += ["budgets: %s" % ", ".join("%s %s/%s left %s" % (k, v["committed"], v["approved"], v["remaining"])
                                        for k, v in result["budgets"].items())]
    lines += ["notice: %s" % n for n in result["notices"]]
    emit(result, args.json, "\n".join(lines[:25]))
    return 0


def cmd_skills(args):
    require_project(args.project_dir)
    state, _ = load(args.project_dir)
    report = read_json(args.preflight)
    current, missing = {}, []
    for group in ("required", "transitive"):
        for item in report.get("skills", {}).get(group, []):
            if item.get("found"):
                current[item["name"]] = {"version": item.get("version"), "sha256": item.get("sha256"),
                                         "path": item.get("path")}
            else:
                missing.append(item["name"])
    ledger = state["skills"]
    changes = []
    first = not ledger
    for name in sorted(current):
        if name in ledger:
            for field in ("version", "sha256", "path"):
                if ledger[name].get(field) != current[name][field]:
                    changes.append({"name": name, "field": field, "old": ledger[name].get(field),
                                    "new": current[name][field]})
        else:
            changes.append({"name": name, "field": "sha256", "old": None, "new": current[name]["sha256"]})
    write = first or args.update
    if write:
        stamp = now()
        for name, info in current.items():
            ledger[name] = dict(info, recorded_at=stamp)
        save_state(args.project_dir, state)
        log(args.project_dir, "skills", "ledger", {"recorded": sorted(current), "changes": changes})
    result = {"recorded": write, "changes": changes, "missing": missing, "skills": len(current)}
    lines = ["recorded %d skills" % len(current) if write else "compared %d skills" % len(current)]
    lines += ["  change %s.%s: %s -> %s" % (c["name"], c["field"], c["old"], c["new"]) for c in changes]
    lines += ["  missing %s" % m for m in missing]
    emit(result, args.json, "\n".join(lines))
    return 0


def check_job_guards(old, new, force):
    """Exit 1 on a blocked change; return True when a non-null submit_id is being replaced."""
    problems = []
    old_status, new_status = old.get("status"), new.get("status")
    replaced = old.get("submit_id") is not None and new.get("submit_id") != old.get("submit_id")
    if old_status == "submitted" and new_status in ("planned", "saved"):
        problems.append("job %s is submitted; cannot return it to %s" % (old["id"], new_status))
    if old_status in ("done", "accepted") and new_status == "submitted":
        problems.append("job %s is %s; cannot resubmit" % (old["id"], old_status))
    if replaced and old_status in ("submitted", "done", "accepted"):
        problems.append("job %s is %s; refusing to replace submit_id %s" % (old["id"], old_status, old.get("submit_id")))
    if problems and not force:
        for p in problems:
            sys.stderr.write("error: %s (use --force to override)\n" % p)
        sys.exit(1)
    return replaced


def cmd_job_upsert(args):
    require_project(args.project_dir)
    state, manifest = load(args.project_dir)
    if args.status and args.status not in JOB_STATUSES:
        fail("job status must be one of %s" % "|".join(JOB_STATUSES))
    if args.status in ("submitted", "done") and not args.force:
        door = "job submit" if args.status == "submitted" else "job accept"
        fail("status %s is set by %s, not upsert" % (args.status, door), 2)
    sets = [split_assignment(item) for item in (args.set_values or [])]
    job = job_by_id(manifest, args.id)
    stamp = now()
    if job is None:
        if not args.kind:
            fail("--kind is required when creating job %s" % args.id)
        job = {"id": args.id, "kind": args.kind, "stage": args.stage or KIND_STAGE.get(args.kind),
               "order": args.order, "depends_on": list(args.depends_on or []), "status": "planned",
               "prompt_file": None, "settings": {}, "canvas_id": None, "node_id": None, "update_id": None,
               "submit_id": None, "resource_id": None, "file": None, "sha256": None, "file_size": None,
               "file_mtime": None, "attempts": 0, "previous_submit_ids": [], "auto_rerolls": 0,
               "redo_granted": False, "quote": None, "refs_expected": None, "refs_saved": None,
               "note": "", "updated_at": stamp}
        manifest["jobs"].append(job)
        before = {}
    else:
        before = json.loads(json.dumps(job))
    old_snapshot = json.loads(json.dumps(job))
    if args.kind:
        job["kind"] = args.kind
    if args.stage:
        job["stage"] = args.stage
    if args.order is not None:
        job["order"] = args.order
    if args.no_depends:
        job["depends_on"] = []
    elif args.depends_on:
        job["depends_on"] = list(args.depends_on)
    if args.status:
        job["status"] = args.status
    for key, value in sets:
        assign(job, key, value)
    if args.status == "submitted" and old_snapshot.get("status") != "submitted":
        job["attempts"] = int(job.get("attempts") or 0) + 1
    if before:
        if check_job_guards(old_snapshot, job, args.force):
            job["previous_submit_ids"] = list(job.get("previous_submit_ids") or []) + [old_snapshot["submit_id"]]
    job["updated_at"] = stamp
    changes = {k: {"old": before.get(k), "new": job[k]} for k in job if before.get(k) != job[k]}
    if not changes and before:
        emit({"id": args.id, "changed": False}, args.json, "no change for %s" % args.id)
        return 0
    if before == {}:
        changes = {"created": True}
    save_manifest(args.project_dir, manifest)
    log(args.project_dir, "job_upsert", args.id, changes)
    emit({"id": args.id, "status": job["status"], "changes": sorted(changes)}, args.json,
         "job %s: %s" % (args.id, ", ".join(sorted(changes))))
    return 0


def print_job(job, as_json):
    emit(job, as_json, "\n".join("%s: %s" % (k, json.dumps(v, ensure_ascii=False)) for k, v in job.items()))


def cmd_job_get(args):
    require_project(args.project_dir)
    _, manifest = load(args.project_dir)
    job = job_by_id(manifest, args.id)
    if job is None:
        fail("no job %s" % args.id)
    print_job(job, args.json)
    return 0


def cmd_job_list(args):
    require_project(args.project_dir)
    _, manifest = load(args.project_dir)
    jobs = [j for j in sorted_jobs(manifest["jobs"])
            if (not args.kind or j["kind"] == args.kind) and (not args.status or j["status"] == args.status)
            and (not args.stage or j.get("stage") == args.stage)]
    lines = ["%-28s %-14s %-10s %-8s %s" % (j["id"], j["kind"], j["status"], j.get("order"), j.get("stage") or "")
             for j in jobs]
    emit(jobs, args.json, "\n".join(lines) if lines else "no jobs")
    return 0


def job_is_ready(job, manifest):
    if job["status"] not in ("planned", "stale"):
        return False
    for dep in job.get("depends_on") or []:
        target = job_by_id(manifest, dep)
        if target is None or target["status"] not in ("done", "accepted"):
            return False
    return True


def cmd_job_ready(args):
    require_project(args.project_dir)
    _, manifest = load(args.project_dir)
    jobs = [j for j in sorted_jobs(manifest["jobs"]) if job_is_ready(j, manifest)
            and (not args.kind or j["kind"] == args.kind)]
    ids = [j["id"] for j in jobs]
    emit(ids, args.json, "\n".join(ids) if ids else "no ready jobs")
    return 0


def dependents_of(manifest, ident):
    found, frontier = [], [ident]
    while frontier:
        current = frontier.pop(0)
        for job in manifest["jobs"]:
            if current in (job.get("depends_on") or []) and job["id"] not in found and job["id"] != ident:
                found.append(job["id"])
                frontier.append(job["id"])
    return found


def cmd_job_stale(args):
    require_project(args.project_dir)
    state, manifest = load(args.project_dir)
    if job_by_id(manifest, args.id) is None:
        fail("no job %s" % args.id)
    targets = dependents_of(manifest, args.id)
    if args.include_self:
        targets = [args.id] + targets
    stamp = now()
    for job in manifest["jobs"]:
        if job["id"] in targets:
            job["status"] = "stale"
            job["redo_granted"] = True
            job["updated_at"] = stamp
            if args.note:
                job["note"] = args.note
    save_manifest(args.project_dir, manifest)
    log(args.project_dir, "job_stale", args.id, {"stale": targets})
    emit({"stale": targets}, args.json, "stale: %s" % (", ".join(targets) or "none"))
    return 0


def cmd_job_submit(args):
    require_project(args.project_dir)
    project = args.project_dir
    state, manifest = load(project)
    ids = list(dict.fromkeys(args.ids))
    problems, plan = submit_problems(project, state, manifest, ids, state.get("budgets", {}), state["settings"])
    if problems:
        result = {"submitted": [], "problems": problems}
        emit(result, args.json, "\n".join(print_issues("submit refused: nothing was submitted", problems, [])))
        return 1
    stamp = now()
    submitted = []
    for ident in ids:
        job = job_by_id(manifest, ident)
        info = plan[ident]
        key = info["key"]
        quote = info["quote"]
        old_submit = job.get("submit_id")
        if old_submit:
            job["previous_submit_ids"] = list(job.get("previous_submit_ids") or []) + [old_submit]
        if (job.get("attempts") or 0) > 0:
            if job.get("redo_granted"):
                job["redo_granted"] = False
            else:
                job["auto_rerolls"] = int(job.get("auto_rerolls") or 0) + 1
        job["status"] = "submitted"
        job["submit_id"] = str(uuid.uuid4())
        job["attempts"] = int(job.get("attempts") or 0) + 1
        job["submitted_at"] = stamp
        job["submitted_quote"] = quote
        job["updated_at"] = stamp
        if key is not None:
            entry = state["budgets"].setdefault(key, {"approved": 0, "committed": 0})
            entry["committed"] = (entry.get("committed") or 0) + quote
            entry["updated_at"] = stamp
        submitted.append({"id": ident, "node_id": job.get("node_id"), "canvas_id": job.get("canvas_id"),
                          "submit_id": job["submit_id"], "ceiling": quote})
    save_manifest(project, manifest)
    save_state(project, state)
    log(project, "job_submit", ",".join(ids), {"submitted": [s["id"] for s in submitted]})
    result = {"submitted": submitted, "budget": budget_view(state)}
    lines = ["submitted %s" % ", ".join(s["id"] for s in submitted)]
    lines += ["budget %s: committed %s of %s" % (k, v["committed"], v["approved"]) for k, v in result["budget"].items()]
    emit(result, args.json, "\n".join(lines))
    return 0


def cmd_job_unsubmit(args):
    require_project(args.project_dir)
    project = args.project_dir
    state, manifest = load(project)
    job = job_by_id(manifest, args.id)
    if job is None:
        fail("no job %s" % args.id)
    if job["status"] != "submitted":
        fail("job %s is %s; only submitted jobs can be unsubmitted" % (args.id, job["status"]), 1)
    key = stage_budget_key(job)
    quote = job.get("submitted_quote") or 0
    if key is not None and key in state.get("budgets", {}):
        entry = state["budgets"][key]
        entry["committed"] = max(0, (entry.get("committed") or 0) - quote)
        entry["updated_at"] = now()
    job["status"] = "saved"
    job["attempts"] = max(0, int(job.get("attempts") or 0) - 1)
    job["note"] = "unsubmitted: %s" % args.reason
    job["updated_at"] = now()
    save_manifest(project, manifest)
    save_state(project, state)
    log(project, "job_unsubmit", args.id, {"reason": args.reason, "refunded": quote})
    result = {"id": args.id, "status": "saved", "refunded": quote, "budget": budget_view(state)}
    emit(result, args.json, "unsubmitted %s, refunded %s" % (args.id, quote))
    return 0


def media_module():
    import media
    return media


def write_qc_sheet(project, job, dest):
    media = media_module()
    cells = media.build_cells([dest], 6, 480)
    page = media.render_page(cells, 3, 480, True)
    qc = os.path.join(project, "03_video", "qc", "%s.jpg" % job["id"])
    os.makedirs(os.path.dirname(qc), exist_ok=True)
    page.convert("RGB").save(qc, quality=90)
    return os.path.relpath(qc, project)


def destination_for(project, job, raw, to):
    ext = os.path.splitext(raw)[1].lower()
    if to:
        return to
    if job["kind"] == "segment":
        return os.path.join("03_video", "samples", job["id"] + ext)
    if job["kind"] == "final":
        if not job.get("depends_on"):
            fail("final %s has no segment dependency; pass --to" % job["id"], 2)
        return os.path.join("03_video", "finals", "%s_final%s" % (job["depends_on"][0], ext))
    fail("--to is required for kind %s" % job["kind"], 2)


def move_aside(dest):
    stem, ext = os.path.splitext(dest)
    candidate = "%s.prev%s" % (stem, ext)
    number = 2
    while os.path.exists(candidate):
        candidate = "%s.prev%d%s" % (stem, number, ext)
        number += 1
    os.rename(dest, candidate)
    return candidate


def cmd_job_accept(args):
    require_project(args.project_dir)
    project = args.project_dir
    state, manifest = load(project)
    job = job_by_id(manifest, args.id)
    if job is None:
        fail("no job %s" % args.id)
    early_ok = job["kind"] in ("posmap_frame", "music")
    allowed = ("submitted", "planned", "saved") if early_ok else ("submitted",)
    if job["status"] not in allowed:
        fail("job %s is %s; accept needs status %s" % (args.id, job["status"], " or ".join(allowed)), 1)
    raw = os.path.abspath(args.file)
    if not os.path.isfile(raw):
        result = {"id": args.id, "status": job["status"], "file": None,
                  "problems": [checks.issue("E_MISSING", args.id, "file not found: %s" % args.file)],
                  "warnings": [], "qc_sheet": None}
        emit(result, args.json, "\n".join(print_issues("accept refused", result["problems"], [])))
        return 1
    media = media_module()
    expect = checks.accept_expectations(job, state["settings"])
    found = media.check_file(raw, kind=expect["kind"], ratio=expect["ratio"], min_duration=expect["min_duration"],
                             max_duration=expect["max_duration"])
    download, content, warnings = checks.classify_media(job, found["problems"])
    if download:
        result = {"id": args.id, "status": job["status"], "file": None, "problems": download,
                  "warnings": warnings, "qc_sheet": None}
        emit(result, args.json, "\n".join(print_issues("accept refused: download problem", download, warnings)))
        return 1
    if content:
        job["status"] = "failed"
        job["note"] = ",".join(p["code"] for p in content)
        job["rejected_file"] = raw
        job["updated_at"] = now()
        save_manifest(project, manifest)
        log(project, "job_accept", args.id, {"status": "failed", "codes": [p["code"] for p in content]})
        result = {"id": args.id, "status": "failed", "file": None, "problems": content, "warnings": warnings,
                  "qc_sheet": None}
        emit(result, args.json, "\n".join(print_issues("accept refused: content problem", content, warnings)))
        return 1
    rel = destination_for(project, job, raw, args.to)
    dest = os.path.join(project, rel)
    moved_aside = None
    if os.path.isfile(dest) and sha256_file(dest) != sha256_file(raw):
        moved_aside = os.path.relpath(move_aside(dest), project)
    elif os.path.isfile(dest):
        os.remove(raw) if os.path.abspath(raw) != os.path.abspath(dest) else None
    if not os.path.isfile(dest):
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.move(raw, dest)
    stat = os.stat(dest)
    job.update({"status": "done", "file": rel, "sha256": sha256_file(dest), "file_size": stat.st_size,
                "file_mtime": stat.st_mtime, "done_at": now(), "updated_at": now(),
                "check": {"ok": True, "warnings": [w["code"] for w in warnings]}})
    qc = None
    if job["kind"] == "segment":
        qc = write_qc_sheet(project, job, dest)
    save_manifest(project, manifest)
    log(project, "job_accept", args.id, {"status": "done", "file": rel, "moved_aside": moved_aside})
    result = {"id": args.id, "status": "done", "file": rel, "problems": [], "warnings": warnings, "qc_sheet": qc}
    emit(result, args.json, "accepted %s -> %s%s" % (args.id, rel, " (previous moved to %s)" % moved_aside
                                                   if moved_aside else ""))
    return 0


def build_parser():
    parser = argparse.ArgumentParser(description="Pipeline state for a jy-aigc auto project.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    def add_common(p, json_flag=True):
        p.add_argument("project_dir")
        if json_flag:
            p.add_argument("--json", action="store_true")

    p = sub.add_parser("init")
    add_common(p)
    p.add_argument("--name", required=True)
    p.add_argument("--script", action="append")
    p.add_argument("--ref-film", action="append")
    p.add_argument("--run-mode", default="standard", choices=["standard", "auto", "step"])
    p.set_defaults(func=cmd_init)

    p = sub.add_parser("status")
    add_common(p)
    p.set_defaults(func=cmd_status)

    p = sub.add_parser("next")
    add_common(p)
    p.set_defaults(func=cmd_next)

    p = sub.add_parser("set")
    add_common(p)
    p.add_argument("assignments", nargs="+")
    p.set_defaults(func=cmd_set)

    p = sub.add_parser("stage")
    add_common(p)
    p.add_argument("id")
    p.add_argument("status")
    p.add_argument("--note")
    p.add_argument("--force", action="store_true")
    p.set_defaults(func=cmd_stage)

    p = sub.add_parser("verify")
    add_common(p)
    p.add_argument("stages", nargs="*")
    p.set_defaults(func=cmd_verify)

    p = sub.add_parser("gate")
    add_common(p)
    p.add_argument("id")
    p.add_argument("status")
    p.add_argument("--budget", type=float)
    p.add_argument("--note")
    p.set_defaults(func=cmd_gate)

    p = sub.add_parser("budget")
    add_common(p)
    p.add_argument("--set", dest="assignments", action="append")
    p.set_defaults(func=cmd_budget)

    p = sub.add_parser("report")
    add_common(p)
    p.set_defaults(func=cmd_report)

    p = sub.add_parser("skills")
    add_common(p)
    p.add_argument("--preflight", required=True)
    p.add_argument("--update", action="store_true")
    p.set_defaults(func=cmd_skills)

    job = sub.add_parser("job")
    jsub = job.add_subparsers(dest="jcmd", required=True)

    p = jsub.add_parser("upsert")
    add_common(p)
    p.add_argument("--id", required=True)
    p.add_argument("--kind")
    p.add_argument("--stage")
    p.add_argument("--order", type=int)
    p.add_argument("--depends-on", action="append")
    p.add_argument("--no-depends", action="store_true")
    p.add_argument("--status")
    p.add_argument("--set", dest="set_values", action="append")
    p.add_argument("--force", action="store_true")
    p.set_defaults(func=cmd_job_upsert)

    p = jsub.add_parser("get")
    add_common(p)
    p.add_argument("--id", required=True)
    p.set_defaults(func=cmd_job_get)

    p = jsub.add_parser("list")
    add_common(p)
    p.add_argument("--kind")
    p.add_argument("--status")
    p.add_argument("--stage")
    p.set_defaults(func=cmd_job_list)

    p = jsub.add_parser("ready")
    add_common(p)
    p.add_argument("--kind")
    p.set_defaults(func=cmd_job_ready)

    p = jsub.add_parser("stale")
    add_common(p)
    p.add_argument("--id", required=True)
    p.add_argument("--include-self", action="store_true")
    p.add_argument("--note")
    p.set_defaults(func=cmd_job_stale)

    p = jsub.add_parser("submit")
    add_common(p)
    p.add_argument("--id", action="append", required=True, dest="ids")
    p.set_defaults(func=cmd_job_submit)

    p = jsub.add_parser("unsubmit")
    add_common(p)
    p.add_argument("--id", required=True)
    p.add_argument("--reason", required=True)
    p.set_defaults(func=cmd_job_unsubmit)

    p = jsub.add_parser("accept")
    add_common(p)
    p.add_argument("--id", required=True)
    p.add_argument("--file", required=True)
    p.add_argument("--to")
    p.set_defaults(func=cmd_job_accept)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
