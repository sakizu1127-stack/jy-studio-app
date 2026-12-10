use notify::{Config, Event, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

/// 应用级本地配置（保存在系统 AppData，绝不写入项目仓库）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub recent_projects: Vec<String>,
    pub dreamina_path: String,
    pub python_path: String,
    pub llm_provider: String,
    pub llm_cli_path: String,
    pub llm_cli_model: String,
    pub llm_base_url: String,
    pub llm_model: String,
    pub llm_api_key: String,
    pub suno_api_base_url: String,
    pub suno_api_key: String,
    pub suno_api_mode: String,
    pub update_manifest_url: String,
    #[serde(default)]
    pub lark_cli_path: String,
    #[serde(default)]
    pub stage_skill_overrides: HashMap<String, String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            recent_projects: Vec::new(),
            dreamina_path: String::new(),
            python_path: String::new(),
            llm_provider: if resolve_ai_cli_binary("agy_cli", "").is_some() {
                "agy_cli".to_string()
            } else {
                "api".to_string()
            },
            llm_cli_path: String::new(),
            llm_cli_model: String::new(),
            llm_base_url: "https://api.openai.com/v1".to_string(),
            llm_model: "gpt-4o".to_string(),
            llm_api_key: String::new(),
            suno_api_base_url: String::new(),
            suno_api_key: String::new(),
            suno_api_mode: "suno_proxy".to_string(),
            update_manifest_url: "https://github.com/sakizu1127-stack/jy-studio-app/releases/latest/download/latest.json".to_string(),
            lark_cli_path: String::new(),
            stage_skill_overrides: HashMap::new(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct CmdResult {
    pub ok: bool,
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
    pub command: String,
}

#[derive(Debug, Deserialize)]
pub struct LlmMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
pub struct LlmChatRequest {
    pub messages: Vec<LlmMessage>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct LlmChatResponse {
    pub ok: bool,
    pub content: String,
    pub model: String,
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub configured: bool,
    pub has_update: bool,
    pub latest_version: Option<String>,
    pub notes: Option<String>,
    pub download_url: Option<String>,
    pub message: String,
}

struct WatcherState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched_dir: Mutex<Option<String>>,
}

struct FeishuInitState {
    child: Mutex<Option<std::process::Child>>,
}

struct MusicWatchTarget {
    project_dir: String,
    cue_id: String,
}

struct MusicWatchState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    target: Arc<Mutex<Option<MusicWatchTarget>>>,
}

fn config_file_path() -> PathBuf {
    let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join("jy-studio-app").join("config.json")
}

fn read_settings_inner() -> AppSettings {
    let path = config_file_path();
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<AppSettings>(&text) {
            return parsed;
        }
    }
    AppSettings::default()
}

fn write_settings_inner(settings: &AppSettings) -> Result<(), String> {
    let path = config_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败: {e}"))?;
    }
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(&path, text).map_err(|e| format!("保存配置失败: {e}"))
}

/// macOS 下从 Finder 双击 .app 时默认 PATH 很精简，自动补齐 Homebrew / 用户 bin / npm 全局路径
#[cfg(target_os = "macos")]
fn enriched_macos_path() -> String {
    let cur = std::env::var("PATH").unwrap_or_default();
    let home = dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut extras = vec![
        "/opt/homebrew/bin".to_string(),
        "/opt/homebrew/sbin".to_string(),
        "/usr/local/bin".to_string(),
        "/Applications/Antigravity.app/Contents/Resources/app/bin".to_string(),
    ];
    if !home.is_empty() {
        extras.push(format!("{home}/bin"));
        extras.push(format!("{home}/.local/bin"));
        extras.push(format!("{home}/.npm-global/bin"));
        extras.push(format!("{home}/.cargo/bin"));
    }
    let mut merged: Vec<String> = extras;
    for seg in cur.split(':') {
        if !seg.is_empty() && !merged.iter().any(|x| x == seg) {
            merged.push(seg.to_string());
        }
    }
    merged.join(":")
}

/// 定位 Sidecar 可执行文件或开发态 Python 脚本（兼容 Windows 与 macOS）
fn resolve_sidecar(app: &AppHandle, settings: &AppSettings) -> Result<(String, Vec<String>), String> {
    let bin_names: &[&str] = if cfg!(target_os = "windows") {
        &["jy-sidecar.exe"]
    } else {
        &["jy-sidecar", "jy-sidecar-aarch64-apple-darwin"]
    };

    // 1. 优先使用随安装包分发的 jy-sidecar
    if let Ok(res_dir) = app.path().resource_dir() {
        for name in bin_names {
            let bundled = res_dir.join("resources").join(name);
            if bundled.is_file() {
                return Ok((bundled.to_string_lossy().to_string(), vec![]));
            }
            let bundled_alt = res_dir.join(name);
            if bundled_alt.is_file() {
                return Ok((bundled_alt.to_string_lossy().to_string(), vec![]));
            }
        }
    }

    // 2. 开发态 / 可执行程序同级寻找 jy-sidecar 或 sidecar/jy_sidecar.py
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for name in bin_names {
                candidates.push(dir.join("resources").join(name));
                candidates.push(dir.join(name));
            }
            candidates.push(dir.join("sidecar").join("jy_sidecar.py"));
            if let Some(parent) = dir.parent() {
                for name in bin_names {
                    candidates.push(parent.join("Resources").join("resources").join(name));
                    candidates.push(parent.join("Resources").join(name));
                }
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("sidecar").join("jy_sidecar.py"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("sidecar").join("jy_sidecar.py"));
        }
    }
    // 兜底指向 Cargo.toml 上级目录（dev 模式）
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(root) = manifest_dir.parent() {
        candidates.push(root.join("sidecar").join("jy_sidecar.py"));
    }

    for cand in candidates {
        if cand.is_file() {
            let is_py = cand.extension().and_then(|s| s.to_str()) == Some("py");
            if !is_py {
                return Ok((cand.to_string_lossy().to_string(), vec![]));
            }
            let py = if !settings.python_path.trim().is_empty() {
                settings.python_path.trim().to_string()
            } else if cfg!(target_os = "windows") {
                "python".to_string()
            } else if Path::new("/opt/homebrew/bin/python3").is_file() {
                "/opt/homebrew/bin/python3".to_string()
            } else {
                "python3".to_string()
            };
            return Ok((py, vec!["-B".to_string(), cand.to_string_lossy().to_string()]));
        }
    }

    Err("未找到 jy-sidecar 或 sidecar/jy_sidecar.py，请检查安装完整性".to_string())
}

/// 定位 dreamina-canvas（兼容 Windows 与 macOS Apple Silicon）
fn resolve_dreamina(app: &AppHandle, settings: &AppSettings) -> String {
    if !settings.dreamina_path.trim().is_empty() && Path::new(settings.dreamina_path.trim()).is_file() {
        return settings.dreamina_path.trim().to_string();
    }
    let bin_name = if cfg!(target_os = "windows") {
        "dreamina-canvas.exe"
    } else {
        "dreamina-canvas"
    };
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("resources").join(bin_name);
        if bundled.is_file() {
            return bundled.to_string_lossy().to_string();
        }
        let bundled_alt = res_dir.join(bin_name);
        if bundled_alt.is_file() {
            return bundled_alt.to_string_lossy().to_string();
        }
    }
    if let Some(home) = dirs::home_dir() {
        for cand in [
            home.join("bin").join(bin_name),
            home.join(".local").join("bin").join(bin_name),
        ] {
            if cand.is_file() {
                return cand.to_string_lossy().to_string();
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        for cand in [
            PathBuf::from("/opt/homebrew/bin/dreamina-canvas"),
            PathBuf::from("/usr/local/bin/dreamina-canvas"),
        ] {
            if cand.is_file() {
                return cand.to_string_lossy().to_string();
            }
        }
    }
    "dreamina-canvas".to_string()
}

fn spawn_command_capture(program: &str, args: &[String], cwd: Option<&str>) -> CmdResult {
    let mut cmd = Command::new(program);
    cmd.args(args);
    cmd.env("PYTHONIOENCODING", "utf-8");
    cmd.env("PYTHONUTF8", "1");
    #[cfg(target_os = "macos")]
    {
        cmd.env("PATH", enriched_macos_path());
    }
    if let Some(dir) = cwd {
        if Path::new(dir).is_dir() {
            cmd.current_dir(dir);
        }
    }
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let display = format!("{} {}", program, args.join(" "));
    match cmd.output() {
        Ok(out) => {
            let code = out.status.code().unwrap_or(-1);
            CmdResult {
                ok: out.status.success(),
                code,
                stdout: String::from_utf8_lossy(&out.stdout).to_string(),
                stderr: String::from_utf8_lossy(&out.stderr).to_string(),
                command: display,
            }
        }
        Err(e) => CmdResult {
            ok: false,
            code: -1,
            stdout: String::new(),
            stderr: format!("启动进程失败: {e}"),
            command: display,
        },
    }
}

#[tauri::command]
async fn scan_project(app: AppHandle, project_dir: String) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let (prog, mut base_args) = resolve_sidecar(&app, &settings)?;
    base_args.push("scan".to_string());
    base_args.push(project_dir.clone());

    let res = tokio::task::spawn_blocking(move || spawn_command_capture(&prog, &base_args, None))
        .await
        .map_err(|e| e.to_string())?;

    if !res.ok && res.stdout.trim().is_empty() {
        return Err(format!("扫描项目失败: {}", res.stderr));
    }

    let parsed: serde_json::Value = serde_json::from_str(&res.stdout)
        .map_err(|e| format!("解析项目数据失败: {e}\n原始输出: {}", res.stdout))?;

    // 记录最近打开的项目
    let mut updated = read_settings_inner();
    updated.recent_projects.retain(|p| p != &project_dir);
    updated.recent_projects.insert(0, project_dir);
    updated.recent_projects.truncate(12);
    let _ = write_settings_inner(&updated);

    Ok(parsed)
}

