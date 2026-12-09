"""AI Director Fine-Cut Engine 2.0 for JY Shortdrama Pipeline.

Architecture:
  1. `prepare`: Local analyzer extracts visual timecoded contact sheets (frames_<SEG>.jpg),
     real audio VAD speech islands + forced-aligned dialogue timestamps, scene cuts,
     music beats, and visual subject center estimates. Produces `04_edit/ai_cut/analysis.json`
     and `04_edit/ai_cut/director_prompt.md` for BOTH in-app multimodal LLM API and external AI chat.
  2. `apply`: Validates and compiles an AI Director `cut_edl.json` into a 5-track `edit_plan.json`
     (Main Video with speed & face-centered keyframes, Real-aligned Subtitles, Detached Voice Stems
     for true J-Cut / L-Cut audio overlaps, Synthesized Royalty-Free SFX Track, and Music Track
     with Silence Drops).
  3. `auto-edl`: Offline high-craft 2.0 EDL generator using real VAD alignment, scene cuts,
     J/L-Cut overlaps, subtle speed shifts, silence drops, and restrained SFX (no LLM API needed).
  4. `restore`: One-click restore to `edit_plan.raw.json`.

Usage:
  ai_director_cut.py prepare <plan.json> [--project-dir DIR] [--style drama_hook|narrative|fast_punch] [--json]
  ai_director_cut.py apply <plan.json> --edl <cut_edl.json> [--project-dir DIR] [--json]
  ai_director_cut.py auto-edl <plan.json> [--project-dir DIR] [--style drama_hook|narrative|fast_punch]
                              [--jl-cut/--no-jl-cut] [--sfx/--no-sfx] [--music-drop/--no-music-drop]
                              [--dynamic-zoom/--no-dynamic-zoom] [--json]
  ai_director_cut.py restore <plan.json> [--json]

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
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import emit, fail, parse_fps, read_json, sec_to_frame  # noqa: E402

DIALOGUE_LINE_RE = re.compile(
    r"^\s*(\d+(?:\.\d+)?)\s*[–—\-~～至]\s*(\d+(?:\.\d+)?)\s*秒?\s*[｜|]\s*([^：:]+?)\s*[：:]\s*\{([^}]+)\}"
)

STYLE_SPECS = {
    "drama_hook": {
        "label": "竖屏爽剧强钩子",
        "desc": "短剧快节奏、强情绪反差：压紧无台词气口、在反转金句前留 0.45s 音乐骤停留白 + 轻重击、用 J/L-Cut 衔接对话、关键句切 1.13x 伪特写并微提速过场。",
        "max_gap": 0.55,
        "pad": 0.18,
        "min_clip": 1.0,
        "punch_sec": 5.0,
        "slow_zoom": 1.07,
        "punch_scale": 1.13,
        "jl_overlap": 0.28,
        "transition_speed": 1.08,
        "emotion_speed": 0.94,
    },
    "narrative": {
        "label": "现代情感电影感",
        "desc": "克制留白、重表演与眼神呼吸：保留 0.4–0.9s 情绪停顿、大量使用平滑 L-Cut 让台词自然跨镜头、缓慢推拉 1.05x、极克制低频音效与轻微升格。",
        "max_gap": 0.95,
        "pad": 0.34,
        "min_clip": 1.4,
        "punch_sec": 7.5,
        "slow_zoom": 1.05,
        "punch_scale": 1.09,
        "jl_overlap": 0.35,
        "transition_speed": 1.0,
        "emotion_speed": 0.96,
    },
    "fast_punch": {
        "label": "解说漫高能快切",
        "desc": "极度紧凑、密集信息流：大幅裁掉静音死寂、切点强吸附音乐节拍、高频伪特写切换与 1.10x 提速、切镜配轻扫频 Whoosh 音效。",
        "max_gap": 0.32,
        "pad": 0.12,
        "min_clip": 0.85,
        "punch_sec": 3.6,
        "slow_zoom": 1.09,
        "punch_scale": 1.15,
        "jl_overlap": 0.22,
        "transition_speed": 1.12,
        "emotion_speed": 1.0,
    },
}

SFX_CATALOG = {
    "sub_boom": "影视低频重击（适合反转、冲击、揭晓真相时刻）",
    "whoosh_soft": "柔和空气扫频（适合快速切镜、视角切换、推镜转场）",
    "riser_tension": "悬念渐强爬升音（适合冲突/金句来临前 1.2s 铺垫）",
    "hit_sharp": "短促清脆顿点（适合情绪爆点、打脸、决定性一句话落下）",
    "heartbeat": "沉闷双拍心跳（适合心理震惊、特写静默、秘密揭露）",
}


def write_json(path, obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, path)


def infer_project_dir(plan_path, explicit_dir=None):
    if explicit_dir:
        return os.path.abspath(explicit_dir)
    p = Path(plan_path).resolve().parent
    return str(p.parent) if p.name == "04_edit" else str(p)


def load_base_plan(plan_path):
    """Load clean un-cut base plan, automatically backing up edit_plan.raw.json if needed."""
    raw_backup = os.path.join(os.path.dirname(plan_path), "edit_plan.raw.json")
    current = read_json(plan_path)
    for key in ("timeline", "video"):
        if key not in current:
            fail(f"plan missing {key}", 1)
    if (current.get("ai_cut") or current.get("ai_director")) and os.path.isfile(raw_backup):
        base = read_json(raw_backup)
        if current.get("music") and not base.get("music"):
            base["music"] = copy.deepcopy(current["music"])
        return base, raw_backup
    base = copy.deepcopy(current)
    if not os.path.isfile(raw_backup):
        write_json(raw_backup, base)
    return base, raw_backup


# ---------------------------------------------------------------------------
# 1. Procedural Royalty-Free Cinematic SFX Generator (48kHz Stereo 16-bit WAV)
# ---------------------------------------------------------------------------
def _write_stereo_wav(path, samples_mono, sr=48000):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    clipped = np.clip(samples_mono, -0.96, 0.96)
    pcm16 = (clipped * 32767.0).astype(np.int16)
    stereo = np.stack([pcm16, pcm16], axis=1).reshape(-1)
    with wave.open(path, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(stereo.tobytes())


def ensure_sfx_library(project_dir):
    """Generate clean procedural cinematic SFX WAV files into 04_edit/sfx/."""
    sfx_dir = Path(project_dir) / "04_edit" / "sfx"
    sfx_dir.mkdir(parents=True, exist_ok=True)
    sr = 48000
    rng = np.random.default_rng(20261209)
    paths = {}

    def _lowpass(sig, alpha):
        out = np.empty_like(sig)
        y = 0.0
        for i in range(len(sig)):
            y = y + alpha * (sig[i] - y)
            out[i] = y
        return out

    # 1. sub_boom.wav (1.6s cinematic sub impact: 90Hz -> 36Hz)
    p = sfx_dir / "sub_boom.wav"
    if not p.is_file():
        dur = 1.6
        t = np.linspace(0.0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
        freq = 36.0 + 56.0 * np.exp(-t * 6.5)
        phase = 2.0 * np.pi * np.cumsum(freq) / sr
        env = np.minimum(1.0, t / 0.015) * np.exp(-t * 2.4)
        body = 0.72 * np.sin(phase) + 0.18 * np.sin(phase * 2.0) * np.exp(-t * 5.0)
        thump = _lowpass(rng.normal(0, 0.25, len(t)).astype(np.float32), 0.08) * np.exp(-t * 14.0)
        _write_stereo_wav(str(p), (body + thump) * env, sr)
    paths["sub_boom"] = str(p)

    # 2. whoosh_soft.wav (0.55s silky transition whoosh)
    p = sfx_dir / "whoosh_soft.wav"
    if not p.is_file():
        dur = 0.55
        t = np.linspace(0.0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
        noise = rng.normal(0, 1.0, len(t)).astype(np.float32)
        lp1 = _lowpass(noise, 0.14)
        lp2 = _lowpass(noise, 0.03)
        band = lp1 - lp2
        env = np.sin(np.pi * (t / dur)) ** 1.6
        tone = 0.08 * np.sin(2.0 * np.pi * np.cumsum(140.0 + 180.0 * env) / sr)
        _write_stereo_wav(str(p), (band * 0.9 + tone) * env * 0.65, sr)
    paths["whoosh_soft"] = str(p)

    # 3. riser_tension.wav (1.5s subtle suspense swell)
    p = sfx_dir / "riser_tension.wav"
    if not p.is_file():
        dur = 1.5
        t = np.linspace(0.0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
        progress = t / dur
        noise = rng.normal(0, 0.7, len(t)).astype(np.float32)
        filtered = _lowpass(noise, 0.10) - _lowpass(noise, 0.015)
        freq = 110.0 + 340.0 * (progress ** 2.0)
        pad = 0.25 * np.sin(2.0 * np.pi * np.cumsum(freq) / sr)
        fade_out = np.where(t > dur - 0.08, (dur - t) / 0.08, 1.0)
        env = (progress ** 1.8) * np.clip(fade_out, 0.0, 1.0)
        _write_stereo_wav(str(p), (filtered * 0.65 + pad) * env * 0.55, sr)
    paths["riser_tension"] = str(p)

    # 4. hit_sharp.wav (0.45s crisp dramatic punctuation)
    p = sfx_dir / "hit_sharp.wav"
    if not p.is_file():
        dur = 0.45
        t = np.linspace(0.0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
        f1 = 180.0 * np.exp(-t * 16.0) + 52.0
        osc = 0.65 * np.sin(2.0 * np.pi * np.cumsum(f1) / sr)
        click = _lowpass(rng.normal(0, 0.6, len(t)).astype(np.float32), 0.22) * np.exp(-t * 28.0)
        env = np.minimum(1.0, t / 0.006) * np.exp(-t * 7.5)
        _write_stereo_wav(str(p), (osc + click) * env * 0.8, sr)
    paths["hit_sharp"] = str(p)

    # 5. heartbeat.wav (1.15s muffled double heartbeat lub-dub)
    p = sfx_dir / "heartbeat.wav"
    if not p.is_file():
        dur = 1.15
        t = np.linspace(0.0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
        sig = np.zeros_like(t)
        for center, amp, f0 in ((0.14, 0.85, 58.0), (0.42, 0.62, 50.0)):
            dt = t - center
            mask = dt >= 0.0
            dm = dt[mask]
            pulse = amp * np.sin(2.0 * np.pi * f0 * dm) * np.minimum(1.0, dm / 0.018) * np.exp(-dm * 12.0)
            sig[mask] += pulse
        _write_stereo_wav(str(p), sig * 0.85, sr)
    paths["heartbeat"] = str(p)

    return paths


# ---------------------------------------------------------------------------
# 2. Audio Stem Extraction (for J-Cut / L-Cut detached voice tracks)
# ---------------------------------------------------------------------------
def extract_voice_stem_wav(video_path, out_wav_path):
    """Extract embedded video audio into a clean 48kHz stereo 16-bit WAV for J/L-Cut tracks."""
    os.makedirs(os.path.dirname(os.path.abspath(out_wav_path)), exist_ok=True)
    # Reuse cached stem if newer than source video
    if os.path.isfile(out_wav_path) and os.path.getmtime(out_wav_path) >= os.path.getmtime(video_path):
        return out_wav_path
    sr = 48000
    with av.open(video_path) as container:
        if not container.streams.audio:
            return None
        astream = container.streams.audio[0]
        resampler = av.AudioResampler(format="s16", layout="stereo", rate=sr)
        chunks = []
        for frame in container.decode(astream):
            for rf in resampler.resample(frame):
                chunks.append(rf.to_ndarray().tobytes())
        if not chunks:
            return None
        with wave.open(out_wav_path, "wb") as wf:
            wf.setnchannels(2)
            wf.setsampwidth(2)
            wf.setframerate(sr)
            for c in chunks:
                wf.writeframes(c)
    return out_wav_path


# ---------------------------------------------------------------------------
# 3. Video Visual Contact Sheet, Subject Anchor, Scene Cuts & Real Audio VAD
# ---------------------------------------------------------------------------
def parse_script_dialogues(project_dir, seg_id):
    txt_path = Path(project_dir) / "03_video" / "work" / f"{seg_id}.txt"
    if not txt_path.is_file():
        return []
    out = []
    for line in txt_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        m = DIALOGUE_LINE_RE.match(line)
        if m:
            t0, t1 = float(m.group(1)), float(m.group(2))
            speaker = m.group(3).strip()
            text = m.group(4).strip()
            if t1 > t0 and text:
                out.append({"start": round(t0, 3), "end": round(t1, 3), "speaker": speaker, "text": text})
    out.sort(key=lambda x: x["start"])
    return out


def analyze_video_visuals(video_path, seg_id, out_sheet_path, src_in=0.0, src_out=None, sample_step=1.5):
    """Extract timecoded contact sheet JPG + natural scene cuts + vertical subject center."""
    cuts = []
    thumbs = []
    subject_y_samples = []
    subject_x_samples = []
    next_thumb_t = src_in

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
            if src_out is not None and t > src_out:
                break

            small = frame.reformat(width=64, height=112, format="gray").to_ndarray().astype(np.float32)
            if prev_gray is not None:
                diffs.append(float(np.mean(np.abs(small - prev_gray))))
                times.append(t)
            prev_gray = small

            if t >= next_thumb_t - 0.02 and len(thumbs) < 24:
                img = frame.to_image()
                # Estimate visual focal area (high local edge energy in upper-middle portrait zone)
                gx = np.abs(np.diff(small, axis=1))
                gy = np.abs(np.diff(small, axis=0))
                edge = gx[:-1, :] + gy[:, :-1]
                # Focus on portrait upper 70% where faces live
                h_e, w_e = edge.shape
                roi = edge[int(h_e * 0.08): int(h_e * 0.68), :]
                total = float(np.sum(roi)) + 1e-6
                ys = np.linspace(0.08, 0.68, roi.shape[0], dtype=np.float32)[:, None]
                xs = np.linspace(0.0, 1.0, roi.shape[1], dtype=np.float32)[None, :]
                cy = float(np.sum(roi * ys) / total)
                cx = float(np.sum(roi * xs) / total)
                subject_y_samples.append(cy)
                subject_x_samples.append(cx)
                thumbs.append((t, img))
                next_thumb_t = t + sample_step

        if len(diffs) >= 10:
            arr = np.array(diffs, dtype=np.float32)
            thresh = max(14.0, float(np.median(arr)) + max(4.0 * float(np.std(arr)), 10.0))
            last_t = src_in
            end_limit = src_out if src_out is not None else (times[-1] if times else 0.0)
            for i, d in enumerate(arr):
                t = times[i]
                if d >= thresh and (t - last_t) >= 1.1 and (end_limit - t) >= 1.0:
                    lo, hi = max(0, i - 3), min(len(arr), i + 4)
                    if d >= float(np.max(arr[lo:hi])) - 1e-6:
                        cuts.append(round(t, 3))
                        last_t = t

    # Render clean compact timecoded contact sheet (5 cols x N rows, 180x320 each) for Multimodal LLM
    sheet_saved = None
    if thumbs:
        tw, th = 180, 320
        cols = min(5, len(thumbs))
        rows = int(math.ceil(len(thumbs) / float(cols)))
        canvas = Image.new("RGB", (cols * tw, rows * th), (16, 18, 24))
        draw = ImageDraw.Draw(canvas)
        for idx, (t, img) in enumerate(thumbs):
            r, c = divmod(idx, cols)
            resized = img.resize((tw, th), Image.Resampling.LANCZOS)
            canvas.paste(resized, (c * tw, r * th))
            # Draw high-contrast timestamp badge in top-left of each cell
            label = f"{seg_id} {t:05.2f}s"
            bx, by = c * tw + 4, r * th + 4
            draw.rectangle([bx, by, bx + 116, by + 20], fill=(0, 0, 0))
            draw.text((bx + 5, by + 4), label, fill=(255, 235, 80))
        os.makedirs(os.path.dirname(os.path.abspath(out_sheet_path)), exist_ok=True)
        canvas.save(out_sheet_path, format="JPEG", quality=78, optimize=True)
        sheet_saved = out_sheet_path

    avg_cx = round(float(np.median(subject_x_samples)), 3) if subject_x_samples else 0.5
    avg_cy = round(float(np.median(subject_y_samples)), 3) if subject_y_samples else 0.35
    return {
        "scene_cuts": cuts,
        "contact_sheet": sheet_saved,
        "frame_count_sampled": len(thumbs),
        "subject_anchor": {"x_norm": avg_cx, "y_norm": avg_cy},
    }


def detect_vad_speech_islands(video_path, src_in=0.0, src_out=None, win_sec=0.04):
    """Detect real spoken audio islands [(start, end, peak_db), ...] from embedded audio."""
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
                    a = rf.to_ndarray()
                    chunks.append((a[0] if a.ndim == 2 else a).astype(np.float32))
            if not chunks:
                return []
            pcm = np.concatenate(chunks)
            win = max(1, int(sr * win_sec))
            n = len(pcm) // win
            if n < 5:
                return []
            rms = np.sqrt(np.mean(pcm[: n * win].reshape(n, win) ** 2, axis=1) + 1e-12)
            db = 20.0 * np.log10(rms)
            # Adaptive threshold: 10dB above noise floor (20th percentile), clamped to [-42, -26] dB
            floor_db = float(np.percentile(db, 20))
            thresh_db = max(-42.0, min(-26.0, floor_db + 10.0))

            raw = []
            in_run = False
            run_s = 0.0
            run_peak = -90.0
            end_limit = src_out if src_out is not None else n * win_sec
            for i, val in enumerate(db):
                t0 = i * win_sec
                if t0 < src_in or t0 > end_limit:
                    continue
                if val >= thresh_db:
                    if not in_run:
                        in_run = True
                        run_s = t0
                        run_peak = float(val)
                    else:
                        run_peak = max(run_peak, float(val))
                else:
                    if in_run:
                        raw.append((run_s, t0, run_peak))
                        in_run = False
            if in_run:
                raw.append((run_s, min(end_limit, n * win_sec), run_peak))

            # Merge brief intra-word pauses (< 0.24s)
            merged = []
            for s, e, pk in raw:
                if merged and s - merged[-1][1] <= 0.24:
                    merged[-1] = (merged[-1][0], e, max(merged[-1][2], pk))
                else:
                    merged.append((s, e, pk))
            return [
                {"start": round(s, 3), "end": round(e, 3), "peak_db": round(pk, 1)}
                for s, e, pk in merged
                if e - s >= 0.16
            ]
    except Exception:
        return []


def calibrate_dialogues_with_vad(dialogues, vad_islands):
    """Snap script dialogue timings slightly to real measured speech islands (+/- 0.8s max)."""
    if not dialogues or not vad_islands:
        return dialogues
    calibrated = []
    for dlg in dialogues:
        d0, d1 = dlg["start"], dlg["end"]
        # Collect VAD islands overlapping [d0 - 0.7, d1 + 0.7]
        overlapping = [v for v in vad_islands if v["end"] >= d0 - 0.7 and v["start"] <= d1 + 0.7]
        if overlapping:
            real_s = min(v["start"] for v in overlapping)
            real_e = max(v["end"] for v in overlapping)
            # Only snap gently within +/- 0.85s so we never jump onto a different speaker
            if abs(real_s - d0) <= 0.85:
                d0 = real_s
            if abs(real_e - d1) <= 0.85:
                d1 = real_e
        item = dict(dlg)
        item["start"] = round(d0, 3)
        item["end"] = round(max(d0 + 0.25, d1), 3)
        calibrated.append(item)
    return calibrated


def try_local_whisper_words(video_path):
    """Optional local faster-whisper word timestamps (skipped gracefully if not installed)."""
    try:
        from faster_whisper import WhisperModel  # type: ignore
    except Exception:
        return None
    try:
        model = WhisperModel("base", device="cpu", compute_type="int8")
        segments, _ = model.transcribe(video_path, word_timestamps=True)
        words = []
        for seg in segments:
            for w in getattr(seg, "words", []) or []:
                words.append({"start": round(float(w.start), 3), "end": round(float(w.end), 3), "word": w.word.strip()})
        return words or None
    except Exception:
        return None


def detect_music_beats(plan):
    beats = []
    for cue in plan.get("music") or []:
        using_conformed = bool(cue.get("file") and os.path.isfile(cue["file"]))
        path = cue["file"] if using_conformed else cue.get("source")
        if not path or not os.path.isfile(path):
            continue
        rec = float(cue.get("record", 0.0))
        src_off = 0.0 if using_conformed else float(cue.get("src_in") or 0.0)
        cue_len = float(cue.get("length", 0.0))
        try:
            with av.open(path) as container:
                astream = container.streams.audio[0]
                sr = astream.rate or 48000
                resampler = av.AudioResampler(format="fltp", layout="mono", rate=sr)
                chunks = [
                    (rf.to_ndarray()[0] if rf.to_ndarray().ndim == 2 else rf.to_ndarray()).astype(np.float32)
                    for frame in container.decode(astream)
                    for rf in resampler.resample(frame)
                ]
            if not chunks:
                continue
            pcm = np.concatenate(chunks)
            s_i = max(0, int(src_off * sr))
            e_i = min(len(pcm), int((src_off + cue_len) * sr)) if cue_len > 0 else len(pcm)
            seg = pcm[s_i:e_i]
            hop = max(1, int(sr * 0.025))
            n = len(seg) // hop
            if n < 20:
                continue
            energy = np.sqrt(np.mean(seg[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
            onset = np.maximum(0.0, np.diff(energy, prepend=energy[0]))
            thresh = float(np.median(onset)) + max(1.35 * float(np.std(onset)), 1e-4)
            step = int(0.4 / 0.025)
            last_i = -step
            for i in range(1, len(onset) - 1):
                if onset[i] >= thresh and onset[i] >= onset[i - 1] and onset[i] >= onset[i + 1] and i - last_i >= step:
                    beats.append(round(rec + i * 0.025, 3))
                    last_i = i
        except Exception:
            continue
    beats.sort()
    return beats


# ---------------------------------------------------------------------------
# 4. Prepare Director Package (for In-App LLM API & External AI Prompting)
# ---------------------------------------------------------------------------
def build_director_prompt_md(analysis, style_key):
    spec = STYLE_SPECS.get(style_key, STYLE_SPECS["drama_hook"])
    sfx_lines = "\n".join(f"- `{k}`：{v}" for k, v in SFX_CATALOG.items())
    compact_analysis = {
        "project": analysis["project"],
        "style": style_key,
        "style_label": spec["label"],
        "original_duration_sec": analysis["original_duration_sec"],
        "music_entry_sec": analysis["music_entry_sec"],
        "music_beats_sample": analysis["music_beats"][:40],
        "segments": [
            {
                "id": s["id"],
                "duration": s["duration"],
                "scene_cuts": s["scene_cuts"],
                "subject_anchor": s["subject_anchor"],
                "vad_speech_islands": s["vad_speech_islands"],
                "dialogues": s["dialogues"],
            }
            for s in analysis["segments"]
        ],
    }

    return f"""# AI 影视精剪导演任务单（精鹰 AIGC 2.0 · 5 轨 OTIO 规范）

