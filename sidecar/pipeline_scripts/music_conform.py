"""Music analysis (numpy + PyAV) and conform/render of plan.music cues (ffmpeg binary).

Usage:
  music_conform.py analyze <audio> [--json]
  music_conform.py conform <plan.json> --out-dir DIR [--no-duck] [--target-lufs N] [--json]

Exit codes: 0 ok, 1 render or resolution failure, 2 usage or input error.
"""
import argparse
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import atomic_write_json, emit, fail, ffmpeg_exe, parse_fps, read_json, sec_to_frame, frame_to_sec  # noqa: E402

try:
    import av
except ImportError:
    fail("missing dependency: PyAV (python3 -m pip install av)")
try:
    import numpy as np
except ImportError:
    fail("missing dependency: numpy (python3 -m pip install numpy)")

ANALYSIS_RATE = 22050
N_FFT = 1024
HOP = 512
TOP_ONSETS = 200
BLOCK_FRAMES = 2048
DUCK = {"light": (2.0, 0.05), "medium": (4.0, 0.03), "heavy": (8.0, 0.02)}
ATTACK_MS = 20
RELEASE_MS = 500
TAIL_PAD = 4.0
OUT_RATE = 48000


def decode_mono(path):
    chunks = []
    with av.open(path) as container:
        stream = container.streams.audio[0]
        sample_rate = stream.codec_context.sample_rate
        channels = stream.codec_context.channels
        resampler = av.AudioResampler(format="fltp", layout="mono", rate=ANALYSIS_RATE)
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    samples = np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.float32)
    return samples, sample_rate, channels


