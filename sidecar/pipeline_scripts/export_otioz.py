"""Export an edit plan as a JianyingPro OTIOZ package (.otioz, OTIO V1.0.0 protocol).

Usage:
  export_otioz.py <plan.json> --out FILE.otioz [--project-dir DIR] [--no-subtitles] [--json]

Tracks produced:
  - Video Track 1: Main video sequence (with Clip.markers from plan["markers"])
  - Video Track 2 (optional, default on): Editable subtitle text track parsed from
    03_video/work/<clip_id>.txt (or <clip_id>.dialogue.json / <clip_id>.srt)
  - Audio Track 1 (when plan["music"] is non-empty): Conformed music cues aligned via Gap.1

Output is a standard ZIP archive (.otioz) whose root directly contains:
  content.otio
  media/<asset_files>

Also returns the official JianyingPro 12.0+ DeepLink URL (`videocut://...`) for one-click import.
Pure Python standard library (no OpenTimelineIO C++ extension needed).

Exit codes: 0 ok, 1 invalid plan or missing media, 2 usage error.
"""
import argparse
import json
import math
import os
import re
import sys
import uuid
import wave
import zipfile
from fractions import Fraction
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import emit, fail, parse_fps, read_json  # noqa: E402

DEEPLINK_PREFIX = "videocut://com.ies.videocut/uganchor/anchor_point/import_otio?featureEntry="
US_RATE = 1_000_000  # Official JianyingPro basic.otioz microsecond timebase


def probe_media_duration(path):
    """Return actual physical media duration in seconds (None if unavailable)."""
    ext = os.path.splitext(path)[1].lower()
    if ext == ".wav":
        try:
            with wave.open(path, "rb") as wf:
                sr = wf.getframerate()
                if sr > 0:
                    return wf.getnframes() / float(sr)
        except Exception:
            pass
    try:
        import av  # optional in standalone runs; bundled in jy-sidecar.exe
        with av.open(path) as container:
            durs = []
            if container.duration:
                durs.append(container.duration / 1_000_000.0)
            for s in container.streams:
                if s.type in ("video", "audio") and s.duration and s.time_base:
                    durs.append(float(s.duration * s.time_base))
            if durs:
                # Use the shortest stream duration so neither video nor audio overruns
                return min(durs)
    except Exception:
        pass
    return None

VALID_MARKER_COLORS = {
    "PINK", "RED", "ORANGE", "YELLOW", "GREEN", "CYAN",
    "BLUE", "PURPLE", "MAGENTA", "BLACK", "WHITE",
}

# Match V4 prompt dialogue lines such as:
# 0.8–6.2秒｜HR：{Ms. Sophia, Mr. Richard approved your resignation...}
# 7.5-10.2秒|Sophia (VO):{No one knew...}
DIALOGUE_LINE_RE = re.compile(
    r"^\s*(\d+(?:\.\d+)?)\s*[–—\-~～至]\s*(\d+(?:\.\d+)?)\s*秒?\s*[｜|]\s*([^：:]+?)\s*[：:]\s*\{([^}]+)\}"
)

# Match standard SRT blocks as fallback
SRT_TIME_RE = re.compile(
    r"(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})"
)


def make_rational_time(seconds, rate=US_RATE, floor_mode=False):
    """Build OTIO RationalTime.1 using integer ticks (microseconds by default)."""
    raw = float(seconds) * float(rate)
    val = int(math.floor(raw)) if floor_mode else int(round(raw))
    if val < 0:
        val = 0
    return {
        "OTIO_SCHEMA": "RationalTime.1",
        "value": val,
        "rate": rate,
    }


def make_time_range(start_sec, duration_sec, rate=US_RATE, floor_duration=False):
    return {
        "OTIO_SCHEMA": "TimeRange.1",
        "start_time": make_rational_time(start_sec, rate, floor_mode=False),
        "duration": make_rational_time(duration_sec, rate, floor_mode=floor_duration),
    }


def make_gap(duration_sec, rate=US_RATE):
    return {
        "OTIO_SCHEMA": "Gap.1",
        "source_range": make_time_range(0.0, duration_sec, rate),
    }