你是一位顶级竖屏短剧与影视预告片剪辑导演。
请结合附件中的**带时间码抽帧接触表**（`frames_*.jpg`）以及下方精确语音/镜头分析数据，为项目《{analysis['project']}》输出一份 **结构化精剪决策单（`cut_edl.json`）**。

## 一、本次剪辑风格目标
- **风格档位**：{spec['label']}（`{style_key}`）
- **导演要求**：{spec['desc']}
- **核心剪辑铁律**：
  1. **绝不吞字**：每一刀起止点必须尊重 `dialogues` 和真实 `vad_speech_islands` 语音边界，禁止把人声截断在半个单词里；
  2. **果断去废帧/死寂气口**：裁掉超过 {spec['max_gap']}s 的无意义冷场、AI 生成僵硬起幅或呆滞拖尾；
  3. **善用 J-Cut / L-Cut 声画错位**：在对话或情绪衔接处合理设置 `j_cut_sec`（下句声音提前 0.15–0.35s 进）或 `l_cut_sec`（画面先切，上句声音延迟 0.15–0.35s 留尾），制造电影级流畅感；
  4. **按情绪控制运镜与局部变速**：过场/交代可微提速 `speed: 1.05–1.12`，关键情绪/眼神可微升格 `speed: 0.88–0.96`；长静态镜头拆分并给关键句加 `motion: "punch_in"`（伪特写 `scale: 1.12–1.15`）或 `slow_push` / `slow_pull`；
  5. **反转前音乐骤停（Silence Drop）+ 克制音效（SFX）**：全片精选 1–2 处最强情绪/反转金句前安排 `0.45–0.7s` 音乐骤停留白，并精准放置 2–5 处克制音效（不要滥用）。

