"""DaVinci Resolve adapter: check the connection, build a timeline from an edit plan, read it back,
make a music timeline, relink segments to finals, and render a timeline.

Usage:
  resolve_build.py check [--json]
  resolve_build.py build <plan.json> [--project NAME] [--switch-project] [--json]
  resolve_build.py readback --out FILE [--timeline NAME] [--plan plan.json] [--project NAME]
                            [--switch-project] [--json]
  resolve_build.py music <plan.json> [--source-timeline NAME] [--project NAME] [--switch-project] [--json]
  resolve_build.py relink <plan.json> (--finals-dir DIR | --map SEGMENT_ID=PATH...) [--project NAME]
                          [--switch-project] [--json]
  resolve_build.py render <plan.json> --out-dir DIR [--timeline NAME] [--preset NAME] [--name BASENAME]
                          [--project NAME] [--switch-project] [--json]

Project guard: when Resolve has a different, non-default project open, a command that names a project
exits 1 unless --switch-project is given (the open project is saved first).
Exit codes: 0 ok, 1 not connected, mismatch, guard or failed operation, 2 usage or input error.
Connection uses RESOLVE_SCRIPT_API / RESOLVE_SCRIPT_LIB (defaults per OS). Scripting API: see the
Developer/Scripting/README.txt shipped with DaVinci Resolve.
"""
import argparse
import os
import re
import subprocess
import sys
import time
from fractions import Fraction

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import (atomic_write_json, emit, fail, fps_str, frame_to_sec, id_prefix_match,  # noqa: E402
                     parse_fps, read_json, sec_to_frame)

ACTUAL_SCHEMA = "jy-timeline-actual/1"
VIDEO_EXT = (".mp4", ".mov", ".mkv", ".m4v", ".webm")
DEFAULT_API = {
    "darwin": "/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting",
    "win32": r"%PROGRAMDATA%\Blackmagic Design\DaVinci Resolve\Support\Developer\Scripting",
    "linux": "/opt/resolve/Developer/Scripting",
}
DEFAULT_LIB = {
    "darwin": "/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Libraries/Fusion/fusionscript.so",
    "win32": r"C:\Program Files\Blackmagic Design\DaVinci Resolve\fusionscript.dll",
    "linux": "/opt/resolve/libs/Fusion/fusionscript.so",
}
APP_PATH = {
    "darwin": "/Applications/DaVinci Resolve/DaVinci Resolve.app",
    "win32": r"C:\Program Files\Blackmagic Design\DaVinci Resolve\Resolve.exe",
    "linux": "/opt/resolve/bin/resolve",
}
NTSC_SETTINGS = {"23.976": Fraction(24000, 1001), "29.97": Fraction(30000, 1001), "59.94": Fraction(60000, 1001)}
NTSC_VALUES = {Fraction(24000, 1001): "23.976", Fraction(30000, 1001): "29.97", Fraction(60000, 1001): "59.94"}
MARKER_DURATION = 1
UNTOUCHED_PREFIX = "Untitled Project"
RENDER_TIMEOUT = 1800
DEATH_WAIT = 3.0
RENDER_COMPLETE_STATES = ("Complete", "完成")


class BuildError(Exception):
    pass


def platform_key():
    return sys.platform if sys.platform in DEFAULT_API else "linux"


def script_paths():
    plat = platform_key()
    api = os.environ.get("RESOLVE_SCRIPT_API") or os.path.expandvars(DEFAULT_API[plat])
    lib = os.environ.get("RESOLVE_SCRIPT_LIB") or DEFAULT_LIB[plat]
    return api, lib


CONNECTED = {"value": False}


def connect():
    """Return (resolve_object, None) or (None, reason)."""
    if not os.path.exists(os.path.expandvars(APP_PATH[platform_key()])):
        return None, "app_not_installed"
    api, lib = script_paths()
    os.environ["RESOLVE_SCRIPT_API"] = api
    os.environ["RESOLVE_SCRIPT_LIB"] = lib
    modules = os.path.join(api, "Modules")
    if modules not in sys.path:
        sys.path.insert(0, modules)
    try:
        import DaVinciResolveScript as dvr
    except ImportError:
        return None, "module_not_found"
    resolve = dvr.scriptapp("Resolve")
    if resolve is None:
        return None, "not_running_or_external_scripting_off"
    CONNECTED["value"] = True
    return resolve, None


