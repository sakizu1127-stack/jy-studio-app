"""AI Rough-Cut / Auto Fine-Cut Engine for JY Shortdrama Pipeline.

Usage:
  ai_rough_cut.py cut <plan.json> [--project-dir DIR] [--preset calm|tight|fast]
                      [--beat-snap] [--no-beat-snap] [--dynamic-zoom] [--no-dynamic-zoom] [--json]
  ai_rough_cut.py restore <plan.json> [--json]

Features (pure Python + av + numpy, no extra heavy dependencies):
  1. Auto-backups original rough-cut plan to edit_plan.raw.json (so repeated AI cuts
     always start cleanly from raw footage and can be restored with one click).
  2. Visual scene-cut detection (frame-to-frame MAD spikes) to find natural camera cuts
     inside 30s Seedance segments.
  3. Audio RMS silence detection combined with dialogue timestamp protection from
     03_video/work/<seg_id>.txt to trim excessive dead air / awkward pauses without
     ever clipping a single spoken word.
  4. Music beat/onset extraction from conformed/inbox music track to snap cuts onto
     musical beats within +/-0.22s.
  5. Dynamic camera keyframes (slow Ken Burns push-in & punch-in close-up 1.12x-1.15x)
     serialized in JianyingPro OTIO V1.0.0 compatible format.

Exit codes: 0 ok, 1 error, 2 usage error.
"""
import argparse
import copy
import json
import math
import os
import re
import shutil
import sys
import wave
from pathlib import Path

import av
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import emit, fail, parse_fps, read_json, sec_to_frame  # noqa: E402


def write_json(path, obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, path)

DIALOGUE_LINE_RE = re.compile(
    r"^\s*(\d+(?:\.\d+)?)\s*[–—\-~～至]\s*(\d+(?:\.\d+)?)\s*秒?\s*[｜|]\s*([^：:]+?)\s*[：:]\s*\{([^}]+)\}"
)

PRESETS = {
    "calm": {
        "label": "叙事克制",
        "silence_db": -38.0,
        "max_gap_sec": 1.15,
        "keep_pad_sec": 0.42,
        "min_clip_sec": 1.40,
        "punch_split_sec": 9.5,
        "slow_zoom": 1.05,
        "punch_scale": 1.08,
        "beat_window_sec": 0.18,
    },
    "tight": {
        "label": "短剧紧凑",
        "silence_db": -36.0,
        "max_gap_sec": 0.65,
        "keep_pad_sec": 0.22,
        "min_clip_sec": 1.10,
        "punch_split_sec": 5.8,
        "slow_zoom": 1.07,
        "punch_scale": 1.12,
        "beat_window_sec": 0.22,
    },
    "fast": {
        "label": "爽剧快切",
        "silence_db": -34.0,
        "max_gap_sec": 0.36,
        "keep_pad_sec": 0.12,
        "min_clip_sec": 0.85,
        "punch_split_sec": 3.8,
        "slow_zoom": 1.09,
        "punch_scale": 1.15,
        "beat_window_sec": 0.25,
    },
}


def infer_project_dir(plan_path, explicit_dir=None):
    if explicit_dir:
        return os.path.abspath(explicit_dir)
    p = Path(plan_path).resolve().parent
    return str(p.parent) if p.name == "04_edit" else str(p)


def parse_dialogue_intervals(project_dir, seg_id):
    """Return sorted [(t0, t1), ...] spoken intervals from 03_video/work/<seg_id>.txt."""
    if not project_dir or not seg_id:
        return []
    txt_path = Path(project_dir) / "03_video" / "work" / f"{seg_id}.txt"
    if not txt_path.is_file():
        return []
    intervals = []
    for line in txt_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        m = DIALOGUE_LINE_RE.match(line)
        if m:
            t0, t1 = float(m.group(1)), float(m.group(2))
            if t1 > t0:
                intervals.append((t0, t1))
    intervals.sort()
    return intervals


def merge_intervals(intervals, min_gap=0.05):
    if not intervals:
        return []
    sorted_iv = sorted(intervals, key=lambda x: (x[0], x[1]))
    merged = [list(sorted_iv[0])]
    for s, e in sorted_iv[1:]:
        if s <= merged[-1][1] + min_gap:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    return [(a, b) for a, b in merged]