def onset_envelope(x):
    window = np.hanning(N_FFT)
    padded = np.pad(x, (N_FFT // 2, N_FFT // 2))
    count = 1 + (len(padded) - N_FFT) // HOP
    flux = np.zeros(count)
    previous = None
    for start in range(0, count, BLOCK_FRAMES):
        stop = min(count, start + BLOCK_FRAMES)
        index = np.arange(N_FFT)[None, :] + HOP * np.arange(start, stop)[:, None]
        mag = np.abs(np.fft.rfft(padded[index] * window, axis=1))
        if previous is None:
            flux[1:stop] = np.maximum(0.0, np.diff(mag, axis=0)).sum(axis=1)
        else:
            stacked = np.vstack([previous[None, :], mag])
            flux[start:stop] = np.maximum(0.0, np.diff(stacked, axis=0)).sum(axis=1)
        previous = mag[-1]
    peak = flux.max()
    return flux / peak if peak > 0 else flux


def estimate_tempo(env, frame_rate):
    centred = env - env.mean()
    size = 1 << int(np.ceil(np.log2(2 * len(centred))))
    spectrum = np.fft.rfft(centred, size)
    acf = np.fft.irfft(spectrum * np.conj(spectrum))[:len(centred)]
    if acf[0] <= 0:
        return 0.0, 0.0
    low = int(np.floor(60.0 / 180.0 * frame_rate))
    high = int(np.ceil(60.0 / 60.0 * frame_rate))
    high = min(high, len(acf) - 2)
    if high <= low + 1:
        return 0.0, 0.0
    lag = low + int(np.argmax(acf[low:high + 1]))
    if 1 <= lag < len(acf) - 1:
        y0, y1, y2 = acf[lag - 1], acf[lag], acf[lag + 1]
        denom = y0 - 2 * y1 + y2
        shift = 0.5 * (y0 - y2) / denom if denom != 0 else 0.0
    else:
        shift = 0.0
    refined = lag + shift
    bpm = 60.0 * frame_rate / refined
    confidence = float(min(1.0, max(0.0, acf[lag] / acf[0])))
    return bpm, confidence


def beat_grid(env, frame_rate, bpm, duration):
    period = 60.0 / bpm
    best_phase, best_score = 0.0, -1.0
    steps = max(1, int(round(period * frame_rate)))
    for step in range(steps):
        phase = step / frame_rate
        times = np.arange(phase, duration, period)
        idx = np.clip(np.round(times * frame_rate).astype(int), 0, len(env) - 1)
        score = float(env[idx].sum()) if len(idx) else 0.0
        if score > best_score:
            best_phase, best_score = phase, score
    return [round(float(t), 3) for t in np.arange(best_phase, duration, period)]


def analyze_samples(x, sample_rate, channels):
    duration = len(x) / float(ANALYSIS_RATE)
    frame_rate = ANALYSIS_RATE / float(HOP)
    if len(x) < N_FFT * 2:
        return {"duration": round(duration, 3), "sample_rate": sample_rate, "channels": channels,
                "lead_silence": 0.0, "tail_silence": 0.0, "bpm": 0.0, "bpm_confidence": 0.0,
                "beats": [], "onsets": []}, np.zeros(0)
    peak = float(np.abs(x).max())
    loud_mask = np.abs(x) > peak * 0.01
    if loud_mask.any():
        first = int(np.argmax(loud_mask))
        last = len(x) - 1 - int(np.argmax(loud_mask[::-1]))
        lead = round(first / float(ANALYSIS_RATE), 3)
        tail = round(duration - last / float(ANALYSIS_RATE), 3)
    else:
        lead = tail = round(duration, 3)
    env = onset_envelope(x)
    bpm, confidence = estimate_tempo(env, frame_rate)
    beats = beat_grid(env, frame_rate, bpm, duration) if bpm > 0 else []
    peaks = [i for i in range(1, len(env) - 1) if env[i] > env[i - 1] and env[i] >= env[i + 1] and env[i] > 0.05]
    peaks = sorted(peaks, key=lambda i: -env[i])[:TOP_ONSETS]
    onsets = [{"t": round(i * HOP / float(ANALYSIS_RATE), 4), "strength": round(float(env[i]), 3)}
              for i in sorted(peaks)]
    result = {"duration": round(duration, 3), "sample_rate": sample_rate, "channels": channels,
              "lead_silence": lead, "tail_silence": tail, "bpm": round(bpm, 2),
              "bpm_confidence": round(confidence, 3), "beats": beats, "onsets": onsets}
    return result, env


def analyze_file(path):
    x, sample_rate, channels = decode_mono(path)
    return analyze_samples(x, sample_rate, channels)[0]


def pick_hit_source(onsets, record, hit_t, duration):
    offset = hit_t - record
    best = None
    for onset in onsets:
        if onset["t"] > 0.6 * duration:
            continue
        candidate = onset["t"] - offset
        if candidate < 0:
            continue
        if best is None or onset["strength"] > best["strength"]:
            best = {"strength": onset["strength"], "src_in": candidate}
    return best["src_in"] if best else None


def duck_chain(key_inputs, plan_items, record, length, file_index):
    parts, labels = [], []
    for n, (item, win_start, win_len, src_off) in enumerate(key_inputs):
        delay = int(round((win_start - record) * 1000))
        label = "k%d" % n
        parts.append("[%d:a]atrim=start=%.6f:duration=%.6f,asetpts=PTS-STARTPTS,aformat=channel_layouts=stereo,"
                     "adelay=%d|%d[%s]" % (file_index[item["file"]], src_off, win_len, delay, delay, label))
        labels.append("[%s]" % label)
    if len(labels) == 1:
        parts.append("%sapad[key]" % labels[0])
    else:
        parts.append("%samix=inputs=%d:duration=longest:normalize=0,apad[key]" % ("".join(labels), len(labels)))
    return parts


def dialogue_windows(plan, record, length):
    windows = []
    for item in plan.get("video", []):
        if not item.get("has_audio"):
            continue
        clip_start = item["record"]
        clip_len = item["src_out"] - item["src_in"]
        win_start = max(record, clip_start)
        win_end = min(record + length, clip_start + clip_len)
        if win_end - win_start <= 0:
            continue
        src_off = item["src_in"] + (win_start - clip_start)
        windows.append((item, win_start, win_end - win_start, src_off))
    return windows


def render_cue(entry, plan, out_dir, target_lufs, no_duck, ffmpeg):
    source = entry["source"]
    if not os.path.isfile(source):
        fail("music source missing for %s: %s" % (entry["cue"], source), 1)
    x, sample_rate, channels = decode_mono(source)
    analysis, _ = analyze_samples(x, sample_rate, channels)
    duration = analysis["duration"]
    if entry.get("src_in") is not None:
        src_in = float(entry["src_in"])
    elif entry.get("hit_t") is not None:
        found = pick_hit_source(analysis["onsets"], entry["record"], entry["hit_t"], duration)
        src_in = found if found is not None else max(0.0, analysis["lead_silence"] - 0.02)
    else:
        src_in = max(0.0, analysis["lead_silence"] - 0.02)
    length = float(entry["length"])
    available = max(0.0, duration - src_in)
    rendered = min(length, available)
    short_by = round(length - rendered, 3) if rendered < length else 0.0
    if rendered <= 0:
        fail("%s: no audio left after src_in %.3f" % (entry["cue"], src_in), 1)
    duck_mode = entry.get("duck", "medium")
    windows = []
    if not no_duck and duck_mode != "off":
        windows = dialogue_windows(plan, entry["record"], rendered)
    file_index = {}
    inputs = [source]
    for item, _, _, _ in windows:
        if item["file"] not in file_index:
            file_index[item["file"]] = len(inputs)
            inputs.append(item["file"])
    fade_in = float(entry.get("fade_in", 0.5))
    fade_out = float(entry.get("fade_out", 1.5))
    gain = float(entry.get("gain_db", 0) or 0)
    chain = ["[0:a]atrim=start=%.6f:duration=%.6f" % (src_in, rendered), "asetpts=PTS-STARTPTS",
             "aformat=sample_fmts=fltp:channel_layouts=stereo", "apad=pad_dur=%g" % TAIL_PAD,
             "loudnorm=I=%g:TP=-1.5:LRA=11" % target_lufs]
    if gain:
        chain.append("volume=%gdB" % gain)
    if fade_in > 0:
        chain.append("afade=t=in:st=0:d=%.3f" % min(fade_in, rendered))
    if fade_out > 0:
        out_len = min(fade_out, rendered)
        chain.append("afade=t=out:st=%.3f:d=%.3f" % (rendered - out_len, out_len))
    graph = [",".join(chain) + "[mus]"]
    if windows:
        ratio, threshold = DUCK.get(duck_mode, DUCK["medium"])
        graph += duck_chain(windows, plan, entry["record"], rendered, file_index)
        graph.append("[mus][key]sidechaincompress=threshold=%g:ratio=%g:attack=%d:release=%d[duck]"
                     % (threshold, ratio, ATTACK_MS, RELEASE_MS))
    else:
        graph.append("[mus]acopy[duck]")
    graph.append("[duck]atrim=duration=%.6f,asetpts=PTS-STARTPTS[out]" % rendered)
    out_path = os.path.join(out_dir, "%s.wav" % entry["cue"])
    command = [ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-y"]
    for path in inputs:
        command += ["-i", path]
    command += ["-filter_complex", ";".join(graph), "-map", "[out]", "-ar", str(OUT_RATE), "-ac", "2",
                "-c:a", "pcm_s16le", out_path]
    completed = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if completed.returncode != 0:
        sys.stderr.write(completed.stderr.decode("utf-8", "replace"))
        fail("ffmpeg failed for %s" % entry["cue"], 1)
    rendered_analysis = analyze_file(out_path)
    hit_error = None
    if entry.get("hit_t") is not None:
        expected = entry["hit_t"] - entry["record"]
        onsets = [o["t"] for o in rendered_analysis["onsets"]]
        if onsets:
            nearest = min(onsets, key=lambda t: abs(t - expected))
            hit_error = round(nearest - expected, 4)
    beats = rendered_analysis["beats"]
    beat_end = min(beats, key=lambda t: abs(t - rendered)) if beats else None
    report = {"source": source, "src_in": round(src_in, 6), "length": round(rendered, 6), "short_by": short_by,
              "bpm": analysis["bpm"], "nearest_beat_to_end": {"t": beat_end, "error": None if beat_end is None
                                                               else round(beat_end - rendered, 4)},
              "hit_error_s": hit_error, "duck": (duck_mode if windows else "off"), "file": out_path}
    return out_path, round(src_in, 6), round(rendered, 6), report


def cmd_analyze(args):
    if not os.path.isfile(args.audio):
        fail("audio not found: %s" % args.audio)
    result = analyze_file(args.audio)
    summary = "%.2fs  %g BPM (conf %.2f)  lead %.3fs  tail %.3fs  %d beats  %d onsets" % (
        result["duration"], result["bpm"], result["bpm_confidence"], result["lead_silence"],
        result["tail_silence"], len(result["beats"]), len(result["onsets"]))
    emit(result, args.json, summary)
    return 0


def cmd_conform(args):
    plan = read_json(args.plan)
    ffmpeg = ffmpeg_exe()
    os.makedirs(args.out_dir, exist_ok=True)
    report = {}
    entries = [e for e in plan.get("music", []) if e.get("source")]
    for entry in entries:
        out_path, src_in, length, detail = render_cue(entry, plan, args.out_dir, args.target_lufs,
                                                      args.no_duck, ffmpeg)
        entry["file"] = os.path.abspath(out_path)
        entry["src_in"] = src_in
        entry["length"] = length
        report[entry["cue"]] = detail
    report_path = os.path.join(args.out_dir, "conform_report.json")
    atomic_write_json(report_path, report)
    atomic_write_json(args.plan, plan)
    emit({"rendered": sorted(report), "report": report_path}, args.json,
         "rendered %d cue(s) -> %s" % (len(report), args.out_dir))
    return 0


def build_parser():
    parser = argparse.ArgumentParser(description="Analyse and conform music cues.")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("analyze")
    p.add_argument("audio")
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_analyze)
    p = sub.add_parser("conform")
    p.add_argument("plan")
    p.add_argument("--out-dir", required=True)
    p.add_argument("--no-duck", action="store_true")
    p.add_argument("--target-lufs", type=float, default=-20.0)
    p.add_argument("--json", action="store_true")
    p.set_defaults(func=cmd_conform)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