def require_resolve():
    resolve, reason = connect()
    if resolve is None:
        fail("Resolve not available: %s" % reason, 1)
    return resolve


def fps_from_setting(value):
    text = str(value).strip().replace(" DF", "")
    if text in NTSC_SETTINGS:
        return NTSC_SETTINGS[text]
    return parse_fps(text)


def frame_rate_setting(fps):
    fps = Fraction(fps)
    if fps in NTSC_VALUES:
        return NTSC_VALUES[fps]
    return str(int(fps)) if fps.denominator == 1 else str(float(fps))


def unique_name(base, existing):
    taken = set(existing)
    if base not in taken:
        return base
    match = re.match(r"^(.*)_v(\d+)$", base)
    stem, number = (match.group(1), int(match.group(2))) if match else (base, 1)
    candidate = number + 1
    while True:
        name = "%s_v%02d" % (stem, candidate)
        if name not in taken:
            return name
        candidate += 1


def norm(path):
    return os.path.normpath(os.path.abspath(path))


def timeline_names(project):
    names = []
    for index in range(1, project.GetTimelineCount() + 1):
        names.append(project.GetTimelineByIndex(index).GetName())
    return names


def find_timeline_by_name(project, name):
    for index in range(1, project.GetTimelineCount() + 1):
        timeline = project.GetTimelineByIndex(index)
        if timeline is not None and timeline.GetName() == name:
            return timeline
    return None


def timeline_is_empty(timeline):
    for kind in ("video", "audio"):
        for index in range(1, timeline.GetTrackCount(kind) + 1):
            if timeline.GetItemListInTrack(kind, index):
                return False
    return True


