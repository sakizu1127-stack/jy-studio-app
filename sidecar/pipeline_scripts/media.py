"""Media probing, checks, frame extraction, contact sheets and hard-cut detection (PyAV + Pillow + numpy).

Usage:
  media.py probe <file>... [--json]
  media.py check <file> [--kind video|image|audio] [--ratio W:H] [--ratio-tol 0.03]
                 [--min-duration S] [--max-duration S] [--min-width PX] [--json]
  media.py frame <video> --at head|tail|SECONDS --out PATH.png [--json]
  media.py sheet --out OUT.jpg [--cols N] [--cell 480] [--frames-per-video 6] [--no-label] <files>... [--json]
  media.py cuts <video> --out pacing.json [--start S] [--duration S] [--sample-fps 8] [--threshold auto|FLOAT] [--json]

Exit codes: 0 ok, 1 problems found or operation failed, 2 usage or input error.
"""
import argparse
import json
import math
import os
import sys
from fractions import Fraction

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import cjk_font_path, emit, fail, fps_str, sha256_file, snap_fps  # noqa: E402

try:
    import av
except ImportError:
    fail("missing dependency: PyAV (python3 -m pip install av)")
try:
    import numpy as np
except ImportError:
    fail("missing dependency: numpy (python3 -m pip install numpy)")
try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    fail("missing dependency: Pillow (python3 -m pip install pillow)")

IMAGE_EXT = (".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif")
ANALYSIS_SIZE = (64, 36)
SHEET_MAX_CELLS = 30
PROBE_KEYS = ["path", "kind", "size", "sha256", "duration", "video_duration", "fps", "fps_raw", "fps_float", "frames",
              "width", "height", "ratio_float", "video_codec", "has_audio", "audio_codec", "sample_rate", "channels"]


def video_streams(container):
    return [s for s in container.streams.video if not (s.disposition & av.stream.Disposition.attached_pic)]


def container_duration(container):
    if container.duration is not None:
        return round(container.duration / 1e6, 3)
    for stream in container.streams:
        if stream.duration is not None and stream.time_base is not None:
            return round(float(stream.duration * stream.time_base), 3)
    return None


def video_duration_of(stream, container, own_frames, raw_rate):
    if stream.duration is not None and stream.time_base is not None:
        return round(float(stream.duration * stream.time_base), 6)
    if own_frames and raw_rate:
        return round(own_frames / float(raw_rate), 6)
    return container_duration(container)


def probe_file(path):
    info = {key: None for key in PROBE_KEYS}
    info.update({"path": os.path.abspath(path), "kind": "unknown", "size": os.path.getsize(path),
                 "sha256": sha256_file(path), "has_audio": False})
    try:
        with Image.open(path) as image:
            info.update({"kind": "image", "width": image.width, "height": image.height,
                         "ratio_float": round(image.width / image.height, 6)})
        return info
    except OSError:
        pass
    try:
        container = av.open(path)
    except (av.error.FFmpegError, OSError):
        return info
    with container:
        info["duration"] = container_duration(container)
        videos = video_streams(container)
        audios = list(container.streams.audio)
        if videos:
            stream = videos[0]
            raw = stream.average_rate or stream.base_rate
            snapped = snap_fps(Fraction(raw)) if raw else None
            info.update({"kind": "video", "width": stream.codec_context.width,
                         "height": stream.codec_context.height, "video_codec": stream.codec_context.name})
            if snapped:
                info.update({"fps": fps_str(snapped), "fps_raw": fps_str(raw), "fps_float": float(snapped)})
                frames = stream.frames or 0
                info["frames"] = frames if frames else int(math.floor((info["duration"] or 0) * float(snapped) + 1e-6))
            info["video_duration"] = video_duration_of(stream, container, stream.frames or 0, raw)
            info["ratio_float"] = round(info["width"] / info["height"], 6) if info["height"] else None
        elif audios:
            info["kind"] = "audio"
        if audios:
            audio = audios[0]
            info.update({"has_audio": True, "audio_codec": audio.codec_context.name,
                         "sample_rate": audio.codec_context.sample_rate,
                         "channels": audio.codec_context.channels})
    return info


def frame_at(container, stream, target):
    """Seek to the keyframe at or before target, decode forward; the last frame when the stream ends first."""
    try:
        container.seek(int(max(0.0, target) * 1000000), backward=True, any_frame=False)
    except av.error.FFmpegError:
        container.seek(0)
    last = None
    for frame in container.decode(stream):
        last = frame
        if (frame.time or 0.0) >= target - 1e-6:
            return frame
    return last


