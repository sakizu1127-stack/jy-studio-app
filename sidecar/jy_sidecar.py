"""JY Studio Python Sidecar 统一调度入口。

用法：
  jy_sidecar.py <module> [args...]
  支持模块：
    - scan <project_dir>           扫描整个项目目录并输出完整 JSON 快照
    - list-skills                  查找并返回本机已安装的精鹰流水线 Skills 清单
    - read-skill <skill_name>      读取指定 Skill 的 SKILL.md 完整内容
    - state / preflight / media / edit_plan / ai_rough_cut / export_otioz / export_xml /
      resolve_build / music_conform / sheet_local / bind_refs / checks
                                   透传调用对应的 jy-aigc-auto-pipeline 脚本
"""
from __future__ import annotations

import csv
import glob
import hashlib
import io
import json
import os
import re
import runpy
import subprocess
import sys
from pathlib import Path

# 保证 Windows 控制台与管道统一使用 UTF-8
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ALLOWED_SCRIPTS = {
    "state",
    "preflight",
    "media",
    "edit_plan",
    "ai_rough_cut",
    "ai_director_cut",
    "export_otioz",
    "export_xml",
    "resolve_build",
    "music_conform",
    "sheet_local",
    "bind_refs",
    "checks",
}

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


def resource_root() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent


def scripts_dir() -> Path:
    # 优先使用内置随包分发的 scripts，保证团队分发的一致性；也支持环境变量覆盖
    override = os.environ.get("JY_PIPELINE_SCRIPTS_DIR")
    if override and Path(override).is_dir():
        return Path(override)
    bundled = resource_root() / "pipeline_scripts"
    if bundled.is_dir():
        return bundled
    fallback = Path.home() / ".agents" / "skills" / "jy-aigc-auto-pipeline" / "scripts"
    return fallback


def find_skill_roots() -> list[Path]:
    home = Path.home()
    candidates = [
        home / ".agents" / "skills",
        home / ".codex" / "skills",
        home / ".claude" / "skills",
        home / ".gemini" / "config" / "plugins" / "migrated-settings" / "skills",
        resource_root() / "bundled_skills",
    ]
    return [p for p in candidates if p.is_dir()]


def locate_skill(name: str) -> Path | None:
    for root in find_skill_roots():
        p = root / name / "SKILL.md"
        if p.is_file():
            return p
    return None


def safe_read_json(path: Path):
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def safe_read_text(path: Path, max_bytes: int = 250_000) -> str:
    if not path.is_file():
        return ""
    try:
        raw = path.read_bytes()
        if len(raw) > max_bytes:
            return raw[:max_bytes].decode("utf-8", errors="replace") + "\n\n...（文件较大，已截断预览）"
        return raw.decode("utf-8", errors="replace")
    except Exception:
        return ""


def list_files(base: Path, exts: tuple[str, ...] | None = None) -> list[dict]:
    if not base.is_dir():
        return []
    out = []
    skip_dirs = {".versions", "_versions", "_raw", "__pycache__", ".git"}
    for root, dirs, files in os.walk(base):
        dirs[:] = sorted(d for d in dirs if d not in skip_dirs and not d.startswith("."))
        for fn in sorted(files):
            lower = fn.lower()
            if fn.startswith(".") or ".prev." in lower or ".__cand_" in lower:
                continue
            p = Path(root) / fn
            if exts and p.suffix.lower() not in exts:
                continue
            try:
                st = p.stat()
                out.append({
                    "name": p.name,
                    "stem": p.stem,
                    "rel": str(p.relative_to(base)).replace("\\", "/"),
                    "path": str(p.resolve()),
                    "size": st.st_size,
                    "mtime": st.st_mtime,
                    "ext": p.suffix.lower(),
                })
            except OSError:
                continue
    return out


def parse_csv_sheets(sheets_dir: Path) -> list[dict]:
    if not sheets_dir.is_dir():
        return []
    tables = []
    for p in sorted(sheets_dir.glob("*.csv")):
        try:
            text = p.read_text(encoding="utf-8-sig")
            reader = csv.DictReader(io.StringIO(text))
            rows = list(reader)
            tables.append({
                "name": p.name,
                "path": str(p.resolve()),
                "columns": reader.fieldnames or [],
                "rows": rows,
            })
        except Exception as exc:
            tables.append({
                "name": p.name,
                "path": str(p.resolve()),
                "columns": [],
                "rows": [],
                "error": str(exc),
            })
    return tables


def cmd_scan(project_dir_str: str) -> int:
    proj = Path(project_dir_str).resolve()
    if not proj.is_dir():
        print(json.dumps({"ok": False, "error": f"项目目录不存在: {proj}"}, ensure_ascii=False))
        return 1

    state_data = safe_read_json(proj / "state" / "pipeline_state.json")
    manifest_data = safe_read_json(proj / "state" / "manifest.json")
    preflight_data = safe_read_json(proj / "state" / "preflight.json")
    edit_plan_data = safe_read_json(proj / "04_edit" / "edit_plan.json")
    timeline_actual = safe_read_json(proj / "04_edit" / "timeline_actual.json")
    cues_data = safe_read_json(proj / "05_music" / "cues.json")
    conform_report = safe_read_json(proj / "05_music" / "conformed" / "conform_report.json")

    # 最近 80 条日志
    logs = []
    log_path = proj / "state" / "log.jsonl"
    if log_path.is_file():
        lines = log_path.read_text(encoding="utf-8", errors="replace").splitlines()
        for line in lines[-80:]:
            line = line.strip()
            if not line:
                continue
            try:
                logs.append(json.loads(line))
            except Exception:
                pass

    img_exts = (".png", ".jpg", ".jpeg", ".webp", ".bmp")
    vid_exts = (".mp4", ".mov", ".mkv", ".webm")
    aud_exts = (".mp3", ".wav", ".flac", ".m4a", ".aac")

    # 资产提示词内容索引
    prompts_map = {}
    for f in list_files(proj / "01_assets" / "prompts", (".txt", ".md")):
        prompts_map[f["stem"]] = {
            **f,
            "content": safe_read_text(Path(f["path"]), 60_000),
        }

    # 剧本与导演稿列表
    scripts_list = list_files(proj / "00_input" / "script", (".md", ".txt", ".docx", ".pdf"))
    director_list = list_files(proj / "02_director", (".md", ".txt", ".json"))
    music_prompts = list_files(proj / "05_music" / "prompts", (".txt", ".md"))
    cue_sheet_md = safe_read_text(proj / "05_music" / "cue_sheet.md")
    ref_notes_md = safe_read_text(proj / "00_input" / "ref_film" / "ref_notes.md")

    result = {
        "ok": True,
        "project_dir": str(proj),
        "is_initialized": state_data is not None,
        "state": state_data,
        "manifest": manifest_data,
        "preflight": preflight_data,
        "edit_plan": edit_plan_data,
        "timeline_actual": timeline_actual,
        "cues": cues_data,
        "conform_report": conform_report,
        "logs": logs,
        "files": {
            "scripts": scripts_list,
            "ref_film": list_files(proj / "00_input" / "ref_film"),
            "ref_notes": ref_notes_md,
            "sheets": parse_csv_sheets(proj / "01_assets" / "sheets"),
            "asset_prompts": prompts_map,
            "scenes": list_files(proj / "01_assets" / "images" / "scenes", img_exts),
            "characters": list_files(proj / "01_assets" / "images" / "characters", img_exts),
            "props": list_files(proj / "01_assets" / "images" / "props", img_exts),
            "refined": list_files(proj / "01_assets" / "refined", img_exts),
            "review": list_files(proj / "01_assets" / "review", img_exts),
            "director": director_list,
            "video_prompts": list_files(proj / "03_video" / "prompts", (".txt", ".md")),
            "video_work": list_files(proj / "03_video" / "work"),
            "samples": list_files(proj / "03_video" / "samples", vid_exts),
            "finals": list_files(proj / "03_video" / "finals", vid_exts),
            "qc": list_files(proj / "03_video" / "qc", img_exts + (".json",)),
            "posmap": list_files(proj / "03_video" / "posmap", img_exts),
            "edit_exports": list_files(proj / "04_edit", (".otioz", ".xml", ".fcpxml", ".json")),
            "renders": list_files(proj / "04_edit" / "renders", vid_exts),
            "music_prompts": music_prompts,
            "music_inbox": list_files(proj / "05_music" / "inbox", aud_exts),
            "music_conformed": list_files(proj / "05_music" / "conformed", aud_exts),
            "cue_sheet": cue_sheet_md,
        },
    }
    print(json.dumps(result, ensure_ascii=False))
    return 0