def resolve_process_alive():
    if sys.platform not in ("darwin", "linux"):
        return True
    pattern = "DaVinci Resolve.app/Contents/MacOS/Resolve" if sys.platform == "darwin" else "/opt/resolve/bin/resolve"
    completed = subprocess.run(["pgrep", "-f", pattern], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    return completed.returncode == 0


def failure_reason(message, probe=None, wait=None):
    """'resolve_died' when the Resolve process is gone (polled up to DEATH_WAIT s), else the error text."""
    probe = probe or resolve_process_alive
    deadline = time.time() + (DEATH_WAIT if wait is None else wait)
    while True:
        if not probe():
            return "resolve_died"
        if time.time() >= deadline:
            return message
        time.sleep(0.25)


def failed(message, want_json):
    reason = failure_reason(message) if CONNECTED["value"] else message
    if want_json:
        emit({"ok": False, "reason": reason, "error": message}, True)
    else:
        sys.stderr.write("error: %s\n" % message)
    sys.exit(1)


def find_timeline(project, name):
    for index in range(1, project.GetTimelineCount() + 1):
        timeline = project.GetTimelineByIndex(index)
        if timeline.GetName() == name:
            return timeline
    raise BuildError("no timeline named %s" % name)


def index_pool(folder, found=None):
    found = {} if found is None else found
    for clip in folder.GetClipList() or []:
        path = clip.GetClipProperty("File Path")
        if path:
            found.setdefault(norm(path), clip)
    for sub in folder.GetSubFolderList() or []:
        index_pool(sub, found)
    return found


def find_or_add_folder(media_pool, root, name):
    for sub in root.GetSubFolderList() or []:
        if sub.GetName() == name:
            return sub
    folder = media_pool.AddSubFolder(root, name)
    if folder is None:
        raise BuildError("cannot create bin %s" % name)
    return folder


def ensure_media(media_pool, folder, paths, index):
    missing = [p for p in paths if norm(p) not in index]
    if not missing:
        return
    media_pool.SetCurrentFolder(folder)
    for path in missing:
        imported = media_pool.ImportMedia([path])
        if not imported:
            raise BuildError("import failed: %s" % path)
        index[norm(path)] = imported[0]


def video_clipinfos(items, index, fps, timeline_start, track=1):
    infos = []
    for item in items:
        clip = index[norm(item["file"])]
        infos.append({"mediaPoolItem": clip,
                      "startFrame": sec_to_frame(item["src_in"], fps),
                      "endFrame": sec_to_frame(item["src_out"], fps),
                      "trackIndex": track,
                      "recordFrame": timeline_start + sec_to_frame(item["record"], fps)})
    return infos


def audio_clipinfos(entries, index, fps, timeline_start, track):
    infos = []
    for entry in entries:
        clip = index[norm(entry["file"])]
        src_in = sec_to_frame(entry.get("src_in") or 0.0, fps)
        length = sec_to_frame(entry["length"], fps)
        infos.append({"mediaPoolItem": clip, "startFrame": src_in, "endFrame": src_in + length,
                      "mediaType": 2, "trackIndex": track,
                      "recordFrame": timeline_start + sec_to_frame(entry["record"], fps)})
    return infos


def read_track(timeline, track_type, index, start_frame):
    items = []
    for item in timeline.GetItemListInTrack(track_type, index) or []:
        clip = item.GetMediaPoolItem()
        path = clip.GetClipProperty("File Path") if clip else ""
        items.append({"file": norm(path) if path else "", "record_frames": item.GetStart() - start_frame,
                      "length_frames": item.GetDuration(), "src_in_frames": item.GetSourceStartFrame()})
    return sorted(items, key=lambda it: it["record_frames"])


def read_video_pieces(timeline, start_frame):
    pieces = []
    for index in range(1, timeline.GetTrackCount("video") + 1):
        for piece in read_track(timeline, "video", index, start_frame):
            piece["track"] = index
            pieces.append(piece)
    return pieces


def merge_pieces(pieces, tolerance=1):
    """One item per source file: all its pieces, earliest start to latest end."""
    by_file = {}
    for piece in pieces:
        by_file.setdefault(piece["file"], []).append(piece)
    merged = []
    for file_path, group in by_file.items():
        group = sorted(group, key=lambda p: (p["record_frames"], p["track"]))
        first = group[0]
        contiguous, reach = True, first["record_frames"] + first["length_frames"]
        for piece in group[1:]:
            if piece["record_frames"] - reach > tolerance:
                contiguous = False
            reach = max(reach, piece["record_frames"] + piece["length_frames"])
        merged.append({"file": file_path, "track": first["track"], "record_frames": first["record_frames"],
                       "length_frames": reach - first["record_frames"], "src_in_frames": first["src_in_frames"],
                       "pieces": len(group), "contiguous": contiguous})
    return sorted(merged, key=lambda m: (m["record_frames"], m["track"]))


def compare_items(expected, actual, tolerance=0):
    mismatches = []
    if len(expected) != len(actual):
        mismatches.append({"field": "count", "expected": len(expected), "actual": len(actual)})
    for i, (exp, act) in enumerate(zip(sorted(expected, key=lambda e: e["record_frames"]), actual)):
        if norm(exp["file"]) != norm(act["file"]):
            mismatches.append({"index": i, "field": "file", "expected": exp["file"], "actual": act["file"]})
        for field in ("record_frames", "length_frames"):
            if abs(exp[field] - act[field]) > tolerance:
                mismatches.append({"index": i, "id": exp.get("id"), "field": field,
                                   "expected": exp[field], "actual": act[field]})
    return mismatches


def expected_video(plan, fps):
    return [{"id": it["id"], "file": it["file"], "record_frames": sec_to_frame(it["record"], fps),
             "length_frames": sec_to_frame(it["src_out"], fps) - sec_to_frame(it["src_in"], fps)}
            for it in plan["video"]]


def expected_music(entries, fps):
    return [{"id": e["cue"], "file": e["file"], "record_frames": sec_to_frame(e["record"], fps),
             "length_frames": sec_to_frame(e["length"], fps)} for e in entries]


def plan_fps(plan):
    return parse_fps(plan["timeline"]["fps"])


def is_untouched(project):
    return (project.GetName().startswith(UNTOUCHED_PREFIX) and project.GetTimelineCount() == 0
            and not index_pool(project.GetMediaPool().GetRootFolder()))


def current_name(pm):
    current = pm.GetCurrentProject()
    return current.GetName() if current is not None else None


def wait_until_current(pm, name, timeout=5.0):
    deadline = time.time() + timeout
    while current_name(pm) != name and time.time() < deadline:
        time.sleep(0.2)
    return current_name(pm) == name


def open_project(resolve, name, switch):
    """Open or create the named project without yanking away a real project. Returns (project, created)."""
    pm = resolve.GetProjectManager()
    current = pm.GetCurrentProject()
    if current is not None and current.GetName() == name:
        return current, False
    if current is not None and not is_untouched(current):
        if not switch:
            raise BuildError("Resolve has project %r open; pass --switch-project to switch to %s"
                             % (current.GetName(), name))
        pm.SaveProject()
    current = None
    if name in (pm.GetProjectListInCurrentFolder() or []):
        project = pm.LoadProject(name)
        if project is None:
            raise BuildError("cannot load project %s" % name)
        return project, False
    project = pm.CreateProject(name)
    if project is None:
        raise BuildError("cannot create project %s" % name)
    if wait_until_current(pm, name):
        return project, True
    loaded = pm.LoadProject(name)
    if loaded is None or not wait_until_current(pm, name):
        raise BuildError("project %s did not become current" % name)
    return loaded, True


def target_project(resolve, name, switch):
    """Named project (guarded), or the currently open project when no name is given."""
    if name is not None:
        return open_project(resolve, name, switch)
    current = resolve.GetProjectManager().GetCurrentProject()
    if current is None:
        raise BuildError("no project open")
    return current, False


def ensure_current_timeline(project, timeline, name):
    current = project.GetCurrentTimeline()
    if current is not None and current.GetName() == name:
        return
    project.SetCurrentTimeline(timeline)
    current = project.GetCurrentTimeline()
    if current is None or current.GetName() != name:
        raise BuildError("timeline %s is not the current timeline" % name)


def build_plan_timeline(resolve, plan, project_name, switch=False):
    fps = plan_fps(plan)
    tl_spec = plan["timeline"]
    project, created = open_project(resolve, project_name, switch)
    if created:
        project.SetSetting("timelineResolutionWidth", str(tl_spec["width"]))
        project.SetSetting("timelineResolutionHeight", str(tl_spec["height"]))
        project.SetSetting("timelineFrameRate", frame_rate_setting(fps))
    else:
        current = fps_from_setting(project.GetSetting("timelineFrameRate"))
        if current != fps:
            raise BuildError("project %s runs at %s, plan needs %s; pass a new --project"
                             % (project_name, fps_str(current), fps_str(fps)))
    media_pool = project.GetMediaPool()
    root = media_pool.GetRootFolder()
    folders = {key: find_or_add_folder(media_pool, root, name) for key, name in plan["bins"].items()}
    index = index_pool(root)
    ensure_media(media_pool, folders["video"], [it["file"] for it in plan["video"]], index)
    music = [m for m in plan.get("music", []) if m.get("file")]
    if music:
        ensure_media(media_pool, folders["music"], [m["file"] for m in music], index)
    existing = find_timeline_by_name(project, tl_spec["name"])
    if existing is not None and timeline_is_empty(existing):
        name, timeline = tl_spec["name"], existing
    else:
        name = unique_name(tl_spec["name"], timeline_names(project))
        timeline = media_pool.CreateEmptyTimeline(name)
        if timeline is None:
            timeline = find_timeline_by_name(project, name)
        if timeline is None:
            raise BuildError("cannot create timeline %s" % name)
    ensure_current_timeline(project, timeline, name)
    start = timeline.GetStartFrame()
    infos = video_clipinfos(plan["video"], index, fps, start, track=1)
    appended = media_pool.AppendToTimeline(infos) or []
    if len(appended) != len(infos):
        raise BuildError("appended %d of %d video clips" % (len(appended), len(infos)))
    music_track = None
    if music:
        if not timeline.AddTrack("audio", "stereo"):
            raise BuildError("cannot add audio track")
        music_track = timeline.GetTrackCount("audio")
        appended = media_pool.AppendToTimeline(audio_clipinfos(music, index, fps, start, music_track)) or []
        if len(appended) != len(music):
            raise BuildError("appended %d of %d music cues" % (len(appended), len(music)))
    marker_failures = []
    for marker in plan.get("markers", []):
        ok = timeline.AddMarker(sec_to_frame(marker["t"], fps), marker.get("color", "Blue"), marker.get("name", ""),
                                marker.get("note", ""), MARKER_DURATION)
        if not ok:
            marker_failures.append(marker.get("name"))
    mismatches = compare_items(expected_video(plan, fps), read_track(timeline, "video", 1, start), 0)
    if music:
        mismatches += compare_items(expected_music(music, fps), read_track(timeline, "audio", music_track, start), 0)
    return {"project": project_name, "timeline": name, "video_items": len(plan["video"]),
            "music_items": len(music), "markers_failed": marker_failures, "mismatches": mismatches}


def current_or_named_timeline(project, name):
    if name:
        return find_timeline(project, name)
    timeline = project.GetCurrentTimeline()
    if timeline is None:
        raise BuildError("no current timeline")
    return timeline


def cmd_check(args):
    resolve, reason = connect()
    result = {"connected": resolve is not None, "product": None, "version": None, "studio": None,
              "project": None, "timeline": None, "reason": reason}
    if resolve is not None:
        product = resolve.GetProductName()
        result.update({"product": product, "version": resolve.GetVersionString(),
                       "studio": "Studio" in (product or "")})
        project = resolve.GetProjectManager().GetCurrentProject()
        if project is not None:
            result["project"] = project.GetName()
            timeline = project.GetCurrentTimeline()
            result["timeline"] = timeline.GetName() if timeline is not None else None
    lines = ["connected" if result["connected"] else "not connected (%s)" % reason]
    emit(result, args.json, "\n".join(lines + ["%s: %s" % (k, v) for k, v in result.items() if k != "reason"]))
    return 0 if result["connected"] else 1


def write_result_next_to(plan_path, name, result):
    atomic_write_json(os.path.join(os.path.dirname(os.path.abspath(plan_path)), name), result)


def cmd_build(args):
    plan = read_json(args.plan)
    resolve = require_resolve()
    name = args.project or plan["project"]
    try:
        result = build_plan_timeline(resolve, plan, name, args.switch_project)
    except BuildError as error:
        failed(str(error), args.json)
    write_result_next_to(args.plan, "build_result.json", result)
    emit(result, args.json, "timeline %s: %d video, %d music, %d mismatches" % (
        result["timeline"], result["video_items"], result["music_items"], len(result["mismatches"])))
    return 1 if result["mismatches"] else 0


def cmd_readback(args):
    resolve = require_resolve()
    try:
        project, _ = target_project(resolve, args.project, args.switch_project)
        timeline = current_or_named_timeline(project, args.timeline)
    except BuildError as error:
        failed(str(error), args.json)
    fps = fps_from_setting(project.GetSetting("timelineFrameRate"))
    merged = merge_pieces(read_video_pieces(timeline, timeline.GetStartFrame()))
    remaining = [dict(it) for it in read_json(args.plan)["video"]] if args.plan else []
    result_items, used = [], set()
    for piece in merged:
        ident = os.path.splitext(os.path.basename(piece["file"]))[0]
        for candidate in remaining:
            if norm(candidate["file"]) == piece["file"]:
                ident = candidate["id"]
                remaining.remove(candidate)
                break
        if ident in used:
            fail("two timeline files map to id %s; cannot build a one-item-per-id readback" % ident, 1)
        used.add(ident)
        result_items.append({"id": ident, "file": piece["file"],
                             "record": frame_to_sec(piece["record_frames"], fps),
                             "length": frame_to_sec(piece["length_frames"], fps),
                             "src_in": frame_to_sec(piece["src_in_frames"], fps),
                             "track": piece["track"], "pieces": piece["pieces"],
                             "contiguous": piece["contiguous"]})
    actual = {"schema": ACTUAL_SCHEMA, "timeline": timeline.GetName(), "fps": fps_str(fps), "items": result_items}
    if args.plan:
        actual["missing"] = [it["id"] for it in remaining]
    atomic_write_json(args.out, actual)
    emit(actual, args.json, "%s: %d items, %d missing -> %s" % (
        actual["timeline"], len(result_items), len(actual.get("missing", [])), args.out))
    return 0


def cmd_music(args):
    plan = read_json(args.plan)
    resolve = require_resolve()
    fps = plan_fps(plan)
    entries = [m for m in plan.get("music", []) if m.get("file")]
    if not entries:
        fail("plan has no music entries with a file", 1)
    try:
        project, _ = target_project(resolve, args.project or plan["project"], args.switch_project)
        source = current_or_named_timeline(project, args.source_timeline)
        new_name = unique_name("%s_配乐" % source.GetName(), timeline_names(project))
        duplicate = source.DuplicateTimeline(new_name)
        if duplicate is None:
            raise BuildError("cannot duplicate %s" % source.GetName())
        project.SetCurrentTimeline(duplicate)
        media_pool = project.GetMediaPool()
        root = media_pool.GetRootFolder()
        index = index_pool(root)
        ensure_media(media_pool, find_or_add_folder(media_pool, root, plan.get("bins", {}).get("music", "02_音乐")),
                     [m["file"] for m in entries], index)
        if not duplicate.AddTrack("audio", "stereo"):
            raise BuildError("cannot add audio track")
        track = duplicate.GetTrackCount("audio")
        start = duplicate.GetStartFrame()
        appended = media_pool.AppendToTimeline(audio_clipinfos(entries, index, fps, start, track)) or []
        if len(appended) != len(entries):
            raise BuildError("appended %d of %d music cues" % (len(appended), len(entries)))
        mismatches = compare_items(expected_music(entries, fps), read_track(duplicate, "audio", track, start), 0)
    except BuildError as error:
        failed(str(error), args.json)
    result = {"source": source.GetName(), "timeline": new_name, "music_items": len(entries),
              "mismatches": mismatches}
    write_result_next_to(args.plan, "music_result.json", result)
    emit(result, args.json, "%s: %d music items, %d mismatches" % (new_name, len(entries), len(mismatches)))
    return 1 if mismatches else 0


def finals_by_segment(finals_dir, segment_ids):
    files = sorted(f for f in os.listdir(finals_dir) if os.path.splitext(f)[1].lower() in VIDEO_EXT)
    result, problems = {}, []
    for seg in segment_ids:
        matches = [f for f in files if id_prefix_match(os.path.splitext(f)[0], seg)]
        if len(matches) > 1:
            problems.append("%s has several finals: %s" % (seg, ", ".join(matches)))
        elif matches:
            result[seg] = os.path.join(finals_dir, matches[0])
    return result, problems


def cmd_relink(args):
    plan = read_json(args.plan)
    segment_ids = [it["id"] for it in plan["video"]]
    if args.finals_dir:
        if not os.path.isdir(args.finals_dir):
            fail("finals dir not found: %s" % args.finals_dir)
        targets, problems = finals_by_segment(args.finals_dir, segment_ids)
        if problems:
            fail("; ".join(problems), 1)
    else:
        targets = {}
        for item in args.map or []:
            if "=" not in item:
                fail("--map expects SEGMENT_ID=PATH")
            seg, path = item.split("=", 1)
            targets[seg] = path
    unknown = [s for s in targets if s not in segment_ids]
    if unknown:
        fail("not segments of this plan: %s" % ", ".join(unknown))
    resolve = require_resolve()
    try:
        project, _ = target_project(resolve, args.project or plan["project"], args.switch_project)
    except BuildError as error:
        failed(str(error), args.json)
    media_pool = project.GetMediaPool()
    index = index_pool(media_pool.GetRootFolder())
    source_of = {it["id"]: norm(it["file"]) for it in plan["video"]}
    results = []
    for seg in segment_ids:
        if seg not in targets:
            continue
        new_path = os.path.abspath(targets[seg])
        clip = index.get(source_of[seg])
        ok = bool(clip is not None and os.path.isfile(new_path) and clip.ReplaceClip(new_path))
        results.append({"id": seg, "old": source_of[seg], "new": new_path, "ok": ok})
    failed = [r["id"] for r in results if not r["ok"]]
    emit({"relinked": results, "failed": failed}, args.json,
         "\n".join("%s %s -> %s" % ("ok" if r["ok"] else "FAILED", r["id"], r["new"]) for r in results)
         or "nothing to relink")
    return 1 if failed else 0


def choose_preset(name, presets):
    names = [p.get("Name") if isinstance(p, dict) else str(p) for p in presets or []]
    if name not in names:
        raise BuildError("unknown render preset %r; available: %s" % (name, ", ".join(n for n in names if n)))
    return name


def wait_for_render(project, job, timeout, sleep=time.sleep, clock=time.time):
    deadline = clock() + timeout
    while project.IsRenderingInProgress():
        if clock() > deadline:
            project.StopRendering()
            raise BuildError("render timed out after %ds" % timeout)
        sleep(1)
    return project.GetRenderJobStatus(job) or {}


def render_timeline(resolve, project_name, switch, timeline_name, out_dir, base, width, height,
                    preset=None, timeout=RENDER_TIMEOUT):
    project, created = open_project(resolve, project_name, switch)
    if created:
        raise BuildError("project %s does not exist" % project_name)
    timeline = current_or_named_timeline(project, timeline_name)
    if not project.SetCurrentTimeline(timeline):
        raise BuildError("cannot make %s the current timeline" % timeline.GetName())
    if preset:
        choose_preset(preset, project.GetRenderPresetList())
        if not project.LoadRenderPreset(preset):
            raise BuildError("cannot load render preset %s" % preset)
    elif not project.SetCurrentRenderFormatAndCodec("mp4", "H264"):
        raise BuildError("cannot select mp4/H264 render format")
    settings = {"SelectAllFrames": True, "TargetDir": out_dir, "CustomName": base}
    if not preset:
        settings.update({"FormatWidth": width, "FormatHeight": height})
    if not project.SetRenderSettings(settings):
        raise BuildError("SetRenderSettings failed")
    job = project.AddRenderJob()
    if not job:
        raise BuildError("AddRenderJob failed")
    if not project.StartRendering([job]):
        raise BuildError("StartRendering failed")
    info = wait_for_render(project, job, timeout)
    files = []
    if os.path.isdir(out_dir):
        files = sorted(os.path.join(out_dir, f) for f in os.listdir(out_dir) if f.startswith(base))
    return {"job_id": job, "status": info.get("JobStatus") or "unknown",
            "percent": info.get("CompletionPercentage"), "timeline": timeline.GetName(), "files": files}


def cmd_render(args):
    plan = read_json(args.plan)
    resolve = require_resolve()
    base = args.name or "%s_render" % plan["timeline"]["name"]
    out_dir = os.path.abspath(args.out_dir)
    os.makedirs(out_dir, exist_ok=True)
    try:
        result = render_timeline(resolve, args.project or plan["project"], args.switch_project,
                                 args.timeline, out_dir, base, plan["timeline"]["width"],
                                 plan["timeline"]["height"], args.preset)
    except BuildError as error:
        failed(str(error), args.json)
    complete = (result["status"] in RENDER_COMPLETE_STATES or result["percent"] == 100) and bool(result["files"])
    emit(result, args.json, "%s: %s -> %s" % (result["timeline"], result["status"],
                                              ", ".join(result["files"]) or "no file"))
    return 0 if complete else 1


def build_parser():
    parser = argparse.ArgumentParser(description="DaVinci Resolve adapter for the edit plan.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    def guarded(p):
        p.add_argument("--project")
        p.add_argument("--switch-project", action="store_true")
        p.add_argument("--json", action="store_true")

    p = sub.add_parser("check")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_check)

    p = sub.add_parser("build")
    p.add_argument("plan")
    guarded(p)
    p.set_defaults(func=cmd_build)

    p = sub.add_parser("readback")
    p.add_argument("--out", required=True)
    p.add_argument("--timeline")
    p.add_argument("--plan")
    guarded(p)
    p.set_defaults(func=cmd_readback)

    p = sub.add_parser("music")
    p.add_argument("plan")
    p.add_argument("--source-timeline")
    guarded(p)
    p.set_defaults(func=cmd_music)

    p = sub.add_parser("relink")
    p.add_argument("plan")
    group = p.add_mutually_exclusive_group(required=True)
    group.add_argument("--finals-dir")
    group.add_argument("--map", action="append")
    guarded(p)
    p.set_defaults(func=cmd_relink)

    p = sub.add_parser("render")
    p.add_argument("plan")
    p.add_argument("--out-dir", required=True)
    p.add_argument("--timeline")
    p.add_argument("--preset")
    p.add_argument("--name")
    guarded(p)
    p.set_defaults(func=cmd_render)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    try:
        code = main()
    except SystemExit as error:
        code = error.code if isinstance(error.code, int) else (0 if error.code is None else 1)
    except Exception as error:
        if not CONNECTED["value"]:
            raise
        try:
            failed(str(error), "--json" in sys.argv)
        except SystemExit as again:
            code = again.code
    sys.stdout.flush()
    sys.stderr.flush()
    if CONNECTED["value"]:
        os._exit(code)
    sys.exit(code)