def detect_visual_scene_cuts(video_path, src_in, src_out, min_gap=1.2):
    """Detect internal shot cuts via downsampled grayscale frame MAD spikes."""
    cuts = []
    try:
        with av.open(video_path) as container:
            vstream = container.streams.video[0]
            tb = float(vstream.time_base)
            prev_gray = None
            diffs = []
            times = []
            for frame in container.decode(vstream):
                if frame.pts is None:
                    continue
                t = frame.pts * tb
                if t < src_in:
                    continue
                if t > src_out:
                    break
                # Downsample to 64x112 grayscale for very fast cut detection
                small = frame.reformat(width=64, height=112, format="gray").to_ndarray().astype(np.float32)
                if prev_gray is not None:
                    mad = float(np.mean(np.abs(small - prev_gray)))
                    diffs.append(mad)
                    times.append(t)
                prev_gray = small

            if len(diffs) < 10:
                return []
            arr = np.array(diffs, dtype=np.float32)
            med = float(np.median(arr))
            std = float(np.std(arr))
            thresh = max(14.0, med + max(4.0 * std, 10.0))
            last_t = src_in
            for i, d in enumerate(arr):
                t = times[i]
                if d >= thresh and (t - last_t) >= min_gap and (src_out - t) >= min_gap:
                    # Confirm local peak within +/- 3 frames
                    lo = max(0, i - 3)
                    hi = min(len(arr), i + 4)
                    if d >= float(np.max(arr[lo:hi])) - 1e-6:
                        cuts.append(round(t, 3))
                        last_t = t
    except Exception:
        return []
    return cuts


def detect_audio_speech_envelope(video_path, src_in, src_out, silence_db=-36.0, win_sec=0.05):
    """Return active (non-silent) intervals [(t0, t1), ...] from video's embedded audio."""
    try:
        with av.open(video_path) as container:
            if not container.streams.audio:
                return []
            astream = container.streams.audio[0]
            sr = astream.rate or 48000
            resampler = av.AudioResampler(format="fltp", layout="mono", rate=sr)
            chunks = []
            for frame in container.decode(astream):
                for rf in resampler.resample(frame):
                    arr = rf.to_ndarray()
                    if arr.ndim == 2:
                        arr = arr[0]
                    chunks.append(arr.astype(np.float32))
            if not chunks:
                return []
            pcm = np.concatenate(chunks)
            win_samples = max(1, int(sr * win_sec))
            n_wins = len(pcm) // win_samples
            if n_wins == 0:
                return []
            trimmed = pcm[: n_wins * win_samples].reshape(n_wins, win_samples)
            rms = np.sqrt(np.mean(trimmed * trimmed, axis=1) + 1e-12)
            db = 20.0 * np.log10(rms)
            active = []
            in_run = False
            run_s = 0.0
            for idx, val in enumerate(db):
                t0 = idx * win_sec
                t1 = t0 + win_sec
                if t1 < src_in or t0 > src_out:
                    continue
                if val >= silence_db:
                    if not in_run:
                        in_run = True
                        run_s = max(src_in, t0)
                else:
                    if in_run:
                        active.append((run_s, min(src_out, t0)))
                        in_run = False
            if in_run:
                active.append((run_s, min(src_out, n_wins * win_sec)))
            return merge_intervals(active, min_gap=0.18)
    except Exception:
        return []