def _extract_skill_version(skill_md: Path) -> str:
    txt = safe_read_text(skill_md, 1600)
    m = re.search(r"\bv\d+\.\d+(?:\.\d+)?\b", txt, flags=re.IGNORECASE)
    return m.group(0) if m else ""


def cmd_list_skills() -> int:
    bundled_root = (resource_root() / "bundled_skills").resolve()
    home = Path.home()
    codex_root = home / ".codex" / "skills"
    ext_root = home / ".agents" / "skills"
    items = []
    seen = set()

    def build_entry(name: str, p: Path | None, is_core: bool) -> dict:
        source = "missing"
        mtime = 0
        version = ""
        if p and p.is_file():
            try:
                p.resolve().relative_to(bundled_root)
                source = "bundled"
            except Exception:
                source = "external"
            try:
                mtime = int(p.stat().st_mtime)
            except Exception:
                mtime = 0
            version = _extract_skill_version(p)
        codex_md = codex_root / name / "SKILL.md"
        in_codex = codex_md.is_file()
        return {
            "name": name,
            "found": p is not None,
            "path": str(p) if p else None,
            "source": source,
            "mtime": mtime,
            "version": version,
            "is_core": is_core,
            "in_codex": in_codex,
            "codex_path": str(codex_md) if in_codex else None,
        }

    for name in SKILL_NAMES:
        seen.add(name)
        items.append(build_entry(name, locate_skill(name), True))

    # 扫描所有本机外部 Skill 目录（.agents / .codex / .claude / migrated），支持改名新版或自定义 Skill 下拉绑定
    extra_roots = [
        ext_root,
        codex_root,
        home / ".claude" / "skills",
        home / ".gemini" / "config" / "plugins" / "migrated-settings" / "skills",
    ]
    for root in extra_roots:
        if not root.is_dir():
            continue
        for child in sorted(root.iterdir(), key=lambda x: x.name.lower()):
            if not child.is_dir() or child.name.startswith(".") or child.name in seen:
                continue
            md = child / "SKILL.md"
            if md.is_file():
                seen.add(child.name)
                items.append(build_entry(child.name, md, False))

    print(json.dumps({
        "ok": True,
        "skills_home": str(ext_root),
        "skills": items,
    }, ensure_ascii=False))
    return 0


def _collect_skill_dirs(root_dir: Path, max_depth: int = 5) -> list[Path]:
    skip_names = {"__macosx", ".git", ".svn", "node_modules", "skills_backup", ".idea", "__pycache__"}
    found: list[Path] = []

    def walk(cur: Path, depth: int) -> None:
        if depth > max_depth or not cur.is_dir():
            return
        if (cur / "SKILL.md").is_file():
            found.append(cur)
            return
        for child in sorted(cur.iterdir(), key=lambda x: x.name.lower()):
            if not child.is_dir():
                continue
            if child.name.startswith(".") or child.name.lower() in skip_names:
                continue
            walk(child, depth + 1)

    walk(root_dir, 0)
    return found


def cmd_import_skills(source_path_str: str, targets_csv: str = "agents,codex,claude") -> int:
    import datetime
    import shutil
    import tempfile
    import zipfile

    src = Path(source_path_str).expanduser().resolve()
    if not src.exists():
        print(json.dumps({"ok": False, "error": f"所选路径不存在: {src}"}, ensure_ascii=False))
        return 1

    home = Path.home()
    target_map = {
        "agents": home / ".agents" / "skills",
        "codex": home / ".codex" / "skills",
        "claude": home / ".claude" / "skills",
    }
    wanted_keys = [k.strip().lower() for k in targets_csv.split(",") if k.strip().lower() in target_map]
    if not wanted_keys:
        wanted_keys = ["agents"]
    target_roots = [(k, target_map[k]) for k in wanted_keys]

    temp_ctx = None
    scan_root = src
    try:
        if src.is_file():
            if src.suffix.lower() != ".zip":
                print(json.dumps({"ok": False, "error": "仅支持导入文件夹或 .zip 压缩包"}, ensure_ascii=False))
                return 1
            temp_ctx = tempfile.TemporaryDirectory(prefix="jy_skill_import_")
            extract_root = Path(temp_ctx.name)
            with zipfile.ZipFile(src, "r") as zf:
                for info in zf.infolist():
                    raw_name = info.filename
                    # 兼容 Windows GBK 打包且未置 UTF-8 标记的 ZIP 中文路径
                    if not (info.flag_bits & 0x800):
                        try:
                            raw_name = raw_name.encode("cp437").decode("gbk")
                        except Exception:
                            try:
                                raw_name = raw_name.encode("cp437").decode("utf-8")
                            except Exception:
                                pass
                    rel = Path(raw_name)
                    if rel.is_absolute() or ".." in rel.parts:
                        continue
                    if any(part.lower() == "__macosx" for part in rel.parts):
                        continue
                    dest_p = (extract_root / rel).resolve()
                    try:
                        dest_p.relative_to(extract_root.resolve())
                    except Exception:
                        continue
                    if info.is_dir():
                        dest_p.mkdir(parents=True, exist_ok=True)
                    else:
                        dest_p.parent.mkdir(parents=True, exist_ok=True)
                        with zf.open(info, "r") as rf, open(dest_p, "wb") as wf:
                            shutil.copyfileobj(rf, wf)
            scan_root = extract_root

        skill_dirs = _collect_skill_dirs(scan_root)
        if not skill_dirs:
            print(json.dumps({
                "ok": False,
                "error": "未在所选文件夹或压缩包中找到包含 SKILL.md 的有效 Skill 目录，请确认选对了路径。",
            }, ensure_ascii=False))
            return 1

        ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        backup_root = home / ".agents" / "skills_backup" / ts
        backed_up_names: set[str] = set()
        backup_used = False

        imported_items = []
        ignore_fn = shutil.ignore_patterns(".DS_Store", "__pycache__", "*.pyc", ".git")

        for sdir in skill_dirs:
            skill_name = sdir.name.strip()
            if not skill_name or skill_name.startswith("."):
                continue
            ver = _extract_skill_version(sdir / "SKILL.md")
            existed_any = False

            for _, troot in target_roots:
                troot.mkdir(parents=True, exist_ok=True)
                dest = (troot / skill_name).resolve()
                # 防止用户误选目标目录本身原地覆盖自己导致删除
                if dest == sdir.resolve():
                    existed_any = True
                    continue
                if dest.exists():
                    existed_any = True
                    if skill_name not in backed_up_names:
                        backup_root.mkdir(parents=True, exist_ok=True)
                        shutil.copytree(dest, backup_root / skill_name, dirs_exist_ok=True, ignore=ignore_fn)
                        backed_up_names.add(skill_name)
                        backup_used = True
                    shutil.rmtree(dest, ignore_errors=False)
                shutil.copytree(sdir, dest, ignore=ignore_fn)

            imported_items.append({
                "name": skill_name,
                "version": ver,
                "action": "updated" if existed_any else "installed",
            })

        print(json.dumps({
            "ok": True,
            "count": len(imported_items),
            "imported": imported_items,
            "targets": [str(r) for _, r in target_roots],
            "backup_dir": str(backup_root) if backup_used else None,
        }, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"导入/更新 Skill 失败: {exc}"}, ensure_ascii=False))
        return 1
    finally:
        if temp_ctx is not None:
            try:
                temp_ctx.cleanup()
            except Exception:
                pass


