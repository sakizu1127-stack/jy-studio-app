"""将 jy_sidecar.py + 11 个流水线脚本 + imageio_ffmpeg(内置 ffmpeg) + 8 个 SKILL.md
打包为单文件 jy-sidecar.exe，供 Tauri 2 NSIS 安装包随包分发（团队成员免装 Python/FFmpeg）。
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SIDECAR_DIR = ROOT / "sidecar"
RES_DIR = ROOT / "src-tauri" / "resources"
BUNDLED_SKILLS = SIDECAR_DIR / "bundled_skills"

SKILL_NAMES = [
    "jy-aigc-auto-pipeline",
    "jy-series-assets-pipeline",
    "jy-assets-prompt",
    "jy-scene-realism",
    "jy-character-texture-refine",
    "jy-director-screenplay",
    "jy-shortdrama-30s-pipeline-v4",
    "jy-ai-music-for-suno-prompt",
    "dreamina-canvas-cli",
]


def sync_bundled_skills() -> None:
    src_root = Path.home() / ".agents" / "skills"
    found = [name for name in SKILL_NAMES if (src_root / name / "SKILL.md").is_file()]
    if not found:
        existing = sum(1 for name in SKILL_NAMES if (BUNDLED_SKILLS / name / "SKILL.md").is_file())
        print(f"[build_sidecar] Using repo bundled_skills: {existing}/{len(SKILL_NAMES)}")
        return
    if BUNDLED_SKILLS.exists():
        shutil.rmtree(BUNDLED_SKILLS)
    BUNDLED_SKILLS.mkdir(parents=True, exist_ok=True)
    for name in found:
        dst_dir = BUNDLED_SKILLS / name
        dst_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_root / name / "SKILL.md", dst_dir / "SKILL.md")
    print(f"[build_sidecar] Synced bundled_skills: {len(found)}/{len(SKILL_NAMES)}")


def ensure_pyinstaller() -> None:
    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("[build_sidecar] Installing PyInstaller ...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "--quiet", "pyinstaller"])


def build() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ensure_pyinstaller()
    sync_bundled_skills()
    RES_DIR.mkdir(parents=True, exist_ok=True)

    sep = os.pathsep
    is_win = sys.platform.startswith("win")
    out_name = "jy-sidecar.exe" if is_win else "jy-sidecar"

    # 清理异构平台残留二进制，避免把 Windows exe 打进 macOS 包（或反之）
    stale_bin = RES_DIR / ("jy-sidecar" if is_win else "jy-sidecar.exe")
    if stale_bin.is_file():
        stale_bin.unlink()

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--name",
        "jy-sidecar",
        "--distpath",
        str(RES_DIR),
        "--workpath",
        str(SIDECAR_DIR / "build"),
        "--specpath",
        str(SIDECAR_DIR),
        "--add-data",
        f"{SIDECAR_DIR / 'pipeline_scripts'}{sep}pipeline_scripts",
        "--add-data",
        f"{BUNDLED_SKILLS}{sep}bundled_skills",
        "--collect-data",
        "imageio_ffmpeg",
        "--collect-all",
        "av",
        "--hidden-import",
        "av",
        "--hidden-import",
        "PIL",
        "--hidden-import",
        "PIL.Image",
        "--hidden-import",
        "PIL.ImageDraw",
        "--hidden-import",
        "PIL.ImageFont",
        "--hidden-import",
        "imageio_ffmpeg",
        "--hidden-import",
        "numpy",
        "--hidden-import",
        "uuid",
        "--hidden-import",
        "fractions",
        "--hidden-import",
        "argparse",
        "--hidden-import",
        "datetime",
        "--hidden-import",
        "hashlib",
        "--hidden-import",
        "shutil",
        "--hidden-import",
        "subprocess",
        "--hidden-import",
        "tempfile",
        "--hidden-import",
        "urllib.parse",
        "--hidden-import",
        "xml.etree.ElementTree",
        "--hidden-import",
        "xml.dom.minidom",
        "--hidden-import",
        "wave",
        "--hidden-import",
        "csv",
        "--hidden-import",
        "zipfile",
        str(SIDECAR_DIR / "jy_sidecar.py"),
    ]
    print(f"[build_sidecar] Building {out_name} ...")
    subprocess.check_call(cmd, cwd=str(SIDECAR_DIR))
    exe_path = RES_DIR / out_name
    if not exe_path.is_file():
        raise RuntimeError(f"Build failed, missing {exe_path}")
    if not is_win:
        os.chmod(exe_path, 0o755)
    size_mb = exe_path.stat().st_size / 1024 / 1024
    print(f"[build_sidecar] Build OK: {exe_path} ({size_mb:.1f} MB)")


if __name__ == "__main__":
    build()
