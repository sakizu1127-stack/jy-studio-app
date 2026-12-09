"""Export an edit plan as FCP7 XML (xmeml v5) for Premiere Pro / DaVinci Resolve import.

Usage:
  export_xml.py <plan.json> --out FILE.xml [--json]

V1 carries the video clips; each has a linked stereo pair on A1+A2 when the source has audio.
Music cues go on A3+A4 as stereo pairs. Each file is defined once; later uses are references.

Exit codes: 0 ok, 1 invalid plan, 2 usage or input error.
"""
import argparse
import os
import sys
import xml.etree.ElementTree as ET
from fractions import Fraction
from urllib.parse import quote

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _common import emit, fail, parse_fps, read_json, sec_to_frame  # noqa: E402

AUDIO_RATE = 48000


def timebase_of(fps):
    return int(round(float(fps)))


def ntsc_of(fps):
    return "TRUE" if fps in (Fraction(24000, 1001), Fraction(30000, 1001), Fraction(60000, 1001)) else "FALSE"


def file_url(path):
    p = os.path.abspath(path).replace("\\", "/")
    if not p.startswith("/"):
        p = "/" + p
    return "file://localhost" + quote(p, safe="/:")


def sub(parent, tag, text=None):
    node = ET.SubElement(parent, tag)
    if text is not None:
        node.text = str(text)
    return node


def rate_node(parent, fps):
    rate = sub(parent, "rate")
    sub(rate, "timebase", timebase_of(fps))
    sub(rate, "ntsc", ntsc_of(fps))
    return rate


def timecode_node(parent, fps, start_tc):
    tc = sub(parent, "timecode")
    rate_node(tc, fps)
    sub(tc, "string", start_tc)
    hh, mm, ss, ff = (int(p) for p in start_tc.split(":"))
    tb = timebase_of(fps)
    sub(tc, "frame", ((hh * 60 + mm) * 60 + ss) * tb + ff)
    sub(tc, "displayformat", "NDF")
    return tc


class Exporter:
    def __init__(self, plan):
        self.plan = plan
        self.fps = parse_fps(plan["timeline"]["fps"])
        self.file_ids = {}
        self.defined = set()
        self.counter = 0

    def file_element(self, parent, path, frames, has_video, has_audio, dims=None):
        key = os.path.abspath(path)
        if key in self.defined:
            ET.SubElement(parent, "file", {"id": self.file_ids[key]})
            return
        self.counter += 1
        fid = "file-%d" % self.counter
        self.file_ids[key] = fid
        self.defined.add(key)
        node = ET.SubElement(parent, "file", {"id": fid})
        sub(node, "name", os.path.basename(key))
        sub(node, "pathurl", file_url(key))
        rate_node(node, self.fps)
        sub(node, "duration", frames)
        timecode_node(node, self.fps, "00:00:00:00")
        media = sub(node, "media")
        if has_video:
            video = sub(media, "video")
            sc = sub(video, "samplecharacteristics")
            rate_node(sc, self.fps)
            if dims and dims[0] and dims[1]:
                sub(sc, "width", dims[0])
                sub(sc, "height", dims[1])
        if has_audio:
            audio = sub(media, "audio")
            sub(audio, "channelcount", 2)
            sub(audio, "samplecharacteristics", None)

    def clip(self, track_el, clip_id, name, path, start, end, src_in, src_out, duration, link_ids, track_index,
             media_type, has_video, has_audio, channel=None, dims=None):
        item = ET.SubElement(track_el, "clipitem", {"id": clip_id})
        sub(item, "name", name)
        sub(item, "duration", duration)
        rate_node(item, self.fps)
        sub(item, "start", start)
        sub(item, "end", end)
        sub(item, "in", src_in)
        sub(item, "out", src_out)
        self.file_element(item, path, duration, has_video, has_audio, dims)
        if channel is not None:
            source = sub(item, "sourcetrack")
            sub(source, "mediatype", media_type)
            sub(source, "trackindex", channel)
        for ref_id, ref_type, ref_track, ref_index in link_ids:
            link = sub(item, "link")
            sub(link, "linkclipref", ref_id)
            sub(link, "mediatype", ref_type)
            sub(link, "trackindex", ref_track)
            sub(link, "clipindex", ref_index)
        return item