def canvas_ratio_of(width, height):
    """Return Jianying canvas ratio string matching width/height, or 'original'."""
    if not width or not height:
        return "9:16"
    g = math.gcd(int(width), int(height))
    rw, rh = int(width) // g, int(height) // g
    candidate = f"{rw}:{rh}"
    supported = {
        "16:9", "9:16", "1:1", "4:3", "3:4",
        "4:5", "21:9", "3:2", "2:3",
    }
    if candidate in supported:
        return candidate
    aspect = float(width) / float(height)
    known = [
        ("9:16", 9.0 / 16.0),
        ("16:9", 16.0 / 9.0),
        ("1:1", 1.0),
        ("4:3", 4.0 / 3.0),
        ("3:4", 3.0 / 4.0),
        ("21:9", 21.0 / 9.0),
    ]
    for label, ratio in known:
        if abs(aspect - ratio) < 0.02:
            return label
    return "original"


def safe_media_filename(src_path, used_names, prefix="asset"):
    """Generate a clean ASCII-safe unique filename inside ZIP media/ to avoid encoding issues."""
    base = os.path.basename(src_path)
    stem, ext = os.path.splitext(base)
    ext = (ext or ".bin").lower()
    # Keep ASCII alphanumerics, underscore, hyphen, dot
    clean_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-")
    if not clean_stem:
        clean_stem = prefix
    candidate = f"{clean_stem}{ext}"
    idx = 2
    while candidate.lower() in used_names:
        candidate = f"{clean_stem}_{idx}{ext}"
        idx += 1
    used_names.add(candidate.lower())
    return candidate


# English honorifics / abbreviations whose trailing period is NOT a sentence break
ABBREV_RE = re.compile(r"\b(Mr|Mrs|Ms|Miss|Dr|Prof|Sr|Jr|St|vs|etc)\.\s+", re.IGNORECASE)


def split_long_subtitle(start_sec, end_sec, text, max_chars=82, max_dur=5.2):
    """Split a long multi-sentence subtitle into balanced short captions by sentence weight."""
    cleaned = re.sub(r"\s+", " ", text.strip())
    if not cleaned:
        return []
    dur = end_sec - start_sec
    if len(cleaned) <= max_chars and dur <= max_dur:
        return [(start_sec, end_sec, cleaned)]

    # Temporarily protect honorific periods (Mr., Ms., Dr., ...) from sentence splitting
    protected = ABBREV_RE.sub(lambda m: m.group(1) + "\u0000 ", cleaned)
    # Split after sentence-ending punctuation (. ? ! 。 ？ ！) followed by space
    raw_parts = re.split(r"(?<=[.!?。？！])\s+", protected)
    parts = [p.replace("\u0000", ".").strip() for p in raw_parts if p.strip()]

    # If still a single huge sentence, try splitting on commas / semicolons
    if len(parts) <= 1 and len(cleaned) > max_chars:
        comma_parts = re.split(r"(?<=[,;，；])\s+", cleaned)
        parts = [p.strip() for p in comma_parts if p.strip()]

    if len(parts) <= 1:
        return [(start_sec, end_sec, cleaned)]

    # Merge very short adjacent fragments so we don't produce 0.3s flashes
    merged = []
    for part in parts:
        if merged and len(merged[-1]) + 1 + len(part) <= max_chars * 0.85:
            merged[-1] = f"{merged[-1]} {part}"
        else:
            merged.append(part)

    if len(merged) <= 1:
        return [(start_sec, end_sec, merged[0])]

    weights = [max(len(p), 4) for p in merged]
    total_w = float(sum(weights))
    result = []
    cur = start_sec
    for idx, (chunk, w) in enumerate(zip(merged, weights)):
        if idx == len(merged) - 1:
            nxt = end_sec
        else:
            nxt = cur + dur * (w / total_w)
        if nxt - cur >= 0.25:
            result.append((cur, nxt, chunk))
        cur = nxt
    return result or [(start_sec, end_sec, cleaned)]