def cmd_read_skill(name: str) -> int:
    p = locate_skill(name)
    if not p:
        print(json.dumps({"ok": False, "error": f"未找到 Skill: {name}"}, ensure_ascii=False))
        return 1
    content = safe_read_text(p, 500_000)
    print(json.dumps({"ok": True, "name": name, "path": str(p), "content": content}, ensure_ascii=False))
    return 0


def cmd_render_480p(project_dir_str: str) -> int:
    proj = Path(project_dir_str).resolve()
    plan_path = proj / "04_edit" / "edit_plan.json"
    if not plan_path.is_file():
        print(json.dumps({"ok": False, "error": f"未找到粗剪计划: {plan_path}，请先点击「构建粗剪计划」"}, ensure_ascii=False))
        return 1

    plan = safe_read_json(plan_path)
    if not plan or not plan.get("video"):
        print(json.dumps({"ok": False, "error": "粗剪计划中没有可用的视频片段"}, ensure_ascii=False))
        return 1

    import shutil
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        try:
            import imageio_ffmpeg
            ffmpeg_bin = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception as exc:
            print(json.dumps({"ok": False, "error": f"未找到内置 FFmpeg: {exc}"}, ensure_ascii=False))
            return 1

    videos = plan["video"]
    # 480p 竖屏目标尺寸（保证偶像素，兼容 H.264）
    first_w = int(videos[0].get("width") or 480)
    first_h = int(videos[0].get("height") or 854)
    target_w = first_w if first_w % 2 == 0 else first_w + 1
    target_h = first_h if first_h % 2 == 0 else first_h + 1
    fps_str = str(plan.get("timeline", {}).get("fps") or "24/1")

    # 收集可用的已对轨音乐轨
    music_tracks = []
    for m in plan.get("music") or []:
        mfile = m.get("file")
        if mfile and Path(mfile).is_file():
            music_tracks.append(m)

    renders_dir = proj / "04_edit" / "renders"
    renders_dir.mkdir(parents=True, exist_ok=True)
    proj_name = str(plan.get("project") or proj.name).strip() or "shortdrama"
    is_ai_cut = bool(plan.get("ai_cut"))
    if is_ai_cut:
        suffix = "480p_AI精剪成片_含配乐" if music_tracks else "480p_AI精剪成片"
    else:
        suffix = "480p成片_含配乐" if music_tracks else "480p粗剪成片"
    out_file = renders_dir / f"{proj_name}_{suffix}.mp4"

    cmd = [ffmpeg_bin, "-y"]
    filter_parts = []
    concat_inputs = []

    # 1. 输入每个视频片段并做精确裁剪、统一尺寸帧率（若含 AI 伪特写倍率则同步放大裁切）与立体声 48kHz
    for idx, clip in enumerate(videos):
        cpath = clip.get("file", "")
        if not Path(cpath).is_file():
            print(json.dumps({"ok": False, "error": f"视频片段文件缺失: {cpath}"}, ensure_ascii=False))
            return 1
        src_in = float(clip.get("src_in") or 0.0)
        src_out = float(clip.get("src_out") or clip.get("duration") or 0.0)
        dur = max(0.04, src_out - src_in)
        cmd.extend(["-ss", f"{src_in:.6f}", "-t", f"{dur:.6f}", "-i", cpath])

        zoom_scale = 1.0
        ct = clip.get("clip_transform")
        if isinstance(ct, dict) and isinstance(ct.get("scale"), dict):
            try:
                zoom_scale = max(1.0, min(1.5, float(ct["scale"].get("x", 1.0))))
            except Exception:
                zoom_scale = 1.0

        speed = float(clip.get("speed") or 1.0)
        speed = max(0.5, min(2.0, speed))
        pts_expr = f"setpts=(PTS-STARTPTS)/{speed:.4f}" if abs(speed - 1.0) >= 0.01 else "setpts=PTS-STARTPTS"

        if zoom_scale > 1.01:
            zw = int(round(target_w * zoom_scale))
            zh = int(round(target_h * zoom_scale))
            zw = zw if zw % 2 == 0 else zw + 1
            zh = zh if zh % 2 == 0 else zh + 1
            v_chain = (
                f"[{idx}:v]scale={zw}:{zh}:force_original_aspect_ratio=increase,"
                f"crop={target_w}:{target_h}:(iw-{target_w})/2:(ih-{target_h})*0.42,"
                f"{pts_expr},fps={fps_str},setsar=1,format=yuv420p[v{idx}]"
            )
        else:
            v_chain = (
                f"[{idx}:v]scale={target_w}:{target_h}:force_original_aspect_ratio=decrease,"
                f"pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2:black,"
                f"{pts_expr},fps={fps_str},setsar=1,format=yuv420p[v{idx}]"
            )
        filter_parts.append(v_chain)
        if clip.get("has_audio", True):
            atempo = f",atempo={speed:.4f}" if abs(speed - 1.0) >= 0.01 else ""
            filter_parts.append(
                f"[{idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo{atempo},"
                f"asetpts=PTS-STARTPTS[a{idx}]"
            )
        else:
            play_dur = dur / speed
            filter_parts.append(
                f"anullsrc=r=48000:cl=stereo,atrim=duration={play_dur:.6f},asetpts=PTS-STARTPTS[a{idx}]"
            )
        concat_inputs.append(f"[v{idx}][a{idx}]")

    n_vid = len(videos)
    filter_parts.append(f"{''.join(concat_inputs)}concat=n={n_vid}:v=1:a=1[vout][adiag]")

    # 2. 叠加已对轨配乐 WAV 与 AI SFX 音效 WAV 混音（保留原声响度不衰减）
    sfx_tracks = [s for s in (plan.get("sfx") or []) if s.get("file") and Path(s["file"]).is_file()]
    if music_tracks or sfx_tracks:
        mix_labels = ["[adiag]"]
        in_idx = n_vid
        for m_idx, m in enumerate(music_tracks):
            cmd.extend(["-i", m["file"]])
            delay_ms = max(0, int(round(float(m.get("record") or 0.0) * 1000.0)))
            filter_parts.append(
                f"[{in_idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                f"adelay={delay_ms}|{delay_ms}[m{m_idx}]"
            )
            mix_labels.append(f"[m{m_idx}]")
            in_idx += 1
        for s_idx, s in enumerate(sfx_tracks):
            cmd.extend(["-i", s["file"]])
            delay_ms = max(0, int(round(float(s.get("record") or 0.0) * 1000.0)))
            svol = max(0.05, min(1.0, float(s.get("volume") or 0.4)))
            filter_parts.append(
                f"[{in_idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,"
                f"volume={svol:.3f},adelay={delay_ms}|{delay_ms}[sx{s_idx}]"
            )
            mix_labels.append(f"[sx{s_idx}]")
            in_idx += 1
        filter_parts.append(
            f"{''.join(mix_labels)}amix=inputs={len(mix_labels)}:duration=first:dropout_transition=0:normalize=0,"
            f"alimiter=limit=0.95[aout]"
        )
        audio_map = "[aout]"
    else:
        audio_map = "[adiag]"

    cmd.extend([
        "-filter_complex",
        ";".join(filter_parts),
        "-map",
        "[vout]",
        "-map",
        audio_map,
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        str(out_file),
    ])

    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if proc.returncode != 0 or not out_file.is_file():
        print(json.dumps({
            "ok": False,
            "error": "FFmpeg 合成 480p 成片失败",
            "stderr": proc.stderr[-2000:],
        }, ensure_ascii=False))
        return 1

    size_bytes = out_file.stat().st_size
    print(json.dumps({
        "ok": True,
        "output": str(out_file),
        "size": size_bytes,
        "width": target_w,
        "height": target_h,
        "clips": n_vid,
        "music_tracks": len(music_tracks),
    }, ensure_ascii=False))
    return 0