def decode_at(path, targets):
    """Frame at or after each target time (seeked per target); the last frame when a target lies past the end."""
    results = []
    with av.open(path) as container:
        stream = video_streams(container)[0]
        stream.thread_type = "AUTO"
        for target in sorted(targets):
            frame = frame_at(container, stream, target)
            if frame is not None:
                results.append((target, frame))
    return results


def tail_frame(path):
    with av.open(path) as container:
        stream = video_streams(container)[0]
        duration = container_duration(container) or 0.0
        start = max(0.0, duration - 2.0)
        if start > 0:
            container.seek(int(start * 1000000))
        last = None
        for frame in container.decode(stream):
            last = frame
    return last


def sample_frames(path, count, duration):
    targets = [duration * (i + 0.5) / count for i in range(count)]
    return decode_at(path, targets)


def gray_small(image):
    return np.asarray(image.convert("L").resize(ANALYSIS_SIZE), dtype=np.float64)


def audio_peak(path):
    peak = 0.0
    with av.open(path) as container:
        if not container.streams.audio:
            return None
        stream = container.streams.audio[0]
        for frame in container.decode(stream):
            data = frame.to_ndarray()
            scale = 32768.0 if data.dtype == np.int16 else 1.0
            peak = max(peak, float(np.abs(data).max()) / scale)
    return peak


def check_file(path, kind=None, ratio=None, ratio_tol=0.03, min_duration=None, max_duration=None, min_width=None):
    if not os.path.exists(path):
        return {"ok": False, "problems": [{"code": "E_MISSING", "message": "file not found: %s" % path}],
                "probe": None}
    if os.path.getsize(path) == 0:
        return {"ok": False, "problems": [{"code": "E_EMPTY", "message": "zero-byte file"}], "probe": None}
    probe = probe_file(path)
    problems = []
    if probe["kind"] == "unknown":
        problems.append({"code": "E_DECODE", "message": "cannot decode as image, video or audio"})
        return {"ok": False, "problems": problems, "probe": probe}
    if kind and probe["kind"] != kind:
        problems.append({"code": "E_KIND", "message": "expected %s, found %s" % (kind, probe["kind"])})
    if ratio and probe["ratio_float"] is not None:
        w, h = (float(x) for x in ratio.split(":"))
        target = w / h
        if abs(probe["ratio_float"] / target - 1) > ratio_tol:
            problems.append({"code": "E_RATIO", "message": "ratio %.4f, expected %s" % (probe["ratio_float"], ratio)})
    duration = probe["duration"]
    if probe["kind"] in ("video", "audio") and duration is not None:
        if min_duration is not None and duration < min_duration:
            problems.append({"code": "E_DURATION", "message": "%.2fs is shorter than %.2fs" % (duration, min_duration)})
        if max_duration is not None and duration > max_duration:
            problems.append({"code": "E_DURATION", "message": "%.2fs is longer than %.2fs" % (duration, max_duration)})
    if min_width is not None and probe["width"] is not None and probe["width"] < min_width:
        problems.append({"code": "E_SMALL", "message": "width %d below %d" % (probe["width"], min_width)})
    if any(p["code"].startswith("E_") for p in problems):
        return {"ok": False, "problems": problems, "probe": probe}
    if probe["kind"] in ("video", "image"):
        if probe["kind"] == "image":
            with Image.open(path) as image:
                samples = [image.convert("RGB")]
        else:
            samples = [frame.to_image() for _, frame in sample_frames(path, 12, duration or 0.0)]
        if not samples:
            return {"ok": False, "problems": [{"code": "E_DECODE", "message": "no decodable frames"}], "probe": probe}
        lumas = [float(gray_small(img).mean()) / 255.0 for img in samples]
        dark = sum(1 for v in lumas if v * 255 < 16)
        if dark * 2 >= len(lumas):
            problems.append({"code": "W_BLACK", "message": "%d of %d sampled frames are near black" % (dark, len(lumas))})
        if probe["kind"] == "video" and (duration or 0) > 2.0 and len(samples) > 1:
            base = gray_small(samples[0])
            spread = max(float(np.abs(gray_small(img) - base).mean()) for img in samples[1:])
            if spread < 1.0:
                problems.append({"code": "W_FROZEN", "message": "sampled frames are nearly identical over %.1fs" % duration})
    if probe["kind"] == "video" and not probe["has_audio"]:
        problems.append({"code": "W_NO_AUDIO", "message": "video has no audio stream"})
    if probe["has_audio"]:
        peak = audio_peak(path)
        if peak is not None and peak < 10 ** (-60 / 20.0):
            problems.append({"code": "W_SILENT", "message": "audio peak below -60 dBFS"})
    return {"ok": not any(p["code"].startswith("E_") for p in problems), "problems": problems, "probe": probe}