def wrap_subtitle_lines(text, max_line_chars=38):
    """Wrap subtitle text cleanly for 9:16 vertical video (balanced 2 lines preferred)."""
    cleaned = re.sub(r"\s+", " ", text.strip())
    if len(cleaned) <= max_line_chars:
        return cleaned

    # Check if mostly ASCII (English) vs CJK
    ascii_ratio = sum(1 for ch in cleaned if ord(ch) < 128) / max(len(cleaned), 1)
    if ascii_ratio >= 0.7:
        words = cleaned.split(" ")
        # If it fits into 2 balanced lines, pick the split point closest to the middle
        if len(cleaned) <= max_line_chars * 2 + 4 and len(words) >= 2:
            best_split = 1
            best_diff = 10**9
            for i in range(1, len(words)):
                l1 = " ".join(words[:i])
                l2 = " ".join(words[i:])
                if max(len(l1), len(l2)) <= max_line_chars + 4:
                    diff = abs(len(l1) - len(l2))
                    if diff < best_diff:
                        best_diff = diff
                        best_split = i
            l1 = " ".join(words[:best_split])
            l2 = " ".join(words[best_split:])
            if max(len(l1), len(l2)) <= max_line_chars + 4:
                return f"{l1}\n{l2}"

        lines = []
        current = []
        cur_len = 0
        for word in words:
            add_len = len(word) + (1 if current else 0)
            if current and cur_len + add_len > max_line_chars:
                lines.append(" ".join(current))
                current = [word]
                cur_len = len(word)
            else:
                current.append(word)
                cur_len += add_len
        if current:
            lines.append(" ".join(current))
        return "\n".join(lines)

    # CJK line wrapping (~16 chars per line on 9:16)
    cjk_limit = 16
    if len(cleaned) <= cjk_limit:
        return cleaned
    lines = []
    for i in range(0, len(cleaned), cjk_limit):
        lines.append(cleaned[i:i + cjk_limit])
    return "\n".join(lines)


def parse_srt_file(path):
    """Parse an SRT file into [(start_sec, end_sec, text), ...]."""
    raw = Path(path).read_text(encoding="utf-8", errors="ignore")
    entries = []
    for block in re.split(r"\r?\n\r?\n+", raw.strip()):
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if len(lines) < 2:
            continue
        m = None
        text_idx = 0
        for i, ln in enumerate(lines):
            m = SRT_TIME_RE.search(ln)
            if m:
                text_idx = i + 1
                break
        if not m or text_idx >= len(lines):
            continue
        h1, m1, s1, ms1, h2, m2, s2, ms2 = (int(x) for x in m.groups())
        t0 = h1 * 3600 + m1 * 60 + s1 + ms1 / 1000.0
        t1 = h2 * 3600 + m2 * 60 + s2 + ms2 / 1000.0
        body = " ".join(lines[text_idx:]).strip()
        if t1 > t0 and body:
            entries.append((t0, t1, body))
    return entries


def parse_segment_dialogues(project_dir, clip_id):
    """Extract [(local_start, local_end, text), ...] for a clip from 03_video/work/."""
    if not project_dir:
        return []
    work_dir = Path(project_dir) / "03_video" / "work"
    if not work_dir.is_dir():
        return []

    # 1. Preferred: V4 prompt text file (<clip_id>.txt) with exact timed dialogue lines
    txt_path = work_dir / f"{clip_id}.txt"
    if txt_path.is_file():
        entries = []
        for line in txt_path.read_text(encoding="utf-8", errors="ignore").splitlines():
            m = DIALOGUE_LINE_RE.match(line)
            if not m:
                continue
            t0 = float(m.group(1))
            t1 = float(m.group(2))
            text = m.group(4).strip()
            if t1 > t0 and text:
                entries.append((t0, t1, text))
        if entries:
            return entries

    # 2. Fallback: <clip_id>.srt
    srt_path = work_dir / f"{clip_id}.srt"
    if srt_path.is_file():
        entries = parse_srt_file(srt_path)
        if entries:
            return entries

    # 3. Fallback: <clip_id>.dialogue.json (list of {start, end, text} if timed)
    dlg_path = work_dir / f"{clip_id}.dialogue.json"
    if dlg_path.is_file():
        try:
            data = json.loads(dlg_path.read_text(encoding="utf-8"))
            items = data if isinstance(data, list) else data.get("lines", [])
            entries = []
            for item in items:
                if isinstance(item, dict) and "start" in item and "end" in item and item.get("text"):
                    t0, t1 = float(item["start"]), float(item["end"])
                    if t1 > t0:
                        entries.append((t0, t1, str(item["text"]).strip()))
            if entries:
                return entries
        except Exception:
            pass

    return []


