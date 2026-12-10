import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type {
  AiCliStatus,
  AppSettings,
  AssetVersionItem,
  CmdResult,
  DreaminaCreditsInfo,
  FeishuQrSession,
  FeishuStatusInfo,
  ProjectSnapshot,
} from "../types/pipeline";

export function joinPath(base: string, ...parts: string[]): string {
  const sep = base.includes("\\") && !base.startsWith("/") ? "\\" : "/";
  const cleanBase = base.replace(/[\\/]+$/, "");
  const cleanParts = parts
    .map((p) => p.replace(/^[\\/]+|[\\/]+$/g, "").replace(/[\\/]+/g, sep))
    .filter(Boolean);
  if (!cleanBase) return cleanParts.join(sep);
  return cleanParts.length > 0 ? `${cleanBase}${sep}${cleanParts.join(sep)}` : cleanBase;
}

export function mediaUrl(filePath: string, cacheKey?: number | string): string {
  if (!filePath) return "";
  const url = convertFileSrc(filePath);
  if (cacheKey === undefined || cacheKey === null || cacheKey === "") return url;
  return `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(String(cacheKey))}`;
}

export async function pickDirectory(title = "选择项目目录"): Promise<string | null> {
  const res = await open({ directory: true, multiple: false, title });
  return typeof res === "string" ? res : null;
}

export async function pickFiles(
  title: string,
  filters?: Array<{ name: string; extensions: string[] }>,
  multiple = true
): Promise<string[]> {
  const res = await open({ directory: false, multiple, title, filters });
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!url) return;
  await openUrl(url);
}

export async function scanProject(projectDir: string): Promise<ProjectSnapshot> {
  return await invoke<ProjectSnapshot>("scan_project", { projectDir });
}

export async function watchProject(projectDir: string): Promise<boolean> {
  return await invoke<boolean>("watch_project", { projectDir });
}

export async function onProjectChanged(cb: (dir: string) => void): Promise<UnlistenFn> {
  return await listen<string>("project-changed", (event) => cb(event.payload));
}

export async function runPipelineScript(
  script: string,
  args: string[],
  cwd?: string
): Promise<CmdResult> {
  return await invoke<CmdResult>("run_pipeline_script", { script, args, cwd: cwd ?? null });
}

export async function runDreaminaCli(args: string[], cwd?: string): Promise<CmdResult> {
  return await invoke<CmdResult>("run_dreamina_cli", { args, cwd: cwd ?? null });
}

export interface SkillInfoItem {
  name: string;
  found: boolean;
  path: string | null;
  source?: "external" | "bundled" | "missing";
  mtime?: number;
  version?: string;
  is_core?: boolean;
  in_codex?: boolean;
  codex_path?: string | null;
}

export interface ImportSkillsResult {
  ok: boolean;
  count: number;
  imported: Array<{ name: string; version?: string; action: "updated" | "installed" }>;
  targets: string[];
  backup_dir?: string | null;
}

export async function listSkills(): Promise<{
  ok: boolean;
  skills_home?: string;
  skills: SkillInfoItem[];
}> {
  return await invoke("list_skills");
}

export async function readSkill(
  name: string
): Promise<{ ok: boolean; name?: string; path?: string; content?: string; error?: string }> {
  return await invoke("read_skill", { name });
}

export async function importSkills(
  sourcePath: string,
  targets?: string[]
): Promise<ImportSkillsResult> {
  return await invoke<ImportSkillsResult>("import_skills", {
    sourcePath,
    targets: targets ?? ["agents", "codex", "claude"],
  });
}

export async function readTextFile(path: string): Promise<string> {
  return await invoke<string>("read_text_file", { path });
}

export async function writeTextFile(path: string, content: string): Promise<boolean> {
  return await invoke<boolean>("write_text_file", { path, content });
}

export async function copyFilesToDir(files: string[], destDir: string): Promise<string[]> {
  return await invoke<string[]>("copy_files_to_dir", { files, destDir });
}

export async function openInExplorer(path: string): Promise<boolean> {
  return await invoke<boolean>("open_in_explorer", { path });
}

export async function loadAppSettings(): Promise<AppSettings> {
  return await invoke<AppSettings>("load_app_settings");
}

export async function saveAppSettings(settings: AppSettings): Promise<boolean> {
  return await invoke<boolean>("save_app_settings", { settings });
}

export async function llmChat(
  messages: Array<{ role: string; content: string }>,
  temperature = 0.4
): Promise<{ ok: boolean; content: string; model: string; error?: string | null }> {
  return await invoke("llm_chat", {
    request: { messages, temperature },
  });
}

export async function checkAppUpdate(): Promise<{
  current_version: string;
  configured: boolean;
  has_update: boolean;
  latest_version?: string | null;
  notes?: string | null;
  download_url?: string | null;
  message: string;
}> {
  return await invoke("check_app_update");
}

export interface UpdateDownloadProgress {
  stage: string;
  downloaded: number;
  total: number;
  percent: number;
  message: string;
}

export async function downloadAndInstallUpdate(url: string, version?: string): Promise<string> {
  return await invoke<string>("download_and_install_update", {
    url,
    version: version ?? null,
  });
}