#[tauri::command]
async fn run_pipeline_script(
    app: AppHandle,
    script: String,
    args: Vec<String>,
    cwd: Option<String>,
) -> Result<CmdResult, String> {
    let settings = read_settings_inner();
    let (prog, mut full_args) = resolve_sidecar(&app, &settings)?;
    full_args.push(script);
    full_args.extend(args);

    let res = tokio::task::spawn_blocking(move || {
        spawn_command_capture(&prog, &full_args, cwd.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(res)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct AssetVersionItem {
    version_name: String,
    label: String,
    path: String,
    size: u64,
    mtime: u64,
    is_active: bool,
}

fn is_version_internal_path(p: &Path) -> bool {
    p.components().any(|c| {
        let s = c.as_os_str().to_string_lossy();
        s == ".versions" || s == "_versions"
    })
}

/// 将版本库存放在独立的 `01_assets/_versions/<类别>__<资产名>/` 中，彻底脱离 images/scenes|characters|props 与 refined 扫描目录
fn asset_versions_dir(file_path: &Path) -> Option<PathBuf> {
    if is_version_internal_path(file_path) {
        return None;
    }
    let parent = file_path.parent()?;
    let stem = file_path.file_stem()?.to_str()?;
    let cat = parent.file_name().and_then(|s| s.to_str()).unwrap_or("asset");
    // 向上查找 01_assets 根目录，把 _versions 放在 01_assets/_versions/ 下
    let mut cur = Some(parent);
    while let Some(d) = cur {
        if d.file_name().and_then(|s| s.to_str()) == Some("01_assets") {
            return Some(d.join("_versions").join(format!("{cat}__{stem}")));
        }
        cur = d.parent();
    }
    Some(parent.join("_versions").join(stem))
}

fn parse_version_num(name: &str) -> Option<u32> {
    let stem = Path::new(name).file_stem()?.to_str()?;
    let digits = stem.strip_prefix('v')?;
    digits.parse::<u32>().ok()
}

fn list_version_files_sorted(vdir: &Path) -> Vec<(u32, PathBuf)> {
    let mut items: Vec<(u32, PathBuf)> = Vec::new();
    if let Ok(rd) = fs::read_dir(vdir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(fname) = p.file_name().and_then(|s| s.to_str()) {
                    if let Some(num) = parse_version_num(fname) {
                        items.push((num, p));
                    }
                }
            }
        }
    }
    items.sort_by_key(|(n, _)| *n);
    items
}

fn next_version_num(vdir: &Path) -> u32 {
    list_version_files_sorted(vdir)
        .last()
        .map(|(n, _)| n + 1)
        .unwrap_or(1)
}

fn ensure_asset_versions_bootstrapped(file_path: &Path) -> Option<PathBuf> {
    let vdir = asset_versions_dir(file_path)?;
    let existing = list_version_files_sorted(&vdir);
    let stem = file_path.file_stem().and_then(|s| s.to_str()).unwrap_or("asset");
    let ext = file_path.extension().and_then(|s| s.to_str()).unwrap_or("png");
    let legacy_prev = file_path.with_file_name(format!("{stem}.prev.{ext}"));

    if existing.is_empty() {
        let _ = fs::create_dir_all(&vdir);
        let mut idx = 1u32;
        if legacy_prev.is_file() {
            let v1 = vdir.join(format!("v{idx:02}.{ext}"));
            let _ = fs::copy(&legacy_prev, &v1);
            let _ = fs::remove_file(&legacy_prev);
            idx += 1;
        }
        if file_path.is_file() {
            let cur_v = vdir.join(format!("v{idx:02}.{ext}"));
            let _ = fs::copy(file_path, &cur_v);
            let _ = fs::write(vdir.join("active.txt"), format!("v{idx:02}.{ext}"));
        }
    }
    Some(vdir)
}

fn archive_into_versions(file_path: &Path, src_path: &Path, set_active: bool) -> Option<PathBuf> {
    let vdir = ensure_asset_versions_bootstrapped(file_path)?;
    let _ = fs::create_dir_all(&vdir);
    let ext = src_path
        .extension()
        .or_else(|| file_path.extension())
        .and_then(|s| s.to_str())
        .unwrap_or("png");
    let next_n = next_version_num(&vdir);
    let vname = format!("v{next_n:02}.{ext}");
    let dst = vdir.join(&vname);
    if fs::copy(src_path, &dst).is_ok() {
        if set_active {
            let _ = fs::write(vdir.join("active.txt"), &vname);
        }
        return Some(dst);
    }
    None
}

/// 纯只读查询版本列表：严禁在查询时创建任何目录或复制文件，彻底杜绝触发文件监听循环！
#[tauri::command]
fn list_asset_versions(file_path: String) -> Result<Vec<AssetVersionItem>, String> {
    let target = PathBuf::from(&file_path);
    if is_version_internal_path(&target) {
        return Ok(Vec::new());
    }
    let Some(vdir) = asset_versions_dir(&target) else {
        return Ok(Vec::new());
    };
    let files = if vdir.is_dir() {
        list_version_files_sorted(&vdir)
    } else {
        Vec::new()
    };

    // 尚未产生历史版本时：零磁盘写入，直接内存返回当前正式图作为 v1
    if files.is_empty() {
        if !target.is_file() {
            return Ok(Vec::new());
        }
        let meta = fs::metadata(&target).ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime = meta
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let fname = target
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("v01.png")
            .to_string();
        return Ok(vec![AssetVersionItem {
            version_name: fname,
            label: "v1".to_string(),
            path: target.to_string_lossy().to_string(),
            size,
            mtime,
            is_active: true,
        }]);
    }

    let active_name = fs::read_to_string(vdir.join("active.txt"))
        .unwrap_or_default()
        .trim()
        .to_string();
    let last_idx = files.last().map(|(n, _)| *n);
    let mut out = Vec::new();
    for (num, p) in files {
        let fname = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let meta = fs::metadata(&p).ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime = meta
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let is_active = if !active_name.is_empty() {
            fname == active_name
        } else {
            Some(num) == last_idx
        };
        out.push(AssetVersionItem {
            version_name: fname,
            label: format!("v{num}"),
            path: p.to_string_lossy().to_string(),
            size,
            mtime,
            is_active,
        });
    }
    Ok(out)
}

#[tauri::command]
fn switch_asset_version(file_path: String, version_path: String) -> Result<bool, String> {
    let target = PathBuf::from(&file_path);
    let src = PathBuf::from(&version_path);
    if !src.is_file() {
        return Err(format!("目标版本文件不存在: {version_path}"));
    }
    let Some(vdir) = ensure_asset_versions_bootstrapped(&target) else {
        return Err("无法解析资产版本目录".to_string());
    };
    if let Some(parent) = target.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::copy(&src, &target).map_err(|e| format!("切换版本覆盖原图失败: {e}"))?;
    if let Some(vname) = src.file_name().and_then(|s| s.to_str()) {
        let _ = fs::write(vdir.join("active.txt"), vname);
    }
    Ok(true)
}

#[tauri::command]
fn archive_extra_asset_version(file_path: String, temp_path: String) -> Result<bool, String> {
    let target = PathBuf::from(&file_path);
    let src = PathBuf::from(&temp_path);
    if !src.is_file() {
        return Err(format!("待归档图片不存在: {temp_path}"));
    }
    archive_into_versions(&target, &src, false)
        .ok_or_else(|| "归档候选版本失败".to_string())?;
    let _ = fs::remove_file(&src);
    Ok(true)
}

#[tauri::command]
async fn sync_canvas_asset_version(
    app: AppHandle,
    project_dir: String,
    file_path: String,
    asset_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let (prog, mut args) = resolve_sidecar(&app, &settings)?;
    let dreamina_bin = resolve_dreamina(&app, &settings);
    args.push("sync-canvas-version".to_string());
    args.push(project_dir.clone());
    args.push(file_path);
    args.push(dreamina_bin);
    if let Some(aid) = asset_id {
        if !aid.trim().is_empty() {
            args.push(aid);
        }
    }
    let res = tokio::task::spawn_blocking(move || {
        spawn_command_capture(&prog, &args, Some(project_dir.as_str()))
    })
    .await
    .map_err(|e| e.to_string())?;
    let trimmed = res.stdout.trim();
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if val.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let err = val
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("同步即梦画布节点失败")
                .to_string();
            return Err(err);
        }
        return Ok(val);
    }
    if !res.ok {
        let msg = if !res.stderr.trim().is_empty() {
            res.stderr.trim().to_string()
        } else {
            res.stdout.trim().to_string()
        };
        return Err(format!("同步即梦画布失败: {msg}"));
    }
    Ok(serde_json::json!({ "ok": true }))
}