def collect_timeline_subtitles(plan, project_dir):
    """Map per-segment timed dialogues onto absolute timeline seconds (supports VAD calibration & speed)."""
    subs = []
    cache = {}
    calibrated_map = plan.get("calibrated_dialogues") or {}
    for item in plan.get("video", []):
        source_id = item.get("source_id") or item.get("id", "")
        if source_id not in cache:
            if isinstance(calibrated_map.get(source_id), list) and calibrated_map[source_id]:
                cache[source_id] = [
                    (float(d["start"]), float(d["end"]), str(d["text"]))
                    for d in calibrated_map[source_id]
                    if d.get("text") and float(d["end"]) > float(d["start"])
                ]
            else:
                cache[source_id] = parse_segment_dialogues(project_dir, source_id)
        raw_lines = cache[source_id]
        if not raw_lines:
            continue
        src_in = float(item.get("src_in", 0.0))
        src_out = float(item.get("src_out", item.get("duration", 0.0)))
        record = float(item.get("record", 0.0))
        speed = max(0.5, float(item.get("speed") or 1.0))
        for local_start, local_end, text in raw_lines:
            c0 = max(local_start, src_in)
            c1 = min(local_end, src_out)
            if c1 - c0 < 0.2:
                continue
            pieces = split_long_subtitle(local_start, local_end, text)
            for p0, p1, piece in pieces:
                ov0 = max(p0, src_in)
                ov1 = min(p1, src_out)
                if ov1 - ov0 < 0.2:
                    continue
                abs_start = record + (ov0 - src_in) / speed
                abs_end = record + (ov1 - src_in) / speed
                subs.append((abs_start, abs_end, piece))

    # Deduplicate identical adjacent caption chunks split across a seamless cut
    subs.sort(key=lambda x: (x[0], x[1]))
    merged_same = []
    for s0, s1, text in subs:
        if merged_same and merged_same[-1][2] == text and s0 - merged_same[-1][1] <= 0.12:
            merged_same[-1] = (merged_same[-1][0], max(merged_same[-1][1], s1), text)
        else:
            merged_same.append((s0, s1, text))

    # Clamp any minor overlaps so sequential Track.1 durations stay exact
    normalized = []
    for s0, s1, text in merged_same:
        if normalized:
            prev_start, prev_end, prev_text = normalized[-1]
            if s0 < prev_end:
                if s0 - prev_start >= 0.3:
                    normalized[-1] = (prev_start, s0, prev_text)
                else:
                    s0 = prev_end
        if s1 - s0 >= 0.2:
            normalized.append((s0, s1, text))
    return normalized


def build_deeplink(otioz_path):
    """Generate the official JianyingPro 12.0+ DeepLink for local .otioz import."""
    abs_path = str(Path(otioz_path).resolve())
    entry = {
        "sence": "main",  # Official spelling required by JianyingPro protocol
        "feature": "import_otio",
        "feature_context": {
            "otioz_url": abs_path,
        },
    }
    encoded = quote(json.dumps(entry, ensure_ascii=False, separators=(",", ":")), safe="")
    return DEEPLINK_PREFIX + encoded