def _run_dreamina_json(bin_path: str, args: list[str]) -> tuple[int, dict, str]:
    cmd = [bin_path] + args + ["--non-interactive", "--format", "json"]
    creationflags = 0x08000000 if sys.platform.startswith("win") else 0
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=creationflags,
    )
    raw_out = (proc.stdout or "").strip()
    raw_err = (proc.stderr or "").strip()
    parsed = {}
    for candidate in (raw_out, raw_err):
        if candidate.startswith("{"):
            try:
                parsed = json.loads(candidate)
                break
            except Exception:
                pass
    return proc.returncode, parsed, (raw_err or raw_out)


def cmd_sync_canvas_version(project_dir: str, file_path: str, dreamina_bin: str, asset_id: str = "") -> int:
    proj = Path(project_dir).resolve()
    target_file = Path(file_path).resolve()
    if not target_file.is_file():
        print(json.dumps({"ok": False, "error": f"图片文件不存在: {target_file}"}, ensure_ascii=False))
        return 1

    state_file = proj / "state" / "pipeline_state.json"
    manifest_file = proj / "state" / "manifest.json"
    if not state_file.is_file() or not manifest_file.is_file():
        print(json.dumps({"ok": True, "skipped": True, "reason": "项目尚未初始化状态或任务账本"}, ensure_ascii=False))
        return 0

    state = safe_read_json(state_file) or {}
    project_id = ((state.get("canvas") or {}).get("project_id") or "").strip()
    if not project_id:
        print(json.dumps({"ok": True, "skipped": True, "reason": "项目尚未绑定即梦画布"}, ensure_ascii=False))
        return 0

    manifest = safe_read_json(manifest_file) or {}
    raw_jobs = manifest.get("jobs")
    jobs_list = raw_jobs if isinstance(raw_jobs, list) else list((raw_jobs or {}).values())

    target_name = target_file.name.lower()
    target_stem = target_file.stem
    try:
        rel_target = target_file.relative_to(proj).as_posix().lower()
    except Exception:
        rel_target = target_file.as_posix().lower()

    inferred_id = asset_id.strip()
    if not inferred_id and "/refined/" in rel_target:
        clean_base = re.sub(r"(_TEX_BOARD.*|_REFINED_INSET.*|\.board$|\.sheet$)", "", target_stem, flags=re.IGNORECASE)
        if "tex_board" in target_name or target_name.endswith(".board.png") or target_name.endswith(".board.jpg"):
            inferred_id = f"{clean_base}.board"
        else:
            inferred_id = f"{clean_base}.sheet"

    matched_job = None
    # 第一轮：优先精确匹配 asset_id / inferred_id 或精确相对路径
    for j in jobs_list:
        if not isinstance(j, dict):
            continue
        jid = str(j.get("id") or "")
        jfile = str(j.get("file") or "").replace("\\", "/").lower()
        if (inferred_id and jid == inferred_id) or (jfile and jfile == rel_target):
            matched_job = j
            break

    # 第二轮：回退按文件名或 stem 匹配
    if not matched_job:
        for j in jobs_list:
            if not isinstance(j, dict):
                continue
            jid = str(j.get("id") or "")
            jfile = str(j.get("file") or "").replace("\\", "/")
            if (jfile and Path(jfile).name.lower() == target_name) or jid == target_stem:
                matched_job = j
                break

    if not matched_job or not matched_job.get("node_id"):
        print(json.dumps({"ok": True, "skipped": True, "reason": "该资产尚未绑定即梦画布节点"}, ensure_ascii=False))
        return 0

    old_node_id = str(matched_job["node_id"]).strip()

    # 1. 查询原节点坐标、生成配置与下游连线
    rc, show_data, err_msg = _run_dreamina_json(
        dreamina_bin,
        ["node", "show", "--node-id", old_node_id, "--project-id", project_id],
    )
    nodes = ((show_data.get("data") or {}).get("nodes") or [])
    if rc != 0 or not nodes or nodes[0].get("result") != "FOUND":
        print(json.dumps({"ok": False, "error": f"读取原画布节点 {old_node_id} 失败: {err_msg}"}, ensure_ascii=False))
        return 1

    old_node = nodes[0].get("node") or {}
    layout = old_node.get("layout") or {}
    pos_x = layout.get("x", 0)
    pos_y = layout.get("y", 0)
    title = old_node.get("title") or matched_job.get("id") or target_stem
    gen = old_node.get("generation") or {}
    downstream_ids = [str(x) for x in (old_node.get("downstreamNodeIds") or []) if x]

    # 2. 0 积分上传当前选中的本地版本图片为项目资源
    rc_up, up_data, err_up = _run_dreamina_json(
        dreamina_bin,
        ["resource", "upload", "--project-id", project_id, "--file", str(target_file), "--name", str(title)],
    )
    new_res_id = ((up_data.get("data") or {}).get("resourceId") or "").strip()
    if rc_up != 0 or not new_res_id:
        print(json.dumps({"ok": False, "error": f"上传所选版本到即梦画布失败: {err_up}"}, ensure_ascii=False))
        return 1

    # 3. 0 积分在原坐标 (x, y) 创建带该主选图片的节点（不传 --run，保留原提示词与上游引用）
    base_create = [
        "node", "create", "image",
        "--project-id", project_id,
        "--title", str(title),
        "--x", str(pos_x),
        "--y", str(pos_y),
        "--import-kind", "local_upload",
        "--resource-id", new_res_id,
    ]
    full_create = list(base_create)
    if gen.get("mode") and gen.get("prompt"):
        full_create += ["--mode", str(gen["mode"]), "--prompt", str(gen["prompt"])]
        if gen.get("model"):
            full_create += ["--model", str(gen["model"])]
        if gen.get("ratio"):
            full_create += ["--ratio", str(gen["ratio"])]
        if gen.get("resolution"):
            full_create += ["--resolution", str(gen["resolution"])]
        for ref_item in (gen.get("references") or []):
            rk = ref_item.get("kind") or "node"
            rid = ref_item.get("id")
            if rid and rk in ("node", "res"):
                full_create += ["--ref", f"{rk}:{rid}"]

    rc_cr, cr_data, err_cr = _run_dreamina_json(dreamina_bin, full_create)
    if rc_cr != 0:
        rc_cr, cr_data, err_cr = _run_dreamina_json(dreamina_bin, base_create)
    new_node_id = (((cr_data.get("data") or {}).get("node") or {}).get("nodeId") or "").strip()
    if rc_cr != 0 or not new_node_id:
        print(json.dumps({"ok": False, "error": f"创建同步画布节点失败: {err_cr}"}, ensure_ascii=False))
        return 1

    # 4. 0 积分自动重连全部下游节点（不传 --run）
    relinked = []
    relink_failed = []
    for down_id in downstream_ids:
        rc_d, d_show, _ = _run_dreamina_json(
            dreamina_bin,
            ["node", "show", "--node-id", down_id, "--project-id", project_id],
        )
        dnodes = ((d_show.get("data") or {}).get("nodes") or [])
        if rc_d != 0 or not dnodes or dnodes[0].get("result") != "FOUND":
            relink_failed.append(down_id)
            continue
        dnode = dnodes[0].get("node") or {}
        dtype = dnode.get("type")
        dgen = dnode.get("generation") or {}
        if dtype not in ("image", "video") or not dgen.get("mode"):
            continue
        old_token = f"{{{{node:{old_node_id}}}}}"
        new_token = f"{{{{node:{new_node_id}}}}}"
        new_prompt = str(dgen.get("prompt") or "").replace(old_token, new_token)

        edit_args = [
            "node", "edit", dtype,
            "--node-id", down_id,
            "--project-id", project_id,
            "--mode", str(dgen["mode"]),
            "--prompt", new_prompt,
        ]
        if dgen.get("model"):
            edit_args += ["--model", str(dgen["model"])]
        if dgen.get("ratio"):
            edit_args += ["--ratio", str(dgen["ratio"])]
        if dtype == "image" and dgen.get("resolution"):
            edit_args += ["--resolution", str(dgen["resolution"])]
        if dtype == "video" and dgen.get("durationSeconds"):
            edit_args += ["--duration", str(dgen["durationSeconds"])]

        for ref_item in (dgen.get("references") or []):
            rk = ref_item.get("kind") or "node"
            rid = str(ref_item.get("id") or "")
            if not rid or rk not in ("node", "res"):
                continue
            if rk == "node" and rid == old_node_id:
                rid = new_node_id
            edit_args += ["--ref", f"{rk}:{rid}"]

        rc_ed, _, _ = _run_dreamina_json(dreamina_bin, edit_args)
        if rc_ed == 0:
            relinked.append(down_id)
        else:
            relink_failed.append(down_id)

    # 5. 所有下游重连无失败时，按官方两步确认删除旧节点，保持画布整洁
    deleted_old = False
    if not relink_failed:
        rc_q, q_data, _ = _run_dreamina_json(
            dreamina_bin,
            ["node", "delete", "--project-id", project_id, "--node-id", old_node_id],
        )
        upd_id = (
            ((q_data.get("error") or {}).get("deletionConfirmation") or {}).get("updateId")
            or ((q_data.get("deletionConfirmation") or {}).get("updateId"))
            or ((q_data.get("data") or {}).get("updateId"))
            or ""
        )
        if upd_id:
            rc_cf, cf_data, _ = _run_dreamina_json(
                dreamina_bin,
                ["node", "delete", "confirm", "--project-id", project_id, "--node-id", old_node_id, "--update-id", upd_id],
            )
            del_token = ((cf_data.get("data") or {}).get("deleteConfirmationToken") or "").strip()
            if rc_cf == 0 and del_token:
                rc_del, _, _ = _run_dreamina_json(
                    dreamina_bin,
                    ["node", "delete", "--project-id", project_id, "--node-id", old_node_id, "--update-id", upd_id, "--delete-token", del_token],
                )
                deleted_old = (rc_del == 0)

    # 6. 同步更新本地 manifest.json 与提示词文本中的节点引用
    matched_job["node_id"] = new_node_id
    matched_job["resource_id"] = new_res_id
    try:
        st = target_file.stat()
        matched_job["file_size"] = st.st_size
        matched_job["file_mtime"] = st.st_mtime
        matched_job["sha256"] = hashlib.sha256(target_file.read_bytes()).hexdigest()
    except Exception:
        pass
    for j in jobs_list:
        if not isinstance(j, dict):
            continue
        for rk in ("refs_expected", "refs_saved", "refs"):
            arr = j.get(rk)
            if isinstance(arr, list):
                j[rk] = [new_node_id if x == old_node_id else x for x in arr]
    manifest_file.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    updated_files = 0
    for sub in ("01_assets/prompts", "01_assets/refined", "03_video/prompts", "03_video/work"):
        sdir = proj / sub
        if not sdir.is_dir():
            continue
        for tf in sdir.glob("*.txt"):
            try:
                txt = tf.read_text(encoding="utf-8")
                if old_node_id in txt:
                    tf.write_text(txt.replace(old_node_id, new_node_id), encoding="utf-8")
                    updated_files += 1
            except Exception:
                pass

    print(json.dumps({
        "ok": True,
        "old_node_id": old_node_id,
        "new_node_id": new_node_id,
        "resource_id": new_res_id,
        "relinked_count": len(relinked),
        "deleted_old": deleted_old,
        "updated_prompt_files": updated_files,
    }, ensure_ascii=False))
    return 0


