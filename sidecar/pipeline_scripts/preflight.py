"""Read-only environment report for the jy-aigc auto pipeline.

Usage:
  preflight.py [--json] [--skills-root DIR]... [--no-cli] [--connect-resolve] [--strict] [--out FILE]

Skills are looked up in --skills-root, $JY_SKILLS_ROOTS, the usual agent roots and the folder that
holds this skill. CLI version and auth calls are the only subprocesses (20 s timeout); only the fields
listed below are extracted from their output, never the raw text.

Exit codes: 0 report written, 1 error-level problem with --strict, 2 usage error.
"""
import argparse
import datetime
import glob
import hashlib
import importlib
import json
import os
import re
import shutil
import subprocess
import sys

SCHEMA = "jy-preflight/1"
TIMEOUT = 20
REQUIRED_SKILLS = ["jy-series-assets-pipeline", "jy-assets-prompt", "jy-scene-realism",
                   "jy-character-texture-refine", "jy-director-screenplay", "jy-shortdrama-30s-pipeline-v4",
                   "jy-ai-music-for-suno-prompt", "dreamina-canvas-cli"]
TRANSITIVE_SKILLS = [("lark-shared", "Feishu sheet route"), ("lark-sheets", "Feishu sheet route")]
CLI_NAMES = ["dreamina-canvas", "lark-cli"]
EXTRA_BIN_DIRS = ["~/.local/bin", "~/.local/node/bin", "/opt/homebrew/bin", "/usr/local/bin"]
RESOLVE_APP = {"darwin": "/Applications/DaVinci Resolve/DaVinci Resolve.app",
               "win32": r"C:\Program Files\Blackmagic Design\DaVinci Resolve\Resolve.exe",
               "linux": "/opt/resolve/bin/resolve"}
RESOLVE_API = {"darwin": "/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting",
               "win32": r"%PROGRAMDATA%\Blackmagic Design\DaVinci Resolve\Support\Developer\Scripting",
               "linux": "/opt/resolve/Developer/Scripting"}


def platform_key():
    return sys.platform if sys.platform in RESOLVE_APP else "linux"


def skill_roots(explicit):
    here = os.path.dirname(os.path.abspath(__file__))
    own_parent = os.path.dirname(os.path.dirname(here))
    roots = list(explicit)
    roots += [p for p in os.environ.get("JY_SKILLS_ROOTS", "").split(os.pathsep) if p]
    roots += [os.path.join(os.getcwd(), ".agents", "skills"), os.path.join(os.getcwd(), ".devin", "skills"),
              own_parent, os.path.expanduser("~/.agents/skills"), os.path.expanduser("~/.config/devin/skills"),
              os.path.expanduser("~/.codex/skills"), os.path.expanduser("~/.claude/skills")]
    seen, ordered = set(), []
    for root in roots:
        key = os.path.abspath(os.path.expanduser(root))
        if key not in seen:
            seen.add(key)
            ordered.append(key)
    return ordered


