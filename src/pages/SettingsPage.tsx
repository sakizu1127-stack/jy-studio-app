import React, { useEffect, useState } from "react";
import {
  Save,
  KeyRound,
  Cpu,
  DownloadCloud,
  CheckCircle2,
  XCircle,
  ExternalLink,
  RefreshCw,
  Wifi,
  Music,
  Terminal,
  FolderUp,
  FileArchive,
  FolderOpen,
  Loader2,
  QrCode,
} from "lucide-react";
import { SKILL_CN_NAMES, type AiCliStatus, type AppSettings, type CmdResult, type FeishuStatusInfo } from "../types/pipeline";
import {
  checkAppUpdate,
  detectAiClis,
  downloadAndInstallUpdate,
  importSkills,
  launchCliAuthLogin,
  listSkills,
  llmChat,
  onUpdateDownloadProgress,
  openExternalUrl,
  openInExplorer,
  pickDirectory,
  pickFiles,
  saveAppSettings,
  type ImportSkillsResult,
  type SkillInfoItem,
  type UpdateDownloadProgress,
} from "../services/tauri";

interface SettingsPageProps {
  settings: AppSettings;
  feishuStatus?: FeishuStatusInfo | null;
  onOpenFeishuAuth?: () => void;
  onRefreshFeishu?: () => Promise<FeishuStatusInfo | null>;
  onUpdateSettings: (next: AppSettings) => void;
  onRunDreamina: (title: string, args: string[]) => Promise<CmdResult>;
  onSkillsChanged?: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  feishuStatus,
  onOpenFeishuAuth,
  onRefreshFeishu,
  onUpdateSettings,
  onRunDreamina,
  onSkillsChanged,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [saved, setSaved] = useState(false);
  const [testingLlm, setTestingLlm] = useState(false);
  const [llmTestResult, setLlmTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [skills, setSkills] = useState<SkillInfoItem[]>([]);
  const [skillsHome, setSkillsHome] = useState<string>("");
  const [skillTargets, setSkillTargets] = useState<Record<"agents" | "codex" | "claude", boolean>>({
    agents: true,
    codex: true,
    claude: true,
  });
  const [importingSkill, setImportingSkill] = useState(false);
  const [skillImportResult, setSkillImportResult] = useState<{
    ok: boolean;
    message: string;
    detail?: ImportSkillsResult;
  } | null>(null);
  const [cliStatuses, setCliStatuses] = useState<AiCliStatus[]>([]);
  const [cliNotice, setCliNotice] = useState<string>("");
  const [updateInfo, setUpdateInfo] = useState<any>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null);
  const [updateError, setUpdateError] = useState<string>("");

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    onUpdateDownloadProgress((p) => {
      setUpdateProgress(p);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const refreshClis = () => {
    detectAiClis()
      .then((list) => setCliStatuses(list))
      .catch(() => {});
  };

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const refreshSkillsList = () => {
    listSkills()
      .then((res) => {
        if (res.ok) {
          setSkills(res.skills);
          if (res.skills_home) setSkillsHome(res.skills_home);
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    refreshSkillsList();
    refreshClis();
  }, []);

  const handleImportSkillsFrom = async (mode: "dir" | "zip") => {
    const selectedTargets = (Object.entries(skillTargets) as Array<["agents" | "codex" | "claude", boolean]>)
      .filter(([, checked]) => checked)
      .map(([k]) => k);
    if (selectedTargets.length === 0) {
      setSkillImportResult({ ok: false, message: "请至少勾选一个同步目标目录（工作台 / Codex / Claude）。" });
      return;
    }

    let pickedPath: string | null = null;
    if (mode === "dir") {
      pickedPath = await pickDirectory("选择单个 Skill 文件夹或包含多个 Skill 的总目录");
    } else {
      const files = await pickFiles(
        "选择包含新 Skill 的 ZIP 压缩包（支持单个 Skill 或整套分发包）",
        [{ name: "ZIP 压缩包", extensions: ["zip"] }],
        false
      );
      pickedPath = files[0] || null;
    }
    if (!pickedPath) return;

    setImportingSkill(true);
    setSkillImportResult(null);
    try {
      const res = await importSkills(pickedPath, selectedTargets);
      refreshSkillsList();
      onSkillsChanged?.();
      const summary = res.imported
        .map((it) => `${it.name}${it.version ? `(${it.version})` : ""}`)
        .join("、");
      setSkillImportResult({
        ok: true,
        message: `已成功导入/更新 ${res.count} 个 Skill：${summary}`,
        detail: res,
      });
    } catch (err) {
      setSkillImportResult({
        ok: false,
        message: String(err),
      });
    } finally {
      setImportingSkill(false);
    }
  };

  const handleSave = async () => {
    await saveAppSettings(draft);
    onUpdateSettings(draft);
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };

  const handleTestLlm = async () => {
    setTestingLlm(true);
    setLlmTestResult(null);
    try {
      await saveAppSettings(draft);
      onUpdateSettings(draft);
      const res = await llmChat([{ role: "user", content: "请只回复：连接成功" }], 0);
      if (res.ok) {
        setLlmTestResult({ ok: true, text: `接口连通正常（模型 ${res.model} 回复：${res.content.slice(0, 40)}）` });
      } else {
        setLlmTestResult({ ok: false, text: res.error || "接口连通失败" });
      }
    } catch (err) {
      setLlmTestResult({ ok: false, text: String(err) });
    } finally {
      setTestingLlm(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError("");
    try {
      await saveAppSettings(draft);
      onUpdateSettings(draft);
      const res = await checkAppUpdate();
      setUpdateInfo(res);
    } catch (err) {
      setUpdateInfo({ message: `检查更新失败: ${String(err)}`, has_update: false });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleAutoInstallUpdate = async () => {
    if (!updateInfo?.download_url || installingUpdate) return;
    setInstallingUpdate(true);
    setUpdateError("");
    setUpdateProgress({
      stage: "connecting",
      downloaded: 0,
      total: 0,
      percent: 0,
      message: "正在准备下载新安装包...",
    });
    try {
      await downloadAndInstallUpdate(updateInfo.download_url, updateInfo.latest_version || undefined);
    } catch (err) {
      setUpdateError(`自动下载安装失败：${String(err)}（你也可以点右侧「浏览器下载」手动安装）`);
      setInstallingUpdate(false);
    }
  };

  const isCliMode = ["agy_cli", "claude_cli", "codex_cli"].includes(draft.llm_provider || "api");

  const handleLaunchCliLogin = async (prov: string) => {
    try {
      const msg = await launchCliAuthLogin(prov, draft.llm_cli_path || undefined);
      setCliNotice(msg + "（登录完成后点击「重新检测」或「测试连通性」）");
    } catch (err) {
      setCliNotice(`打开登录终端失败: ${String(err)}`);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-white">系统设置、本地工具链与在线更新</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            所有接口密钥与本机路径仅保存在当前系统的用户配置目录中，绝不写入任何短剧项目文件夹。
          </p>
        </div>
        <button
          onClick={handleSave}
          className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white flex items-center gap-1.5"
        >
          <Save className="w-3.5 h-3.5" /> {saved ? "设置已保存 ✓" : "保存全部设置"}
        </button>
      </div>

      {/* AI 引擎配置：官方 OAuth CLI（订阅账号免 API 费） / OpenAI 协议 API Key */}
      <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-indigo-400" /> AI 智能引擎配置（官方 OAuth CLI 订阅账号 / API Key 双模式）
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              同时驱动「AI 导演精剪 2.0」与「混合智能引擎」全阶段。推荐直接选官方 OAuth CLI，用你的订阅账号免额外 API 费一键跑完。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={refreshClis}
              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-300 flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" /> 重新检测 CLI
            </button>
            <button
              onClick={handleTestLlm}
              disabled={testingLlm}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5"
            >
              <Wifi className="w-3.5 h-3.5 text-cyan-400" /> {testingLlm ? "测试中..." : "测试当前引擎连通性"}
            </button>
          </div>
        </div>

        {/* 4 选 1 引擎模式卡片 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {[
            {
              id: "agy_cli",
              title: "Antigravity CLI (agy)",
              sub: "官方 OAuth 登录 · 直接读抽帧图与项目文件",
            },
            {
              id: "claude_cli",
              title: "Claude Code CLI (claude)",
              sub: "Claude Pro/Max 官方 OAuth 订阅账号直连",
            },
            {
              id: "codex_cli",
              title: "OpenAI Codex CLI (codex)",
              sub: "ChatGPT Plus/Pro 官方 OAuth 订阅账号直连",
            },
            {
              id: "api",
              title: "标准 OpenAI 协议 API Key",
              sub: "填官方或中转站 Base URL + Key（支持多模态）",
            },
          ].map((opt) => {
            const active = (draft.llm_provider || "api") === opt.id;
            const status = cliStatuses.find((c) => c.provider === opt.id);
            return (
              <div
                key={opt.id}
                onClick={() => setDraft({ ...draft, llm_provider: opt.id })}
                className={`rounded-xl p-3 border cursor-pointer transition space-y-1 ${
                  active
                    ? "bg-indigo-500/20 border-indigo-400/60"
                    : "bg-[#0b0e15] border-white/10 hover:border-white/25"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">{opt.title}</span>
                  {opt.id === "api" ? (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300">API Key</span>
                  ) : status?.installed ? (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                      已检测到本机 CLI
                    </span>
                  ) : (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25">
                      未检测到
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400">{opt.sub}</div>
                {status?.path && (
                  <div className="text-[10px] text-slate-500 font-mono truncate" title={status.path}>
                    {status.path}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {isCliMode ? (
          <div className="rounded-xl bg-[#0b0e15] border border-indigo-400/20 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-200 font-medium">
                当前采用官方 OAuth CLI 模式（免 API Key，走官方客户端本机登录态）
              </div>
              <button
                onClick={() => handleLaunchCliLogin(draft.llm_provider)}
                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-xs font-medium text-white flex items-center gap-1.5"
              >
                <Terminal className="w-3.5 h-3.5" /> 打开官方 OAuth 登录 / 安装终端
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">指定 CLI 模型名称（留空则使用默认最强模型）</label>
                <input
                  value={draft.llm_cli_model || ""}
                  onChange={(e) => setDraft({ ...draft, llm_cli_model: e.target.value })}
                  placeholder="留空默认（例如 claude-sonnet-4-5 / o3 / gemini-2.5-pro）"
                  className="w-full px-3 py-2 rounded-lg bg-[#111520] border border-white/15 text-xs font-mono text-slate-200"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">自定义 CLI 路径（留空则自动探测）</label>
                <input
                  value={draft.llm_cli_path || ""}
                  onChange={(e) => setDraft({ ...draft, llm_cli_path: e.target.value })}
                  placeholder="留空自动搜索 PATH 与默认安装目录"
                  className="w-full px-3 py-2 rounded-lg bg-[#111520] border border-white/15 text-xs font-mono text-slate-200"
                />
              </div>
            </div>
            {cliNotice && (
              <div className="text-[11px] text-cyan-200 bg-cyan-500/10 border border-cyan-400/25 rounded-lg px-3 py-2">
                {cliNotice}
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1">接口地址（支持官方或第三方中转）</label>
              <input
                value={draft.llm_base_url}
                onChange={(e) => setDraft({ ...draft, llm_base_url: e.target.value })}
                placeholder="https://api.openai.com/v1"
                className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">模型名称</label>
              <input
                value={draft.llm_model}
                onChange={(e) => setDraft({ ...draft, llm_model: e.target.value })}
                placeholder="例如：gpt-4o / deepseek-chat / gemini-2.5-pro"
                className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs text-slate-300 mb-1">接口密钥（API Key）</label>
              <input
                type="password"
                value={draft.llm_api_key}
                onChange={(e) => setDraft({ ...draft, llm_api_key: e.target.value })}
                placeholder="sk-..."
                className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
              />
            </div>
          </div>
        )}

        {llmTestResult && (
          <div
            className={`rounded-xl p-3 text-xs border ${
              llmTestResult.ok
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
                : "bg-rose-500/10 border-rose-500/30 text-rose-200"
            }`}
          >
            {llmTestResult.text}
          </div>
        )}
      </div>

      {/* Suno 配乐 API 全自动接口（可选） */}
      <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Music className="w-4 h-4 text-amber-400" /> Suno 配乐全自动 API（可选）
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              留空不影响免费的「内置 Suno 创作窗半自动模式」；填写第三方 Suno API 后可在「粗剪与配乐」中一键全自动生成配乐并落轨进剪映。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">接口协议模式</label>
            <select
              value={draft.suno_api_mode || "suno_proxy"}
              onChange={(e) => setDraft({ ...draft, suno_api_mode: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs text-slate-200"
            >
              <option value="suno_proxy">通用 Suno 中转协议 (/suno/submit/music · 推荐)</option>
              <option value="sunoapi_org">SunoAPI.org 协议 (/api/v1/generate)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Suno API 接口地址（Base URL）</label>
            <input
              value={draft.suno_api_base_url || ""}
              onChange={(e) => setDraft({ ...draft, suno_api_base_url: e.target.value })}
              placeholder="例如：https://api.your-suno-proxy.com"
              className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs text-slate-300 mb-1">Suno API 密钥（API Key）</label>
            <input
              type="password"
              value={draft.suno_api_key || ""}
              onChange={(e) => setDraft({ ...draft, suno_api_key: e.target.value })}
              placeholder="sk-... 或服务商提供的 Bearer Token"
              className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
            />
          </div>
        </div>
      </div>

      {/* 本地工具链 */}
      <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-400" /> 即梦客户端与内置技能模块
          </h2>
          <div className="flex gap-2">
            <button
              onClick={() => onRunDreamina("检测即梦账号状态", ["auth", "account", "--format", "json"])}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
            >
              检测即梦账号
            </button>
            <button
              onClick={() => onRunDreamina("打开浏览器完成即梦授权登录", ["auth", "login", "--format", "json"])}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs text-white"
            >
              发起即梦授权登录
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-300 mb-1">即梦客户端路径（留空则自动检测）</label>
            <input
              value={draft.dreamina_path}
              onChange={(e) => setDraft({ ...draft, dreamina_path: e.target.value })}
              placeholder="默认自动检测本机 dreamina-canvas（~/bin 或 /opt/homebrew/bin）"
              className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">自定义 Python 路径（正式版已内置免填）</label>
            <input
              value={draft.python_path}
              onChange={(e) => setDraft({ ...draft, python_path: e.target.value })}
              placeholder="留空默认使用随安装包内置的独立执行引擎"
              className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
            />
          </div>
        </div>

        {/* 飞书 CLI（lark-cli）扫码接入配置 */}
        <div className="pt-3 border-t border-white/10 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-slate-200 flex items-center gap-2">
                飞书 CLI（lark-cli）接入 · 本地 + 飞书双表协同
                {feishuStatus?.logged_in ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                    已连接 · {feishuStatus.user_name || "已授权"}
                  </span>
                ) : feishuStatus?.installed ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/15 text-amber-200 border border-amber-400/30">
                    已安装 · 待扫码登录
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] bg-rose-500/15 text-rose-200 border border-rose-400/30">
                    未安装
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                {feishuStatus?.bin_path
                  ? `检测到路径：${feishuStatus.bin_path}`
                  : "留空自动检测本机 lark-cli，点击右侧按钮可在软件内直接扫码完成飞书应用凭证与账号授权。"}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onRefreshFeishu?.()}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
              >
                检测飞书状态
              </button>
              <button
                type="button"
                onClick={onOpenFeishuAuth}
                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 text-xs font-medium text-white flex items-center gap-1.5"
              >
                <QrCode className="w-3.5 h-3.5" /> 飞书扫码接入
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">飞书 CLI 自定义路径（留空则自动检测）</label>
            <input
              value={draft.lark_cli_path || ""}
              onChange={(e) => setDraft({ ...draft, lark_cli_path: e.target.value })}
              placeholder="留空自动检测（Windows: %APPDATA%\\npm\\lark-cli.cmd；Mac: /opt/homebrew/bin/lark-cli）"
              className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-white/10 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-slate-200">
                已加载的精鹰全套核心技能规范（共 {skills.length} 项）
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                本机外部 Skill 优先于软件内置版生效；支持直接选新 Skill 文件夹或 .zip 压缩包一键热更新（旧版自动备份防误覆）。
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={importingSkill}
                onClick={() => handleImportSkillsFrom("dir")}
                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-[11px] font-medium text-white flex items-center gap-1.5"
              >
                {importingSkill ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderUp className="w-3.5 h-3.5" />}
                导入/更新文件夹
              </button>
              <button
                type="button"
                disabled={importingSkill}
                onClick={() => handleImportSkillsFrom("zip")}
                className="px-2.5 py-1.5 rounded-lg bg-cyan-600/85 hover:bg-cyan-500 disabled:opacity-50 text-[11px] font-medium text-white flex items-center gap-1.5"
              >
                <FileArchive className="w-3.5 h-3.5" /> 导入 ZIP 压缩包
              </button>
              {skillsHome && (
                <button
                  type="button"
                  onClick={() => openInExplorer(skillsHome)}
                  title={`打开 ${skillsHome}`}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-slate-200 flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" /> 打开目录
                </button>
              )}
            </div>
          </div>

          {/* 同步目标勾选（可按需只更新工作台，或同时同步给 Codex / Claude） */}
          <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/10 text-[11px]">
            <span className="text-slate-400 shrink-0">导入同步目标：</span>
            {([
              { key: "agents", label: "工作台 / Antigravity (~/.agents/skills)" },
              { key: "codex", label: "Codex (~/.codex/skills)" },
              { key: "claude", label: "Claude (~/.claude/skills)" },
            ] as const).map((t) => (
              <label key={t.key} className="flex items-center gap-1.5 cursor-pointer text-slate-200 select-none">
                <input
                  type="checkbox"
                  checked={skillTargets[t.key]}
                  onChange={(e) => setSkillTargets((prev) => ({ ...prev, [t.key]: e.target.checked }))}
                  className="rounded border-white/20 bg-black/40 accent-indigo-500"
                />
                <span>{t.label}</span>
              </label>
            ))}
          </div>

          {skillImportResult && (
            <div
              className={`rounded-lg px-3 py-2 text-xs border space-y-1 ${
                skillImportResult.ok
                  ? "bg-emerald-500/10 border-emerald-400/35 text-emerald-200"
                  : "bg-rose-500/10 border-rose-400/35 text-rose-200"
              }`}
            >
              <div className="font-medium">
                {skillImportResult.ok ? "✅ " : "⚠️ "}
                {skillImportResult.message}
              </div>
              {skillImportResult.detail && (
                <div className="text-[11px] text-slate-300 font-mono space-y-0.5">
                  <div>已同步目录：{skillImportResult.detail.targets.join(" | ")}</div>
                  {skillImportResult.detail.backup_dir && (
                    <div className="text-slate-400">旧版已自动备份至：{skillImportResult.detail.backup_dir}</div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {skills.map((s) => (
              <div
                key={s.name}
                title={s.path || s.name}
                className="px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/5 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex items-center gap-1.5">
                  <span className="text-slate-200 truncate">{SKILL_CN_NAMES[s.name] || s.name}</span>
                  {s.version && (
                    <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono text-cyan-200 shrink-0">
                      {s.version}
                    </span>
                  )}
                </div>
                {s.found ? (
                  <span
                    className={`flex items-center gap-1 shrink-0 text-[10px] px-1.5 py-0.5 rounded border ${
                      s.source === "external"
                        ? "bg-emerald-500/10 border-emerald-400/30 text-emerald-300"
                        : "bg-indigo-500/10 border-indigo-400/30 text-indigo-200"
                    }`}
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    {s.source === "external" ? "本机新版" : "软件内置"}
                  </span>
                ) : (
                  <span className="text-rose-400 flex items-center gap-1 shrink-0 text-[11px]">
                    <XCircle className="w-3.5 h-3.5" /> 缺失
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 在线更新 */}
      <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <DownloadCloud className="w-4 h-4 text-amber-400" /> 团队版在线更新检查
          </h2>
          <button
            onClick={handleCheckUpdate}
            disabled={checkingUpdate}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? "animate-spin" : ""}`} /> 检查新版本
          </button>
        </div>

        <div>
          <label className="block text-xs text-slate-300 mb-1">
            版本更新清单地址（支持 GitHub Releases 或团队内网 latest.json 地址）
          </label>
          <input
            value={draft.update_manifest_url}
            onChange={(e) => setDraft({ ...draft, update_manifest_url: e.target.value })}
            placeholder="https://github.com/<你的仓库>/releases/latest/download/latest.json"
            className="w-full px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
          />
        </div>

        {updateInfo && (
          <div className="rounded-xl bg-[#0b0e15] border border-white/10 p-3 text-xs text-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium text-slate-100">{updateInfo.message}</div>
                {updateInfo.notes && (
                  <div className="text-[11px] text-slate-400 mt-0.5">{updateInfo.notes}</div>
                )}
              </div>
              {updateInfo.has_update && updateInfo.download_url && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={handleAutoInstallUpdate}
                    disabled={installingUpdate}
                    className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-55 text-white font-medium flex items-center gap-1.5 shadow-sm"
                  >
                    <DownloadCloud className="w-3.5 h-3.5" />
                    {installingUpdate ? "正在下载并自动安装..." : "一键下载并自动覆盖安装"}
                  </button>
                  <button
                    onClick={() => openExternalUrl(updateInfo.download_url)}
                    disabled={installingUpdate}
                    className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-slate-200 flex items-center gap-1"
                  >
                    浏览器下载 <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>

            {updateProgress && installingUpdate && (
              <div className="space-y-1.5 pt-1 border-t border-white/10">
                <div className="flex items-center justify-between text-[11px] text-cyan-200 font-mono">
                  <span>{updateProgress.message}</span>
                  <span>{updateProgress.percent}%</span>
                </div>
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-200"
                    style={{ width: `${Math.max(4, updateProgress.percent)}%` }}
                  />
                </div>
                <div className="text-[10px] text-slate-400">
                  下载完成后将自动关闭旧版、静默覆盖安装并重新启动新版（所有本地配置与项目数据完整保留）。
                </div>
              </div>
            )}

            {updateError && (
              <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                {updateError}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