def load_font(size):
    path = cjk_font_path()
    if path:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            return ImageFont.load_default()
    return ImageFont.load_default()


def fit_thumb(image, cell):
    thumb = image.convert("RGB")
    thumb.thumbnail((cell, cell))
    return thumb


def build_cells(files, frames_per_video, cell):
    cells = []
    for path in files:
        if not os.path.exists(path):
            fail("file not found: %s" % path)
        probe = probe_file(path)
        stem = os.path.splitext(os.path.basename(path))[0]
        if probe["kind"] == "image":
            with Image.open(path) as image:
                cells.append((fit_thumb(image, cell), stem))
        elif probe["kind"] == "video":
            for when, frame in sample_frames(path, frames_per_video, probe["duration"] or 0.0):
                cells.append((fit_thumb(frame.to_image(), cell), "%s @ %.1fs" % (stem, when)))
        else:
            sys.stderr.write("warning: skipping %s (not image or video)\n" % path)
    return cells


def fit_label(draw, font, text, width):
    if draw.textlength(text, font=font) <= width:
        return text
    while text and draw.textlength(text + "…", font=font) > width:
        text = text[:-1]
    return text + "…"


def render_page(cells, cols, cell, label):
    label_h = 30 if label else 0
    rows = int(math.ceil(len(cells) / float(cols)))
    canvas = Image.new("RGB", (cols * cell, rows * (cell + label_h)), (24, 24, 24))
    draw = ImageDraw.Draw(canvas)
    font = load_font(20)
    for index, (image, text) in enumerate(cells):
        col, row = index % cols, index // cols
        x, y = col * cell, row * (cell + label_h)
        canvas.paste(image, (x + (cell - image.width) // 2, y + (cell - image.height) // 2))
        if label:
            draw.text((x + 6, y + cell + 4), fit_label(draw, font, text, cell - 12), fill=(235, 235, 235), font=font)
    return canvas


def cmd_probe(args):
    results = []
    for path in args.files:
        if not os.path.exists(path):
            fail("file not found: %s" % path)
        results.append(probe_file(path))
    lines = ["%-6s %-8s %-9s %-10s %s" % (r["kind"], r["fps"] or "-",
                                          "%sx%s" % (r["width"], r["height"]) if r["width"] else "-",
                                          r["duration"], r["path"]) for r in results]
    emit(results, args.json, "\n".join(lines))
    return 0


def cmd_check(args):
    result = check_file(args.file, args.kind, args.ratio, args.ratio_tol, args.min_duration,
                        args.max_duration, args.min_width)
    lines = ["ok" if result["ok"] else "FAILED"] + ["  %s %s" % (p["code"], p["message"]) for p in result["problems"]]
    emit(result, args.json, "\n".join(lines))
    return 0 if result["ok"] else 1


def cmd_frame(args):
    if args.at == "head":
        frames = decode_at(args.video, [0.0])
        when, frame = frames[0]
    elif args.at == "tail":
        frame = tail_frame(args.video)
        if frame is None:
            fail("no decodable frame in %s" % args.video, 1)
        when = frame.time
    else:
        try:
            seconds = float(args.at)
        except ValueError:
            fail("--at must be head, tail or seconds")
        frames = decode_at(args.video, [seconds])
        if not frames:
            fail("no frame at %ss" % seconds, 1)
        when, frame = frames[0]
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    frame.to_image().save(args.out)
    result = {"path": os.path.abspath(args.out), "time": round(float(frame.time or when or 0.0), 3)}
    emit(result, args.json, "%s @ %.3fs" % (result["path"], result["time"]))
    return 0


def cmd_sheet(args):
    cells = build_cells(args.files, args.frames_per_video, args.cell)
    if not cells:
        fail("no image or video cells to draw", 1)
    base, ext = os.path.splitext(os.path.abspath(args.out))
    ext = ext or ".jpg"
    pages = [cells[i:i + SHEET_MAX_CELLS] for i in range(0, len(cells), SHEET_MAX_CELLS)]
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    written = []
    for number, page in enumerate(pages, 1):
        path = base + ext if len(pages) == 1 else "%s_%02d%s" % (base, number, ext)
        render_page(page, args.cols, args.cell, not args.no_label).convert("RGB").save(path, quality=90)
        written.append(path)
    emit({"written": written, "cells": len(cells)}, args.json, "\n".join(written))
    return 0


def detect_cuts(path, start, duration, sample_fps, threshold):
    step = 1.0 / sample_fps
    samples, times = [], []
    with av.open(path) as container:
        stream = video_streams(container)[0]
        stream.thread_type = "AUTO"
        if start > 0:
            container.seek(int(start * 1000000))
        end = start + duration if duration else None
        next_t = start
        for frame in container.decode(stream):
            when = frame.time or 0.0
            if when < start - 1e-6:
                continue
            if end is not None and when >= end:
                break
            if when + 1e-6 < next_t:
                continue
            small = np.asarray(frame.reformat(width=ANALYSIS_SIZE[0], height=ANALYSIS_SIZE[1], format="rgb24")
                               .to_ndarray(), dtype=np.float64)
            samples.append(small)
            times.append(when)
            next_t = when + step
        analyzed_end = times[-1] if times else start
    if len(samples) < 2:
        return [], 0.0, start, analyzed_end, None
    diffs = np.array([np.abs(samples[i + 1] - samples[i]).mean() for i in range(len(samples) - 1)])
    if threshold == "auto":
        med = float(np.median(diffs))
        mad = float(np.median(np.abs(diffs - med)))
        limit = max(med + 6 * 1.4826 * mad, 25.0)
        method_thr = "auto(median+6*MAD, floor 25)"
    else:
        limit = float(threshold)
        method_thr = "fixed(%.2f)" % limit
    cuts = []
    for i, value in enumerate(diffs):
        if value > limit:
            when = (times[i] + times[i + 1]) / 2.0
            if not cuts or when - cuts[-1] > 0.3:
                cuts.append(round(when, 3))
    return cuts, limit, times[0], times[-1], method_thr


def cmd_cuts(args):
    if args.threshold != "auto":
        try:
            float(args.threshold)
        except ValueError:
            fail("--threshold must be auto or a number")
    cuts, limit, first, last, method_thr = detect_cuts(args.video, args.start, args.duration, args.sample_fps,
                                                       args.threshold)
    bounds = [round(first, 3)] + cuts + [round(last, 3)]
    lengths = np.array([bounds[i + 1] - bounds[i] for i in range(len(bounds) - 1)], dtype=np.float64)
    if lengths.size:
        stats = {"mean": round(float(lengths.mean()), 3), "median": round(float(np.median(lengths)), 3),
                 "min": round(float(lengths.min()), 3), "max": round(float(lengths.max()), 3),
                 "p10": round(float(np.percentile(lengths, 10)), 3), "p90": round(float(np.percentile(lengths, 90)), 3)}
    else:
        stats = {}
    result = {"analyzed": {"start": round(args.start, 3), "duration": round(last - first, 3)},
              "cuts": cuts, "shot_count": len(cuts) + 1, "shot_lengths": stats,
              "method": "hard cuts: rgb %dx%d mean-abs frame diff at %g fps, threshold %s" % (
                  ANALYSIS_SIZE[0], ANALYSIS_SIZE[1], args.sample_fps, method_thr or "n/a")}
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    emit(result, args.json, "%d cuts, %d shots -> %s" % (len(cuts), len(cuts) + 1, args.out))
    return 0


def positive_float(text):
    value = float(text)
    if value <= 0:
        raise argparse.ArgumentTypeError("must be positive")
    return value


def build_parser():
    parser = argparse.ArgumentParser(description="Media probe, check, frame, sheet and cut detection.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("probe")
    p.add_argument("files", nargs="+")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_probe)

    p = sub.add_parser("check")
    p.add_argument("file")
    p.add_argument("--kind", choices=["video", "image", "audio"])
    p.add_argument("--ratio")
    p.add_argument("--ratio-tol", type=float, default=0.03)
    p.add_argument("--min-duration", type=float)
    p.add_argument("--max-duration", type=float)
    p.add_argument("--min-width", type=int)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_check)

    p = sub.add_parser("frame")
    p.add_argument("video")
    p.add_argument("--at", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_frame)

    p = sub.add_parser("sheet")
    p.add_argument("files", nargs="+")
    p.add_argument("--out", required=True)
    p.add_argument("--cols", type=int, default=5)
    p.add_argument("--cell", type=int, default=480)
    p.add_argument("--frames-per-video", type=int, default=6)
    p.add_argument("--no-label", action="store_true")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_sheet)

    p = sub.add_parser("cuts")
    p.add_argument("video")
    p.add_argument("--out", required=True)
    p.add_argument("--start", type=float, default=0.0)
    p.add_argument("--duration", type=float, default=None)
    p.add_argument("--sample-fps", type=positive_float, default=8.0)
    p.add_argument("--threshold", default="auto")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_cuts)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