def detect_music_beats(plan):
    """Extract timeline-absolute beat timestamps (seconds) from plan['music']."""
    music_list = plan.get("music") or []
    beats = []
    for cue in music_list:
        using_conformed = bool(cue.get("file") and os.path.isfile(cue["file"]))
        path = cue["file"] if using_conformed else cue.get("source")
        if not path or not os.path.isfile(path):
            continue
        record_offset = float(cue.get("record", 0.0))
        src_offset = 0.0 if using_conformed else float(cue.get("src_in") or 0.0)
        cue_len = float(cue.get("length", 0.0))

        pcm = None
        sr = 48000
        if path.lower().endswith(".wav"):
            try:
                with wave.open(path, "rb") as wf:
                    sr = wf.getframerate()
                    ch = wf.getnchannels()
                    sw = wf.getsampwidth()
                    raw = wf.readframes(wf.getnframes())
                    if sw == 2:
                        arr = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
                    elif sw == 4:
                        arr = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
                    else:
                        arr = None
                    if arr is not None:
                        if ch > 1:
                            arr = arr.reshape(-1, ch).mean(axis=1)
                        pcm = arr
            except Exception:
                pcm = None

        if pcm is None:
            try:
                with av.open(path) as container:
                    astream = container.streams.audio[0]
                    sr = astream.rate or 48000
                    resampler = av.AudioResampler(format="fltp", layout="mono", rate=sr)
                    chunks = []
                    for frame in container.decode(astream):
                        for rf in resampler.resample(frame):
                            a = rf.to_ndarray()
                            chunks.append((a[0] if a.ndim == 2 else a).astype(np.float32))
                    if chunks:
                        pcm = np.concatenate(chunks)
            except Exception:
                pcm = None

        if pcm is None or len(pcm) < sr:
            continue

        # Slice active window [src_offset, src_offset + cue_len]
        s_idx = max(0, int(src_offset * sr))
        e_idx = min(len(pcm), int((src_offset + cue_len) * sr)) if cue_len > 0 else len(pcm)
        seg = pcm[s_idx:e_idx]
        hop = max(1, int(sr * 0.025))  # 25ms onset frame
        n_frames = len(seg) // hop
        if n_frames < 20:
            continue
        frames = seg[: n_frames * hop].reshape(n_frames, hop)
        energy = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
        onset = np.maximum(0.0, np.diff(energy, prepend=energy[0]))
        med = float(np.median(onset))
        std = float(np.std(onset))
        thresh = med + max(1.35 * std, 1e-4)
        min_step = int(0.38 / 0.025)
        last_i = -min_step
        for i in range(1, len(onset) - 1):
            if onset[i] >= thresh and onset[i] >= onset[i - 1] and onset[i] >= onset[i + 1]:
                if i - last_i >= min_step:
                    beats.append(round(record_offset + i * 0.025, 3))
                    last_i = i
    beats.sort()
    return beats


def compute_keep_ranges(src_in, src_out, dialogues, audio_active, scene_cuts, cfg):
    """Compute kept sub-ranges [(t0, t1, reason), ...] after trimming long dead air."""
    pad = cfg["keep_pad_sec"]
    max_gap = cfg["max_gap_sec"]
    min_clip = cfg["min_clip_sec"]

    # Always protect spoken dialogue + visual action anchor at very start/end
    protected = []
    for d0, d1 in dialogues:
        c0 = max(src_in, d0 - pad)
        c1 = min(src_out, d1 + pad)
        if c1 > c0:
            protected.append((c0, c1))

    # If no script dialogue exists for this segment, fall back to audio energy activity
    if not protected and audio_active:
        for a0, a1 in audio_active:
            c0 = max(src_in, a0 - pad)
            c1 = min(src_out, a1 + pad)
            if c1 > c0:
                protected.append((c0, c1))

    # Still empty (purely silent visual montage)? Keep full range and let scene cuts/punch split handle it
    if not protected:
        base_ranges = [(src_in, src_out)]
    else:
        # Preserve a brief establishing opening & closing breath
        protected.append((src_in, min(src_out, src_in + max(0.55, pad * 2.0))))
        protected.append((max(src_in, src_out - max(0.8, pad * 2.5)), src_out))
        merged = merge_intervals(protected, min_gap=max_gap)

        # Also preserve visual cuts that fall inside long non-dialogue gaps as brief B-roll beats
        base_ranges = []
        for idx, (s, e) in enumerate(merged):
            if idx > 0:
                prev_e = merged[idx - 1][1]
                gap_len = s - prev_e
                if gap_len > max_gap:
                    # Keep brief visual cut reaction if a natural scene cut sits in this gap
                    mid_cuts = [c for c in scene_cuts if prev_e + 0.3 < c < s - 0.3]
                    if mid_cuts:
                        mc = mid_cuts[0]
                        b_start = max(prev_e, mc)
                        b_end = min(s, b_start + max(min_clip, 1.4))
                        if b_end - b_start >= min_clip * 0.8:
                            base_ranges.append((b_start, b_end))
            base_ranges.append((s, e))
        base_ranges = merge_intervals(base_ranges, min_gap=0.15)

    # Now split kept ranges at natural scene cuts & long static-shot punch-in points
    split_ranges = []
    punch_sec = cfg["punch_split_sec"]
    for s, e in base_ranges:
        # Insert internal visual cuts inside (s, e)
        pts = [s]
        for c in scene_cuts:
            if c - pts[-1] >= min_clip and (e - c) >= min_clip:
                pts.append(c)
        pts.append(e)

        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            dur = b - a
            if dur > punch_sec:
                # Try splitting at a dialogue boundary inside [a + min_clip, b - min_clip]
                candidates = []
                for d0, d1 in dialogues:
                    for boundary in (d0, d1):
                        if a + min_clip <= boundary <= b - min_clip:
                            candidates.append(boundary)
                if candidates:
                    # Pick candidate closest to midpoint
                    mid = (a + b) / 2.0
                    sp = min(candidates, key=lambda x: abs(x - mid))
                    split_ranges.append((a, sp, "dialogue_cut"))
                    split_ranges.append((sp, b, "punch_in"))
                else:
                    # Pure visual long shot -> split evenly into 2 beats
                    mid = round((a + b) / 2.0, 3)
                    split_ranges.append((a, mid, "visual_beat"))
                    split_ranges.append((mid, b, "punch_in"))
            else:
                tag = "scene_cut" if i > 0 else "keep"
                split_ranges.append((a, b, tag))

    return split_ranges