def build_otio_document(plan, project_dir=None, include_subtitles=True):
    """Build OTIO Timeline.1 dict and media file mapping {zip_rel_path: abs_src_path}."""
    tl = plan["timeline"]
    # Align with official JianyingPro basic.otioz: use 1,000,000 us timebase across all tracks
    rate = US_RATE
    sub_rate = US_RATE

    width = int(tl.get("width") or 1080)
    height = int(tl.get("height") or 1920)
    ratio = canvas_ratio_of(width, height)

    media_files = {}  # zip_rel_path -> abs_src_path
    src_to_rel = {}   # abs_src_path -> (zip_rel_path, material_id)
    used_names = set()

    def register_media(src_path, prefix):
        abs_p = os.path.abspath(src_path)
        if not os.path.isfile(abs_p):
            fail(f"media file not found: {abs_p}", 1)
        if abs_p in src_to_rel:
            return src_to_rel[abs_p]
        fname = safe_media_filename(abs_p, used_names, prefix=prefix)
        rel = f"media/{fname}"
        mid = str(uuid.uuid4())
        media_files[rel] = abs_p
        src_to_rel[abs_p] = (rel, mid)
        return rel, mid

    # ------------------------------------------------------------------
    # 1. Main Video Track (Track 1)
    # ------------------------------------------------------------------
    video_items = sorted(plan.get("video", []), key=lambda x: float(x.get("record", 0.0)))
    raw_markers = plan.get("markers", [])
    video_children = []
    v_cursor = 0.0

    for idx, item in enumerate(video_items, 1):
        rec = float(item.get("record", v_cursor))
        src_in = float(item.get("src_in", 0.0))
        src_out = float(item.get("src_out", item.get("duration", 0.0)))
        clip_dur = max(0.0, src_out - src_in)
        if clip_dur <= 0:
            continue

        # Strictly clamp against actual physical stream duration (leave 5ms safety margin)
        actual_dur = probe_media_duration(item["file"])
        if actual_dur is not None:
            max_dur = max(0.0, actual_dur - src_in - 0.005)
            if clip_dur > max_dur and max_dur > 0:
                clip_dur = max_dur

        if rec - v_cursor > 0.02:
            video_children.append(make_gap(rec - v_cursor, rate))
            v_cursor = rec

        rel, mid = register_media(item["file"], prefix=f"video_{idx:02d}")
        target_url = quote(rel, safe="/")
        clip_name = item.get("id", f"SEG{idx:02d}")

        clip_obj = {
            "OTIO_SCHEMA": "Clip.1",
            "name": clip_name,
            "source_range": make_time_range(src_in, clip_dur, rate, floor_duration=True),
            "media_reference": {
                "OTIO_SCHEMA": "ExternalReference.1",
                "name": clip_name,
                "target_url": target_url,
                "metadata": {
                    "jianying": {
                        "material_id": mid,
                    }
                },
            },
        }

        # Attach optional AI fine-cut speed, mute (for J/L-Cut), transform & linear keyframes (OTIO V1.0.0)
        speed = float(item.get("speed") or 1.0)
        speed = max(0.1, min(100.0, speed))
        src_dur_us = clip_obj["source_range"]["duration"]["value"]
        # Post-speed effective playback duration in microseconds (keyframes MUST be < play_dur_us)
        play_dur_s = (src_dur_us / float(rate)) / speed
        play_dur_us = int(math.floor(play_dur_s * 1_000_000))

        jy_video_meta = {}
        if abs(speed - 1.0) >= 0.01:
            jy_video_meta["speed"] = round(speed, 4)
        if item.get("mute_original_audio"):
            jy_video_meta["volume"] = 0
        if isinstance(item.get("clip_transform"), dict) and item["clip_transform"]:
            jy_video_meta["clip"] = item["clip_transform"]
        raw_kf = item.get("keyframes")
        if isinstance(raw_kf, dict) and play_dur_us > 100_000:
            clean_kf = {}
            for group_name in ("scale", "transform"):
                grp = raw_kf.get(group_name)
                if not isinstance(grp, dict):
                    continue
                clean_grp = {}
                for axis in ("x", "y"):
                    pts = grp.get(axis)
                    if not isinstance(pts, list) or not pts:
                        continue
                    valid_pts = []
                    last_t = -1
                    for pt in pts:
                        if not isinstance(pt, dict):
                            continue
                        tus = int(pt.get("time_us", 0))
                        val = float(pt.get("value", 1.0 if group_name == "scale" else 0.0))
                        if tus < 0:
                            tus = 0
                        if tus >= play_dur_us:
                            tus = max(0, play_dur_us - 15_000)
                        if tus <= last_t:
                            continue
                        if group_name == "scale" and val <= 0:
                            continue
                        valid_pts.append({"time_us": tus, "value": val})
                        last_t = tus
                    if len(valid_pts) >= 2:
                        clean_grp[axis] = valid_pts
                if clean_grp:
                    clean_kf[group_name] = clean_grp
            if clean_kf:
                jy_video_meta["keyframes"] = clean_kf
        if jy_video_meta:
            clip_obj["metadata"] = {"jianying": jy_video_meta}

        # Attach timeline markers that fall within this video clip [rec, rec + play_dur_s)
        clip_markers = []
        seen_us = set()
        for mk in raw_markers:
            mt = float(mk.get("t", -1.0))
            if rec - 1e-4 <= mt < rec + play_dur_s - 1e-4:
                local_t = max(0.0, src_in + (mt - rec) * speed)
                us = int(round(local_t * 1_000_000))
                if us in seen_us:
                    continue
                seen_us.add(us)
                color = str(mk.get("color", "BLUE")).upper()
                if color not in VALID_MARKER_COLORS:
                    color = "BLUE"
                marker_entry = {
                    "OTIO_SCHEMA": "Marker.2",
                    "name": str(mk.get("name", "")),
                    "color": color,
                    "marked_range": make_time_range(local_t, 0.0, rate),
                }
                note = str(mk.get("note", "") or "")
                if note:
                    marker_entry["comment"] = note
                clip_markers.append(marker_entry)
        if clip_markers:
            clip_obj["markers"] = clip_markers

        video_children.append(clip_obj)
        v_cursor += play_dur_s

    tracks = [
        {
            "OTIO_SCHEMA": "Track.1",
            "name": "主视频轨",
            "kind": "Video",
            "children": video_children,
        }
    ]

    # ------------------------------------------------------------------
    # 2. Editable Subtitle Text Track (Track 2, Video Track above main video)
    # ------------------------------------------------------------------
    subtitle_count = 0
    if include_subtitles:
        subtitles = collect_timeline_subtitles(plan, project_dir)
        if subtitles:
            sub_children = []
            s_cursor = 0.0
            for idx, (s0, s1, raw_text) in enumerate(subtitles, 1):
                if s0 - s_cursor > 0.002:
                    sub_children.append(make_gap(s0 - s_cursor, sub_rate))
                    s_cursor = s0
                dur = max(0.2, s1 - s_cursor)
                wrapped = wrap_subtitle_lines(raw_text)
                sub_clip = {
                    "OTIO_SCHEMA": "Clip.1",
                    "name": f"SUB_{idx:03d}",
                    "source_range": make_time_range(0.0, dur, sub_rate),
                    "media_reference": {
                        "OTIO_SCHEMA": "MissingReference.1",
                        "name": f"文字：SUB_{idx:03d}",
                        "metadata": {
                            "jianying": {
                                "material_id": str(uuid.uuid4()),
                                "text": wrapped,
                                "font_size": 6.5,
                                "text_color": "#FFFFFF",
                                "alignment": "center",
                                "typesetting": 0,
                                "line_spacing": 0.08,
                                "opacity": 1.0,
                                "border": {
                                    "enabled": True,
                                    "color": "#000000",
                                    "opacity": 0.85,
                                },
                            }
                        },
                    },
                    "metadata": {
                        "jianying": {
                            "clip": {
                                "transform": {
                                    "x": 0.0,
                                    "y": -0.74,
                                }
                            }
                        }
                    },
                }
                sub_children.append(sub_clip)
                s_cursor += dur
                subtitle_count += 1

            tracks.append(
                {
                    "OTIO_SCHEMA": "Track.1",
                    "name": "字幕轨",
                    "kind": "Video",
                    "children": sub_children,
                }
            )

    # Helper: allocate non-overlapping Audio lanes cleanly so J/L-Cut & SFX never collide
    def pack_audio_lanes(events, lane_prefix, media_prefix):
        lanes = []  # list of (cursor_sec, children_list)
        clip_total = 0
        for idx, ev in enumerate(sorted(events, key=lambda x: float(x.get("record", 0.0))), 1):
            ap = ev.get("file")
            if not ap or not os.path.isfile(ap):
                continue
            rec = max(0.0, float(ev.get("record", 0.0)))
            src_in = max(0.0, float(ev.get("src_in", 0.0)))
            speed = max(0.1, min(100.0, float(ev.get("speed") or 1.0)))
            if "src_out" in ev:
                src_dur = max(0.0, float(ev["src_out"]) - src_in)
            else:
                src_dur = max(0.0, float(ev.get("length", 0.0)))
            if src_dur < 0.05:
                continue
            actual = probe_media_duration(ap)
            if actual is not None:
                max_d = max(0.0, actual - src_in - 0.005)
                if src_dur > max_d and max_d > 0:
                    src_dur = max_d
            if src_dur < 0.05:
                continue
            play_dur = src_dur / speed

            # Pick first lane whose cursor <= rec + 1ms
            chosen = None
            for lane in lanes:
                if lane[0] <= rec + 0.002:
                    chosen = lane
                    break
            if chosen is None:
                chosen = [0.0, []]
                lanes.append(chosen)

            if rec - chosen[0] > 0.002:
                chosen[1].append(make_gap(rec - chosen[0], sub_rate))
                chosen[0] = rec

            rel, mid = register_media(ap, prefix=f"{media_prefix}_{idx:02d}")
            jy_meta = {"volume": round(float(ev.get("volume", 1.0)), 3)}
            if abs(speed - 1.0) >= 0.01:
                jy_meta["speed"] = round(speed, 4)
            play_us = int(math.floor(play_dur * 1_000_000))
            fi = int(ev.get("fade_in_us") or 0)
            fo = int(ev.get("fade_out_us") or 0)
            if fi > 0:
                jy_meta["fade_in_us"] = min(fi, max(0, play_us // 3))
            if fo > 0:
                jy_meta["fade_out_us"] = min(fo, max(0, play_us // 3))

            cname = str(ev.get("id") or f"{media_prefix}_{idx:02d}")
            chosen[1].append({
                "OTIO_SCHEMA": "Clip.1",
                "name": cname,
                "source_range": make_time_range(src_in, src_dur, sub_rate, floor_duration=True),
                "media_reference": {
                    "OTIO_SCHEMA": "ExternalReference.1",
                    "name": cname,
                    "target_url": quote(rel, safe="/"),
                    "metadata": {"jianying": {"material_id": mid}},
                },
                "metadata": {"jianying": jy_meta},
            })
            chosen[0] += play_dur
            clip_total += 1

        built = []
        for l_idx, (_, ch_list) in enumerate(lanes, 1):
            if ch_list:
                suffix = "" if len(lanes) == 1 else f" {chr(64 + l_idx)}"
                built.append({
                    "OTIO_SCHEMA": "Track.1",
                    "name": f"{lane_prefix}{suffix}",
                    "kind": "Audio",
                    "children": ch_list,
                })
        return built, clip_total

    # ------------------------------------------------------------------
    # 3. Detached Voice Stem Track(s) for J-Cut / L-Cut (Track 3)
    # ------------------------------------------------------------------
    voice_stems = plan.get("voice_stems") or []
    voice_tracks, voice_stem_count = pack_audio_lanes(voice_stems, "人声对白轨(J/L-Cut)", "voice")
    tracks.extend(voice_tracks)

    # ------------------------------------------------------------------
    # 4. AI SFX Audio Track(s) (Track 4)
    # ------------------------------------------------------------------
    sfx_events = plan.get("sfx") or []
    sfx_tracks, sfx_count = pack_audio_lanes(sfx_events, "AI音效轨(SFX)", "sfx")
    tracks.extend(sfx_tracks)

    # ------------------------------------------------------------------
    # 5. Music Audio Track with optional Silence Drops (Track 5)
    # ------------------------------------------------------------------
    music_cues = [m for m in plan.get("music", []) if m.get("file") or m.get("source")]
    music_cues.sort(key=lambda x: float(x.get("record", 0.0)))
    music_drops = sorted(plan.get("music_drops") or [], key=lambda x: float(x.get("start", 0.0)))
    audio_children = []
    a_cursor = 0.0

    for idx, cue in enumerate(music_cues, 1):
        using_conformed = bool(cue.get("file") and os.path.isfile(cue["file"]))
        audio_path = cue["file"] if using_conformed else cue.get("source")
        if not audio_path or not os.path.isfile(audio_path):
            continue

        rec = float(cue.get("record", a_cursor))
        length = float(cue.get("length", 0.0))
        if length <= 0:
            continue

        rel, mid = register_media(audio_path, prefix=f"music_{idx:02d}")
        target_url = quote(rel, safe="/")
        base_src_in = 0.0 if using_conformed else float(cue.get("src_in") or 0.0)
        actual_audio_dur = probe_media_duration(audio_path)
        if actual_audio_dur is not None:
            max_dur = max(0.0, actual_audio_dur - base_src_in - 0.005)
            if length > max_dur and max_dur > 0:
                length = max_dur

        cue_end = rec + length
        # Split cue around any music_drops [ds, de] falling inside (rec, cue_end)
        slices = []
        seg_start = rec
        for dr in music_drops:
            ds = float(dr.get("start", 0.0))
            de = float(dr.get("end", 0.0))
            if de <= seg_start or ds >= cue_end:
                continue
            if ds > seg_start + 0.15:
                slices.append((seg_start, min(ds, cue_end), False, True))
            seg_start = max(seg_start, min(de, cue_end))
        if cue_end > seg_start + 0.15:
            slices.append((seg_start, cue_end, len(slices) > 0, False))

        cue_name = str(cue.get("cue") or f"M{idx:02d}")
        for s_idx, (t0, t1, fade_in_drop, fade_out_drop) in enumerate(slices, 1):
            slice_len = t1 - t0
            slice_src_in = base_src_in + (t0 - rec)
            if actual_audio_dur is not None:
                max_slice = max(0.0, actual_audio_dur - slice_src_in - 0.005)
                if slice_len > max_slice and max_slice > 0:
                    slice_len = max_slice
            if slice_len < 0.1:
                continue

            if t0 - a_cursor > 0.002:
                audio_children.append(make_gap(t0 - a_cursor, sub_rate))
                a_cursor = t0

            jy_audio_meta = {"volume": 1.0}
            slice_us = int(math.floor(slice_len * 1_000_000))
            if fade_in_drop:
                jy_audio_meta["fade_in_us"] = min(100_000, slice_us // 3)
            elif not using_conformed and s_idx == 1 and float(cue.get("fade_in") or 0) > 0:
                jy_audio_meta["fade_in_us"] = int(round(float(cue["fade_in"]) * 1_000_000))
            if fade_out_drop:
                jy_audio_meta["fade_out_us"] = min(180_000, slice_us // 3)
            elif not using_conformed and s_idx == len(slices) and float(cue.get("fade_out") or 0) > 0:
                jy_audio_meta["fade_out_us"] = int(round(float(cue["fade_out"]) * 1_000_000))

            part_name = cue_name if len(slices) == 1 else f"{cue_name}_P{s_idx}"
            audio_children.append({
                "OTIO_SCHEMA": "Clip.1",
                "name": part_name,
                "source_range": make_time_range(slice_src_in, slice_len, sub_rate, floor_duration=True),
                "media_reference": {
                    "OTIO_SCHEMA": "ExternalReference.1",
                    "name": part_name,
                    "target_url": target_url,
                    "metadata": {"jianying": {"material_id": mid}},
                },
                "metadata": {"jianying": jy_audio_meta},
            })
            a_cursor += slice_len

    if audio_children:
        tracks.append(
            {
                "OTIO_SCHEMA": "Track.1",
                "name": "配乐轨",
                "kind": "Audio",
                "children": audio_children,
            }
        )

    document = {
        "OTIO_SCHEMA": "Timeline.1",
        "name": str(tl.get("name") or plan.get("project") or "精鹰短剧工程"),
        "metadata": {
            "jianying": {
                "version": "11.7.0",
                "canvas": {
                    "ratio": ratio,
                    "width": width,
                    "height": height,
                },
            }
        },
        "tracks": {
            "OTIO_SCHEMA": "Stack.1",
            "name": "tracks",
            "children": tracks,
        },
    }

    counts = {
        "video_clips": len([c for c in video_children if c.get("OTIO_SCHEMA") == "Clip.1"]),
        "subtitle_clips": subtitle_count,
        "voice_stems": voice_stem_count,
        "sfx_clips": sfx_count,
        "music_cues": len([c for c in audio_children if c.get("OTIO_SCHEMA") == "Clip.1"]),
        "tracks": len(tracks),
        "media_files": len(media_files),
    }
    return document, media_files, counts


def write_otioz_package(out_path, document, media_files):
    """Write validated content.otio + media/* directly to ZIP root (.otioz)."""
    # Strict JSON serialization (reject NaN/Infinity)
    content_json = json.dumps(document, ensure_ascii=False, indent=2, allow_nan=False)
    out_abs = os.path.abspath(out_path)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)
    tmp_path = out_abs + ".tmp"
    with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("content.otio", content_json.encode("utf-8"))
        zf.writestr("version.txt", b"1.0.0")
        for rel_path, abs_src in media_files.items():
            # Safety checks matching JianyingPro pack.py rules
            if rel_path.startswith("/") or ":" in rel_path or ".." in rel_path.split("/"):
                fail(f"invalid archive path: {rel_path}", 1)
            zf.write(abs_src, arcname=rel_path)
    os.replace(tmp_path, out_abs)
    return out_abs


def infer_project_dir(plan_path, explicit_dir=None):
    if explicit_dir:
        return os.path.abspath(explicit_dir)
    # Typical layout: <project_dir>/04_edit/edit_plan.json
    parent = Path(plan_path).resolve().parent
    if parent.name == "04_edit":
        return str(parent.parent)
    return str(parent)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Export an edit plan as a JianyingPro .otioz package.")
    parser.add_argument("plan", help="Path to edit_plan.json")
    parser.add_argument("--out", required=True, help="Output .otioz file path")
    parser.add_argument("--project-dir", default=None, help="Project root dir (auto-inferred from plan path)")
    parser.add_argument("--no-subtitles", action="store_true", help="Do not generate editable subtitle track")
    parser.add_argument("--json", action="store_true", help="Emit JSON output")
    args = parser.parse_args(argv)

    plan = read_json(args.plan)
    for key in ("timeline", "video"):
        if key not in plan:
            fail(f"plan missing {key}", 1)

    project_dir = infer_project_dir(args.plan, args.project_dir)
    document, media_files, counts = build_otio_document(
        plan,
        project_dir=project_dir,
        include_subtitles=not args.no_subtitles,
    )
    out_abs = write_otioz_package(args.out, document, media_files)
    deeplink = build_deeplink(out_abs)

    result = dict(counts, out=out_abs, deeplink=deeplink)
    emit(
        result,
        args.json,
        "wrote %s (%d video, %d subtitles, %d music, %d media files)"
        % (out_abs, counts["video_clips"], counts["subtitle_clips"], counts["music_cues"], counts["media_files"]),
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