def sha256_of(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def skill_version(text):
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        return None
    try:
        end = lines.index("---", 1)
    except ValueError:
        return None
    frontmatter = lines[1:end]
    for line in frontmatter:
        match = re.match(r"\s*version:\s*(.+?)\s*$", line)
        if match:
            return match.group(1).strip().strip("'\"")
    for line in frontmatter:
        match = re.search(r"v(\d+\.\d+(?:\.\d+)?)", line)
        if match:
            return match.group(1)
    return None


def find_skill(name, roots):
    result = {"name": name, "found": False, "path": None, "version": None, "sha256": None, "other_paths": []}
    for root in roots:
        candidate = os.path.join(root, name, "SKILL.md")
        if not os.path.isfile(candidate):
            continue
        digest = sha256_of(candidate)
        if not result["found"]:
            with open(candidate, encoding="utf-8", errors="replace") as handle:
                text = handle.read()
            result.update({"found": True, "path": candidate, "version": skill_version(text), "sha256": digest})
        elif digest != result["sha256"] and candidate not in result["other_paths"]:
            result["other_paths"].append(candidate)
    return result


def find_cli(name):
    found = shutil.which(name)
    if found:
        return found
    for directory in EXTRA_BIN_DIRS:
        candidate = os.path.join(os.path.expanduser(directory), name)
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


def run_cli(path, args):
    try:
        completed = subprocess.run([path] + args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   timeout=TIMEOUT)
    except subprocess.TimeoutExpired:
        return None, "timeout after %ds" % TIMEOUT
    except OSError as error:
        return None, "cannot run: %s" % error.strerror
    if completed.returncode != 0:
        return None, "exit %d" % completed.returncode
    return completed.stdout.decode("utf-8", "replace"), None


def cli_version(name, path):
    output, error = run_cli(path, ["version"] if name == "dreamina-canvas" else ["--version"])
    if error:
        return None
    if name == "dreamina-canvas":
        try:
            return json.loads(output).get("data", {}).get("version")
        except ValueError:
            return None
    match = re.search(r"\d+(?:\.\d+)+", output)
    return match.group(0) if match else None


def cli_auth(name, path):
    output, error = run_cli(path, ["auth", "status"])
    if error:
        return {"checked": False, "error": error}
    try:
        data = json.loads(output)
    except ValueError:
        return {"checked": False, "error": "non-JSON output"}
    if name == "dreamina-canvas":
        payload = data.get("data", {})
        return {"checked": True, "logged_in": bool(payload.get("loggedIn")), "expires_at": payload.get("expiresAt")}
    user = data.get("identities", {}).get("user", {})
    return {"checked": True, "user_ready": user.get("status") == "ready", "detail": user.get("message")}


def cli_report(no_cli):
    report = {}
    for name in CLI_NAMES:
        path = find_cli(name)
        entry = {"found": path is not None, "path": path, "version": None}
        if path is None:
            entry["auth"] = {"checked": False, "error": "not found"}
        elif no_cli:
            entry["auth"] = {"checked": False, "error": "skipped (--no-cli)"}
        else:
            entry["version"] = cli_version(name, path)
            entry["auth"] = cli_auth(name, path)
        report[name] = entry
    return report


def module_version(name):
    try:
        module = importlib.import_module(name)
    except ImportError:
        return None
    return getattr(module, "__version__", None) or "unknown"


def ffmpeg_report():
    path = shutil.which("ffmpeg")
    source = "path" if path else None
    if path is None:
        try:
            import imageio_ffmpeg
            path = imageio_ffmpeg.get_ffmpeg_exe()
            source = "imageio-ffmpeg"
        except ImportError:
            return {"found": False, "path": None, "source": None, "version": None}
    output, _ = run_cli(path, ["-version"])
    match = re.search(r"ffmpeg version (\d+(?:\.\d+)*)", output or "")
    return {"found": True, "path": path, "source": source, "version": match.group(1) if match else None}


def resolve_report(connect):
    plat = platform_key()
    app = RESOLVE_APP[plat]
    installed = os.path.exists(app)
    api = os.path.expandvars(os.environ.get("RESOLVE_SCRIPT_API") or RESOLVE_API[plat])
    module = os.path.isfile(os.path.join(api, "Modules", "DaVinciResolveScript.py"))
    running = None
    if plat in ("darwin", "linux"):
        pattern = "DaVinci Resolve.app/Contents/MacOS/Resolve" if plat == "darwin" else "/opt/resolve/bin/resolve"
        completed = subprocess.run(["pgrep", "-f", pattern], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        running = completed.returncode == 0
    entry = {"installed": installed, "app": app if installed else None, "scripting_module": module,
             "running": running, "connected": None, "product": None, "version": None}
    if connect:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import resolve_build
        resolved, reason = resolve_build.connect()
        entry["connected"] = resolved is not None
        if resolved is not None:
            entry.update({"product": resolved.GetProductName(), "version": resolved.GetVersionString()})
        else:
            entry["reason"] = reason
    premiere = sorted(glob.glob("/Applications/Adobe Premiere Pro*")) if sys.platform == "darwin" else []
    return {"resolve": entry, "premiere": {"installed": bool(premiere), "app": premiere[0] if premiere else None}}


def build_problems(skills, cli, media, nle):
    problems = []

    def add(level, code, message):
        problems.append({"level": level, "code": code, "message": message})

    for item in skills["required"]:
        if not item["found"]:
            add("error", "E_SKILL_MISSING", "required skill %s not found" % item["name"])
    for item in skills["transitive"]:
        if not item["found"]:
            add("warn", "W_TRANSITIVE_MISSING", "%s not found (needed by %s)" % (item["name"], item["needed_by"]))
    if not cli["dreamina-canvas"]["found"]:
        add("error", "E_CLI_MISSING", "dreamina-canvas CLI not found")
    if not cli["lark-cli"]["found"]:
        add("warn", "W_LARK_MISSING", "lark-cli not found (Feishu sheet route unavailable)")
    dreamina_auth = cli["dreamina-canvas"]["auth"]
    if dreamina_auth.get("checked") and not dreamina_auth.get("logged_in"):
        add("warn", "W_CLI_NOT_LOGGED_IN", "dreamina-canvas is not logged in")
    lark_auth = cli["lark-cli"]["auth"]
    if lark_auth.get("checked") and not lark_auth.get("user_ready"):
        add("warn", "W_CLI_NOT_LOGGED_IN", "lark-cli user identity not ready")
    if not media["pyav"]:
        add("error", "E_NO_PYAV", "PyAV is not installed (python3 -m pip install av)")
    if not media["ffmpeg"]["found"]:
        add("error", "E_NO_FFMPEG", "no ffmpeg found on PATH or in imageio-ffmpeg")
    if not nle["resolve"]["installed"] and not nle["premiere"]["installed"]:
        add("warn", "W_NO_NLE", "neither DaVinci Resolve nor Premiere Pro is installed")
    return problems


def gather(args):
    roots = skill_roots(args.skills_root)
    skills = {"required": [find_skill(name, roots) for name in REQUIRED_SKILLS],
              "transitive": []}
    for name, needed_by in TRANSITIVE_SKILLS:
        entry = find_skill(name, roots)
        entry["needed_by"] = needed_by
        skills["transitive"].append(entry)
    cli = cli_report(args.no_cli)
    media = {"pyav": module_version("av"), "pillow": module_version("PIL"), "numpy": module_version("numpy"),
             "ffmpeg": ffmpeg_report()}
    nle = resolve_report(args.connect_resolve)
    problems = build_problems(skills, cli, media, nle)
    return {"schema": SCHEMA, "time": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
            "platform": sys.platform, "python": sys.version.split()[0], "skills": skills, "cli": cli,
            "media": media, "nle": nle, "problems": problems}


def render_text(report):
    rows = []
    for group in ("required", "transitive"):
        for item in report["skills"][group]:
            rows.append(("skill", item["name"], "found" if item["found"] else "MISSING",
                         item["version"] or "-", item["path"] or "-"))
    for name, entry in report["cli"].items():
        auth = entry["auth"]
        state = "logged-in" if auth.get("logged_in") or auth.get("user_ready") else (
            "unchecked" if not auth.get("checked") else "not-logged-in")
        rows.append(("cli", name, "found" if entry["found"] else "MISSING", entry["version"] or "-", state))
    ffm = report["media"]["ffmpeg"]
    rows.append(("media", "ffmpeg", "found" if ffm["found"] else "MISSING", ffm["version"] or "-", ffm["source"] or "-"))
    for key in ("pyav", "pillow", "numpy"):
        rows.append(("media", key, "found" if report["media"][key] else "MISSING", report["media"][key] or "-", "-"))
    res = report["nle"]["resolve"]
    rows.append(("nle", "resolve", "installed" if res["installed"] else "absent", res["version"] or "-",
                 "running" if res["running"] else "not-running"))
    width = max(len(r[1]) for r in rows) if rows else 10
    lines = ["%-6s %-*s  %-8s %-12s %s" % ("kind", width, "name", "status", "version", "detail")]
    lines += ["%-6s %-*s  %-8s %-12s %s" % (r[0], width, r[1], r[2], r[3], r[4]) for r in rows]
    lines.append("problems:" if report["problems"] else "problems: none")
    lines += ["  [%s] %s %s" % (p["level"], p["code"], p["message"]) for p in report["problems"]]
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Environment report for the jy-aigc auto pipeline.")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--skills-root", action="append", default=[])
    parser.add_argument("--no-cli", action="store_true")
    parser.add_argument("--connect-resolve", action="store_true")
    parser.add_argument("--strict", action="store_true")
    parser.add_argument("--out")
    args = parser.parse_args(argv)
    report = gather(args)
    if args.out:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as handle:
            handle.write(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    if args.json:
        sys.stdout.write(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    else:
        sys.stdout.write(render_text(report) + "\n")
    has_error = any(p["level"] == "error" for p in report["problems"])
    return 1 if (args.strict and has_error) else 0


if __name__ == "__main__":
    sys.exit(main())