def _run_lark_json(lark_bin: str, args: list[str], cwd: Path) -> tuple[int, dict, str]:
    env = dict(os.environ)
    env["LARKSUITE_CLI_NO_UPDATE_NOTIFIER"] = "1"
    env["LARKSUITE_CLI_NO_SKILLS_NOTIFIER"] = "1"
    env["PYTHONUTF8"] = "1"
    is_win = sys.platform.startswith("win")
    low = lark_bin.lower()
    if is_win and (low.endswith(".cmd") or low.endswith(".bat") or low == "lark-cli"):
        cmd = ["cmd", "/c", lark_bin] + args
    else:
        cmd = [lark_bin] + args
    creationflags = 0x08000000 if is_win else 0
    proc = subprocess.run(
        cmd,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
        creationflags=creationflags,
    )
    out = (proc.stdout or "").strip()
    err = (proc.stderr or "").strip()
    parsed: dict = {}
    for cand in (out, err):
        if cand.startswith("{"):
            try:
                parsed = json.loads(cand)
                break
            except Exception:
                pass
    return proc.returncode, parsed, (err or out)


def _prepare_feishu_thumb(src_img: Path, thumbs_dir: Path, key: str) -> str:
    from PIL import Image
    thumbs_dir.mkdir(parents=True, exist_ok=True)
    dest = thumbs_dir / f"{key}.jpg"
    with Image.open(src_img) as im:
        rgb = im.convert("RGB")
        w, h = rgb.size
        max_side = 1280
        if max(w, h) > max_side:
            scale = max_side / float(max(w, h))
            rgb = rgb.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
        rgb.save(dest, format="JPEG", quality=88, optimize=True)
    return f"./thumbs/{key}.jpg"


def _find_project_csv(proj: Path) -> Path | None:
    sdir = proj / "01_assets" / "sheets"
    if not sdir.is_dir():
        return None
    csvs = sorted(sdir.glob("*.csv"), key=lambda p: p.stat().st_mtime, reverse=True)
    return csvs[0] if csvs else None


def _col_letter(idx_0: int) -> str:
    res = ""
    n = idx_0 + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        res = chr(65 + rem) + res
    return res