## 二、可用内置免版权 SFX 音效 ID
{sfx_lines}

## 三、项目真实语音与镜头分析数据（JSON）
```json
{json.dumps(compact_analysis, ensure_ascii=False, indent=2)}
```

## 四、严格输出格式（只输出一个标准 JSON 代码块，可直接被软件编译成 5 轨剪映 .otioz）
```json
{{
  "schema": "jy-director-edl/2",
  "style": "{style_key}",
  "director_notes": "一句话说明本版精剪的节奏思路与核心处理",
  "clips": [
    {{
      "source_id": "E1S1_SEG01",
      "src_in": 0.45,
      "src_out": 6.35,
      "speed": 1.0,
      "motion": "slow_push",
      "scale": 1.07,
      "j_cut_sec": 0.0,
      "l_cut_sec": 0.25,
      "reason": "开场交代+电话引入，L-Cut带入下镜反应"
    }}
  ],
  "music_drops": [
    {{
      "start": 12.1,
      "end": 12.65,
      "reason": "拒绝提醒前音乐骤停制造情绪空白"
    }}
  ],
  "sfx_events": [
    {{
      "t": 6.2,
      "sfx": "whoosh_soft",
      "volume": 0.35,
      "reason": "切入内心独白轻扫频过渡"
    }},
    {{
      "t": 12.65,
      "sfx": "sub_boom",
      "volume": 0.45,
      "reason": "关键台词落点低频重击"
    }}
  ]
}}
```
> 约束：`motion` 仅允许 `"none"` / `"slow_push"` / `"slow_pull"` / `"punch_in"`；`speed` 必须在 `0.8`～`1.25`；`scale` 在 `1.0`～`1.22`；`j_cut_sec` 和 `l_cut_sec` 在 `0.0`～`0.6`；`sfx` 必须取自上方音效表。
"""


def run_prepare(plan_path, project_dir, style_key="drama_hook"):
    base_plan, raw_backup = load_base_plan(plan_path)
    work_dir = Path(project_dir) / "04_edit" / "ai_cut"
    work_dir.mkdir(parents=True, exist_ok=True)
    # 清理旧批次遗留的抽帧图，避免新旧片段名混杂干扰 AI 导演判断
    for old_jpg in work_dir.glob("frames_*.jpg"):
        try:
            old_jpg.unlink()
        except Exception:
            pass

    segments_info = []
    contact_sheets = []
    orig_total = 0.0

    for item in base_plan["video"]:
        seg_id = item.get("source_id") or item["id"]
        vpath = item["file"]
        if not os.path.isfile(vpath):
            fail(f"video file missing: {vpath}", 1)
        src_in = float(item.get("src_in", 0.0))
        src_out = float(item.get("src_out", item.get("duration", 0.0)))
        dur = max(0.0, src_out - src_in)
        orig_total += dur

        sheet_path = str(work_dir / f"frames_{seg_id}.jpg")
        vis = analyze_video_visuals(vpath, seg_id, sheet_path, src_in=src_in, src_out=src_out)
        if vis["contact_sheet"]:
            contact_sheets.append(vis["contact_sheet"])

        vad = detect_vad_speech_islands(vpath, src_in=src_in, src_out=src_out)
        raw_dlgs = parse_script_dialogues(project_dir, seg_id)
        cal_dlgs = calibrate_dialogues_with_vad(raw_dlgs, vad)
        whisper_words = try_local_whisper_words(vpath)

        segments_info.append({
            "id": seg_id,
            "file": vpath,
            "src_in": src_in,
            "src_out": src_out,
            "duration": round(dur, 3),
            "scene_cuts": vis["scene_cuts"],
            "contact_sheet": vis["contact_sheet"],
            "subject_anchor": vis["subject_anchor"],
            "vad_speech_islands": vad,
            "dialogues": cal_dlgs,
            "asr_mode": "faster_whisper" if whisper_words else "vad_calibrated_script",
            "whisper_words_count": len(whisper_words) if whisper_words else 0,
        })

    beats = detect_music_beats(base_plan)
    music_entry = float(base_plan["music"][0]["record"]) if base_plan.get("music") else 0.0

    analysis = {
        "schema": "jy-ai-cut-analysis/2",
        "project": base_plan.get("project") or Path(project_dir).name,
        "style": style_key,
        "original_duration_sec": round(orig_total, 3),
        "music_entry_sec": round(music_entry, 3),
        "music_beats": beats,
        "contact_sheets": contact_sheets,
        "segments": segments_info,
    }
    analysis_path = str(work_dir / "analysis.json")
    write_json(analysis_path, analysis)

    prompt_md = build_director_prompt_md(analysis, style_key)
    prompt_path = str(work_dir / "director_prompt.md")
    Path(prompt_path).write_text(prompt_md, encoding="utf-8")

    return {
        "analysis": analysis,
        "analysis_path": analysis_path,
        "prompt_path": prompt_path,
        "contact_sheets": contact_sheets,
        "work_dir": str(work_dir),
        "raw_backup": raw_backup,
    }


# ---------------------------------------------------------------------------
# 5. Offline 2.0 Director EDL Generator (uses VAD + Scene Cuts + J/L-Cut + SFX)
# ---------------------------------------------------------------------------
def build_offline_director_edl(analysis, style_key, enable_jl=True, enable_sfx=True, enable_drop=True, enable_zoom=True):
    spec = STYLE_SPECS.get(style_key, STYLE_SPECS["drama_hook"])
    max_gap = spec["max_gap"]
    pad = spec["pad"]
    min_clip = spec["min_clip"]
    punch_sec = spec["punch_sec"]

    edl_clips = []
    for seg in analysis["segments"]:
        seg_id = seg["id"]
        s_in, s_out = float(seg["src_in"]), float(seg["src_out"])
        dlgs = seg.get("dialogues") or []
        vad = seg.get("vad_speech_islands") or []
        cuts = seg.get("scene_cuts") or []

        # Build protected intervals from VAD-calibrated dialogues (fallback to VAD islands)
        prot = []
        for d in dlgs:
            prot.append((max(s_in, d["start"] - pad), min(s_out, d["end"] + pad)))
        if not prot:
            for v in vad:
                prot.append((max(s_in, v["start"] - pad), min(s_out, v["end"] + pad)))
        if not prot:
            kept = [(s_in, s_out)]
        else:
            prot.append((s_in, min(s_out, s_in + max(0.5, pad * 2.0))))
            prot.append((max(s_in, s_out - max(0.75, pad * 2.2)), s_out))
            prot.sort()
            kept = [list(prot[0])]
            for a, b in prot[1:]:
                if a <= kept[-1][1] + max_gap:
                    kept[-1][1] = max(kept[-1][1], b)
                else:
                    kept.append([a, b])
            kept = [(a, b) for a, b in kept]

        # Split kept spans at natural visual cuts and long-shot punch points
        for s, e in kept:
            pts = [s]
            for c in cuts:
                if c - pts[-1] >= min_clip and (e - c) >= min_clip:
                    pts.append(c)
            pts.append(e)

            for i in range(len(pts) - 1):
                a, b = pts[i], pts[i + 1]
                dur = b - a
                # Check if this span contains dialogue
                has_dlg = any(d["end"] > a + 0.15 and d["start"] < b - 0.15 for d in dlgs)
                if dur > punch_sec:
                    # Prefer splitting at internal dialogue boundary
                    cands = [
                        bd
                        for d in dlgs
                        for bd in (d["start"], d["end"])
                        if a + min_clip <= bd <= b - min_clip
                    ]
                    sp = min(cands, key=lambda x: abs(x - (a + b) / 2.0)) if cands else round((a + b) / 2.0, 3)
                    sub_pairs = [(a, sp, "slow_push", 1.0, "主镜头铺垫"), (sp, b, "punch_in", spec["emotion_speed"], "关键句伪特写推进")]
                else:
                    spd = 1.0 if has_dlg else spec["transition_speed"]
                    mot = "slow_push" if (len(edl_clips) % 2 == 0) else "slow_pull"
                    sub_pairs = [(a, b, mot, spd, "自然切镜" if i > 0 else "紧凑衔接")]

                for x0, x1, mot, spd, reason in sub_pairs:
                    if x1 - x0 < 0.45:
                        continue
                    scale = spec["punch_scale"] if mot == "punch_in" else (spec["slow_zoom"] if mot != "none" else 1.0)
                    edl_clips.append({
                        "source_id": seg_id,
                        "src_in": round(x0, 3),
                        "src_out": round(x1, 3),
                        "speed": round(spd if enable_zoom else 1.0, 3),
                        "motion": mot if enable_zoom else "none",
                        "scale": round(scale if enable_zoom else 1.0, 3),
                        "j_cut_sec": 0.0,
                        "l_cut_sec": 0.0,
                        "reason": reason,
                    })

    # Add smooth J-Cut / L-Cut overlaps across non-contiguous cuts (real dead-air jumps or segment joins)
    if enable_jl and len(edl_clips) >= 2:
        ov = spec["jl_overlap"]
        for i in range(len(edl_clips) - 1):
            c_cur = edl_clips[i]
            c_nxt = edl_clips[i + 1]
            cur_dur = (c_cur["src_out"] - c_cur["src_in"]) / max(0.5, c_cur["speed"])
            nxt_dur = (c_nxt["src_out"] - c_nxt["src_in"]) / max(0.5, c_nxt["speed"])
            is_jump = (c_cur["source_id"] != c_nxt["source_id"]) or (abs(c_nxt["src_in"] - c_cur["src_out"]) > 0.25)
            if is_jump and cur_dur >= 1.8 and nxt_dur >= 1.5:
                # Alternate L-Cut (tail carries over) and J-Cut (next audio leads in)
                if i % 2 == 0:
                    c_cur["l_cut_sec"] = round(min(ov, nxt_dur * 0.25), 3)
                else:
                    c_nxt["j_cut_sec"] = round(min(ov, cur_dur * 0.25), 3)

    # Snap eligible cut boundaries to music beats (+/- 0.20s)
    beats = analysis.get("music_beats") or []
    if beats and len(edl_clips) >= 2:
        t_cur = 0.0
        for i in range(len(edl_clips) - 1):
            c = edl_clips[i]
            nxt = edl_clips[i + 1]
            play_dur = (c["src_out"] - c["src_in"]) / max(0.5, c["speed"])
            boundary = t_cur + play_dur
            same_cont = c["source_id"] == nxt["source_id"] and abs(c["src_out"] - nxt["src_in"]) < 0.05
            if same_cont and abs(c["speed"] - 1.0) < 0.02 and abs(nxt["speed"] - 1.0) < 0.02:
                best = min(beats, key=lambda b: abs(b - boundary))
                if 0.02 <= abs(best - boundary) <= 0.20:
                    delta = best - boundary
                    if (c["src_out"] + delta - c["src_in"]) >= min_clip and (nxt["src_out"] - (nxt["src_in"] + delta)) >= min_clip:
                        c["src_out"] = round(c["src_out"] + delta, 3)
                        nxt["src_in"] = round(nxt["src_in"] + delta, 3)
            t_cur += (c["src_out"] - c["src_in"]) / max(0.5, c["speed"])

    # Compute timeline cut timestamps for restrained SFX and 1 dramatic music silence drop
    cut_points = []
    t_acc = 0.0
    for idx, c in enumerate(edl_clips):
        play_dur = (c["src_out"] - c["src_in"]) / max(0.5, c["speed"])
        if idx > 0:
            cut_points.append((round(t_acc, 3), c))
        t_acc += play_dur
    total_dur = round(t_acc, 3)

    music_drops = []
    sfx_events = []

    if enable_drop and total_dur >= 16.0:
        # Place 1 tasteful dramatic silence drop around 35%-55% into the cut right before a punch-in or segment switch
        music_entry = float(analysis.get("music_entry_sec", 0.0))
        target_t = max(music_entry + 4.5, total_dur * 0.42)
        candidates = [pt for pt, clip in cut_points if pt >= music_entry + 3.5 and pt <= total_dur - 4.0]
        if candidates:
            drop_end = min(candidates, key=lambda x: abs(x - target_t))
            drop_start = round(max(music_entry + 2.0, drop_end - 0.55), 3)
            if drop_end - drop_start >= 0.4:
                music_drops.append({
                    "start": drop_start,
                    "end": round(drop_end, 3),
                    "reason": "情绪转折点前音乐骤停留白",
                })
                if enable_sfx:
                    sfx_events.append({
                        "t": round(drop_end, 3),
                        "sfx": "sub_boom",
                        "volume": 0.42,
                        "reason": "留白结束低频重击进镜",
                    })

    if enable_sfx and cut_points:
        # Add restrained soft whoosh on 2–3 major cut transitions (minimum 7s apart)
        last_sfx_t = -99.0
        used_drop_t = {e["t"] for e in sfx_events}
        for pt, clip in cut_points:
            if pt < 2.0 or pt > total_dur - 2.0:
                continue
            if any(abs(pt - ut) < 3.0 for ut in used_drop_t):
                continue
            if pt - last_sfx_t >= 8.5 and clip["motion"] in ("punch_in", "slow_push"):
                sfx_events.append({
                    "t": round(max(0.0, pt - 0.18), 3),
                    "sfx": "whoosh_soft" if len(sfx_events) % 2 == 0 else "hit_sharp",
                    "volume": 0.30 if len(sfx_events) % 2 == 0 else 0.34,
                    "reason": "镜头切点轻质感过渡",
                })
                last_sfx_t = pt
                if len(sfx_events) >= 4:
                    break

    sfx_events.sort(key=lambda x: x["t"])
    return {
        "schema": "jy-director-edl/2",
        "style": style_key,
        "director_notes": f"离线 AI 导演 2.0（{spec['label']}）：基于真实音频 VAD 校准去气口、J/L-Cut 声画错位、节拍吸附、克制推拉变速与情绪音效编排。",
        "clips": edl_clips,
        "music_drops": music_drops,
        "sfx_events": sfx_events,
    }


# ---------------------------------------------------------------------------
# 6. EDL Parser & 5-Track Plan Compiler (`apply`)
# ---------------------------------------------------------------------------
def extract_json_object(raw_text):
    """Extract JSON dict even if wrapped in Markdown ```json ... ``` or prose."""
    text = raw_text.strip()
    m = re.search(r"```(?:json)?\s*(\{[\s\S]*?\})\s*```", text, re.IGNORECASE)
    if m:
        return json.loads(m.group(1))
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        return json.loads(text[start: end + 1])
    return json.loads(text)


def compute_face_centered_transform(anchor, scale):
    """Compute Jianying normalized transform (x right, y up) to keep subject eye-line centered on zoom."""
    if scale <= 1.01 or not anchor:
        return {"x": 0.0, "y": 0.0}
    # anchor x_norm, y_norm in [0..1] top-left origin -> canvas center origin [-1..1] (x right, y up)
    ax = (float(anchor.get("x_norm", 0.5)) - 0.5) * 2.0
    ay = (0.5 - float(anchor.get("y_norm", 0.36))) * 2.0
    # Shift slightly toward subject without exposing black edge (max shift <= scale - 1.0)
    max_shift = max(0.0, (scale - 1.0) * 0.72)
    tx = max(-max_shift, min(max_shift, -ax * (scale - 1.0)))
    ty = max(-max_shift, min(max_shift, -ay * (scale - 1.0) * 0.65))
    return {"x": round(tx, 4), "y": round(ty, 4)}


def apply_edl_to_plan(plan_path, edl_obj, project_dir):
    base_plan, raw_backup = load_base_plan(plan_path)
    fps = parse_fps(base_plan["timeline"]["fps"])
    work_dir = Path(project_dir) / "04_edit" / "ai_cut"
    work_dir.mkdir(parents=True, exist_ok=True)

    # Load analysis if available (for subject anchors & VAD-calibrated dialogues)
    analysis_path = work_dir / "analysis.json"
    analysis = read_json(str(analysis_path)) if analysis_path.is_file() else None
    seg_analysis_map = {}
    if analysis and isinstance(analysis.get("segments"), list):
        for s in analysis["segments"]:
            seg_analysis_map[s["id"]] = s

    src_map = {}
    for item in base_plan["video"]:
        sid = item.get("source_id") or item["id"]
        src_map[sid] = item

    raw_clips = edl_obj.get("clips") or []
    if not raw_clips:
        fail("EDL clips 列表为空，无法编译", 1)

    compiled_videos = []
    voice_stems_events = []
    any_jl_cut = False
    cursor = 0.0
    new_markers = []
    seen_sources = set()

    # Check if any clip uses J/L-Cut
    for c in raw_clips:
        if float(c.get("j_cut_sec") or 0.0) > 0.02 or float(c.get("l_cut_sec") or 0.0) > 0.02:
            any_jl_cut = True
            break

    # Pre-extract detached voice stem WAVs when J/L-Cut is active
    stem_wav_map = {}
    if any_jl_cut:
        stems_dir = Path(project_dir) / "04_edit" / "audio_stems"
        stems_dir.mkdir(parents=True, exist_ok=True)
        for sid, sitem in src_map.items():
            if sitem.get("has_audio", True) and os.path.isfile(sitem["file"]):
                wav_p = str(stems_dir / f"{sid}_vo.wav")
                res = extract_voice_stem_wav(sitem["file"], wav_p)
                if res:
                    stem_wav_map[sid] = res

    for idx, c in enumerate(raw_clips, 1):
        sid = str(c.get("source_id") or "")
        if sid not in src_map:
            # Fallback to first matching prefix or first clip
            matched = [k for k in src_map if k.startswith(sid) or sid.startswith(k)]
            sid = matched[0] if matched else next(iter(src_map.keys()))
        base_item = src_map[sid]
        max_src = float(base_item.get("duration") or base_item.get("src_out") or 0.0)

        s_in = max(0.0, min(max_src - 0.25, float(c.get("src_in", 0.0))))
        s_out = max(s_in + 0.25, min(max_src, float(c.get("src_out", max_src))))
        src_dur = s_out - s_in
        if src_dur < 0.25:
            continue

        speed = float(c.get("speed") or 1.0)
        speed = max(0.75, min(1.30, speed))
        play_dur = src_dur / speed
        play_dur_us = int(math.floor(play_dur * 1_000_000))
        end_kf_us = max(80_000, play_dur_us - 40_000)

        motion = str(c.get("motion") or "none").lower()
        scale = max(1.0, min(1.25, float(c.get("scale") or 1.0)))
        anchor = seg_analysis_map.get(sid, {}).get("subject_anchor")

        sub = copy.deepcopy(base_item)
        sub["id"] = f"{sid}_D{idx:02d}"
        sub["source_id"] = sid
        sub["src_in"] = round(s_in, 3)
        sub["src_out"] = round(s_out, 3)
        sub["record"] = round(cursor, 3)
        sub["speed"] = round(speed, 3)
        sub["frames"] = max(1, sec_to_frame(play_dur, fps))
        sub["cut_reason"] = motion
        sub["director_reason"] = str(c.get("reason") or "")
        sub["mute_original_audio"] = bool(any_jl_cut and sid in stem_wav_map)

        # Build face-aware transform + keyframes (strictly < play_dur_us)
        effect_tags = []
        if abs(speed - 1.0) >= 0.02:
            effect_tags.append(f"{speed:.2f}x速")

        if motion == "punch_in" and scale > 1.01 and play_dur_us >= 450_000:
            s0 = round(scale, 3)
            s1 = round(min(1.26, scale + 0.025), 3)
            tr = compute_face_centered_transform(anchor, s0)
            sub["clip_transform"] = {"scale": {"x": s0, "y": s0}, "transform": tr}
            sub["keyframes"] = {
                "scale": {
                    "x": [{"time_us": 0, "value": s0}, {"time_us": end_kf_us, "value": s1}],
                    "y": [{"time_us": 0, "value": s0}, {"time_us": end_kf_us, "value": s1}],
                }
            }
            effect_tags.append(f"特写 {s0:.2f}x")
        elif motion in ("slow_push", "slow_pull") and scale > 1.01 and play_dur_us >= 700_000:
            s0, s1 = (1.0, round(scale, 3)) if motion == "slow_push" else (round(scale, 3), 1.0)
            tr_end = compute_face_centered_transform(anchor, max(s0, s1))
            sub["keyframes"] = {
                "scale": {
                    "x": [{"time_us": 0, "value": s0}, {"time_us": end_kf_us, "value": s1}],
                    "y": [{"time_us": 0, "value": s0}, {"time_us": end_kf_us, "value": s1}],
                },
                "transform": {
                    "x": [{"time_us": 0, "value": 0.0 if motion == "slow_push" else tr_end["x"]}, {"time_us": end_kf_us, "value": tr_end["x"] if motion == "slow_push" else 0.0}],
                    "y": [{"time_us": 0, "value": 0.0 if motion == "slow_push" else tr_end["y"]}, {"time_us": end_kf_us, "value": tr_end["y"] if motion == "slow_push" else 0.0}],
                },
            }
            effect_tags.append(f"{'缓推' if motion == 'slow_push' else '缓拉'} {max(s0, s1):.2f}x")

        j_cut = max(0.0, min(0.6, float(c.get("j_cut_sec") or 0.0)))
        l_cut = max(0.0, min(0.6, float(c.get("l_cut_sec") or 0.0)))
        if j_cut > 0.02:
            effect_tags.append(f"J-Cut -{j_cut:.2f}s")
        if l_cut > 0.02:
            effect_tags.append(f"L-Cut +{l_cut:.2f}s")
        sub["ai_effect"] = " · ".join(effect_tags) if effect_tags else "精剪硬切"

        # Register detached voice stem event for J/L-Cut tracks
        if any_jl_cut and sid in stem_wav_map:
            # Extend audio window earlier by j_cut (bounded by source 0 and timeline 0) and later by l_cut
            eff_j = min(j_cut, s_in, cursor)
            eff_l = min(l_cut, max(0.0, max_src - s_out))
            a_src_in = s_in - eff_j * speed
            a_src_out = s_out + eff_l * speed
            a_record = max(0.0, cursor - eff_j)
            voice_stems_events.append({
                "id": f"{sub['id']}_VO",
                "source_id": sid,
                "file": stem_wav_map[sid],
                "record": round(a_record, 3),
                "src_in": round(max(0.0, a_src_in), 3),
                "src_out": round(min(max_src, a_src_out), 3),
                "speed": round(speed, 3),
                "fade_in_us": 45_000 if eff_j > 0.02 else 25_000,
                "fade_out_us": 65_000 if eff_l > 0.02 else 25_000,
            })

        if sid not in seen_sources:
            seen_sources.add(sid)
            new_markers.append({
                "t": round(cursor, 3),
                "color": "Blue",
                "name": sid,
                "note": f"AI导演2.0 ({edl_obj.get('style', 'drama_hook')})",
            })

        compiled_videos.append(sub)
        cursor += play_dur

    total_dur = round(cursor, 3)

    # Compile SFX events -> ensure WAVs exist
    sfx_paths = ensure_sfx_library(project_dir)
    compiled_sfx = []
    for s_idx, ev in enumerate(edl_obj.get("sfx_events") or [], 1):
        sname = str(ev.get("sfx") or "").strip().lower()
        if sname not in sfx_paths:
            continue
        t_pos = max(0.0, min(max(0.0, total_dur - 0.15), float(ev.get("t", 0.0))))
        vol = max(0.05, min(1.0, float(ev.get("volume") or 0.4)))
        wav_file = sfx_paths[sname]
        with wave.open(wav_file, "rb") as wf:
            sfx_dur = wf.getnframes() / float(wf.getframerate())
        clipped_dur = min(sfx_dur, max(0.15, total_dur - t_pos))
        compiled_sfx.append({
            "id": f"SFX_{s_idx:02d}_{sname}",
            "sfx": sname,
            "file": wav_file,
            "record": round(t_pos, 3),
            "length": round(clipped_dur, 4),
            "volume": round(vol, 3),
            "reason": str(ev.get("reason") or ""),
        })

    # Compile Music Silence Drops
    compiled_drops = []
    for dr in edl_obj.get("music_drops") or []:
        ds = max(0.0, float(dr.get("start", 0.0)))
        de = min(total_dur, float(dr.get("end", 0.0)))
        if de - ds >= 0.25:
            compiled_drops.append({
                "start": round(ds, 3),
                "end": round(de, 3),
                "reason": str(dr.get("reason") or "音乐骤停留白"),
            })
    compiled_drops.sort(key=lambda x: x["start"])

    # Clamp music cues to new total duration
    adjusted_music = []
    for cue in base_plan.get("music") or []:
        c = copy.deepcopy(cue)
        rec = float(c.get("record", 0.0))
        if rec >= total_dur - 0.5:
            continue
        max_len = max(0.5, total_dur - rec)
        if float(c.get("length", 0.0)) > max_len:
            c["length"] = round(max_len, 6)
        adjusted_music.append(c)

    # Save calibrated dialogue map so export_otioz uses VAD-calibrated timings
    calibrated_dialogues = {
        sid: seg_analysis_map[sid]["dialogues"]
        for sid in seg_analysis_map
        if seg_analysis_map[sid].get("dialogues")
    }

    orig_total = sum(
        max(0.0, float(v.get("src_out", v.get("duration", 0.0))) - float(v.get("src_in", 0.0)))
        for v in base_plan["video"]
    )
    style_key = str(edl_obj.get("style") or "drama_hook")
    style_label = STYLE_SPECS.get(style_key, {}).get("label", style_key)

    new_plan = copy.deepcopy(base_plan)
    new_plan["video"] = compiled_videos
    new_plan["markers"] = new_markers
    new_plan["music"] = adjusted_music
    new_plan["voice_stems"] = voice_stems_events
    new_plan["sfx"] = compiled_sfx
    new_plan["music_drops"] = compiled_drops
    if calibrated_dialogues:
        new_plan["calibrated_dialogues"] = calibrated_dialogues

    tl_name = base_plan["timeline"].get("name") or base_plan.get("project") or "精鹰短剧"
    if "_AI精剪" not in tl_name:
        new_plan["timeline"]["name"] = f"{tl_name}_AI导演精剪"

    zoom_clips = sum(1 for v in compiled_videos if v.get("keyframes"))
    jl_count = sum(1 for c in raw_clips if float(c.get("j_cut_sec") or 0) > 0.02 or float(c.get("l_cut_sec") or 0) > 0.02)
    speed_count = sum(1 for v in compiled_videos if abs(float(v.get("speed", 1.0)) - 1.0) >= 0.02)

    summary = {
        "engine": "ai-director-2.0",
        "preset": style_key,
        "preset_label": style_label,
        "director_notes": str(edl_obj.get("director_notes") or ""),
        "original_clips": len(base_plan["video"]),
        "result_clips": len(compiled_videos),
        "original_duration_sec": round(orig_total, 2),
        "result_duration_sec": round(total_dur, 2),
        "trimmed_sec": round(max(0.0, orig_total - total_dur), 2),
        "zoom_clips": zoom_clips,
        "jl_cuts": jl_count,
        "speed_clips": speed_count,
        "sfx_count": len(compiled_sfx),
        "music_drops": len(compiled_drops),
        "beat_snaps": 0,
    }
    new_plan["ai_cut"] = summary
    new_plan["ai_director"] = summary

    write_json(plan_path, new_plan)
    edl_saved = str(work_dir / "cut_edl.json")
    write_json(edl_saved, edl_obj)
    return dict(summary, out=plan_path, edl=edl_saved, backup=raw_backup)


def cmd_prepare(args):
    plan_path = os.path.abspath(args.plan)
    project_dir = infer_project_dir(plan_path, args.project_dir)
    res = run_prepare(plan_path, project_dir, style_key=args.style)
    out = {
        "ok": True,
        "analysis_path": res["analysis_path"],
        "prompt_path": res["prompt_path"],
        "work_dir": res["work_dir"],
        "contact_sheets": res["contact_sheets"],
        "segments": len(res["analysis"]["segments"]),
        "beats": len(res["analysis"]["music_beats"]),
    }
    emit(
        out,
        args.json,
        f"已生成 AI 导演精剪材料包：{out['segments']} 段抽帧接触表 + 真实语音 VAD 对齐 → {out['prompt_path']}",
    )
    return 0


def cmd_apply(args):
    plan_path = os.path.abspath(args.plan)
    project_dir = infer_project_dir(plan_path, args.project_dir)
    edl_path = os.path.abspath(args.edl)
    if not os.path.isfile(edl_path):
        fail(f"EDL 文件不存在：{edl_path}", 1)
    raw_text = Path(edl_path).read_text(encoding="utf-8")
    try:
        edl_obj = extract_json_object(raw_text)
    except Exception as exc:
        fail(f"解析 EDL JSON 失败：{exc}", 1)
    res = apply_edl_to_plan(plan_path, edl_obj, project_dir)
    emit(
        res,
        args.json,
        "AI 导演 2.0 编译完成（%s）：%d 段 → %d 刀（%.1fs → %.1fs，%d 处 J/L-Cut，%d 处变速，%d 处音效，%d 处音乐骤停）"
        % (
            res["preset_label"],
            res["original_clips"],
            res["result_clips"],
            res["original_duration_sec"],
            res["result_duration_sec"],
            res["jl_cuts"],
            res["speed_clips"],
            res["sfx_count"],
            res["music_drops"],
        ),
    )
    return 0


def cmd_auto_edl(args):
    plan_path = os.path.abspath(args.plan)
    project_dir = infer_project_dir(plan_path, args.project_dir)
    prep = run_prepare(plan_path, project_dir, style_key=args.style)
    edl_obj = build_offline_director_edl(
        prep["analysis"],
        style_key=args.style,
        enable_jl=args.jl_cut,
        enable_sfx=args.sfx,
        enable_drop=args.music_drop,
        enable_zoom=args.dynamic_zoom,
    )
    res = apply_edl_to_plan(plan_path, edl_obj, project_dir)
    emit(
        res,
        args.json,
        "离线 AI 导演 2.0 完成（%s）：%d 段 → %d 刀（%.1fs → %.1fs，%d 处 J/L-Cut，%d 处音效，%d 处音乐骤停）"
        % (
            res["preset_label"],
            res["original_clips"],
            res["result_clips"],
            res["original_duration_sec"],
            res["result_duration_sec"],
            res["jl_cuts"],
            res["sfx_count"],
            res["music_drops"],
        ),
    )
    return 0


def cmd_restore(args):
    plan_path = os.path.abspath(args.plan)
    raw_backup = os.path.join(os.path.dirname(plan_path), "edit_plan.raw.json")
    if not os.path.isfile(raw_backup):
        fail(f"未找到原始粗剪备份：{raw_backup}", 1)
    shutil.copy2(raw_backup, plan_path)
    restored = read_json(plan_path)
    res = {"restored": True, "out": plan_path, "video_clips": len(restored.get("video", []))}
    emit(res, args.json, f"已还原原始粗剪计划（{res['video_clips']} 段）")
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="AI Director Fine-Cut Engine 2.0.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_prep = sub.add_parser("prepare", help="Extract contact sheets, real VAD speech islands & prompt")
    p_prep.add_argument("plan")
    p_prep.add_argument("--project-dir", default=None)
    p_prep.add_argument("--style", choices=list(STYLE_SPECS.keys()), default="drama_hook")
    p_prep.add_argument("--json", action="store_true")

    p_app = sub.add_parser("apply", help="Compile an AI Director cut_edl.json into 5-track edit_plan.json")
    p_app.add_argument("plan")
    p_app.add_argument("--edl", required=True)
    p_app.add_argument("--project-dir", default=None)
    p_app.add_argument("--json", action="store_true")

    p_auto = sub.add_parser("auto-edl", help="Offline 2.0 director cut (VAD + J/L-Cut + SFX + Silence Drop)")
    p_auto.add_argument("plan")
    p_auto.add_argument("--project-dir", default=None)
    p_auto.add_argument("--style", choices=list(STYLE_SPECS.keys()), default="drama_hook")
    p_auto.add_argument("--jl-cut", dest="jl_cut", action="store_true", default=True)
    p_auto.add_argument("--no-jl-cut", dest="jl_cut", action="store_false")
    p_auto.add_argument("--sfx", dest="sfx", action="store_true", default=True)
    p_auto.add_argument("--no-sfx", dest="sfx", action="store_false")
    p_auto.add_argument("--music-drop", dest="music_drop", action="store_true", default=True)
    p_auto.add_argument("--no-music-drop", dest="music_drop", action="store_false")
    p_auto.add_argument("--dynamic-zoom", dest="dynamic_zoom", action="store_true", default=True)
    p_auto.add_argument("--no-dynamic-zoom", dest="dynamic_zoom", action="store_false")
    p_auto.add_argument("--json", action="store_true")

    p_res = sub.add_parser("restore", help="Restore original rough-cut plan")
    p_res.add_argument("plan")
    p_res.add_argument("--json", action="store_true")

    args = parser.parse_args(argv)
    if args.cmd == "prepare":
        return cmd_prepare(args)
    if args.cmd == "apply":
        return cmd_apply(args)
    if args.cmd == "auto-edl":
        return cmd_auto_edl(args)
    return cmd_restore(args)


if __name__ == "__main__":
    sys.exit(main())