#[tauri::command]
async fn run_dreamina_cli(
    app: AppHandle,
    args: Vec<String>,
    cwd: Option<String>,
) -> Result<CmdResult, String> {
    let settings = read_settings_inner();
    let bin = resolve_dreamina(&app, &settings);

    let res = tokio::task::spawn_blocking(move || {
        // 兼容 dreamina-canvas resource download 不允许覆盖已存在文件，并自动归档多版本供卡片左上角切换：
        let is_res_download = args.iter().any(|a| a == "resource") && args.iter().any(|a| a == "download");
        let mut download_out_path: Option<PathBuf> = None;
        let mut backup_pair: Option<(PathBuf, PathBuf)> = None;
        if is_res_download {
            if let Some(pos) = args.iter().position(|a| a == "--output" || a == "-o") {
                if let Some(out_str) = args.get(pos + 1) {
                    let out_path = PathBuf::from(out_str);
                    if let Some(parent) = out_path.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    let is_temp_candidate = out_path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .map(|n| n.contains(".__cand_"))
                        .unwrap_or(false);
                    if !is_temp_candidate {
                        download_out_path = Some(out_path.clone());
                    }
                    if out_path.is_file() {
                        if !is_temp_candidate {
                            // 先把当前原图归档进 .versions/<stem>/v01... 保证历史版本永不丢失
                            let _ = ensure_asset_versions_bootstrapped(&out_path);
                        }
                        let stem = out_path
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or("asset");
                        let ext = out_path
                            .extension()
                            .and_then(|s| s.to_str())
                            .unwrap_or("png");
                        let prev_path = out_path.with_file_name(format!("{stem}.prev.{ext}"));
                        let _ = fs::remove_file(&prev_path);
                        if fs::rename(&out_path, &prev_path).is_ok() {
                            backup_pair = Some((out_path, prev_path));
                        }
                    }
                }
            }
        }

        let cmd_res = spawn_command_capture(&bin, &args, cwd.as_deref());
        if let Some((orig_path, prev_path)) = backup_pair {
            if !cmd_res.ok || !orig_path.is_file() {
                let _ = fs::rename(&prev_path, &orig_path);
            } else {
                // 新图下载成功：把新图归档为新版本并设为 active，再清理临时 .prev 文件
                let _ = archive_into_versions(&orig_path, &orig_path, true);
                let _ = fs::remove_file(&prev_path);
            }
        } else if cmd_res.ok {
            if let Some(out_p) = download_out_path {
                if out_p.is_file() {
                    let _ = ensure_asset_versions_bootstrapped(&out_p);
                }
            }
        }
        cmd_res
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(res)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DreaminaCreditsInfo {
    ok: bool,
    available: Option<f64>,
    display_name: Option<String>,
    vip_level: Option<String>,
    expires_at: Option<String>,
    synced_at: u64,
    error: Option<String>,
}

/// 实时查询本机即梦账户剩余积分（调用 dreamina-canvas auth account --format json）
#[tauri::command]
async fn get_dreamina_credits(app: AppHandle) -> Result<DreaminaCreditsInfo, String> {
    let settings = read_settings_inner();
    let bin = resolve_dreamina(&app, &settings);
    let synced_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let info = tokio::task::spawn_blocking(move || {
        let args = vec![
            "auth".to_string(),
            "account".to_string(),
            "--format".to_string(),
            "json".to_string(),
        ];
        let res = spawn_command_capture(&bin, &args, None);
        if !res.ok {
            let err_msg = if !res.stderr.trim().is_empty() {
                res.stderr.trim().to_string()
            } else if !res.stdout.trim().is_empty() {
                res.stdout.trim().to_string()
            } else {
                "查询即梦账户积分失败，请确认已完成即梦授权登录".to_string()
            };
            return DreaminaCreditsInfo {
                ok: false,
                available: None,
                display_name: None,
                vip_level: None,
                expires_at: None,
                synced_at,
                error: Some(err_msg),
            };
        }
        let parsed: serde_json::Value = match serde_json::from_str(&res.stdout) {
            Ok(v) => v,
            Err(e) => {
                return DreaminaCreditsInfo {
                    ok: false,
                    available: None,
                    display_name: None,
                    vip_level: None,
                    expires_at: None,
                    synced_at,
                    error: Some(format!("解析即梦积分 JSON 失败: {e}")),
                };
            }
        };
        if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let em = parsed
                .pointer("/error/message")
                .and_then(|v| v.as_str())
                .unwrap_or("即梦账号未登录或会话已过期")
                .to_string();
            return DreaminaCreditsInfo {
                ok: false,
                available: None,
                display_name: None,
                vip_level: None,
                expires_at: None,
                synced_at,
                error: Some(em),
            };
        }
        let data = parsed.get("data").unwrap_or(&parsed);
        let parse_num = |v: Option<&serde_json::Value>| -> Option<f64> {
            match v {
                Some(serde_json::Value::Number(n)) => n.as_f64(),
                Some(serde_json::Value::String(s)) => s.trim().parse::<f64>().ok(),
                _ => None,
            }
        };
        let available = parse_num(data.get("availableCredits"))
            .or_else(|| parse_num(data.pointer("/credits/available")));
        let display_name = data
            .get("displayName")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let vip_level = data
            .get("vipLevel")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let expires_at = data
            .pointer("/credits/details/0/expiresAt")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        DreaminaCreditsInfo {
            ok: available.is_some(),
            available,
            display_name,
            vip_level,
            expires_at,
            synced_at,
            error: if available.is_some() {
                None
            } else {
                Some("即梦返回数据中未包含积分余额字段".to_string())
            },
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(info)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FeishuStatusInfo {
    installed: bool,
    bin_path: Option<String>,
    configured: bool,
    logged_in: bool,
    user_name: Option<String>,
    user_open_id: Option<String>,
    app_id: Option<String>,
    expires_at: Option<String>,
    refresh_expires_at: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FeishuQrSession {
    ok: bool,
    stage: String,
    url: String,
    device_code: Option<String>,
    qr_data_url: Option<String>,
    expires_in: Option<u64>,
    message: String,
}

fn encode_base64_bytes(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() { input[i + 1] as u32 } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

fn resolve_lark_cli(settings: &AppSettings) -> Option<String> {
    if !settings.lark_cli_path.trim().is_empty() && Path::new(settings.lark_cli_path.trim()).is_file() {
        return Some(settings.lark_cli_path.trim().to_string());
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let cand = PathBuf::from(&appdata).join("npm").join("lark-cli.cmd");
            if cand.is_file() {
                return Some(cand.to_string_lossy().to_string());
            }
        }
        if let Some(home) = dirs::home_dir() {
            for cand in [
                home.join("AppData").join("Roaming").join("npm").join("lark-cli.cmd"),
                home.join(".local").join("bin").join("lark-cli.exe"),
                home.join("bin").join("lark-cli.exe"),
            ] {
                if cand.is_file() {
                    return Some(cand.to_string_lossy().to_string());
                }
            }
        }
        let mut probe = Command::new("where");
        probe.arg("lark-cli").creation_flags(CREATE_NO_WINDOW);
        if let Ok(out) = probe.output() {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                for line in text.lines() {
                    let trimmed = line.trim();
                    if !trimmed.is_empty() && Path::new(trimmed).is_file() {
                        if trimmed.to_lowercase().ends_with(".cmd") || trimmed.to_lowercase().ends_with(".exe") {
                            return Some(trimmed.to_string());
                        }
                    }
                }
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let mut cands: Vec<PathBuf> = vec![
            PathBuf::from("/opt/homebrew/bin/lark-cli"),
            PathBuf::from("/usr/local/bin/lark-cli"),
        ];
        if let Some(home) = dirs::home_dir() {
            cands.push(home.join(".local").join("node").join("bin").join("lark-cli"));
            cands.push(home.join(".npm-global").join("bin").join("lark-cli"));
            cands.push(home.join(".local").join("bin").join("lark-cli"));
            cands.push(home.join("bin").join("lark-cli"));
        }
        for c in cands {
            if c.is_file() {
                return Some(c.to_string_lossy().to_string());
            }
        }
        let mut probe = Command::new("which");
        probe.arg("lark-cli");
        #[cfg(target_os = "macos")]
        probe.env("PATH", enriched_macos_path());
        if let Ok(out) = probe.output() {
            if out.status.success() {
                let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !p.is_empty() && Path::new(&p).is_file() {
                    return Some(p);
                }
            }
        }
    }
    None
}

fn spawn_lark_cli_capture(bin: &str, args: &[String], cwd: Option<&str>) -> CmdResult {
    let low = bin.to_lowercase();
    let is_cmd_script = cfg!(target_os = "windows") && (low.ends_with(".cmd") || low.ends_with(".bat") || low == "lark-cli");
    let mut cmd = if is_cmd_script {
        let mut c = Command::new("cmd");
        c.arg("/C").arg(bin).args(args);
        c
    } else {
        let mut c = Command::new(bin);
        c.args(args);
        c
    };
    cmd.env("LARKSUITE_CLI_NO_UPDATE_NOTIFIER", "1");
    cmd.env("LARKSUITE_CLI_NO_SKILLS_NOTIFIER", "1");
    cmd.env("PYTHONUTF8", "1");
    #[cfg(target_os = "macos")]
    cmd.env("PATH", enriched_macos_path());
    if let Some(dir) = cwd {
        if Path::new(dir).is_dir() {
            cmd.current_dir(dir);
        }
    }
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let full_cmd = format!("{bin} {}", args.join(" "));
    match cmd.output() {
        Ok(out) => CmdResult {
            ok: out.status.success(),
            code: out.status.code().unwrap_or(-1),
            stdout: String::from_utf8_lossy(&out.stdout).to_string(),
            stderr: String::from_utf8_lossy(&out.stderr).to_string(),
            command: full_cmd,
        },
        Err(e) => CmdResult {
            ok: false,
            code: -1,
            stdout: String::new(),
            stderr: format!("无法启动 lark-cli: {e}"),
            command: full_cmd,
        },
    }
}

fn generate_lark_qr_data_url(bin: &str, url: &str) -> Option<String> {
    let tmp_dir = std::env::temp_dir();
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let fname = format!("jy_feishu_qr_{ts}.png");
    let full_path = tmp_dir.join(&fname);
    let args = vec![
        "auth".to_string(),
        "qrcode".to_string(),
        url.to_string(),
        "--output".to_string(),
        fname,
    ];
    let res = spawn_lark_cli_capture(bin, &args, Some(&tmp_dir.to_string_lossy()));
    if !res.ok || !full_path.is_file() {
        return None;
    }
    let bytes = fs::read(&full_path).ok();
    let _ = fs::remove_file(&full_path);
    bytes.map(|b| format!("data:image/png;base64,{}", encode_base64_bytes(&b)))
}

#[tauri::command]
async fn get_feishu_status() -> Result<FeishuStatusInfo, String> {
    let settings = read_settings_inner();
    let info = tokio::task::spawn_blocking(move || {
        let Some(bin) = resolve_lark_cli(&settings) else {
            return FeishuStatusInfo {
                installed: false,
                bin_path: None,
                configured: false,
                logged_in: false,
                user_name: None,
                user_open_id: None,
                app_id: None,
                expires_at: None,
                refresh_expires_at: None,
                error: Some("本机尚未安装飞书 CLI（lark-cli）".to_string()),
            };
        };
        let args = vec![
            "auth".to_string(),
            "status".to_string(),
            "--json".to_string(),
            "--verify".to_string(),
        ];
        let res = spawn_lark_cli_capture(&bin, &args, None);
        let raw = if !res.stdout.trim().is_empty() {
            res.stdout.trim()
        } else {
            res.stderr.trim()
        };
        let parsed: serde_json::Value = serde_json::from_str(raw).unwrap_or_default();
        if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let subtype = parsed
                .pointer("/error/subtype")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let msg = parsed
                .pointer("/error/message")
                .and_then(|v| v.as_str())
                .unwrap_or("飞书尚未完成应用凭证配置")
                .to_string();
            return FeishuStatusInfo {
                installed: true,
                bin_path: Some(bin),
                configured: subtype != "not_configured",
                logged_in: false,
                user_name: None,
                user_open_id: None,
                app_id: None,
                expires_at: None,
                refresh_expires_at: None,
                error: Some(msg),
            };
        }
        let app_id = parsed.get("appId").and_then(|v| v.as_str()).map(|s| s.to_string());
        let user_node = parsed.pointer("/identities/user");
        let user_status = user_node
            .and_then(|u| u.get("status"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let token_status = user_node
            .and_then(|u| u.get("tokenStatus"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let logged_in = user_status == "ready" && (token_status == "valid" || token_status.is_empty());
        let user_name = user_node
            .and_then(|u| u.get("userName"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let user_open_id = user_node
            .and_then(|u| u.get("openId"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let expires_at = user_node
            .and_then(|u| u.get("expiresAt"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let refresh_expires_at = user_node
            .and_then(|u| u.get("refreshExpiresAt"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        FeishuStatusInfo {
            installed: true,
            bin_path: Some(bin),
            configured: app_id.is_some(),
            logged_in,
            user_name,
            user_open_id,
            app_id,
            expires_at,
            refresh_expires_at,
            error: if logged_in {
                None
            } else {
                Some("应用凭证已就绪，请扫码完成飞书用户登录授权".to_string())
            },
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(info)
}

#[tauri::command]
async fn feishu_start_config_init(state: State<'_, FeishuInitState>) -> Result<FeishuQrSession, String> {
    let settings = read_settings_inner();
    let Some(bin) = resolve_lark_cli(&settings) else {
        return Err("未检测到飞书 CLI（lark-cli），请先安装 @larksuite/cli".to_string());
    };
    // 清理上一次残留的 config init 进程
    if let Ok(mut guard) = state.child.lock() {
        if let Some(mut old) = guard.take() {
            let _ = old.kill();
        }
    }

    let bin_clone = bin.clone();
    let (mut child, found_url) = tokio::task::spawn_blocking(move || -> Result<(std::process::Child, String), String> {
        use std::io::{BufRead, BufReader};
        use std::sync::mpsc;

        let low = bin_clone.to_lowercase();
        let is_cmd_script = cfg!(target_os = "windows") && (low.ends_with(".cmd") || low.ends_with(".bat") || low == "lark-cli");
        let mut cmd = if is_cmd_script {
            let mut c = Command::new("cmd");
            c.args(["/C", &bin_clone, "config", "init", "--new", "--brand", "feishu"]);
            c
        } else {
            let mut c = Command::new(&bin_clone);
            c.args(["config", "init", "--new", "--brand", "feishu"]);
            c
        };
        cmd.env("LARKSUITE_CLI_NO_UPDATE_NOTIFIER", "1");
        cmd.env("LARKSUITE_CLI_NO_SKILLS_NOTIFIER", "1");
        #[cfg(target_os = "macos")]
        cmd.env("PATH", enriched_macos_path());
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = cmd.spawn().map_err(|e| format!("启动飞书应用初始化失败: {e}"))?;
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let (tx, rx) = mpsc::channel::<Result<String, String>>();
        let collected_err = Arc::new(Mutex::new(Vec::<String>::new()));

        let spawn_reader = |pipe: Option<Box<dyn std::io::Read + Send>>,
                            tx_c: mpsc::Sender<Result<String, String>>,
                            err_buf: Arc<Mutex<Vec<String>>>| {
            if let Some(p) = pipe {
                std::thread::spawn(move || {
                    let mut reader = BufReader::new(p);
                    let mut line = String::new();
                    let mut sent = false;
                    loop {
                        line.clear();
                        let n = reader.read_line(&mut line).unwrap_or(0);
                        if n == 0 {
                            break;
                        }
                        let trimmed = line.trim();
                        if !trimmed.is_empty() && !trimmed.contains('█') && !trimmed.contains('▀') && !trimmed.contains('▄') {
                            if let Ok(mut buf) = err_buf.lock() {
                                if buf.len() < 20 {
                                    buf.push(trimmed.to_string());
                                }
                            }
                        }
                        if !sent {
                            if let Some(idx) = line.find("https://") {
                                let candidate = line[idx..]
                                    .trim()
                                    .split_whitespace()
                                    .next()
                                    .unwrap_or("")
                                    .to_string();
                                if candidate.contains("feishu.cn") || candidate.contains("larkoffice.com") {
                                    let _ = tx_c.send(Ok(candidate));
                                    sent = true;
                                }
                            }
                        }
                    }
                });
            }
        };

        spawn_reader(
            stdout.map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
            tx.clone(),
            Arc::clone(&collected_err),
        );
        spawn_reader(
            stderr.map(|s| Box::new(s) as Box<dyn std::io::Read + Send>),
            tx,
            Arc::clone(&collected_err),
        );

        let url = match rx.recv_timeout(Duration::from_secs(18)) {
            Ok(Ok(u)) if !u.is_empty() => u,
            _ => {
                let _ = child.kill();
                let diag = collected_err
                    .lock()
                    .map(|v| v.join(" | "))
                    .unwrap_or_default();
                let msg = if diag.is_empty() {
                    "等待飞书返回初始化链接超时（18秒），请检查网络或终端执行 lark-cli config init --new".to_string()
                } else {
                    format!("未能获取飞书初始化链接：{diag}")
                };
                return Err(msg);
            }
        };
        Ok((child, url))
    })
    .await
    .map_err(|e| e.to_string())??;

    // 托管子进程句柄
    if let Ok(mut guard) = state.child.lock() {
        *guard = Some(child);
    } else {
        let _ = child.kill();
    }

    let url_clone = found_url.clone();
    let qr_data_url = tokio::task::spawn_blocking(move || generate_lark_qr_data_url(&bin, &url_clone))
        .await
        .ok()
        .flatten();

    Ok(FeishuQrSession {
        ok: true,
        stage: "config_init".to_string(),
        url: found_url,
        device_code: None,
        qr_data_url,
        expires_in: Some(300),
        message: "请用手机飞书扫码或点「浏览器打开」，确认创建个人飞书 CLI 应用凭证。".to_string(),
    })
}

#[tauri::command]
async fn feishu_start_login() -> Result<FeishuQrSession, String> {
    let settings = read_settings_inner();
    let Some(bin) = resolve_lark_cli(&settings) else {
        return Err("未检测到飞书 CLI（lark-cli），请先安装 @larksuite/cli".to_string());
    };
    tokio::task::spawn_blocking(move || {
        let args = vec![
            "auth".to_string(),
            "login".to_string(),
            "--domain".to_string(),
            "sheets".to_string(),
            "--domain".to_string(),
            "drive".to_string(),
            "--domain".to_string(),
            "docs".to_string(),
            "--no-wait".to_string(),
            "--json".to_string(),
        ];
        let res = spawn_lark_cli_capture(&bin, &args, None);
        let raw = if !res.stdout.trim().is_empty() {
            res.stdout.trim()
        } else {
            res.stderr.trim()
        };
        let parsed: serde_json::Value = serde_json::from_str(raw)
            .map_err(|e| format!("解析飞书登录响应失败: {e} ({raw})"))?;
        if parsed.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let msg = parsed
                .pointer("/error/message")
                .and_then(|v| v.as_str())
                .unwrap_or("发起飞书授权失败");
            return Err(msg.to_string());
        }
        let url = parsed
            .get("verification_url")
            .or_else(|| parsed.get("verification_uri_complete"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let device_code = parsed
            .get("device_code")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let expires_in = parsed.get("expires_in").and_then(|v| v.as_u64());
        if url.is_empty() || device_code.is_none() {
            return Err(format!("未获取到飞书授权链接或 device_code: {raw}"));
        }
        let qr_data_url = generate_lark_qr_data_url(&bin, &url);
        Ok(FeishuQrSession {
            ok: true,
            stage: "user_login".to_string(),
            url,
            device_code,
            qr_data_url,
            expires_in,
            message: "请用手机飞书扫码或点「浏览器打开」完成授权，确认后再点下方「我已完成扫码」按钮。".to_string(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn feishu_finish_login(device_code: String) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let Some(bin) = resolve_lark_cli(&settings) else {
        return Err("未检测到飞书 CLI（lark-cli）".to_string());
    };
    tokio::task::spawn_blocking(move || {
        let args = vec![
            "auth".to_string(),
            "login".to_string(),
            "--device-code".to_string(),
            device_code,
            "--json".to_string(),
        ];
        let res = spawn_lark_cli_capture(&bin, &args, None);
        let raw = if !res.stdout.trim().is_empty() {
            res.stdout.trim()
        } else {
            res.stderr.trim()
        };
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) {
            if val.get("ok").and_then(|v| v.as_bool()) == Some(false) {
                let err = val
                    .pointer("/error/message")
                    .and_then(|v| v.as_str())
                    .unwrap_or("授权尚未完成，请在手机/浏览器确认后重试");
                return Err(err.to_string());
            }
            return Ok(val);
        }
        if !res.ok {
            return Err(format!("确认飞书登录失败: {raw}"));
        }
        Ok(serde_json::json!({ "ok": true }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn feishu_logout() -> Result<bool, String> {
    let settings = read_settings_inner();
    let Some(bin) = resolve_lark_cli(&settings) else {
        return Ok(true);
    };
    tokio::task::spawn_blocking(move || {
        let args = vec!["auth".to_string(), "logout".to_string(), "--json".to_string()];
        let _ = spawn_lark_cli_capture(&bin, &args, None);
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn feishu_sync_push(
    app: AppHandle,
    project_dir: String,
    skip_images: Option<bool>,
) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let (prog, mut args) = resolve_sidecar(&app, &settings)?;
    let Some(lark_bin) = resolve_lark_cli(&settings) else {
        return Err("本机尚未安装飞书 CLI（lark-cli），请先点击顶部「接入飞书」查看安装与扫码引导。".to_string());
    };
    args.push("feishu-sync-push".to_string());
    args.push(project_dir.clone());
    args.push(lark_bin);
    if skip_images.unwrap_or(false) {
        args.push("--skip-images".to_string());
    }
    let res = tokio::task::spawn_blocking(move || {
        spawn_command_capture(&prog, &args, Some(project_dir.as_str()))
    })
    .await
    .map_err(|e| e.to_string())?;
    let trimmed = res.stdout.trim();
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if val.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            return Err(val.get("error").and_then(|v| v.as_str()).unwrap_or("同步至飞书表格失败").to_string());
        }
        return Ok(val);
    }
    Err(format!("同步至飞书表格失败: {}", if !res.stderr.trim().is_empty() { res.stderr } else { res.stdout }))
}

#[tauri::command]
async fn feishu_sync_pull(app: AppHandle, project_dir: String) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let (prog, mut args) = resolve_sidecar(&app, &settings)?;
    let Some(lark_bin) = resolve_lark_cli(&settings) else {
        return Err("本机尚未安装飞书 CLI（lark-cli）".to_string());
    };
    args.push("feishu-sync-pull".to_string());
    args.push(project_dir.clone());
    args.push(lark_bin);
    let res = tokio::task::spawn_blocking(move || {
        spawn_command_capture(&prog, &args, Some(project_dir.as_str()))
    })
    .await
    .map_err(|e| e.to_string())?;
    let trimmed = res.stdout.trim();
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if val.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            return Err(val.get("error").and_then(|v| v.as_str()).unwrap_or("从飞书表格拉取失败").to_string());
        }
        return Ok(val);
    }
    Err(format!("从飞书表格拉取失败: {}", if !res.stderr.trim().is_empty() { res.stderr } else { res.stdout }))
}

#[tauri::command]
async fn feishu_update_single_asset(
    app: AppHandle,
    project_dir: String,
    asset_id: String,
    file_path: Option<String>,
) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let (prog, mut args) = resolve_sidecar(&app, &settings)?;
    let Some(lark_bin) = resolve_lark_cli(&settings) else {
        return Ok(serde_json::json!({ "ok": true, "skipped": true, "reason": "未安装飞书 CLI" }));
    };
    args.push("feishu-update-single".to_string());
    args.push(project_dir.clone());
    args.push(lark_bin);
    args.push(asset_id);
    if let Some(fp) = file_path {
        if !fp.trim().is_empty() {
            args.push(fp);
        }
    }
    let res = tokio::task::spawn_blocking(move || {
        spawn_command_capture(&prog, &args, Some(project_dir.as_str()))
    })
    .await
    .map_err(|e| e.to_string())?;
    let trimmed = res.stdout.trim();
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        return Ok(val);
    }
    Ok(serde_json::json!({ "ok": false, "error": res.stderr }))
}

#[tauri::command]
async fn list_skills(app: AppHandle) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let (prog, mut args) = resolve_sidecar(&app, &settings)?;
    args.push("list-skills".to_string());
    let res = tokio::task::spawn_blocking(move || spawn_command_capture(&prog, &args, None))
        .await
        .map_err(|e| e.to_string())?;
    serde_json::from_str(&res.stdout).map_err(|e| format!("读取 Skill 清单失败: {e}"))
}

#[tauri::command]
async fn read_skill(app: AppHandle, name: String) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let (prog, mut args) = resolve_sidecar(&app, &settings)?;
    args.push("read-skill".to_string());
    args.push(name);
    let res = tokio::task::spawn_blocking(move || spawn_command_capture(&prog, &args, None))
        .await
        .map_err(|e| e.to_string())?;
    serde_json::from_str(&res.stdout).map_err(|e| format!("读取 Skill 失败: {e}"))
}

#[tauri::command]
async fn import_skills(
    app: AppHandle,
    source_path: String,
    targets: Option<Vec<String>>,
) -> Result<serde_json::Value, String> {
    let settings = read_settings_inner();
    let (prog, mut args) = resolve_sidecar(&app, &settings)?;
    args.push("import-skills".to_string());
    args.push(source_path);
    let csv = targets
        .filter(|t| !t.is_empty())
        .map(|t| t.join(","))
        .unwrap_or_else(|| "agents,codex,claude".to_string());
    args.push(csv);
    let res = tokio::task::spawn_blocking(move || spawn_command_capture(&prog, &args, None))
        .await
        .map_err(|e| e.to_string())?;
    let trimmed = res.stdout.trim();
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if val.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let err = val
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("导入/更新 Skill 失败")
                .to_string();
            return Err(err);
        }
        return Ok(val);
    }
    let msg = if !res.stderr.trim().is_empty() {
        res.stderr.trim().to_string()
    } else {
        res.stdout.trim().to_string()
    };
    Err(format!("导入/更新 Skill 失败: {msg}"))
}

#[tauri::command]
fn watch_project(
    app: AppHandle,
    state: State<'_, WatcherState>,
    project_dir: String,
) -> Result<bool, String> {
    let target = PathBuf::from(&project_dir);
    if !target.is_dir() {
        return Err(format!("监听目录不存在: {project_dir}"));
    }

    let mut guard = state.watcher.lock().map_err(|e| e.to_string())?;
    let mut dir_guard = state.watched_dir.lock().map_err(|e| e.to_string())?;
    if dir_guard.as_deref() == Some(project_dir.as_str()) && guard.is_some() {
        return Ok(true);
    }

    // 停掉旧监听
    *guard = None;

    let app_handle = app.clone();
    let last_emit = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(5)));
    let dir_clone = project_dir.clone();

    let mut watcher = RecommendedWatcher::new(
        move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                // 过滤纯访问事件以及版本库目录内部变动，并做 400ms 防抖
                if event.kind.is_access() {
                    return;
                }
                if !event.paths.is_empty() && event.paths.iter().all(|p| is_version_internal_path(p)) {
                    return;
                }
                if let Ok(mut last) = last_emit.lock() {
                    if last.elapsed() < Duration::from_millis(400) {
                        return;
                    }
                    *last = Instant::now();
                }
                let _ = app_handle.emit("project-changed", &dir_clone);
            }
        },
        Config::default(),
    )
    .map_err(|e| format!("创建目录监听失败: {e}"))?;

    watcher
        .watch(&target, RecursiveMode::Recursive)
        .map_err(|e| format!("监听项目目录失败: {e}"))?;

    *guard = Some(watcher);
    *dir_guard = Some(project_dir);
    Ok(true)
}

#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("读取文件失败 ({path}): {e}"))
}

#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<bool, String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    fs::write(p, content).map_err(|e| format!("写入文件失败 ({path}): {e}"))?;
    Ok(true)
}

#[tauri::command]
fn copy_files_to_dir(files: Vec<String>, dest_dir: String) -> Result<Vec<String>, String> {
    let dest = PathBuf::from(&dest_dir);
    fs::create_dir_all(&dest).map_err(|e| format!("创建目标目录失败: {e}"))?;
    let mut copied = Vec::new();
    for src_str in files {
        let src = PathBuf::from(&src_str);
        if let Some(fname) = src.file_name() {
            let target = dest.join(fname);
            if target.is_file() && target != src {
                let stem = target.file_stem().and_then(|s| s.to_str()).unwrap_or("asset");
                let ext = target.extension().and_then(|s| s.to_str()).unwrap_or("bin");
                let prev = target.with_file_name(format!("{stem}.prev.{ext}"));
                let _ = fs::copy(&target, &prev);
            }
            fs::copy(&src, &target)
                .map_err(|e| format!("复制文件失败 ({} -> {}): {e}", src.display(), target.display()))?;
            copied.push(target.to_string_lossy().to_string());
        }
    }
    Ok(copied)
}

#[tauri::command]
fn open_in_explorer(path: String) -> Result<bool, String> {
    let p = PathBuf::from(&path);
    #[cfg(target_os = "windows")]
    {
        if p.is_file() {
            Command::new("explorer")
                .args(["/select,", &path])
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            Command::new("explorer")
                .arg(&path)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if p.is_file() {
            Command::new("open")
                .args(["-R", &path])
                .spawn()
                .map_err(|e| e.to_string())?;
        } else {
            Command::new("open")
                .arg(&path)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let target = if p.is_file() {
            p.parent().map(|d| d.to_string_lossy().to_string()).unwrap_or(path)
        } else {
            path
        };
        let _ = Command::new("xdg-open").arg(&target).spawn();
    }
    Ok(true)
}

#[tauri::command]
fn load_app_settings() -> AppSettings {
    read_settings_inner()
}

#[tauri::command]
fn save_app_settings(settings: AppSettings) -> Result<bool, String> {
    write_settings_inner(&settings)?;
    Ok(true)
}

#[derive(Debug, Serialize)]
pub struct AiCliStatus {
    pub provider: String,
    pub label: String,
    pub installed: bool,
    pub path: Option<String>,
    pub login_hint: String,
}

fn find_in_path_or_candidates(names: &[&str], extra_candidates: &[PathBuf]) -> Option<PathBuf> {
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in names {
                let p = dir.join(name);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    for cand in extra_candidates {
        if cand.is_file() {
            return Some(cand.clone());
        }
    }
    None
}

fn resolve_ai_cli_binary(provider: &str, custom_path: &str) -> Option<PathBuf> {
    let custom = custom_path.trim();
    if !custom.is_empty() {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    let local_app = std::env::var("LOCALAPPDATA").unwrap_or_default();
    let app_data = std::env::var("APPDATA").unwrap_or_default();
    let user_prof = std::env::var("USERPROFILE").unwrap_or_default();
    let home_dir = dirs::home_dir().unwrap_or_else(|| PathBuf::from(&user_prof));

    match provider {
        "agy_cli" => find_in_path_or_candidates(
            if cfg!(target_os = "windows") {
                &["agy.exe", "agy.cmd", "agy"]
            } else {
                &["agy"]
            },
            &[
                PathBuf::from(&local_app).join("agy").join("bin").join("agy.exe"),
                PathBuf::from(&user_prof).join(".local").join("bin").join("agy.exe"),
                home_dir.join(".local").join("bin").join("agy"),
                home_dir.join("bin").join("agy"),
                PathBuf::from("/opt/homebrew/bin/agy"),
                PathBuf::from("/usr/local/bin/agy"),
                PathBuf::from("/Applications/Antigravity.app/Contents/Resources/app/bin/agy"),
            ],
        ),
        "claude_cli" => find_in_path_or_candidates(
            if cfg!(target_os = "windows") {
                &["claude.exe", "claude.cmd", "claude"]
            } else {
                &["claude"]
            },
            &[
                PathBuf::from(&user_prof).join(".local").join("bin").join("claude.exe"),
                PathBuf::from(&app_data).join("npm").join("claude.cmd"),
                PathBuf::from(&local_app).join("Programs").join("claude").join("claude.exe"),
                home_dir.join(".local").join("bin").join("claude"),
                home_dir.join(".npm-global").join("bin").join("claude"),
                PathBuf::from("/opt/homebrew/bin/claude"),
                PathBuf::from("/usr/local/bin/claude"),
            ],
        ),
        "codex_cli" => find_in_path_or_candidates(
            if cfg!(target_os = "windows") {
                &["codex.exe", "codex.cmd", "codex"]
            } else {
                &["codex"]
            },
            &[
                PathBuf::from(&app_data).join("npm").join("codex.cmd"),
                PathBuf::from(&user_prof).join(".local").join("bin").join("codex.exe"),
                home_dir.join(".local").join("bin").join("codex"),
                home_dir.join(".npm-global").join("bin").join("codex"),
                PathBuf::from("/opt/homebrew/bin/codex"),
                PathBuf::from("/usr/local/bin/codex"),
            ],
        ),
        _ => None,
    }
}

fn provider_display_name(provider: &str) -> &'static str {
    match provider {
        "agy_cli" => "Antigravity CLI (agy)",
        "claude_cli" => "Claude Code CLI (claude)",
        "codex_cli" => "OpenAI Codex CLI (codex)",
        _ => "OpenAI 协议 API",
    }
}

/// 扫描本机已安装的官方 OAuth CLI（agy / claude / codex）
#[tauri::command]
fn detect_ai_clis() -> Vec<AiCliStatus> {
    let specs = [
        ("agy_cli", "Antigravity CLI (agy · Google/Claude/Gemini 订阅)", "运行 agy 登录授权"),
        ("claude_cli", "Claude Code CLI (claude · Claude Pro/Max 订阅)", "需先 npm i -g @anthropic-ai/claude-code 后运行 claude 登录"),
        ("codex_cli", "OpenAI Codex CLI (codex · ChatGPT Plus/Pro 订阅)", "需先 npm i -g @openai/codex 后运行 codex login 登录"),
    ];
    specs
        .iter()
        .map(|(prov, label, hint)| {
            let found = resolve_ai_cli_binary(prov, "");
            AiCliStatus {
                provider: prov.to_string(),
                label: label.to_string(),
                installed: found.is_some(),
                path: found.map(|p| p.to_string_lossy().to_string()),
                login_hint: hint.to_string(),
            }
        })
        .collect()
}

/// 打开独立系统终端窗口，引导用户完成官方 CLI 的正版 OAuth 浏览器登录
#[tauri::command]
fn launch_cli_auth_login(provider: String, custom_path: Option<String>) -> Result<String, String> {
    let custom = custom_path.unwrap_or_default();
    let bin = resolve_ai_cli_binary(&provider, &custom);

    #[cfg(target_os = "windows")]
    {
        let ps_cmd = match provider.as_str() {
            "claude_cli" => {
                if let Some(p) = bin {
                    format!("Write-Host '正在启动 Claude Code 官方 OAuth 登录（完成后直接关闭此窗口）...' -ForegroundColor Cyan; & '{}' /login", p.to_string_lossy())
                } else {
                    "Write-Host '未检测到 claude CLI，正在尝试通过 npm 全局安装 @anthropic-ai/claude-code ...' -ForegroundColor Yellow; npm.cmd install -g @anthropic-ai/claude-code; claude".to_string()
                }
            }
            "codex_cli" => {
                if let Some(p) = bin {
                    format!("Write-Host '正在启动 OpenAI Codex 官方 OAuth 登录（使用 ChatGPT 订阅账号授权）...' -ForegroundColor Cyan; & '{}' login", p.to_string_lossy())
                } else {
                    "Write-Host '未检测到 codex CLI，正在尝试通过 npm 全局安装 @openai/codex ...' -ForegroundColor Yellow; npm.cmd install -g @openai/codex; codex login".to_string()
                }
            }
            _ => {
                if let Some(p) = bin {
                    format!("Write-Host '正在检测 Antigravity CLI (agy) 状态与模型...' -ForegroundColor Cyan; & '{}' models", p.to_string_lossy())
                } else {
                    "Write-Host '未在本机检测到 agy.exe，请先安装 Antigravity 桌面端并启用 agy CLI。' -ForegroundColor Yellow".to_string()
                }
            }
        };
        Command::new("powershell")
            .args(["-NoExit", "-Command", &ps_cmd])
            .spawn()
            .map_err(|e| format!("打开授权终端失败: {e}"))?;
        Ok(format!("已打开 {} 官方 OAuth 授权终端", provider_display_name(&provider)))
    }
    #[cfg(target_os = "macos")]
    {
        let shell_cmd = match provider.as_str() {
            "claude_cli" => {
                if let Some(p) = bin {
                    format!("echo '正在启动 Claude Code 官方 OAuth 登录...'; '{}' /login", p.to_string_lossy())
                } else {
                    "echo '未检测到 claude CLI，正在通过 npm 安装 @anthropic-ai/claude-code ...'; npm install -g @anthropic-ai/claude-code && claude".to_string()
                }
            }
            "codex_cli" => {
                if let Some(p) = bin {
                    format!("echo '正在启动 OpenAI Codex 官方 OAuth 登录...'; '{}' login", p.to_string_lossy())
                } else {
                    "echo '未检测到 codex CLI，正在通过 npm 安装 @openai/codex ...'; npm install -g @openai/codex@latest && codex login".to_string()
                }
            }
            _ => {
                if let Some(p) = bin {
                    format!("echo '正在检测 Antigravity CLI (agy) 状态与模型...'; '{}' models", p.to_string_lossy())
                } else {
                    "echo '未在本机检测到 agy，请先安装 Antigravity 桌面端并在菜单中启用 agy CLI。'".to_string()
                }
            }
        };
        let escaped = shell_cmd.replace('\\', "\\\\").replace('"', "\\\"");
        let osa = format!("tell application \"Terminal\" to do script \"export PATH=/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/bin:$PATH; {escaped}\"");
        Command::new("osascript")
            .args(["-e", &osa, "-e", "tell application \"Terminal\" to activate"])
            .spawn()
            .map_err(|e| format!("打开 macOS 终端失败: {e}"))?;
        Ok(format!("已打开 macOS Terminal 进行 {} 官方 OAuth 授权", provider_display_name(&provider)))
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let _ = bin;
        Ok(format!("请在终端中运行 {} 完成官方登录", provider))
    }
}

/// 统一调用本机已通过官方 OAuth 登录的 CLI（agy / claude / codex），自动避开 Windows 命令行长度限制
fn run_oauth_cli_blocking(
    provider: &str,
    custom_path: &str,
    cli_model: &str,
    prompt_text: &str,
    workspace_dir: Option<&Path>,
    prompt_file_hint: Option<&Path>,
    extra_read_files: &[PathBuf],
) -> Result<String, String> {
    let Some(bin) = resolve_ai_cli_binary(provider, custom_path) else {
        return Err(format!(
            "未在本机找到 {} 可执行文件，请先在「系统设置」点击「打开官方登录/安装终端」安装并授权。",
            provider_display_name(provider)
        ));
    };

    let bin_str = bin.to_string_lossy().to_string();
    let is_cmd_script = bin_str.to_lowercase().ends_with(".cmd") || bin_str.to_lowercase().ends_with(".bat");
    let model_trim = cli_model.trim();

    // 针对 agy_cli：通过精确文件列表 + 仅允许 read_file（禁止触发无头模式无法授权的 command 工具）彻底避免空返回
    let mut temp_file_to_clean: Option<PathBuf> = None;
    let output = match provider {
        "agy_cli" => {
            let mut cmd = if is_cmd_script {
                let mut c = Command::new("cmd");
                c.args(["/C", &bin_str]);
                c
            } else {
                Command::new(&bin)
            };

            let prompt_arg = if let Some(pf) = prompt_file_hint {
                let extra_list = if extra_read_files.is_empty() {
                    String::new()
                } else {
                    let joined = extra_read_files
                        .iter()
                        .map(|p| p.to_string_lossy().to_string())
                        .collect::<Vec<_>>()
                        .join(" 、");
                    format!("，以及以下视觉抽帧接触表图片：{joined}")
                };
                format!(
                    "请仅使用只读文件读取工具（read_file）依次读取文件 {}{extra_list}。严禁调用任何终端命令（run_command/shell）或写文件工具，阅读完毕后请严格按文件中的规范直接将最终标准 JSON 代码块输出到回复正文中，不要输出多余寒暄。",
                    pf.to_string_lossy()
                )
            } else if prompt_text.len() > 2800 {
                let tmp = std::env::temp_dir().join(format!(
                    "jy_studio_prompt_{}.md",
                    std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis())
                        .unwrap_or(0)
                ));
                fs::write(&tmp, prompt_text).map_err(|e| format!("写入临时提示词文件失败: {e}"))?;
                let p_str = tmp.to_string_lossy().to_string();
                temp_file_to_clean = Some(tmp);
                format!(
                    "请仅使用只读文件读取工具（read_file）读取文件 {} 中的全部任务要求与上下文。严禁调用任何终端命令或写文件工具，阅读完毕后直接输出最终正文结果，不要额外客套。",
                    p_str
                )
            } else {
                prompt_text.to_string()
            };

            cmd.args(["-p", &prompt_arg, "--output-format", "text", "--disable-slash-commands", "--print-timeout", "240s"]);
            if !model_trim.is_empty() {
                cmd.args(["--model", model_trim]);
            }
            if let Some(dir) = workspace_dir {
                cmd.args(["--add-dir", &dir.to_string_lossy()]);
            }
            if let Some(ref tf) = temp_file_to_clean {
                if let Some(p) = tf.parent() {
                    cmd.args(["--add-dir", &p.to_string_lossy()]);
                }
            }
            cmd.env("PYTHONIOENCODING", "utf-8");
            #[cfg(target_os = "macos")]
            cmd.env("PATH", enriched_macos_path());
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            cmd.output().map_err(|e| format!("执行 agy CLI 失败: {e}"))?
        }
        "claude_cli" => {
            let mut cmd = if is_cmd_script {
                let mut c = Command::new("cmd");
                c.args(["/C", &bin_str]);
                c
            } else {
                Command::new(&bin)
            };
            cmd.args(["-p", "--output-format", "text"]);
            if !model_trim.is_empty() {
                cmd.args(["--model", model_trim]);
            }
            if let Some(dir) = workspace_dir {
                cmd.args(["--add-dir", &dir.to_string_lossy()]);
            }
            cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
            #[cfg(target_os = "macos")]
            cmd.env("PATH", enriched_macos_path());
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let mut child = cmd.spawn().map_err(|e| format!("启动 Claude Code CLI 失败: {e}"))?;
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(prompt_text.as_bytes());
            }
            child.wait_with_output().map_err(|e| format!("等待 Claude Code CLI 返回失败: {e}"))?
        }
        "codex_cli" => {
            let mut cmd = if is_cmd_script {
                let mut c = Command::new("cmd");
                c.args(["/C", &bin_str]);
                c
            } else {
                Command::new(&bin)
            };
            cmd.args(["exec", "--skip-git-repo-check"]);
            if !model_trim.is_empty() {
                cmd.args(["-m", model_trim]);
            }
            if let Some(dir) = workspace_dir {
                cmd.args(["-C", &dir.to_string_lossy()]);
            }
            cmd.arg("-");
            cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
            #[cfg(target_os = "macos")]
            cmd.env("PATH", enriched_macos_path());
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let mut child = cmd.spawn().map_err(|e| format!("启动 Codex CLI 失败: {e}"))?;
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(prompt_text.as_bytes());
            }
            child.wait_with_output().map_err(|e| format!("等待 Codex CLI 返回失败: {e}"))?
        }
        other => return Err(format!("不支持的 CLI 提供方: {other}")),
    };

    if let Some(tf) = temp_file_to_clean {
        let _ = fs::remove_file(tf);
    }

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        return Err(format!(
            "{} 执行失败（退出码 {:?}）：{}",
            provider_display_name(provider),
            output.status.code(),
            if !stderr.is_empty() { stderr } else { stdout }
        ));
    }
    if stdout.is_empty() {
        if !stderr.is_empty() {
            return Err(format!("{} 未返回正文（诊断信息：{}）", provider_display_name(provider), stderr));
        }
        return Err(format!("{} 返回内容为空，请确认已完成官方 OAuth 登录。", provider_display_name(provider)));
    }
    Ok(stdout)
}

#[tauri::command]
async fn llm_chat(request: LlmChatRequest) -> Result<LlmChatResponse, String> {
    let settings = read_settings_inner();
    let provider = settings.llm_provider.trim().to_string();

    // 分支 1：官方 OAuth CLI 模式（agy / claude / codex），使用用户本机订阅账号授权
    if matches!(provider.as_str(), "agy_cli" | "claude_cli" | "codex_cli") {
        let combined_prompt = request
            .messages
            .iter()
            .map(|m| {
                let role_label = match m.role.as_str() {
                    "system" => "【系统规范】",
                    "assistant" => "【助手历史】",
                    _ => "【用户任务】",
                };
                format!("{role_label}\n{}", m.content)
            })
            .collect::<Vec<_>>()
            .join("\n\n");

        let custom_path = settings.llm_cli_path.clone();
        let cli_model = settings.llm_cli_model.clone();
        let prov_clone = provider.clone();
        let res = tokio::task::spawn_blocking(move || {
            run_oauth_cli_blocking(&prov_clone, &custom_path, &cli_model, &combined_prompt, None, None, &[])
        })
        .await
        .map_err(|e| format!("CLI 线程异常: {e}"))?;

        let model_label = if settings.llm_cli_model.trim().is_empty() {
            provider_display_name(&provider).to_string()
        } else {
            format!("{} / {}", provider_display_name(&provider), settings.llm_cli_model.trim())
        };
        return match res {
            Ok(content) => Ok(LlmChatResponse {
                ok: true,
                content,
                model: model_label,
                error: None,
            }),
            Err(err) => Ok(LlmChatResponse {
                ok: false,
                content: String::new(),
                model: model_label,
                error: Some(err),
            }),
        };
    }

    // 分支 2：标准 OpenAI 协议 API Key 模式
    if settings.llm_api_key.trim().is_empty() {
        return Ok(LlmChatResponse {
            ok: false,
            content: String::new(),
            model: settings.llm_model,
            error: Some("尚未配置大模型 API Key，请在「系统设置」填写 API Key，或切换为「官方 OAuth CLI 模式（agy / claude / codex）」。".to_string()),
        });
    }

    let base = settings.llm_base_url.trim().trim_end_matches('/');
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };

    let messages_json: Vec<serde_json::Value> = request
        .messages
        .into_iter()
        .map(|m| serde_json::json!({ "role": m.role, "content": m.content }))
        .collect();

    let mut body = serde_json::json!({
        "model": settings.llm_model,
        "messages": messages_json,
        "temperature": request.temperature.unwrap_or(0.4),
    });
    if let Some(mt) = request.max_tokens {
        body["max_tokens"] = serde_json::json!(mt);
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", settings.llm_api_key.trim()))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await;

    match resp {
        Ok(r) => {
            let status = r.status();
            let text = r.text().await.unwrap_or_default();
            if !status.is_success() {
                return Ok(LlmChatResponse {
                    ok: false,
                    content: String::new(),
                    model: settings.llm_model,
                    error: Some(format!("接口返回 HTTP {status}: {text}")),
                });
            }
            let parsed: serde_json::Value = serde_json::from_str(&text)
                .map_err(|e| format!("解析模型响应 JSON 失败: {e}"))?;
            let content = parsed["choices"][0]["message"]["content"]
                .as_str()
                .unwrap_or("")
                .to_string();
            Ok(LlmChatResponse {
                ok: true,
                content,
                model: settings.llm_model,
                error: None,
            })
        }
        Err(e) => Ok(LlmChatResponse {
            ok: false,
            content: String::new(),
            model: settings.llm_model,
            error: Some(format!("网络请求失败: {e}")),
        }),
    }
}

fn current_update_platform_keys() -> &'static [&'static str] {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        &["windows-x86_64", "win-x64"]
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        &["windows-aarch64", "windows-x86_64"]
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        &["darwin-aarch64", "macos-aarch64", "darwin-universal"]
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        &["darwin-x86_64", "macos-x86_64", "darwin-universal"]
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        &["linux-x86_64"]
    }
}

fn is_newer_version(latest: &str, current: &str) -> bool {
    let parse = |s: &str| -> Vec<u64> {
        s.trim()
            .trim_start_matches('v')
            .split(|c: char| c == '.' || c == '-')
            .take(3)
            .map(|p| p.parse::<u64>().unwrap_or(0))
            .collect()
    };
    let a = parse(latest);
    let b = parse(current);
    let len = a.len().max(b.len());
    for i in 0..len {
        let av = *a.get(i).unwrap_or(&0);
        let bv = *b.get(i).unwrap_or(&0);
        if av != bv {
            return av > bv;
        }
    }
    false
}

#[tauri::command]
async fn check_app_update(app: AppHandle) -> Result<UpdateCheckResult, String> {
    let current = app.package_info().version.to_string();
    let settings = read_settings_inner();
    let url = settings.update_manifest_url.trim().to_string();
    let platform_keys = current_update_platform_keys();
    let primary_platform = platform_keys.first().copied().unwrap_or("unknown");

    if url.is_empty() {
        return Ok(UpdateCheckResult {
            current_version: current,
            configured: false,
            has_update: false,
            latest_version: None,
            notes: None,
            download_url: None,
            message: format!(
                "尚未配置更新清单（latest.json）地址（当前平台：{primary_platform}），可在设置中填入 GitHub Releases 地址。"
            ),
        });
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent(format!("JY-Studio/{current} ({primary_platform})"))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client.get(&url).send().await.map_err(|e| format!("拉取更新清单失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("更新清单请求失败: HTTP {}", resp.status()));
    }
    let manifest: serde_json::Value = resp.json().await.map_err(|e| format!("解析 latest.json 失败: {e}"))?;
    let latest = manifest["version"].as_str().unwrap_or("").trim_start_matches('v').to_string();
    let notes = manifest["notes"].as_str().map(|s| s.to_string());

    let mut download_url: Option<String> = None;
    for key in platform_keys {
        if let Some(u) = manifest["platforms"][key]["url"].as_str() {
            if !u.trim().is_empty() {
                download_url = Some(u.trim().to_string());
                break;
            }
        }
    }
    if download_url.is_none() {
        download_url = manifest["url"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string());
    }

    let has_update = !latest.is_empty() && is_newer_version(&latest, &current);
    Ok(UpdateCheckResult {
        current_version: current.clone(),
        configured: true,
        has_update,
        latest_version: if latest.is_empty() { None } else { Some(latest.clone()) },
        notes,
        download_url,
        message: if has_update {
            format!("发现新版本 v{latest}（当前 v{current} · 平台 {primary_platform}）")
        } else {
            format!("当前已是最新版本 v{current}（平台 {primary_platform}）")
        },
    })
}

#[derive(Debug, Clone, Serialize)]
struct UpdateDownloadProgress {
    stage: String,
    downloaded: u64,
    total: u64,
    percent: u8,
    message: String,
}

/// 软件内一键流式下载新版本安装包，并自动退出当前旧版、静默覆盖安装并重新启动（支持 Windows x64 与 macOS Apple Silicon）
#[tauri::command]
async fn download_and_install_update(
    app: AppHandle,
    url: String,
    version: Option<String>,
) -> Result<String, String> {
    let url_trim = url.trim().to_string();
    if !(url_trim.starts_with("https://") || url_trim.starts_with("http://")) {
        return Err("无效的更新下载地址，仅支持 http/https 链接".to_string());
    }
    let ver_safe = version
        .unwrap_or_else(|| "latest".to_string())
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect::<String>();
    let ext = if cfg!(target_os = "windows") { "exe" } else { "dmg" };
    let target_file = std::env::temp_dir().join(format!("JY-Studio-Update-{ver_safe}.{ext}"));

    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            stage: "connecting".to_string(),
            downloaded: 0,
            total: 0,
            percent: 0,
            message: "正在连接 GitHub Releases 下载新安装包...".to_string(),
        },
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .user_agent("JY-Studio-AutoUpdater/1.0")
        .build()
        .map_err(|e| format!("初始化下载客户端失败: {e}"))?;

    let mut resp = client
        .get(&url_trim)
        .send()
        .await
        .map_err(|e| format!("请求安装包失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载安装包失败: HTTP {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(0);

    let mut file = fs::File::create(&target_file)
        .map_err(|e| format!("创建临时安装文件失败: {e}"))?;
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("下载过程中断: {e}"))?
    {
        file.write_all(&chunk)
            .map_err(|e| format!("写入安装包失败: {e}"))?;
        downloaded += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(180) {
            let pct = if total > 0 {
                ((downloaded as f64 / total as f64) * 100.0).min(99.0) as u8
            } else {
                0
            };
            let _ = app.emit(
                "update-download-progress",
                UpdateDownloadProgress {
                    stage: "downloading".to_string(),
                    downloaded,
                    total,
                    percent: pct,
                    message: if total > 0 {
                        format!(
                            "正在下载 v{ver_safe}：{:.1} MB / {:.1} MB ({pct}%)",
                            downloaded as f64 / 1024.0 / 1024.0,
                            total as f64 / 1024.0 / 1024.0
                        )
                    } else {
                        format!("正在下载 v{ver_safe}：{:.1} MB", downloaded as f64 / 1024.0 / 1024.0)
                    },
                },
            );
            last_emit = Instant::now();
        }
    }
    file.flush().map_err(|e| format!("刷盘失败: {e}"))?;
    drop(file);

    if downloaded < 1_000_000 {
        let _ = fs::remove_file(&target_file);
        return Err("下载的安装包体积异常偏小（<1MB），可能被网络拦截，请重试或用浏览器手动下载".to_string());
    }

    let _ = app.emit(
        "update-download-progress",
        UpdateDownloadProgress {
            stage: "installing".to_string(),
            downloaded,
            total: if total > 0 { total } else { downloaded },
            percent: 100,
            message: "下载完成！正在自动退出旧版、静默覆盖安装并重新启动...".to_string(),
        },
    );

    #[cfg(target_os = "windows")]
    {
        let current_exe = std::env::current_exe().unwrap_or_else(|_| {
            let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
            PathBuf::from(local).join("JY Studio").join("jy-studio-app.exe")
        });
        let bat_path = std::env::temp_dir().join("jy_studio_auto_update.bat");
        let setup_str = target_file.to_string_lossy();
        let exe_str = current_exe.to_string_lossy();
        // 使用纯 ASCII 批处理：等待旧进程退出 -> 静默覆盖安装 (/S) -> 自动重启新版
        let bat = format!(
            "@echo off\r\nping 127.0.0.1 -n 3 >nul\r\n\"{setup_str}\" /S\r\nping 127.0.0.1 -n 2 >nul\r\nif exist \"%LOCALAPPDATA%\\JY Studio\\jy-studio-app.exe\" (\r\n  start \"\" \"%LOCALAPPDATA%\\JY Studio\\jy-studio-app.exe\"\r\n) else if exist \"{exe_str}\" (\r\n  start \"\" \"{exe_str}\"\r\n)\r\ndel /f /q \"{setup_str}\" >nul 2>&1\r\n"
        );
        fs::write(&bat_path, bat.as_bytes()).map_err(|e| format!("写入更新引导脚本失败: {e}"))?;
        Command::new("cmd")
            .args(["/C", &bat_path.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("启动自动安装失败: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        let sh_path = std::env::temp_dir().join("jy_studio_auto_update.sh");
        let dmg_str = target_file.to_string_lossy().replace('\'', "'\\''");
        let sh = format!(
            "#!/usr/bin/env bash\nsleep 2\nMNT=\"/tmp/jy_studio_upd_mnt_$$\"\nmkdir -p \"$MNT\"\nhdiutil attach '{dmg_str}' -nobrowse -quiet -mountpoint \"$MNT\"\nAPP_SRC=\"$(find \"$MNT\" -maxdepth 2 -name '*.app' | head -n 1)\"\nif [ -n \"$APP_SRC\" ] && [ -d \"$APP_SRC\" ]; then\n  rm -rf \"/Applications/JY Studio.app\"\n  cp -R \"$APP_SRC\" \"/Applications/JY Studio.app\"\n  xattr -cr \"/Applications/JY Studio.app\" || true\nfi\nhdiutil detach \"$MNT\" -quiet || true\nrm -rf \"$MNT\" '{dmg_str}' || true\nopen \"/Applications/JY Studio.app\" || true\n"
        );
        fs::write(&sh_path, sh.as_bytes()).map_err(|e| format!("写入 macOS 更新脚本失败: {e}"))?;
        Command::new("/bin/bash")
            .arg(&sh_path)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("启动 macOS 自动安装失败: {e}"))?;
    }

    // 延迟 450ms 退出旧版，确保前端收到返回与最后一条进度事件
    let app_for_exit = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(450)).await;
        app_for_exit.exit(0);
    });

    Ok("下载完成，正在自动覆盖安装并重启软件...".to_string())
}

#[tauri::command]
async fn open_suno_window(app: AppHandle, url: Option<String>) -> Result<bool, String> {
    if let Some(existing) = app.get_webview_window("suno-studio") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(true);
    }

    let target_url_str = url
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "https://suno.com/create".to_string());
    let parsed_url = target_url_str
        .parse()
        .map_err(|e| format!("无效的 Suno 网址: {e}"))?;

    // Windows WebView2 必须在 async 线程中创建新窗口且复用主 WebView2 环境目录，避免主线程初始化死锁白屏
    let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36 Edg/134.0.0.0";
    WebviewWindowBuilder::new(&app, "suno-studio", WebviewUrl::External(parsed_url))
        .title("Suno 音乐创作窗 · 精鹰短剧工作台（登录状态自动保持）")
        .user_agent(ua)
        .inner_size(1220.0, 820.0)
        .min_inner_size(900.0, 620.0)
        .center()
        .build()
        .map_err(|e| format!("打开内置 Suno 窗口失败: {e}"))?;

    Ok(true)
}

#[tauri::command]
fn start_music_download_watch(
    app: AppHandle,
    state: State<'_, MusicWatchState>,
    project_dir: String,
    cue_id: String,
) -> Result<String, String> {
    let download_dir = dirs::download_dir()
        .ok_or_else(|| "未能定位当前 Windows 用户的下载目录 (Downloads)".to_string())?;
    if !download_dir.is_dir() {
        return Err(format!("下载目录不存在: {}", download_dir.display()));
    }

    {
        let mut t = state.target.lock().map_err(|e| e.to_string())?;
        *t = Some(MusicWatchTarget {
            project_dir: project_dir.clone(),
            cue_id: cue_id.trim().to_string(),
        });
    }

    let mut guard = state.watcher.lock().map_err(|e| e.to_string())?;
    if guard.is_some() {
        // 监听器已在运行，仅更新目标 Cue ID 即可
        return Ok(download_dir.to_string_lossy().to_string());
    }

    let target_arc = Arc::clone(&state.target);
    let seen_files: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let app_handle = app.clone();

    let mut watcher = RecommendedWatcher::new(
        move |res: notify::Result<Event>| {
            let Ok(event) = res else { return };
            if event.kind.is_access() || event.kind.is_remove() {
                return;
            }
            for path in event.paths {
                if !path.is_file() {
                    continue;
                }
                let ext = path
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|s| s.to_lowercase())
                    .unwrap_or_default();
                if !matches!(ext.as_str(), "mp3" | "wav" | "flac" | "m4a") {
                    continue;
                }
                let key = path.to_string_lossy().to_string();
                {
                    let Ok(mut seen) = seen_files.lock() else { continue };
                    if seen.contains(&key) {
                        continue;
                    }
                    seen.insert(key.clone());
                }

                let target_snapshot = {
                    let Ok(guard) = target_arc.lock() else { continue };
                    guard.as_ref().map(|t| (t.project_dir.clone(), t.cue_id.clone()))
                };
                let Some((proj_dir, cid)) = target_snapshot else { continue };
                let app_clone = app_handle.clone();
                let seen_clone = Arc::clone(&seen_files);

                // 异步等待浏览器完成写盘后再拷贝重命名到 05_music/inbox/
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(800));
                    let Ok(meta) = fs::metadata(&path) else {
                        if let Ok(mut s) = seen_clone.lock() {
                            s.remove(&key);
                        }
                        return;
                    };
                    if meta.len() < 4096 {
                        if let Ok(mut s) = seen_clone.lock() {
                            s.remove(&key);
                        }
                        return;
                    }

                    let orig_name = path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("suno_track.mp3");
                    let lower_orig = orig_name.to_lowercase();
                    let lower_cid = cid.to_lowercase();
                    let final_name = if !cid.is_empty() && !lower_orig.starts_with(&lower_cid) {
                        format!("{cid}_{orig_name}")
                    } else {
                        orig_name.to_string()
                    };

                    let inbox = PathBuf::from(&proj_dir).join("05_music").join("inbox");
                    if fs::create_dir_all(&inbox).is_ok() {
                        let dest = inbox.join(&final_name);
                        if fs::copy(&path, &dest).is_ok() {
                            let _ = app_clone.emit(
                                "suno-music-imported",
                                serde_json::json!({
                                    "cue_id": cid,
                                    "file_name": final_name,
                                    "target_path": dest.to_string_lossy().to_string(),
                                }),
                            );
                        }
                    }
                });
            }
        },
        Config::default(),
    )
    .map_err(|e| format!("启动下载目录监听失败: {e}"))?;

    watcher
        .watch(&download_dir, RecursiveMode::NonRecursive)
        .map_err(|e| format!("监听下载目录失败: {e}"))?;

    *guard = Some(watcher);
    Ok(download_dir.to_string_lossy().to_string())
}

#[tauri::command]
fn stop_music_download_watch(state: State<'_, MusicWatchState>) -> Result<bool, String> {
    if let Ok(mut guard) = state.watcher.lock() {
        *guard = None;
    }
    if let Ok(mut t) = state.target.lock() {
        *t = None;
    }
    Ok(true)
}

fn percent_encode_utf8(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 3);
    for b in input.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

#[derive(Debug, Deserialize)]
pub struct SunoGenerateRequest {
    pub project_dir: String,
    pub cue_id: String,
    pub title: String,
    pub style: String,
    pub exclude: Option<String>,
    pub instrumental: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct SunoGenerateResponse {
    pub ok: bool,
    pub task_id: Option<String>,
    pub audio_url: Option<String>,
    pub saved_path: Option<String>,
    pub file_name: Option<String>,
    pub error: Option<String>,
}

fn find_first_audio_url(val: &serde_json::Value) -> Option<String> {
    if let Some(obj) = val.as_object() {
        for key in ["audio_url", "audioUrl", "stream_audio_url", "streamAudioUrl"] {
            if let Some(s) = obj.get(key).and_then(|v| v.as_str()) {
                let t = s.trim();
                if t.starts_with("http://") || t.starts_with("https://") {
                    return Some(t.to_string());
                }
            }
        }
        for (_, child) in obj {
            if let Some(found) = find_first_audio_url(child) {
                return Some(found);
            }
        }
    } else if let Some(arr) = val.as_array() {
        for item in arr {
            if let Some(found) = find_first_audio_url(item) {
                return Some(found);
            }
        }
    }
    None
}

fn extract_suno_task_id(val: &serde_json::Value) -> Option<String> {
    if let Some(s) = val.get("data").and_then(|d| d.as_str()) {
        if !s.trim().is_empty() {
            return Some(s.trim().to_string());
        }
    }
    if let Some(obj) = val.get("data").and_then(|d| d.as_object()) {
        for k in ["taskId", "task_id", "id"] {
            if let Some(s) = obj.get(k).and_then(|v| v.as_str()) {
                if !s.trim().is_empty() {
                    return Some(s.trim().to_string());
                }
            }
        }
    }
    for k in ["taskId", "task_id", "id"] {
        if let Some(s) = val.get(k).and_then(|v| v.as_str()) {
            if !s.trim().is_empty() {
                return Some(s.trim().to_string());
            }
        }
    }
    None
}

fn extract_suno_status(val: &serde_json::Value) -> String {
    if let Some(obj) = val.get("data").and_then(|d| d.as_object()) {
        for k in ["status", "state"] {
            if let Some(s) = obj.get(k).and_then(|v| v.as_str()) {
                return s.to_uppercase();
            }
        }
    }
    for k in ["status", "state"] {
        if let Some(s) = val.get(k).and_then(|v| v.as_str()) {
            return s.to_uppercase();
        }
    }
    String::new()
}

fn sanitize_filename_part(raw: &str) -> String {
    let mut out = String::new();
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' || ('\u{4e00}'..='\u{9fff}').contains(&ch) {
            out.push(ch);
        } else if ch.is_whitespace() {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "track".to_string()
    } else {
        trimmed.chars().take(40).collect()
    }
}

/// 通过配置的第三方 Suno API 全自动生成纯音乐配乐并下载到项目 05_music/inbox/
#[tauri::command]
async fn generate_suno_music(request: SunoGenerateRequest) -> Result<SunoGenerateResponse, String> {
    let settings = read_settings_inner();
    let base_raw = settings.suno_api_base_url.trim().trim_end_matches('/');
    let api_key = settings.suno_api_key.trim();
    if base_raw.is_empty() || api_key.is_empty() {
        return Ok(SunoGenerateResponse {
            ok: false,
            task_id: None,
            audio_url: None,
            saved_path: None,
            file_name: None,
            error: Some("尚未配置 Suno API 地址或密钥，请先前往「系统设置」填写。".to_string()),
        });
    }

    let mode = if settings.suno_api_mode.trim().is_empty() {
        "suno_proxy".to_string()
    } else {
        settings.suno_api_mode.trim().to_string()
    };
    let instrumental = request.instrumental.unwrap_or(true);
    let exclude = request.exclude.unwrap_or_default();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| e.to_string())?;

    // 1. 提交异步生成任务
    let (submit_url, payload) = if mode == "sunoapi_org" {
        (
            format!("{base_raw}/api/v1/generate"),
            serde_json::json!({
                "customMode": true,
                "instrumental": instrumental,
                "model": "V4",
                "style": request.style,
                "title": request.title,
                "negativeTags": exclude,
                "prompt": if instrumental { "" } else { request.style.as_str() },
            }),
        )
    } else {
        // 标准 Suno 中转协议（兼容 NewAPI / OneAPI / suno-api 等主流聚合商）
        let url = if base_raw.ends_with("/suno/submit/music") {
            base_raw.to_string()
        } else {
            format!("{base_raw}/suno/submit/music")
        };
        (
            url,
            serde_json::json!({
                "prompt": "",
                "tags": request.style,
                "negative_tags": exclude,
                "title": request.title,
                "make_instrumental": instrumental,
                "mv": "chirp-v4",
            }),
        )
    };

    let resp = client
        .post(&submit_url)
        .header("Authorization", format!("Bearer {api_key}"))
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("提交 Suno 生成请求失败: {e}"))?;

    let status = resp.status();
    let resp_text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Ok(SunoGenerateResponse {
            ok: false,
            task_id: None,
            audio_url: None,
            saved_path: None,
            file_name: None,
            error: Some(format!("Suno API 提交返回 HTTP {status}: {resp_text}")),
        });
    }

    let submit_json: serde_json::Value = serde_json::from_str(&resp_text).unwrap_or_default();
    // 有些同步中转会直接返回 audio_url
    let mut final_audio_url = find_first_audio_url(&submit_json);
    let task_id = extract_suno_task_id(&submit_json);

    // 2. 轮询异步生成结果（最长等待约 180 秒，每 5 秒轮询一次）
    if final_audio_url.is_none() {
        let Some(tid) = task_id.clone() else {
            return Ok(SunoGenerateResponse {
                ok: false,
                task_id: None,
                audio_url: None,
                saved_path: None,
                file_name: None,
                error: Some(format!("Suno API 未返回任务 ID 或音频链接：{resp_text}")),
            });
        };

        let poll_url = if mode == "sunoapi_org" {
            format!("{base_raw}/api/v1/generate/record-info?taskId={tid}")
        } else {
            let root = base_raw.trim_end_matches("/suno/submit/music");
            format!("{root}/suno/fetch/{tid}")
        };

        for _ in 0..36 {
            tokio::time::sleep(Duration::from_secs(5)).await;
            let poll_res = client
                .get(&poll_url)
                .header("Authorization", format!("Bearer {api_key}"))
                .send()
                .await;
            let Ok(pr) = poll_res else { continue; };
            let Ok(ptxt) = pr.text().await else { continue; };
            let pjson: serde_json::Value = serde_json::from_str(&ptxt).unwrap_or_default();
            let st = extract_suno_status(&pjson);
            if st.contains("FAIL") || st.contains("ERROR") {
                return Ok(SunoGenerateResponse {
                    ok: false,
                    task_id: Some(tid),
                    audio_url: None,
                    saved_path: None,
                    file_name: None,
                    error: Some(format!("Suno 任务失败 ({st}): {ptxt}")),
                });
            }
            if let Some(url) = find_first_audio_url(&pjson) {
                // 等待完整状态或直接下载就绪的 mp3
                if st.is_empty() || st.contains("SUCCESS") || st.contains("COMPLETE") || url.contains(".mp3") || url.contains(".wav") {
                    final_audio_url = Some(url);
                    break;
                }
            }
        }
    }

    let Some(audio_url) = final_audio_url else {
        return Ok(SunoGenerateResponse {
            ok: false,
            task_id,
            audio_url: None,
            saved_path: None,
            file_name: None,
            error: Some("等待 Suno API 生成超时（180 秒），请稍后重试或检查 API 服务商状态。".to_string()),
        });
    };

    // 3. 下载音频并保存到 05_music/inbox/{cue_id}_{title}.mp3
    let dl_client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let audio_bytes = dl_client
        .get(&audio_url)
        .send()
        .await
        .map_err(|e| format!("下载生成音频失败: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("读取音频数据失败: {e}"))?;

    let ext = if audio_url.to_lowercase().contains(".wav") { "wav" } else { "mp3" };
    let clean_title = sanitize_filename_part(&request.title);
    let file_name = format!("{}_{}.{}", request.cue_id.trim(), clean_title, ext);
    let inbox_dir = PathBuf::from(&request.project_dir).join("05_music").join("inbox");
    fs::create_dir_all(&inbox_dir).map_err(|e| format!("创建配乐目录失败: {e}"))?;
    let dest = inbox_dir.join(&file_name);
    fs::write(&dest, &audio_bytes).map_err(|e| format!("保存配乐文件失败: {e}"))?;

    Ok(SunoGenerateResponse {
        ok: true,
        task_id,
        audio_url: Some(audio_url),
        saved_path: Some(dest.to_string_lossy().to_string()),
        file_name: Some(file_name),
        error: None,
    })
}

fn base64_encode_bytes(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[derive(Debug, Serialize)]
pub struct AiDirectorEdlResponse {
    pub ok: bool,
    pub edl_path: Option<String>,
    pub raw_content: String,
    pub used_vision: bool,
    pub model: String,
    pub error: Option<String>,
}

/// 调用已配置的多模态大模型 API（附带时间码接触表图片 + 真实语音 VAD 提示词），生成 AI 导演精剪单 cut_edl.json
#[tauri::command]
async fn ai_director_generate_edl(
    project_dir: String,
    use_vision: Option<bool>,
) -> Result<AiDirectorEdlResponse, String> {
    let settings = read_settings_inner();
    let provider = settings.llm_provider.trim().to_string();
    let work_dir = PathBuf::from(&project_dir).join("04_edit").join("ai_cut");
    let prompt_path = work_dir.join("director_prompt.md");
    if !prompt_path.is_file() {
        return Ok(AiDirectorEdlResponse {
            ok: false,
            edl_path: None,
            raw_content: String::new(),
            used_vision: false,
            model: settings.llm_model,
            error: Some("未找到精剪分析材料包，请先执行 prepare 生成抽帧图与分析数据。".to_string()),
        });
    }

    // 分支 1：官方 OAuth CLI 模式（agy / claude / codex），自动挂载抽帧目录并传递精确图片清单
    if matches!(provider.as_str(), "agy_cli" | "claude_cli" | "codex_cli") {
        let prompt_text = fs::read_to_string(&prompt_path).map_err(|e| e.to_string())?;
        let want_vision = use_vision.unwrap_or(true);
        let mut sheet_paths: Vec<PathBuf> = Vec::new();
        if want_vision {
            // 优先从 analysis.json 读取本次 prepare 实际产出的接触表列表，避免读到旧遗留图
            let analysis_path = work_dir.join("analysis.json");
            if let Ok(atext) = fs::read_to_string(&analysis_path) {
                if let Ok(aval) = serde_json::from_str::<serde_json::Value>(&atext) {
                    if let Some(arr) = aval.get("contact_sheets").and_then(|v| v.as_array()) {
                        for item in arr.iter().take(6) {
                            if let Some(pstr) = item.as_str() {
                                let pb = PathBuf::from(pstr);
                                if pb.is_file() {
                                    sheet_paths.push(pb);
                                }
                            }
                        }
                    }
                }
            }
            if sheet_paths.is_empty() {
                if let Ok(entries) = fs::read_dir(&work_dir) {
                    let mut jpgs: Vec<PathBuf> = entries
                        .flatten()
                        .map(|e| e.path())
                        .filter(|p| {
                            p.is_file()
                                && p.file_name()
                                    .and_then(|n| n.to_str())
                                    .map(|s| s.starts_with("frames_") && s.ends_with(".jpg"))
                                    .unwrap_or(false)
                        })
                        .collect();
                    jpgs.sort();
                    sheet_paths.extend(jpgs.into_iter().take(6));
                }
            }
        }

        let sheets_desc = if sheet_paths.is_empty() {
            String::new()
        } else {
            let names = sheet_paths
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect::<Vec<_>>()
                .join("\n- ");
            format!("\n\n本次对应的带时间码抽帧接触表文件如下（请仅用只读工具读取，勿执行终端命令）：\n- {names}")
        };
        let full_cli_prompt = format!(
            "{prompt_text}{sheets_desc}\n\n请严格仅输出一个标准 JSON 代码块（jy-director-edl/2），不要调用任何写文件或终端命令工具。"
        );
        let custom_path = settings.llm_cli_path.clone();
        let cli_model = settings.llm_cli_model.clone();
        let prov_clone = provider.clone();
        let wd_clone = work_dir.clone();
        let pp_clone = prompt_path.clone();
        let sheets_clone = sheet_paths.clone();

        let res = tokio::task::spawn_blocking(move || {
            run_oauth_cli_blocking(
                &prov_clone,
                &custom_path,
                &cli_model,
                &full_cli_prompt,
                Some(&wd_clone),
                Some(&pp_clone),
                &sheets_clone,
            )
        })
        .await
        .map_err(|e| format!("CLI 线程异常: {e}"))?;

        let model_label = if settings.llm_cli_model.trim().is_empty() {
            provider_display_name(&provider).to_string()
        } else {
            format!("{} / {}", provider_display_name(&provider), settings.llm_cli_model.trim())
        };
        return match res {
            Ok(content) => {
                let edl_path = work_dir.join("cut_edl.json");
                fs::write(&edl_path, &content).map_err(|e| e.to_string())?;
                Ok(AiDirectorEdlResponse {
                    ok: true,
                    edl_path: Some(edl_path.to_string_lossy().to_string()),
                    raw_content: content,
                    used_vision: true,
                    model: model_label,
                    error: None,
                })
            }
            Err(err) => Ok(AiDirectorEdlResponse {
                ok: false,
                edl_path: None,
                raw_content: String::new(),
                used_vision: false,
                model: model_label,
                error: Some(err),
            }),
        };
    }

    // 分支 2：标准 OpenAI 多模态 API Key 模式
    if settings.llm_api_key.trim().is_empty() {
        return Ok(AiDirectorEdlResponse {
            ok: false,
            edl_path: None,
            raw_content: String::new(),
            used_vision: false,
            model: settings.llm_model,
            error: Some("尚未配置大模型 API Key：请在「系统设置」切换为「官方 OAuth CLI 模式（agy / claude / codex）」或填写 API Key。".to_string()),
        });
    }

    let prompt_text = fs::read_to_string(&prompt_path).map_err(|e| e.to_string())?;
    let mut image_parts: Vec<serde_json::Value> = Vec::new();
    let want_vision = use_vision.unwrap_or(true);

    if want_vision {
        if let Ok(entries) = fs::read_dir(&work_dir) {
            let mut jpgs: Vec<PathBuf> = entries
                .flatten()
                .map(|e| e.path())
                .filter(|p| {
                    p.is_file()
                        && p.file_name()
                            .and_then(|n| n.to_str())
                            .map(|s| s.starts_with("frames_") && s.ends_with(".jpg"))
                            .unwrap_or(false)
                })
                .collect();
            jpgs.sort();
            // 最多附带 6 张紧凑接触表图片控制 token 消耗
            for img_path in jpgs.into_iter().take(6) {
                if let Ok(bytes) = fs::read(&img_path) {
                    let b64 = base64_encode_bytes(&bytes);
                    image_parts.push(serde_json::json!({
                        "type": "image_url",
                        "image_url": {
                            "url": format!("data:image/jpeg;base64,{b64}")
                        }
                    }));
                }
            }
        }
    }

    let base = settings.llm_base_url.trim().trim_end_matches('/');
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;

    let send_once = |attach_images: bool| {
        let mut user_content = if attach_images && !image_parts.is_empty() {
            let mut arr = vec![serde_json::json!({ "type": "text", "text": prompt_text })];
            arr.extend(image_parts.clone());
            serde_json::Value::Array(arr)
        } else {
            serde_json::Value::String(prompt_text.clone())
        };
        let body = serde_json::json!({
            "model": settings.llm_model,
            "temperature": 0.35,
            "messages": [
                {
                    "role": "system",
                    "content": "你是顶级竖屏短剧与影视剪辑导演。请严格只输出一个符合 jy-director-edl/2 规范的合法 JSON 代码块，不要编造不存在的 source_id。"
                },
                {
                    "role": "user",
                    "content": user_content.take()
                }
            ]
        });
        client
            .post(&url)
            .header("Authorization", format!("Bearer {}", settings.llm_api_key.trim()))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
    };

    let mut used_vision = !image_parts.is_empty();
    let mut resp = send_once(used_vision).await;

    // 若用户配的是纯文本模型不支持 image_url，自动平滑降级为纯文本重试一次
    if let Ok(ref r) = resp {
        if !r.status().is_success() && used_vision {
            used_vision = false;
            resp = send_once(false).await;
        }
    }

    match resp {
        Ok(r) => {
            let status = r.status();
            let text = r.text().await.unwrap_or_default();
            if !status.is_success() {
                return Ok(AiDirectorEdlResponse {
                    ok: false,
                    edl_path: None,
                    raw_content: String::new(),
                    used_vision,
                    model: settings.llm_model,
                    error: Some(format!("大模型接口返回 HTTP {status}: {text}")),
                });
            }
            let parsed: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
            let content = parsed["choices"][0]["message"]["content"]
                .as_str()
                .unwrap_or("")
                .to_string();
            if content.trim().is_empty() {
                return Ok(AiDirectorEdlResponse {
                    ok: false,
                    edl_path: None,
                    raw_content: text,
                    used_vision,
                    model: settings.llm_model,
                    error: Some("大模型返回内容为空，请检查模型名称与配额。".to_string()),
                });
            }
            let edl_path = work_dir.join("cut_edl.json");
            fs::write(&edl_path, &content).map_err(|e| e.to_string())?;
            Ok(AiDirectorEdlResponse {
                ok: true,
                edl_path: Some(edl_path.to_string_lossy().to_string()),
                raw_content: content,
                used_vision,
                model: settings.llm_model,
                error: None,
            })
        }
        Err(e) => Ok(AiDirectorEdlResponse {
            ok: false,
            edl_path: None,
            raw_content: String::new(),
            used_vision,
            model: settings.llm_model,
            error: Some(format!("请求大模型超时或网络异常: {e}")),
        }),
    }
}

/// 通过官方 DeepLink 唤起本机剪映专业版 12.0+ 自动导入 .otioz 草稿包
#[tauri::command]
fn open_jianying_otioz(otioz_path: String) -> Result<String, String> {
    let raw = PathBuf::from(&otioz_path);
    if !raw.is_file() {
        return Err(format!("OTIOZ 文件不存在: {otioz_path}"));
    }
    let ext = raw
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext != "otioz" && ext != "zip" {
        return Err(format!("仅支持 .otioz 或 .zip 工程包，当前文件: {otioz_path}"));
    }

    let abs_path = fs::canonicalize(&raw).unwrap_or(raw);
    let mut path_str = abs_path.to_string_lossy().to_string();
    // 去掉 Windows canonicalize 产生的 \\?\ 长路径前缀，避免剪映客户端无法识别
    if let Some(stripped) = path_str.strip_prefix(r"\\?\") {
        path_str = stripped.to_string();
    }

    // 严格按照剪映专业版 OTIO 开放协议（注意官方字段名拼写为 sence）
    let entry = serde_json::json!({
        "sence": "main",
        "feature": "import_otio",
        "feature_context": {
            "otioz_url": path_str,
        }
    });
    let compact_json = serde_json::to_string(&entry).map_err(|e| format!("序列化 DeepLink 失败: {e}"))?;
    let deeplink = format!(
        "videocut://com.ies.videocut/uganchor/anchor_point/import_otio?featureEntry={}",
        percent_encode_utf8(&compact_json)
    );

    #[cfg(target_os = "windows")]
    {
        // 通过 rundll32 FileProtocolHandler 直接交给系统注册的 videocut:// 协议处理器，避免 cmd 对 % 符号转义
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &deeplink])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("唤起剪映专业版失败，请确认已安装剪映专业版 12.0+：{e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&deeplink)
            .spawn()
            .map_err(|e| format!("唤起剪映专业版失败：{e}"))?;
    }

    Ok(deeplink)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .manage(WatcherState {
            watcher: Mutex::new(None),
            watched_dir: Mutex::new(None),
        })
        .manage(MusicWatchState {
            watcher: Mutex::new(None),
            target: Arc::new(Mutex::new(None)),
        })
        .manage(FeishuInitState {
            child: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            scan_project,
            run_pipeline_script,
            run_dreamina_cli,
            get_dreamina_credits,
            get_feishu_status,
            feishu_start_config_init,
            feishu_start_login,
            feishu_finish_login,
            feishu_logout,
            feishu_sync_push,
            feishu_sync_pull,
            feishu_update_single_asset,
            list_asset_versions,
            switch_asset_version,
            archive_extra_asset_version,
            sync_canvas_asset_version,
            list_skills,
            read_skill,
            import_skills,
            watch_project,
            read_text_file,
            write_text_file,
            copy_files_to_dir,
            open_in_explorer,
            load_app_settings,
            save_app_settings,
            llm_chat,
            check_app_update,
            download_and_install_update,
            open_suno_window,
            start_music_download_watch,
            stop_music_download_watch,
            open_jianying_otioz,
            generate_suno_music,
            ai_director_generate_edl,
            detect_ai_clis,
            launch_cli_auth_login,
        ])
        .run(tauri::generate_context!())
        .expect("error while running JY Studio application");
}