def cmd_feishu_sync_push(project_dir: str, lark_bin: str, skip_images: bool = False) -> int:
    import datetime
    import tempfile

    proj = Path(project_dir).resolve()
    state_file = proj / "state" / "pipeline_state.json"
    state = safe_read_json(state_file) or {}
    proj_name = ((state.get("project") or {}).get("name") or proj.name).strip() or proj.name

    csv_path = _find_project_csv(proj)
    scenes_rows: list[list[str]] = []
    chars_rows: list[list[str]] = []
    props_rows: list[list[str]] = []
    image_jobs: list[tuple[str, str, Path, str]] = []

    if csv_path and csv_path.is_file():
        with open(csv_path, "r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                kind = (row.get("类型") or "").strip()
                aid = (row.get("编号") or "").strip()
                if not aid:
                    continue
                name = (row.get("名称") or row.get("场景名") or row.get("角色名") or row.get("道具名") or "").strip()
                imp = (row.get("重要度") or "").strip()
                look = (row.get("造型/状态") or "").strip()
                eps = (row.get("出现集/场") or "").strip()
                cnt = (row.get("出现次数") or "").strip()
                basis = (row.get("剧本依据") or "").strip()
                cont = (row.get("连戏要点") or "").strip()
                make_flag = (row.get("制作") or "制作").strip()
                status = (row.get("状态") or "").strip()
                ref = (row.get("参考") or "").strip()
                prompt = (row.get("Prompt") or "").strip()
                setting = (row.get("设置") or "").strip()
                fname = (row.get("文件名") or f"{aid}.png").strip()
                img_rel = (row.get("资产图") or "").strip()
                note = (row.get("备注") or "").strip()

                pfile = proj / "01_assets" / "prompts" / f"{aid}.txt"
                if pfile.is_file():
                    lp = pfile.read_text(encoding="utf-8", errors="replace").strip()
                    if lp:
                        prompt = lp

                if kind == "场景":
                    r_idx = len(scenes_rows) + 2
                    scenes_rows.append([aid, name, eps, basis, status, ref, prompt, setting, fname, "", note])
                    img_path = (proj / img_rel) if img_rel else (proj / "01_assets" / "images" / "scenes" / f"{aid}.png")
                    if img_path.is_file():
                        image_jobs.append(("场景", f"J{r_idx}", img_path, f"sc_{r_idx}"))
                elif kind == "角色":
                    r_idx = len(chars_rows) + 2
                    refined_list = sorted((proj / "01_assets" / "refined").glob(f"{aid}_REFINED*.png")) if (proj / "01_assets" / "refined").is_dir() else []
                    raw_char = (proj / img_rel) if img_rel else (proj / "01_assets" / "images" / "characters" / f"{aid}.png")
                    chosen = refined_list[-1] if refined_list else raw_char
                    chars_rows.append([aid, name, imp, look, eps, basis, make_flag, status, ref, prompt, setting, fname, "", note])
                    if chosen.is_file():
                        image_jobs.append(("角色", f"M{r_idx}", chosen, f"ch_{r_idx}"))
                elif kind == "道具":
                    r_idx = len(props_rows) + 2
                    props_rows.append([aid, name, eps, cnt, cont, status, ref, prompt, setting, fname, "", note])
                    img_path = (proj / img_rel) if img_rel else (proj / "01_assets" / "images" / "props" / f"{aid}.png")
                    if img_path.is_file():
                        image_jobs.append(("道具", f"K{r_idx}", img_path, f"pr_{r_idx}"))
    else:
        # 兜底：若尚无本地 CSV，则直接从 01_assets/images 扫描构建三表
        for sub, kind_label in (("scenes", "场景"), ("characters", "角色"), ("props", "道具")):
            idir = proj / "01_assets" / "images" / sub
            if not idir.is_dir():
                continue
            for img in sorted(idir.iterdir(), key=lambda x: x.name.lower()):
                if not img.is_file() or img.name.startswith(".") or img.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
                    continue
                aid = img.stem
                pfile = proj / "01_assets" / "prompts" / f"{aid}.txt"
                prompt = pfile.read_text(encoding="utf-8", errors="replace").strip() if pfile.is_file() else ""
                if kind_label == "场景":
                    r_idx = len(scenes_rows) + 2
                    scenes_rows.append([aid, aid, "", "", "已生成", "", prompt, "Seedream 5.5 · 21:9 · 2K", img.name, "", ""])
                    image_jobs.append(("场景", f"J{r_idx}", img, f"sc_{r_idx}"))
                elif kind_label == "角色":
                    r_idx = len(chars_rows) + 2
                    chars_rows.append([aid, aid, "", "", "", "", "制作", "已生成", "", prompt, "Seedream 5.5 · 2:3 · 2K", img.name, "", ""])
                    image_jobs.append(("角色", f"M{r_idx}", img, f"ch_{r_idx}"))
                else:
                    r_idx = len(props_rows) + 2
                    props_rows.append([aid, aid, "", "", "", "已生成", "", prompt, "Seedream 5.5 · 1:1 · 2K", img.name, "", ""])
                    image_jobs.append(("道具", f"K{r_idx}", img, f"pr_{r_idx}"))

    if not scenes_rows and not chars_rows and not props_rows:
        print(json.dumps({"ok": False, "error": "本地尚无资产表或资产图片可同步，请先完成阶段 1 资产清单。"}, ensure_ascii=False))
        return 1

    sheets_payload = {
        "sheets": [
            {
                "name": "场景",
                "columns": ["编号", "场景名", "出现集/场", "剧本依据", "状态", "参考", "Prompt", "设置", "文件名", "资产图", "备注"],
                "data": scenes_rows,
            },
            {
                "name": "角色",
                "columns": ["编号", "角色名", "重要度", "造型/状态", "出现集/场", "剧本依据", "制作", "状态", "参考", "Prompt", "设置", "文件名", "资产图", "备注"],
                "data": chars_rows,
            },
            {
                "name": "道具",
                "columns": ["编号", "道具名", "出现集/场", "出现次数", "连戏要点", "状态", "参考", "Prompt", "设置", "文件名", "资产图", "备注"],
                "data": props_rows,
            },
        ]
    }
    styles_payload = {
        "styles": [
            {
                "name": "场景",
                "freeze": {"rows": 1, "cols": 1},
                "cell_styles": [
                    {"range": "A1:K1", "font_weight": "bold", "background_color": "#EEF2FF", "horizontal_alignment": "center", "vertical_alignment": "middle"},
                    {"range": f"A2:K{max(2, len(scenes_rows)+1)}", "vertical_alignment": "top", "word_wrap": "auto-wrap"},
                ],
                "col_sizes": [
                    {"range": "A:A", "type": "pixel", "size": 170},
                    {"range": "D:D", "type": "pixel", "size": 280},
                    {"range": "G:G", "type": "pixel", "size": 420},
                    {"range": "I:I", "type": "pixel", "size": 170},
                    {"range": "J:J", "type": "pixel", "size": 280},
                ],
                "row_sizes": [
                    {"range": "1:1", "type": "pixel", "size": 34},
                    {"range": f"2:{max(2, len(scenes_rows)+1)}", "type": "pixel", "size": 150},
                ],
            },
            {
                "name": "角色",
                "freeze": {"rows": 1, "cols": 1},
                "cell_styles": [
                    {"range": "A1:N1", "font_weight": "bold", "background_color": "#EEF2FF", "horizontal_alignment": "center", "vertical_alignment": "middle"},
                    {"range": f"A2:N{max(2, len(chars_rows)+1)}", "vertical_alignment": "top", "word_wrap": "auto-wrap"},
                ],
                "col_sizes": [
                    {"range": "A:A", "type": "pixel", "size": 160},
                    {"range": "F:F", "type": "pixel", "size": 280},
                    {"range": "J:J", "type": "pixel", "size": 420},
                    {"range": "L:L", "type": "pixel", "size": 170},
                    {"range": "M:M", "type": "pixel", "size": 280},
                ],
                "row_sizes": [
                    {"range": "1:1", "type": "pixel", "size": 34},
                    {"range": f"2:{max(2, len(chars_rows)+1)}", "type": "pixel", "size": 175},
                ],
            },
            {
                "name": "道具",
                "freeze": {"rows": 1, "cols": 1},
                "cell_styles": [
                    {"range": "A1:L1", "font_weight": "bold", "background_color": "#EEF2FF", "horizontal_alignment": "center", "vertical_alignment": "middle"},
                    {"range": f"A2:L{max(2, len(props_rows)+1)}", "vertical_alignment": "top", "word_wrap": "auto-wrap"},
                ],
                "col_sizes": [
                    {"range": "A:A", "type": "pixel", "size": 170},
                    {"range": "E:E", "type": "pixel", "size": 280},
                    {"range": "H:H", "type": "pixel", "size": 420},
                    {"range": "J:J", "type": "pixel", "size": 170},
                    {"range": "K:K", "type": "pixel", "size": 240},
                ],
                "row_sizes": [
                    {"range": "1:1", "type": "pixel", "size": 34},
                    {"range": f"2:{max(2, len(props_rows)+1)}", "type": "pixel", "size": 160},
                ],
            },
        ]
    }

    existing_url = ((state.get("sheet") or {}).get("url") or "").strip()
    existing_token = ((state.get("sheet") or {}).get("token") or "").strip()

    with tempfile.TemporaryDirectory(prefix="jy_feishu_push_") as tmp:
        tdir = Path(tmp)
        (tdir / "sheets.json").write_text(json.dumps(sheets_payload, ensure_ascii=False), encoding="utf-8")
        (tdir / "styles.json").write_text(json.dumps(styles_payload, ensure_ascii=False), encoding="utf-8")

        created_new = False
        sheet_url = existing_url
        token = existing_token

        if existing_url:
            rc, res, err = _run_lark_json(
                lark_bin,
                ["sheets", "+table-put", "--as", "user", "--url", existing_url, "--sheets", "@./sheets.json", "--styles", "@./styles.json"],
                cwd=tdir,
            )
            if rc != 0 or res.get("ok") is False:
                print(json.dumps({"ok": False, "error": f"更新已有飞书表格失败: {err}"}, ensure_ascii=False))
                return 1
        else:
            rc, res, err = _run_lark_json(
                lark_bin,
                ["sheets", "+workbook-create", "--as", "user", "--title", f"{proj_name}_资产表", "--sheets", "@./sheets.json", "--styles", "@./styles.json"],
                cwd=tdir,
            )
            if rc != 0 or res.get("ok") is False:
                print(json.dumps({"ok": False, "error": f"创建飞书表格失败: {err}"}, ensure_ascii=False))
                return 1
            data = res.get("data") or {}
            sheet_url = data.get("url") or (data.get("spreadsheet") or {}).get("url") or ""
            token = data.get("spreadsheet_token") or (data.get("spreadsheet") or {}).get("spreadsheet_token") or ""
            created_new = True

        uploaded_ok = 0
        uploaded_failed = 0
        if not skip_images and sheet_url:
            thumbs_dir = tdir / "thumbs"
            for sname, cell_range, local_img, key in image_jobs:
                try:
                    rel_thumb = _prepare_feishu_thumb(local_img, thumbs_dir, key)
                    rc_i, res_i, _ = _run_lark_json(
                        lark_bin,
                        ["sheets", "+cells-set-image", "--as", "user", "--url", sheet_url, "--sheet-name", sname, "--range", cell_range, "--image", rel_thumb],
                        cwd=tdir,
                    )
                    if rc_i == 0 and res_i.get("ok") is not False:
                        uploaded_ok += 1
                    else:
                        uploaded_failed += 1
                except Exception:
                    uploaded_failed += 1

    if state_file.is_file() and sheet_url:
        st = safe_read_json(state_file) or {}
        st.setdefault("sheet", {})
        st["sheet"]["kind"] = "local+feishu"
        st["sheet"]["url"] = sheet_url
        if token:
            st["sheet"]["token"] = token
        if csv_path:
            try:
                st["sheet"]["path"] = csv_path.relative_to(proj).as_posix()
            except Exception:
                pass
        st["sheet"]["synced_at"] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        state_file.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")

    print(json.dumps({
        "ok": True,
        "created_new": created_new,
        "url": sheet_url,
        "token": token,
        "scenes": len(scenes_rows),
        "characters": len(chars_rows),
        "props": len(props_rows),
        "images_uploaded": uploaded_ok,
        "images_failed": uploaded_failed,
    }, ensure_ascii=False))
    return 0


def _parse_lark_csv_text(raw_res: dict) -> list[list[str]]:
    data = raw_res.get("data") or {}
    txt = data.get("csv") or data.get("annotated_csv") or ""
    if not txt:
        return []
    # 去除 [row=N] 前缀（若存在）
    cleaned_lines = [re.sub(r"^\[row=\d+\]\s*", "", ln) for ln in txt.splitlines()]
    reader = csv.reader(io.StringIO("\n".join(cleaned_lines)))
    return [row for row in reader if any(c.strip() for c in row)]


def cmd_feishu_sync_pull(project_dir: str, lark_bin: str) -> int:
    import datetime
    import tempfile

    proj = Path(project_dir).resolve()
    state_file = proj / "state" / "pipeline_state.json"
    state = safe_read_json(state_file) or {}
    sheet_url = ((state.get("sheet") or {}).get("url") or "").strip()
    if not sheet_url:
        print(json.dumps({"ok": False, "error": "当前项目尚未绑定飞书表格，请先点击「推送本地→飞书」创建并绑定。"}, ensure_ascii=False))
        return 1

    # 保留原本地 CSV 中的本地图片相对路径，避免拉回时把本地图片路径覆盖为空
    existing_csv = _find_project_csv(proj)
    old_img_map: dict[str, str] = {}
    if existing_csv and existing_csv.is_file():
        with open(existing_csv, "r", encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                rid = (r.get("编号") or "").strip()
                rimg = (r.get("资产图") or "").strip()
                if rid and rimg:
                    old_img_map[rid] = rimg

    unified_cols = ["类型", "编号", "名称", "重要度", "造型/状态", "出现集/场", "出现次数", "剧本依据", "连戏要点", "制作", "状态", "参考", "Prompt", "设置", "文件名", "资产图", "备注"]
    merged_rows: list[dict[str, str]] = []
    prompts_updated = 0

    with tempfile.TemporaryDirectory(prefix="jy_feishu_pull_") as tmp:
        tdir = Path(tmp)
        for sname in ("场景", "角色", "道具"):
            rc, res, _ = _run_lark_json(
                lark_bin,
                ["sheets", "+csv-get", "--as", "user", "--url", sheet_url, "--sheet-name", sname],
                cwd=tdir,
            )
            if rc != 0 or res.get("ok") is False:
                continue
            rows = _parse_lark_csv_text(res)
            if len(rows) < 2:
                continue
            headers = [h.strip() for h in rows[0]]
            for r in rows[1:]:
                rmap = {headers[i]: (r[i].strip() if i < len(r) else "") for i in range(len(headers))}
                aid = rmap.get("编号", "")
                if not aid:
                    continue
                name = rmap.get("场景名") or rmap.get("角色名") or rmap.get("道具名") or rmap.get("名称") or aid
                prompt_val = rmap.get("Prompt", "")
                if prompt_val:
                    pdir = proj / "01_assets" / "prompts"
                    pdir.mkdir(parents=True, exist_ok=True)
                    pfile = pdir / f"{aid}.txt"
                    old_txt = pfile.read_text(encoding="utf-8", errors="replace").strip() if pfile.is_file() else ""
                    if old_txt != prompt_val:
                        pfile.write_text(prompt_val, encoding="utf-8")
                        prompts_updated += 1
                sub_dir = "scenes" if sname == "场景" else ("characters" if sname == "角色" else "props")
                default_img = f"01_assets/images/{sub_dir}/{aid}.png"
                local_img = old_img_map.get(aid) or (default_img if (proj / default_img).is_file() else "")
                merged_rows.append({
                    "类型": sname,
                    "编号": aid,
                    "名称": name,
                    "重要度": rmap.get("重要度", ""),
                    "造型/状态": rmap.get("造型/状态", ""),
                    "出现集/场": rmap.get("出现集/场", ""),
                    "出现次数": rmap.get("出现次数", ""),
                    "剧本依据": rmap.get("剧本依据", ""),
                    "连戏要点": rmap.get("连戏要点", ""),
                    "制作": rmap.get("制作", "制作"),
                    "状态": rmap.get("状态", ""),
                    "参考": rmap.get("参考", ""),
                    "Prompt": prompt_val,
                    "设置": rmap.get("设置", ""),
                    "文件名": rmap.get("文件名", f"{aid}.png"),
                    "资产图": local_img,
                    "备注": rmap.get("备注", ""),
                })

    if not merged_rows:
        print(json.dumps({"ok": False, "error": "未能从飞书表格读取到有效的场景/角色/道具行，请检查工作表名是否完整。"}, ensure_ascii=False))
        return 1

    proj_name = ((state.get("project") or {}).get("name") or proj.name).strip() or proj.name
    out_csv = existing_csv or (proj / "01_assets" / "sheets" / f"{proj_name}_资产表.csv")
    out_csv.parent.mkdir(parents=True, exist_ok=True)
    with open(out_csv, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=unified_cols)
        writer.writeheader()
        writer.writerows(merged_rows)

    if state_file.is_file():
        st = safe_read_json(state_file) or {}
        st.setdefault("sheet", {})
        st["sheet"]["kind"] = "local+feishu"
        st["sheet"]["synced_at"] = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        state_file.write_text(json.dumps(st, ensure_ascii=False, indent=2), encoding="utf-8")

    print(json.dumps({
        "ok": True,
        "rows_pulled": len(merged_rows),
        "prompts_updated": prompts_updated,
        "csv_path": str(out_csv),
    }, ensure_ascii=False))
    return 0


def cmd_feishu_update_single(project_dir: str, lark_bin: str, asset_id: str, file_path: str = "") -> int:
    import tempfile

    proj = Path(project_dir).resolve()
    state = safe_read_json(proj / "state" / "pipeline_state.json") or {}
    sheet_url = ((state.get("sheet") or {}).get("url") or "").strip()
    if not sheet_url:
        print(json.dumps({"ok": True, "skipped": True, "reason": "项目尚未绑定飞书表格"}, ensure_ascii=False))
        return 0

    base_id = re.sub(r"(\.board|\.sheet)$", "", asset_id.strip(), flags=re.IGNORECASE)
    img_path = Path(file_path).resolve() if file_path else None

    with tempfile.TemporaryDirectory(prefix="jy_feishu_one_") as tmp:
        tdir = Path(tmp)
        target_sheet = None
        target_row = -1
        headers: list[str] = []

        for sname in ("场景", "角色", "道具"):
            rc, res, _ = _run_lark_json(
                lark_bin,
                ["sheets", "+csv-get", "--as", "user", "--url", sheet_url, "--sheet-name", sname],
                cwd=tdir,
            )
            if rc != 0 or res.get("ok") is False:
                continue
            rows = _parse_lark_csv_text(res)
            if len(rows) < 2:
                continue
            hdrs = [h.strip() for h in rows[0]]
            id_col = hdrs.index("编号") if "编号" in hdrs else 0
            for r_i, r in enumerate(rows[1:], start=2):
                val = r[id_col].strip() if id_col < len(r) else ""
                if val == base_id or val == asset_id:
                    target_sheet = sname
                    target_row = r_i
                    headers = hdrs
                    break
            if target_sheet:
                break

        if not target_sheet or target_row < 2:
            print(json.dumps({"ok": True, "skipped": True, "reason": f"飞书表格中未找到编号 {base_id}"}, ensure_ascii=False))
            return 0

        updated_image = False
        updated_prompt = False

        # 更新 Prompt（如果存在最新本地提示词文件）
        pfile = proj / "01_assets" / "prompts" / f"{base_id}.txt"
        if pfile.is_file() and "Prompt" in headers:
            ptxt = pfile.read_text(encoding="utf-8", errors="replace").strip()
            if ptxt:
                pcol = _col_letter(headers.index("Prompt"))
                writes = [{"sheet_name": target_sheet, "range": f"{pcol}{target_row}", "cells": [[{"value": ptxt}]]}]
                if "状态" in headers:
                    scol = _col_letter(headers.index("状态"))
                    writes.append({"sheet_name": target_sheet, "range": f"{scol}{target_row}", "cells": [[{"value": "已生成"}]]})
                (tdir / "writes.json").write_text(json.dumps(writes, ensure_ascii=False), encoding="utf-8")
                rc_p, res_p, _ = _run_lark_json(
                    lark_bin,
                    ["sheets", "+cells-set", "--as", "user", "--url", sheet_url, "--writes", "@./writes.json"],
                    cwd=tdir,
                )
                updated_prompt = (rc_p == 0 and res_p.get("ok") is not False)

        # 更新资产图单元格（如果是精修三视图或正式成图）
        if img_path and img_path.is_file() and "资产图" in headers and not asset_id.endswith(".board"):
            icol = _col_letter(headers.index("资产图"))
            rel_thumb = _prepare_feishu_thumb(img_path, tdir / "thumbs", "single")
            rc_i, res_i, _ = _run_lark_json(
                lark_bin,
                ["sheets", "+cells-set-image", "--as", "user", "--url", sheet_url, "--sheet-name", target_sheet, "--range", f"{icol}{target_row}", "--image", rel_thumb],
                cwd=tdir,
            )
            updated_image = (rc_i == 0 and res_i.get("ok") is not False)

    print(json.dumps({
        "ok": True,
        "sheet": target_sheet,
        "row": target_row,
        "updated_image": updated_image,
        "updated_prompt": updated_prompt,
    }, ensure_ascii=False))
    return 0


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "缺少命令参数"}, ensure_ascii=False))
        return 2

    cmd = sys.argv[1]
    rest = sys.argv[2:]

    if cmd == "scan":
        if not rest:
            print(json.dumps({"ok": False, "error": "缺少项目路径"}, ensure_ascii=False))
            return 2
        return cmd_scan(rest[0])

    if cmd == "render-480p":
        if not rest:
            print(json.dumps({"ok": False, "error": "缺少项目路径"}, ensure_ascii=False))
            return 2
        return cmd_render_480p(rest[0])

    if cmd == "list-skills":
        return cmd_list_skills()

    if cmd == "read-skill":
        if not rest:
            print(json.dumps({"ok": False, "error": "缺少 Skill 名称"}, ensure_ascii=False))
            return 2
        return cmd_read_skill(rest[0])

    if cmd == "import-skills":
        if not rest:
            print(json.dumps({"ok": False, "error": "缺少导入源路径"}, ensure_ascii=False))
            return 2
        return cmd_import_skills(rest[0], rest[1] if len(rest) > 1 else "agents,codex,claude")

    if cmd == "sync-canvas-version":
        if len(rest) < 3:
            print(json.dumps({"ok": False, "error": "参数不足: sync-canvas-version <project_dir> <file_path> <dreamina_bin> [asset_id]"}, ensure_ascii=False))
            return 2
        return cmd_sync_canvas_version(rest[0], rest[1], rest[2], rest[3] if len(rest) > 3 else "")

    if cmd == "feishu-sync-push":
        if len(rest) < 2:
            print(json.dumps({"ok": False, "error": "参数不足: feishu-sync-push <project_dir> <lark_bin> [--skip-images]"}, ensure_ascii=False))
            return 2
        skip_img = "--skip-images" in rest[2:]
        return cmd_feishu_sync_push(rest[0], rest[1], skip_images=skip_img)

    if cmd == "feishu-sync-pull":
        if len(rest) < 2:
            print(json.dumps({"ok": False, "error": "参数不足: feishu-sync-pull <project_dir> <lark_bin>"}, ensure_ascii=False))
            return 2
        return cmd_feishu_sync_pull(rest[0], rest[1])

    if cmd == "feishu-update-single":
        if len(rest) < 3:
            print(json.dumps({"ok": False, "error": "参数不足: feishu-update-single <project_dir> <lark_bin> <asset_id> [file_path]"}, ensure_ascii=False))
            return 2
        return cmd_feishu_update_single(rest[0], rest[1], rest[2], rest[3] if len(rest) > 3 else "")

    if cmd in ALLOWED_SCRIPTS:
        sdir = scripts_dir()
        script_path = sdir / f"{cmd}.py"
        if not script_path.is_file():
            print(json.dumps({"ok": False, "error": f"脚本不存在: {script_path}"}, ensure_ascii=False))
            return 2
        sys.path.insert(0, str(sdir))
        sys.argv = [str(script_path)] + rest
        try:
            runpy.run_path(str(script_path), run_name="__main__")
            return 0
        except SystemExit as exc:
            code = exc.code
            return int(code) if isinstance(code, int) else (0 if code is None else 1)

    print(json.dumps({"ok": False, "error": f"未知命令: {cmd}"}, ensure_ascii=False))
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
