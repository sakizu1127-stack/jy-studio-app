import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
from fractions import Fraction

try:
    import imageio_ffmpeg
except ImportError:
    imageio_ffmpeg = None

STANDARD_FPS = [Fraction(24000, 1001), Fraction(24), Fraction(25), Fraction(30000, 1001),
                Fraction(30), Fraction(50), Fraction(60000, 1001), Fraction(60)]
NTSC_FPS = (Fraction(24000, 1001), Fraction(30000, 1001), Fraction(60000, 1001))
CJK_FONTS = [
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/Library/Fonts/Arial Unicode.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/simhei.ttf",
]


def fail(message, code=2):
    sys.stderr.write("error: %s\n" % message)
    sys.exit(code)


def emit(obj, as_json, text=None):
    if as_json:
        sys.stdout.write(json.dumps(obj, ensure_ascii=False, indent=2) + "\n")
    elif text is not None:
        sys.stdout.write(text + "\n")


def atomic_write_text(path, text, encoding="utf-8", mode=None):
    directory = os.path.dirname(os.path.abspath(path))
    os.makedirs(directory, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".tmp-")
    with os.fdopen(fd, "w", encoding=encoding, newline="") as handle:
        handle.write(text)
    if mode is not None:
        os.chmod(tmp, mode)
    os.replace(tmp, path)


def atomic_write_json(path, data, mode=None):
    atomic_write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n", mode=mode)


def read_json(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def parse_fps(text):
    value = Fraction(str(text).strip())
    if value <= 0:
        raise ValueError("fps must be positive: %s" % text)
    return value


def fps_str(value):
    value = Fraction(value)
    return "%d/%d" % (value.numerator, value.denominator)


def snap_fps(value):
    value = Fraction(value)
    nearest = min(STANDARD_FPS, key=lambda std: abs(value - std))
    return nearest if abs(float(value - nearest)) <= 0.01 * float(nearest) else value


def sec_to_frame(seconds, fps):
    return int(round(float(seconds) * float(fps)))


def frame_to_sec(frame, fps):
    return round(frame / float(fps), 6)


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def ffmpeg_exe():
    found = shutil.which("ffmpeg")
    if found:
        return found
    if imageio_ffmpeg is None:
        fail("no ffmpeg on PATH and imageio_ffmpeg is not installed", 2)
    return imageio_ffmpeg.get_ffmpeg_exe()


def id_prefix_match(stem, ident):
    if not stem.lower().startswith(ident.lower()):
        return False
    rest = stem[len(ident):]
    return not rest or not re.match(r"[A-Za-z0-9]", rest[0])


def cjk_font_path():
    for path in CJK_FONTS:
        if os.path.exists(path):
            return path
    return None
