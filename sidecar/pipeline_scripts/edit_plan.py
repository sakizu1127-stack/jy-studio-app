"""NLE-neutral edit plan: build from project segments, validate, and place music cues.

Usage:
  edit_plan.py build <project_dir> [--name TIMELINE_NAME] [--fps auto|N|N/D] [--use samples|finals]
                     [--allow-mixed] [--out PATH] [--json]
  edit_plan.py ripple <plan.json> [--json]
  edit_plan.py validate <plan.json> [--json]
  edit_plan.py music <plan.json> --cues CUES.json --inbox DIR [--timeline-actual FILE]
                     [--pick CUE=FILENAME]... [--strict] [--json]

Exit codes: 0 ok, 1 problems or unresolved references, 2 usage or input error.
"""
import argparse
import collections
import math
import os
import shutil
import sys
from fractions import Fraction

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import (atomic_write_json, emit, fail, fps_str, frame_to_sec, id_prefix_match, parse_fps,  # noqa: E402
                     read_json, sec_to_frame)
from media import probe_file  # noqa: E402

PLAN_SCHEMA = "jy-edit-plan/1"
CUES_SCHEMA = "jy-cues/1"
ACTUAL_SCHEMA = "jy-timeline-actual/1"
AUDIO_EXT = (".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".aiff", ".aif")
TOL = 1.0 / 1000.0
DEFAULT_BINS = {"video": "01_样片", "music": "02_音乐"}
START_TC = "01:00:00:00"


class CueError(Exception):
    pass


def sort_jobs(jobs):
    return sorted(jobs, key=lambda j: (j.get("order") is None, j.get("order") or 0, j["id"]))


def resolve_path(path, base):
    return path if os.path.isabs(path) else os.path.join(base, path)


def plan_frame_count(probe, fps):
    """Frames a clip covers at the plan rate: its own video duration, not its native frame count."""
    return int(math.floor(probe["video_duration"] * float(fps) + 1e-6))


def plan_frame_time(seconds, fps):
    return frame_to_sec(sec_to_frame(seconds, fps), fps)


def pick_fps(spec, probes):
    if spec != "auto":
        return parse_fps(spec)
    votes = collections.Counter(p["fps"] for p in probes)
    if len(votes) > 1:
        sys.stderr.write("warning: mixed clip rates %s; using most common\n" % dict(votes))
    best = votes.most_common(1)[0][0]
    return Fraction(best)


def final_for(jobs, segment_id):
    candidates = [j for j in jobs if j["kind"] == "final" and segment_id in (j.get("depends_on") or [])
                  and j["status"] in ("done", "accepted") and j.get("file")]
    return sorted(candidates, key=lambda j: j["id"])[0] if candidates else None


def carry_trims(items, previous):
    if not previous:
        return
    old = {it["id"]: it for it in previous.get("video", [])}
    for item in items:
        prev = old.get(item["id"])
        if not prev or prev.get("src_out") is None:
            continue
        if item["origin_sha256"] not in (prev.get("origin_sha256"), prev.get("sha256")):
            continue
        src_out = min(prev["src_out"], item["duration"])
        if 0 <= prev["src_in"] < src_out:
            item["src_in"], item["src_out"] = prev["src_in"], src_out


def snap_trims(item, fps):
    item["src_in"] = frame_to_sec(sec_to_frame(item["src_in"], fps), fps)
    item["src_out"] = frame_to_sec(sec_to_frame(item["src_out"], fps), fps)


def ripple_plan(plan):
    fps = parse_fps(plan["timeline"]["fps"])
    track1 = [it for it in plan["video"] if it.get("track", 1) == 1]
    cursor = 0
    for item in track1:
        snap_trims(item, fps)
        item["record"] = frame_to_sec(cursor, fps)
        cursor += sec_to_frame(item["src_out"], fps) - sec_to_frame(item["src_in"], fps)
    by_id = {it["id"]: it for it in track1}
    for marker in plan["markers"]:
        if marker.get("name") in by_id:
            marker["t"] = by_id[marker["name"]]["record"]
    return plan


def cmd_ripple(args):
    plan = read_json(args.plan)
    ripple_plan(plan)
    shutil.copyfile(args.plan, os.path.splitext(args.plan)[0] + ".prev.json")
    atomic_write_json(args.plan, plan)
    total = max((it["record"] + it["src_out"] - it["src_in"] for it in plan["video"]), default=0.0)
    emit({"plan": os.path.abspath(args.plan), "video": len(plan["video"]), "duration": round(total, 6)},
         args.json, "rippled %d items, %.3fs" % (len(plan["video"]), total))
    return 0


def cmd_build(args):
    project = os.path.abspath(args.project_dir)
    state_path = os.path.join(project, "state", "pipeline_state.json")
    if not os.path.isfile(state_path):
        fail("no pipeline state in %s" % project)
    state = read_json(state_path)
    manifest = read_json(os.path.join(project, "state", "manifest.json"))
    jobs = manifest["jobs"]
    segments = [j for j in sort_jobs(jobs) if j["kind"] == "segment" and j["status"] in ("done", "accepted")]
    if not segments:
        fail("no segment jobs with status done|accepted", 1)
    missing = [j["id"] for j in segments if not j.get("file") or not os.path.isfile(resolve_path(j["file"], project))]
    if missing:
        sys.stderr.write("error: segment files missing: %s\n" % ", ".join(missing))
        return 1
    sample_paths = {j["id"]: resolve_path(j["file"], project) for j in segments}
    samples = {sid: probe_file(path) for sid, path in sample_paths.items()}
    no_rate = [sid for sid, p in samples.items() if not p["fps"]]
    if no_rate:
        fail("no frame rate for: %s" % ", ".join(no_rate), 1)
    fps = pick_fps(args.fps, [samples[j["id"]] for j in segments])
    edit = state["settings"]["edit"]

    if args.use == "finals":
        unresolved = [j["id"] for j in segments if final_for(jobs, j["id"]) is None]
        if unresolved and not args.allow_mixed:
            sys.stderr.write("error: no final for segments: %s\n" % ", ".join(unresolved))
            return 1
        if unresolved:
            sys.stderr.write("warning: keeping samples for: %s\n" % ", ".join(unresolved))

    items = []
    for seg in segments:
        sid = seg["id"]
        source, probe = sample_paths[sid], samples[sid]
        origin_sha = probe["sha256"]
        if args.use == "finals":
            final = final_for(jobs, sid)
            if final is not None:
                source = resolve_path(final["file"], project)
                if not os.path.isfile(source):
                    fail("final file missing for %s: %s" % (sid, source), 1)
                probe = probe_file(source)
        frames = plan_frame_count(probe, fps) if probe.get("video_duration") else 0
        if not frames:
            fail("cannot read video duration of %s" % source, 1)
        duration = frame_to_sec(frames, fps)
        items.append({"id": sid, "file": os.path.abspath(source), "sha256": probe["sha256"],
                      "origin_sha256": origin_sha, "width": probe["width"], "height": probe["height"],
                      "frames": frames, "source_frames": probe["frames"], "duration": duration,
                      "has_audio": bool(probe["has_audio"]),
                      "src_in": 0.0, "src_out": duration, "record": 0.0, "track": 1})

    previous_path = args.out or os.path.join(project, "04_edit", "edit_plan.json")
    previous = read_json(previous_path) if os.path.isfile(previous_path) else None
    carry_trims(items, previous)

    name = args.name or "%s_粗剪_v01" % state["project"]["name"]
    ids = {it["id"] for it in items}
    if previous is not None:
        ids |= {it["id"] for it in previous.get("video", [])}
    carried = [m for m in previous.get("markers", []) if m.get("name") not in ids] if previous else []
    markers = carried + [{"t": 0.0, "color": "Blue", "name": it["id"], "note": ""} for it in items]
    plan = {"schema": PLAN_SCHEMA, "project": state["project"]["name"],
            "timeline": {"name": name, "width": edit["width"], "height": edit["height"],
                         "fps": fps_str(fps), "start_tc": START_TC},
            "bins": dict(DEFAULT_BINS), "video": items, "markers": markers,
            "music": previous.get("music", []) if previous else []}
    ripple_plan(plan)
    if previous is not None:
        shutil.copyfile(previous_path, os.path.splitext(previous_path)[0] + ".prev.json")
    out_path = os.path.abspath(previous_path)
    atomic_write_json(out_path, plan)
    total = max((it["record"] + it["src_out"] - it["src_in"] for it in items), default=0.0)
    result = {"plan": out_path, "timeline": name, "fps": fps_str(fps), "segments": len(items),
              "duration": total, "use": args.use}
    lines = ["wrote %s" % out_path, "timeline %s  %dx%d @ %s" % (name, edit["width"], edit["height"], fps_str(fps)),
             "%d segments, %.2fs" % (len(items), total)]
    emit(result, args.json, "\n".join(lines))
    return 0


def check_plan(plan):
    problems, warnings = [], []

    def add(code, message):
        problems.append({"code": code, "message": message})

    def warn(code, message):
        warnings.append({"code": code, "message": message})

    for key in ("schema", "project", "timeline", "bins", "video", "markers", "music"):
        if key not in plan:
            add("E_KEY", "missing key %s" % key)
    if problems:
        return problems, warnings
    if plan["schema"] != PLAN_SCHEMA:
        add("E_SCHEMA", "schema is %s" % plan["schema"])
    timeline = plan["timeline"]
    for key in ("name", "width", "height", "fps", "start_tc"):
        if key not in timeline:
            add("E_KEY", "timeline missing %s" % key)
    try:
        fps = parse_fps(timeline.get("fps"))
    except (ValueError, ZeroDivisionError, TypeError):
        add("E_FPS", "fps does not parse: %r" % timeline.get("fps"))
        return problems, warnings
    tolerance = 1.0 / float(fps)
    span = 0.0
    tracks = collections.defaultdict(list)
    ids = collections.Counter(it.get("id") for it in plan["video"])
    for dup in [k for k, v in ids.items() if v > 1]:
        add("E_DUP_ID", "duplicate video id %s" % dup)
    for item in plan["video"]:
        label = item.get("id")
        if not os.path.isfile(item.get("file") or ""):
            add("E_FILE", "%s: file missing %s" % (label, item.get("file")))
        src_in, src_out, duration = item.get("src_in"), item.get("src_out"), item.get("duration")
        if src_in is None or src_out is None or duration is None:
            add("E_KEY", "%s: src_in/src_out/duration required" % label)
            continue
        if not (0 <= src_in < src_out <= duration + tolerance):
            add("E_TRIM", "%s: need 0 <= src_in < src_out <= duration (got %s, %s, %s)"
                % (label, src_in, src_out, duration))
        if item.get("record") is None or item["record"] < 0:
            add("E_RECORD", "%s: record must be >= 0" % label)
            continue
        tracks[item.get("track", 1)].append((item["record"], item["record"] + (src_out - src_in), label))
        span = max(span, item["record"] + (src_out - src_in))
    for track, spans in tracks.items():
        spans.sort()
        for (a_start, a_end, a_id), (b_start, _, b_id) in zip(spans, spans[1:]):
            if a_end > b_start + tolerance:
                add("E_OVERLAP", "track %s: %s overlaps %s" % (track, a_id, b_id))
            elif track == 1 and b_start - a_end > tolerance:
                warn("W_GAP", "gap of %.3fs between %s and %s" % (b_start - a_end, a_id, b_id))
    for cue in plan["music"]:
        label = cue.get("cue")
        if cue.get("file") and not os.path.isfile(cue["file"]):
            add("E_FILE", "music %s: file missing %s" % (label, cue["file"]))
        if cue.get("record") is None or cue.get("length") is None:
            add("E_KEY", "music %s: record and length required" % label)
            continue
        if cue["record"] < -tolerance or cue["record"] + cue["length"] > span + tolerance:
            add("E_MUSIC_SPAN", "music %s lies outside the timeline span (%.3fs)" % (label, span))
    return problems, warnings


def cmd_validate(args):
    plan = read_json(args.plan)
    problems, warnings = check_plan(plan)
    result = {"ok": not problems, "problems": problems, "warnings": warnings}
    lines = ["ok" if not problems else "problems:"] + ["  %s %s" % (p["code"], p["message"]) for p in problems]
    lines += ["  warning %s %s" % (w["code"], w["message"]) for w in warnings]
    emit(result, args.json, "\n".join(lines))
    return 0 if not problems else 1


def load_actual_positions(path):
    actual = read_json(path)
    if actual.get("schema") != ACTUAL_SCHEMA:
        raise CueError("timeline-actual schema is %s" % actual.get("schema"))
    return {it["id"]: (it["record"], it["length"]) for it in actual["items"]}


def plan_positions(plan):
    return {it["id"]: (it["record"], it["src_out"] - it["src_in"]) for it in plan["video"]}


def anchor_time(anchor, positions):
    if not isinstance(anchor, dict):
        raise CueError("anchor must be an object: %r" % (anchor,))
    if "t" in anchor:
        return float(anchor["t"])
    seg_key = "start_of" if "start_of" in anchor else "end_of" if "end_of" in anchor else "segment"
    if seg_key not in anchor:
        raise CueError("unknown anchor %r" % (anchor,))
    seg = anchor[seg_key]
    if seg not in positions:
        raise CueError("segment %s not on the timeline" % seg)
    record, length = positions[seg]
    if seg_key == "start_of":
        return record
    if seg_key == "end_of":
        return record + length
    offset = float(anchor.get("offset", 0))
    if offset < -TOL or offset > length + TOL:
        raise CueError("offset %.3f outside %s (length %.3f)" % (offset, seg, length))
    return record + offset


def match_inbox(cue_id, files):
    return [name for name in files
            if os.path.splitext(name)[1].lower() in AUDIO_EXT and id_prefix_match(os.path.splitext(name)[0], cue_id)]


def cmd_music(args):
    plan = read_json(args.plan)
    cues_doc = read_json(args.cues)
    if cues_doc.get("schema") != CUES_SCHEMA:
        fail("cues schema must be %s" % CUES_SCHEMA)
    if not os.path.isdir(args.inbox):
        fail("inbox not found: %s" % args.inbox)
    fps = parse_fps(plan["timeline"]["fps"])
    try:
        positions = load_actual_positions(args.timeline_actual) if args.timeline_actual else plan_positions(plan)
    except CueError as error:
        fail(str(error), 1)
    picks = {}
    for item in args.pick or []:
        if "=" not in item:
            fail("--pick expects CUE=FILENAME")
        cue_key, name = item.split("=", 1)
        picks[cue_key] = name
    inbox_files = sorted(f for f in os.listdir(args.inbox) if not f.startswith("."))
    placed, missing, entries = [], [], []
    for cue in cues_doc["cues"]:
        cue_id = cue["cue"]
        try:
            start = plan_frame_time(anchor_time(cue["in"], positions), fps)
            end = plan_frame_time(anchor_time(cue["out"], positions), fps)
            hit = cue.get("hit")
            hit_t = plan_frame_time(anchor_time(hit["at"], positions), fps) if hit else None
        except KeyError as error:
            fail("cue %s missing %s" % (cue_id, error), 1)
        except CueError as error:
            fail("cue %s: %s" % (cue_id, error), 1)
        if end <= start:
            fail("cue %s: out (%.3f) must be after in (%.3f)" % (cue_id, end, start), 1)
        if hit_t is not None and not (start - TOL <= hit_t <= end + TOL):
            fail("cue %s: hit %.3f lies outside its in/out (%.3f-%.3f)" % (cue_id, hit_t, start, end), 1)
        candidates = match_inbox(cue_id, inbox_files)
        if cue_id in picks:
            if picks[cue_id] not in candidates:
                fail("--pick %s=%s is not a matching file (candidates: %s)" % (cue_id, picks[cue_id], candidates), 1)
            chosen = picks[cue_id]
        elif len(candidates) > 1:
            fail("cue %s has several candidates, pass --pick: %s" % (cue_id, ", ".join(candidates)), 1)
        else:
            chosen = candidates[0] if candidates else None
        entry = {"cue": cue_id, "title": cue.get("title", ""),
                 "source": os.path.abspath(os.path.join(args.inbox, chosen)) if chosen else None,
                 "file": None, "record": start, "length": round(end - start, 6),
                 "src_in": None, "fade_in": cue.get("fade_in", 0.5), "fade_out": cue.get("fade_out", 1.5),
                 "duck": cue.get("duck", "medium"), "gain_db": cue.get("gain_db", 0), "hit_t": hit_t, "track": 2}
        entries.append(entry)
        if chosen:
            placed.append({"cue": cue_id, "source": entry["source"], "record": start})
        else:
            missing.append({"cue": cue_id, "title": entry["title"]})
    previous_path = os.path.abspath(args.plan)
    shutil.copyfile(previous_path, os.path.splitext(previous_path)[0] + ".prev.json")
    plan["music"] = entries
    atomic_write_json(previous_path, plan)
    result = {"placed": placed, "missing": missing}
    lines = ["placed %d, missing %d" % (len(placed), len(missing))]
    lines += ["  %s -> %s @ %.3fs" % (p["cue"], os.path.basename(p["source"]), p["record"]) for p in placed]
    lines += ["  missing %s %s" % (m["cue"], m["title"]) for m in missing]
    emit(result, args.json, "\n".join(lines))
    return 1 if (missing and args.strict) else 0


def build_parser():
    parser = argparse.ArgumentParser(description="Edit plan build, validate and music placement.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("build")
    p.add_argument("project_dir")
    p.add_argument("--name")
    p.add_argument("--fps", default="auto")
    p.add_argument("--use", default="samples", choices=["samples", "finals"])
    p.add_argument("--allow-mixed", action="store_true")
    p.add_argument("--out")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_build)

    p = sub.add_parser("ripple")
    p.add_argument("plan")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_ripple)

    p = sub.add_parser("validate")
    p.add_argument("plan")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_validate)

    p = sub.add_parser("music")
    p.add_argument("plan")
    p.add_argument("--cues", required=True)
    p.add_argument("--inbox", required=True)
    p.add_argument("--timeline-actual")
    p.add_argument("--pick", action="append")
    p.add_argument("--strict", action="store_true")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_music)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