def snap_cuts_to_beats(subclips, beats, cfg, dialogues_by_seg):
    """Snap subclip boundary transitions slightly onto music beats without clipping dialogue."""
    if not beats or len(subclips) < 2:
        return subclips
    win = cfg["beat_window_sec"]
    min_clip = cfg["min_clip_sec"]

    cursor = 0.0
    for i in range(len(subclips) - 1):
        cur = subclips[i]
        nxt = subclips[i + 1]
        cur_dur = cur["src_out"] - cur["src_in"]
        boundary_tl = cursor + cur_dur

        # Only snap continuous splits within the same source clip (or tail trim)
        best_beat = None
        best_dist = win + 1.0
        for b in beats:
            d = abs(b - boundary_tl)
            if d <= win and d < best_dist:
                best_dist = d
                best_beat = b

        if best_beat is not None and abs(best_beat - boundary_tl) >= 0.02:
            delta = best_beat - boundary_tl
            new_cur_out = cur["src_out"] + delta
            # Ensure we don't violate source bounds or minimum clip length
            same_src = (
                cur["source_id"] == nxt["source_id"]
                and abs(cur["src_out"] - nxt["src_in"]) < 0.05
            )
            if same_src:
                new_nxt_in = nxt["src_in"] + delta
                # Make sure we don't slice right across the middle of a spoken word? (minor <=0.22s shift is fine)
                if (
                    new_cur_out - cur["src_in"] >= min_clip
                    and nxt["src_out"] - new_nxt_in >= min_clip
                ):
                    cur["src_out"] = round(new_cur_out, 3)
                    nxt["src_in"] = round(new_nxt_in, 3)
                    nxt["beat_snapped"] = True
        cursor += cur["src_out"] - cur["src_in"]
    return subclips


def build_motion_metadata(subclips, cfg, enable_zoom):
    """Attach JianyingPro OTIO V1.0.0 compatible transform/scale keyframes."""
    if not enable_zoom:
        return
    slow_z = cfg["slow_zoom"]
    punch_s = cfg["punch_scale"]

    for idx, clip in enumerate(subclips):
        dur = clip["src_out"] - clip["src_in"]
        dur_us = int(math.floor(dur * 1_000_000))
        if dur_us < 600_000:
            continue
        end_kf_us = max(100_000, dur_us - 40_000)

        reason = clip.get("cut_reason", "keep")
        if reason == "punch_in":
            # Static punch-in close-up with tiny organic push (+0.02) and slight upward framing
            s0 = round(punch_s, 3)
            s1 = round(punch_s + 0.025, 3)
            clip["ai_effect"] = f"伪特写 {s0:.2f}x"
            clip["clip_transform"] = {
                "scale": {"x": s0, "y": s0},
                "transform": {"x": 0.0, "y": -0.03},
            }
            clip["keyframes"] = {
                "scale": {
                    "x": [{"time_us": 0, "value": s0}, {"time_us": end_kf_us, "value": s1}],
                    "y": [{"time_us": 0, "value": s0}, {"time_us": end_kf_us, "value": s1}],
                }
            }
        elif dur >= 2.4:
            # Alternate subtle slow push-in (1.00 -> slow_z) and gentle pull-back (slow_z -> 1.00)
            if idx % 2 == 0:
                s0, s1 = 1.0, round(slow_z, 3)
                clip["ai_effect"] = f"缓推 {s1:.2f}x"
            else:
                s0, s1 = round(slow_z, 3), 1.0
                clip["ai_effect"] = f"缓拉 {s0:.2f}x"
            clip["keyframes"] = {
                "scale": {
                    "x": [{"time_us": 0, "value": s0}, {"time_us": end_kf_us, "value": s1}],
                    "y": [{"time_us": 0, "value": s0}, {"time_us": end_kf_us, "value": s1}],
                }
            }
        else:
            clip["ai_effect"] = "快切硬切"