export async function onUpdateDownloadProgress(
  handler: (p: UpdateDownloadProgress) => void
): Promise<UnlistenFn> {
  return await listen<UpdateDownloadProgress>("update-download-progress", (e) => handler(e.payload));
}

export async function openSunoWindow(url?: string): Promise<boolean> {
  return await invoke<boolean>("open_suno_window", { url: url ?? null });
}

export async function startMusicDownloadWatch(
  projectDir: string,
  cueId: string
): Promise<string> {
  return await invoke<string>("start_music_download_watch", { projectDir, cueId });
}

export async function stopMusicDownloadWatch(): Promise<boolean> {
  return await invoke<boolean>("stop_music_download_watch");
}

export async function onSunoMusicImported(
  cb: (payload: { cue_id: string; file_name: string; target_path: string }) => void
): Promise<UnlistenFn> {
  return await listen("suno-music-imported", (event) => cb(event.payload as any));
}

export async function openJianyingOtioz(otiozPath: string): Promise<string> {
  return await invoke<string>("open_jianying_otioz", { otiozPath });
}

export async function generateSunoMusic(request: {
  project_dir: string;
  cue_id: string;
  title: string;
  style: string;
  exclude?: string;
  instrumental?: boolean;
}): Promise<{
  ok: boolean;
  task_id?: string | null;
  audio_url?: string | null;
  saved_path?: string | null;
  file_name?: string | null;
  error?: string | null;
}> {
  return await invoke("generate_suno_music", { request });
}

export async function aiDirectorGenerateEdl(
  projectDir: string,
  useVision = true
): Promise<{
  ok: boolean;
  edl_path?: string | null;
  raw_content: string;
  used_vision: boolean;
  model: string;
  error?: string | null;
}> {
  return await invoke("ai_director_generate_edl", { projectDir, useVision });
}

export async function detectAiClis(): Promise<AiCliStatus[]> {
  return await invoke<AiCliStatus[]>("detect_ai_clis");
}

export async function launchCliAuthLogin(
  provider: string,
  customPath?: string
): Promise<string> {
  return await invoke<string>("launch_cli_auth_login", {
    provider,
    customPath: customPath ?? null,
  });
}

export async function getDreaminaCredits(): Promise<DreaminaCreditsInfo> {
  return await invoke<DreaminaCreditsInfo>("get_dreamina_credits");
}

export async function getFeishuStatus(): Promise<FeishuStatusInfo> {
  return await invoke<FeishuStatusInfo>("get_feishu_status");
}

export async function feishuStartConfigInit(): Promise<FeishuQrSession> {
  return await invoke<FeishuQrSession>("feishu_start_config_init");
}

export async function feishuStartLogin(): Promise<FeishuQrSession> {
  return await invoke<FeishuQrSession>("feishu_start_login");
}

export async function feishuFinishLogin(deviceCode: string): Promise<any> {
  return await invoke("feishu_finish_login", { deviceCode });
}

export async function feishuLogout(): Promise<boolean> {
  return await invoke<boolean>("feishu_logout");
}

export async function feishuSyncPush(
  projectDir: string,
  skipImages = false
): Promise<{
  ok: boolean;
  created_new?: boolean;
  url?: string;
  token?: string;
  scenes?: number;
  characters?: number;
  props?: number;
  images_uploaded?: number;
  images_failed?: number;
}> {
  return await invoke("feishu_sync_push", { projectDir, skipImages });
}

export async function feishuSyncPull(
  projectDir: string
): Promise<{ ok: boolean; rows_pulled?: number; prompts_updated?: number; csv_path?: string }> {
  return await invoke("feishu_sync_pull", { projectDir });
}

export async function feishuUpdateSingleAsset(
  projectDir: string,
  assetId: string,
  filePath?: string
): Promise<{ ok: boolean; skipped?: boolean; sheet?: string; row?: number; updated_image?: boolean; updated_prompt?: boolean }> {
  return await invoke("feishu_update_single_asset", {
    projectDir,
    assetId,
    filePath: filePath ?? null,
  });
}

export async function listAssetVersions(filePath: string): Promise<AssetVersionItem[]> {
  return await invoke<AssetVersionItem[]>("list_asset_versions", { filePath });
}

export async function switchAssetVersion(filePath: string, versionPath: string): Promise<boolean> {
  return await invoke<boolean>("switch_asset_version", { filePath, versionPath });
}

export async function archiveExtraAssetVersion(filePath: string, tempPath: string): Promise<boolean> {
  return await invoke<boolean>("archive_extra_asset_version", { filePath, tempPath });
}

export interface CanvasVersionSyncResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  old_node_id?: string;
  new_node_id?: string;
  resource_id?: string;
  relinked_count?: number;
  deleted_old?: boolean;
  updated_prompt_files?: number;
}

export async function syncCanvasAssetVersion(
  projectDir: string,
  filePath: string,
  assetId?: string
): Promise<CanvasVersionSyncResult> {
  return await invoke<CanvasVersionSyncResult>("sync_canvas_asset_version", {
    projectDir,
    filePath,
    assetId: assetId ?? null,
  });
}