def build_xml(plan):
    ex = Exporter(plan)
    fps = ex.fps
    tl = plan["timeline"]
    root = ET.Element("xmeml", {"version": "5"})
    seq = sub(root, "sequence")
    sub(seq, "name", tl["name"])
    video_items = plan["video"]
    music = [m for m in plan.get("music", []) if m.get("file") or m.get("source")]
    end_frame = 0
    for item in video_items:
        end_frame = max(end_frame, sec_to_frame(item["record"], fps) + sec_to_frame(item["src_out"] - item["src_in"], fps))
    for cue in music:
        end_frame = max(end_frame, sec_to_frame(cue["record"], fps) + sec_to_frame(cue["length"], fps))
    sub(seq, "duration", end_frame)
    rate_node(seq, fps)
    timecode_node(seq, fps, tl["start_tc"])
    media = sub(seq, "media")
    video = sub(media, "video")
    fmt = sub(video, "format")
    sc = sub(fmt, "samplecharacteristics")
    rate_node(sc, fps)
    sub(sc, "width", tl["width"])
    sub(sc, "height", tl["height"])
    sub(sc, "pixelaspectratio", "square")
    sub(sc, "fielddominance", "none")
    v_track = ET.SubElement(video, "track")
    audio = sub(media, "audio")
    sub(audio, "numOutputChannels", 2)
    audio_fmt = sub(audio, "format")
    asc = sub(audio_fmt, "samplecharacteristics")
    sub(asc, "depth", 16)
    sub(asc, "samplerate", AUDIO_RATE)
    tracks = {n: ET.SubElement(audio, "track") for n in (1, 2, 3, 4)}

    for index, item in enumerate(video_items, 1):
        start = sec_to_frame(item["record"], fps)
        src_in = sec_to_frame(item["src_in"], fps)
        src_out = sec_to_frame(item["src_out"], fps)
        length = src_out - src_in
        duration = sec_to_frame(item["duration"], fps)
        has_audio = bool(item.get("has_audio"))
        vid = "clipitem-v%d" % index
        a1 = "clipitem-a1-%d" % index
        a2 = "clipitem-a2-%d" % index
        video_links = [(a1, "audio", 1, index), (a2, "audio", 2, index)] if has_audio else []
        ex.clip(v_track, vid, item["id"], item["file"], start, start + length, src_in, src_out, duration,
                video_links, 1, "video", True, has_audio, dims=(item.get("width"), item.get("height")))
        if has_audio:
            pair_links = [(vid, "video", 1, index), (a2, "audio", 2, index)]
            ex.clip(tracks[1], a1, item["id"], item["file"], start, start + length, src_in, src_out, duration,
                    pair_links, 1, "audio", False, True, channel=1)
            pair_links = [(vid, "video", 1, index), (a1, "audio", 1, index)]
            ex.clip(tracks[2], a2, item["id"], item["file"], start, start + length, src_in, src_out, duration,
                    pair_links, 2, "audio", False, True, channel=2)

    for index, cue in enumerate(music, 1):
        using_conformed = bool(cue.get("file") and os.path.isfile(cue["file"]))
        path = cue["file"] if using_conformed else cue["source"]
        start = sec_to_frame(cue["record"], fps)
        length = sec_to_frame(cue["length"], fps)
        src_in = 0 if using_conformed else sec_to_frame(cue.get("src_in") or 0.0, fps)
        left, right = "clipitem-m3-%d" % index, "clipitem-m4-%d" % index
        ex.clip(tracks[3], left, cue["cue"], path, start, start + length, src_in, src_in + length, src_in + length,
                [(right, "audio", 4, index)], 3, "audio", False, True, channel=1)
        ex.clip(tracks[4], right, cue["cue"], path, start, start + length, src_in, src_in + length, src_in + length,
                [(left, "audio", 3, index)], 4, "audio", False, True, channel=2)

    for marker in plan.get("markers", []):
        node = sub(seq, "marker")
        sub(node, "name", marker.get("name", ""))
        sub(node, "comment", marker.get("note", ""))
        sub(node, "in", sec_to_frame(marker["t"], fps))
        sub(node, "out", -1)
    return root, {"video_clips": len(video_items),
                  "audio_clips": 2 * sum(1 for it in video_items if it.get("has_audio")) + 2 * len(music),
                  "music_cues": len(music), "sequence_duration_frames": end_frame}


def main(argv=None):
    parser = argparse.ArgumentParser(description="Export an edit plan as FCP7 XML.")
    parser.add_argument("plan")
    parser.add_argument("--out", required=True)
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args(argv)
    plan = read_json(args.plan)
    for key in ("timeline", "video"):
        if key not in plan:
            fail("plan missing %s" % key, 1)
    root, counts = build_xml(plan)
    body = ET.tostring(root, encoding="utf-8")
    header = b'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n'
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "wb") as handle:
        handle.write(header + body + b"\n")
    result = dict(counts, out=os.path.abspath(args.out))
    emit(result, args.json, "wrote %s (%d video, %d audio clipitems, %d music)" % (
        result["out"], counts["video_clips"], counts["audio_clips"], counts["music_cues"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