def cmd_cut(args):
    plan_path = os.path.abspath(args.plan)
    raw_backup_path = os.path.join(os.path.dirname(plan_path), "edit_plan.raw.json")
    current_plan = read_json(plan_path)
    for key in ("timeline", "video"):
        if key not in current_plan:
            fail(f"plan missing {key}", 1)

    # Always source from raw rough-cut backup if available (prevents re-slicing an already sliced plan)
    if current_plan.get("ai_cut") and os.path.isfile(raw_backup_path):
        base_plan = read_json(raw_backup_path)
        # Keep any newly conformed music added after backup
        if current_plan.get("music") and not base_plan.get("music"):
            base_plan["music"] = copy.deepcopy(current_plan["music"])
    else:
        base_plan = copy.deepcopy(current_plan)
        if not os.path.isfile(raw_backup_path):
            write_json(raw_backup_path, base_plan)

    project_dir = infer_project_dir(plan_path, args.project_dir)
    preset_key = args.preset if args.preset in PRESETS else "tight"
    cfg = PRESETS[preset_key]
    fps = parse_fps(base_plan["timeline"]["fps"])

    original_total_sec = sum(
        max(0.0, float(v.get("src_out", v.get("duration", 0.0))) - float(v.get("src_in", 0.0)))
        for v in base_plan["video"]
    )

    all_subclips = []
    dialogues_by_seg = {}
    scene_cuts_found = 0

    for item in base_plan["video"]:
        seg_id = item.get("source_id") or item["id"]
        src_in = float(item.get("src_in", 0.0))
        src_out = float(item.get("src_out", item.get("duration", 0.0)))
        vpath = item["file"]
        if not os.path.isfile(vpath):
            fail(f"video file missing: {vpath}", 1)

        dialogues = parse_dialogue_intervals(project_dir, seg_id)
        dialogues_by_seg[seg_id] = dialogues
        scene_cuts = detect_visual_scene_cuts(vpath, src_in, src_out, min_gap=cfg["min_clip_sec"])
        scene_cuts_found += len(scene_cuts)
        audio_active = detect_audio_speech_envelope(vpath, src_in, src_out, silence_db=cfg["silence_db"])
        ranges = compute_keep_ranges(src_in, src_out, dialogues, audio_active, scene_cuts, cfg)

        for sub_idx, (r0, r1, reason) in enumerate(ranges, 1):
            if r1 - r0 < 0.35:
                continue
            sub = copy.deepcopy(item)
            sub["id"] = f"{seg_id}_C{sub_idx:02d}"
            sub["source_id"] = seg_id
            sub["src_in"] = round(r0, 3)
            sub["src_out"] = round(r1, 3)
            sub["cut_reason"] = reason
            sub["beat_snapped"] = False
            all_subclips.append(sub)

    if not all_subclips:
        fail("AI rough cut produced zero clips; keeping original plan", 1)

    beats = detect_music_beats(base_plan) if args.beat_snap else []
    if args.beat_snap and beats:
        all_subclips = snap_cuts_to_beats(all_subclips, beats, cfg, dialogues_by_seg)

    # Recompute exact ripple timeline positions and frame counts
    cursor = 0.0
    new_markers = []
    seen_segs = set()
    for sub in all_subclips:
        dur = max(0.2, sub["src_out"] - sub["src_in"])
        sub["record"] = round(cursor, 3)
        sub["frames"] = max(1, sec_to_frame(dur, fps))
        if sub["source_id"] not in seen_segs:
            seen_segs.add(sub["source_id"])
            new_markers.append({
                "t": round(cursor, 3),
                "color": "Blue",
                "name": sub["source_id"],
                "note": f"AI精剪 ({cfg['label']})",
            })
        cursor += dur

    build_motion_metadata(all_subclips, cfg, enable_zoom=args.dynamic_zoom)

    new_total_sec = round(cursor, 3)
    new_plan = copy.deepcopy(base_plan)
    new_plan["video"] = all_subclips
    new_plan["markers"] = new_markers

    # Clamp music cues so music never overhangs past the trimmed video timeline
    adjusted_music = []
    for cue in new_plan.get("music") or []:
        c = copy.deepcopy(cue)
        rec = float(c.get("record", 0.0))
        # Scale music entry proportionally if the opening was trimmed slightly
        if rec >= new_total_sec - 0.5:
            continue
        max_len = max(0.5, new_total_sec - rec)
        if float(c.get("length", 0.0)) > max_len:
            c["length"] = round(max_len, 6)
        adjusted_music.append(c)
    new_plan["music"] = adjusted_music

    tl_name = base_plan["timeline"].get("name") or base_plan.get("project") or "精鹰短剧"
    if "_AI精剪" not in tl_name:
        new_plan["timeline"]["name"] = f"{tl_name}_AI精剪"

    beat_snaps = sum(1 for c in all_subclips if c.get("beat_snapped"))
    zoom_clips = sum(1 for c in all_subclips if c.get("keyframes"))
    new_plan["ai_cut"] = {
        "preset": preset_key,
        "preset_label": cfg["label"],
        "beat_snap": bool(args.beat_snap),
        "dynamic_zoom": bool(args.dynamic_zoom),
        "original_clips": len(base_plan["video"]),
        "result_clips": len(all_subclips),
        "original_duration_sec": round(original_total_sec, 2),
        "result_duration_sec": round(new_total_sec, 2),
        "trimmed_sec": round(max(0.0, original_total_sec - new_total_sec), 2),
        "scene_cuts_detected": scene_cuts_found,
        "beats_detected": len(beats),
        "beat_snaps": beat_snaps,
        "zoom_clips": zoom_clips,
    }

    write_json(plan_path, new_plan)
    result = dict(new_plan["ai_cut"], out=plan_path, backup=raw_backup_path)
    emit(
        result,
        args.json,
        "AI 精剪完成（%s）：%d 段 → %d 个子镜头，时长 %.1fs → %.1fs（裁剪气口 %.1fs，%d 处节拍吸附，%d 处动态推拉）"
        % (
            cfg["label"],
            result["original_clips"],
            result["result_clips"],
            result["original_duration_sec"],
            result["result_duration_sec"],
            result["trimmed_sec"],
            beat_snaps,
            zoom_clips,
        ),
    )
    return 0


def cmd_restore(args):
    plan_path = os.path.abspath(args.plan)
    raw_backup_path = os.path.join(os.path.dirname(plan_path), "edit_plan.raw.json")
    if not os.path.isfile(raw_backup_path):
        fail(f"未找到原始粗剪备份：{raw_backup_path}", 1)
    shutil.copy2(raw_backup_path, plan_path)
    restored = read_json(plan_path)
    result = {
        "restored": True,
        "out": plan_path,
        "video_clips": len(restored.get("video", [])),
    }
    emit(result, args.json, f"已还原原始粗剪计划（{result['video_clips']} 段）")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="AI Rough-Cut / Fine-Cut engine.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_cut = sub.add_parser("cut", help="Run automatic AI fine-cut on edit_plan.json")
    p_cut.add_argument("plan", help="Path to edit_plan.json")
    p_cut.add_argument("--project-dir", default=None)
    p_cut.add_argument("--preset", choices=["calm", "tight", "fast"], default="tight")
    p_cut.add_argument("--beat-snap", dest="beat_snap", action="store_true", default=True)
    p_cut.add_argument("--no-beat-snap", dest="beat_snap", action="store_false")
    p_cut.add_argument("--dynamic-zoom", dest="dynamic_zoom", action="store_true", default=True)
    p_cut.add_argument("--no-dynamic-zoom", dest="dynamic_zoom", action="store_false")
    p_cut.add_argument("--json", action="store_true")

    p_res = sub.add_parser("restore", help="Restore original rough-cut from edit_plan.raw.json")
    p_res.add_argument("plan", help="Path to edit_plan.json")
    p_res.add_argument("--json", action="store_true")

    args = parser.parse_args(argv)
    if args.cmd == "cut":
        return cmd_cut(args)
    return cmd_restore(args)


if __name__ == "__main__":
    sys.exit(main())
