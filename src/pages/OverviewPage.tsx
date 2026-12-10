import React, { useState } from "react";
import {
  FolderOpen,
  FolderPlus,
  ShieldCheck,
  Activity,
  Coins,
  ExternalLink,
  PlayCircle,
  CheckCircle2,
  Clock,
  AlertCircle,
  FileText,
  Sparkles,
  Film,
  LogIn,
  RefreshCw,
  SlidersHorizontal,
  X,
  QrCode,
  Table2,
  UploadCloud,
  DownloadCloud,
  Loader2,
} from "lucide-react";
import {
  GATE_SHORT_LABELS,
  PIPELINE_STAGES,
  RUN_MODE_LABELS,
  SKILL_CN_NAMES,
  getGateBudgetSummary,
  type AppSettings,
  type CmdResult,
  type DreaminaCreditsInfo,
  type FeishuStatusInfo,
  type ProjectSnapshot,
} from "../types/pipeline";
import {
  copyFilesToDir,
  feishuSyncPull,
  feishuSyncPush,
  joinPath,
  openExternalUrl,
  openInExplorer,
  pickDirectory,
  pickFiles,
} from "../services/tauri";

interface OverviewPageProps {
  snapshot: ProjectSnapshot | null;
  settings: AppSettings;
  dreaminaCredits?: DreaminaCreditsInfo | null;
  creditsLoading?: boolean;
  feishuStatus?: FeishuStatusInfo | null;
  onRefreshCredits?: () => void;
  onOpenFeishuAuth?: () => void;
  onRefreshProject?: () => Promise<void>;
  onSelectProject: (dir: string) => Promise<void>;
  onRunScript: (title: string, script: string, args: string[]) => Promise<CmdResult>;
  onRunDreamina: (title: string, args: string[]) => Promise<CmdResult>;
  onOpenGate: (gateId: string) => void;
  onJumpTab: (tab: "assets" | "video" | "edit" | "ai" | "settings") => void;
  onBgTaskChange?: (
    id: string,
    task: { label: string; detail: string; targetTab: "overview" | "assets" | "video" | "edit" | "ai" | "settings" } | null
  ) => void;
  onNotify?: (msg: string) => void;
}

function statusBadge(status?: string) {
  switch (status) {
    case "done":
      return <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">已完成</span>;
    case "in_progress":
      return <span className="px-2 py-0.5 rounded-full text-[10px] bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">进行中</span>;
    case "awaiting_user":
      return <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-500/20 text-amber-300 border border-amber-500/30">待确认</span>;
    case "stale":
      return <span className="px-2 py-0.5 rounded-full text-[10px] bg-rose-500/20 text-rose-300 border border-rose-500/30">待重做</span>;
    case "skipped":
      return <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-500/20 text-slate-400 border border-slate-500/30">已跳过</span>;
    default:
      return <span className="px-2 py-0.5 rounded-full text-[10px] bg-white/5 text-slate-400 border border-white/10">待开始</span>;
  }
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  snapshot,
  settings,
  dreaminaCredits,
  creditsLoading,
  feishuStatus,
  onRefreshCredits,
  onOpenFeishuAuth,
  onRefreshProject,
  onSelectProject,
  onRunScript,
  onRunDreamina,
  onOpenGate,
  onJumpTab,
  onBgTaskChange,
  onNotify,
}) => {
  const [showNewModal, setShowNewModal] = useState(false);
  const [newName, setNewName] = useState("");
  const [parentDir, setParentDir] = useState("");
  const [runMode, setRunMode] = useState<"standard" | "auto" | "step">("standard");
  const [creating, setCreating] = useState(false);
  const [accountHint, setAccountHint] = useState<string>("");
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [g2Input, setG2Input] = useState<string>("");
  const [g4Input, setG4Input] = useState<string>("");
  const [savingBudget, setSavingBudget] = useState(false);
  const [feishuSyncing, setFeishuSyncing] = useState<"push" | "pull" | null>(null);

  const handleOpenExisting = async () => {
    const dir = await pickDirectory("选择短剧项目文件夹");
    if (dir) await onSelectProject(dir);
  };

  const handleCreateProject = async () => {
    if (!newName.trim() || !parentDir.trim()) return;
    setCreating(true);
    try {
      const target = joinPath(parentDir, newName.trim());
      const res = await onRunScript("初始化新短剧项目", "state", [
        "init",
        target,
        "--name",
        newName.trim(),
        "--run-mode",
        runMode,
      ]);
      if (res.ok) {
        const preflightOut = joinPath(target, "state", "preflight.json");
        await onRunScript("执行环境体检", "preflight", [
          "--json",
          "--out",
          preflightOut,
        ]);
        await onRunScript("登记技能版本账本", "state", [
          "skills",
          target,
          "--preflight",
          preflightOut,
        ]);
        setShowNewModal(false);
        setNewName("");
        await onSelectProject(target);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleImportScripts = async () => {
    if (!snapshot) return;
    const files = await pickFiles("选择剧本文件（支持文档与纯文本）", [
      { name: "剧本文档", extensions: ["md", "txt", "docx", "pdf"] },
    ]);
    if (files.length === 0) return;
    await copyFilesToDir(files, joinPath(snapshot.project_dir, "00_input", "script"));
    await onSelectProject(snapshot.project_dir);
  };

  const handleImportRefFilm = async () => {
    if (!snapshot) return;
    const files = await pickFiles("选择参考影片（用于色彩/节奏/氛围参考）", [
      { name: "视频文件", extensions: ["mp4", "mov", "mkv"] },
    ]);
    if (files.length === 0) return;
    await copyFilesToDir(files, joinPath(snapshot.project_dir, "00_input", "ref_film"));
    await onSelectProject(snapshot.project_dir);
  };

  const handleRunPreflight = async () => {
    if (!snapshot) return;
    const outPath = joinPath(snapshot.project_dir, "state", "preflight.json");
    await onRunScript("刷新环境体检", "preflight", ["--json", "--out", outPath]);
    await onRunScript("核对技能版本变化", "state", ["skills", snapshot.project_dir, "--preflight", outPath]);
    await onSelectProject(snapshot.project_dir);
  };

  const handleVerify = async (stageId?: string) => {
    if (!snapshot) return;
    const args = stageId
      ? ["verify", snapshot.project_dir, stageId, "--json"]
      : ["verify", snapshot.project_dir, "--json"];
    await onRunScript(stageId ? `核验阶段 ${stageId}` : "执行全流程门禁核验", "state", args);
  };

  const handleCheckDreamina = async () => {
    const res = await onRunDreamina("检测即梦账号与权益", ["auth", "account", "--format", "json"]);
    if (res.ok) {
      try {
        const parsed = JSON.parse(res.stdout);
        const nick = parsed?.data?.account?.nickname || parsed?.data?.nickname || "已登录账号";
        const vip = parsed?.data?.account?.isVip || parsed?.data?.isVip ? "会员" : "普通账号";
        setAccountHint(`${nick}（${vip}）`);
      } catch {
        setAccountHint("即梦账号状态正常");
      }
    } else {
      setAccountHint("未登录或登录已过期，请点击授权登录");
    }
  };

  const handleDreaminaLogin = async () => {
    await onRunDreamina("打开浏览器完成即梦授权登录", ["auth", "login", "--format", "json"]);
  };

  const handleFeishuPush = async () => {
    if (!snapshot || feishuSyncing) return;
    if (!feishuStatus?.logged_in) {
      onOpenFeishuAuth?.();
      return;
    }
    setFeishuSyncing("push");
    onBgTaskChange?.("feishu_sync", {
      label: "飞书双表同步",
      detail: "正在将本地资产表、最新提示词与成图同步到飞书在线表格...",
      targetTab: "overview",
    });
    try {
      const res = await feishuSyncPush(snapshot.project_dir, false);
      await onRefreshProject?.();
      onNotify?.(
        `✨ 已同步至飞书表格（场景 ${res.scenes ?? 0} / 角色 ${res.characters ?? 0} / 道具 ${res.props ?? 0}，嵌图 ${res.images_uploaded ?? 0} 张）`
      );
    } catch (err) {
      onNotify?.(`⚠️ 同步飞书表格失败：${String(err)}`);
    } finally {
      setFeishuSyncing(null);
      onBgTaskChange?.("feishu_sync", null);
    }
  };

  const handleFeishuPull = async () => {
    if (!snapshot || feishuSyncing) return;
    if (!feishuStatus?.logged_in) {
      onOpenFeishuAuth?.();
      return;
    }
    setFeishuSyncing("pull");
    onBgTaskChange?.("feishu_sync", {
      label: "飞书表格拉取",
      detail: "正在从飞书在线表格拉回最新修改到本地 CSV 与提示词...",
      targetTab: "overview",
    });
    try {
      const res = await feishuSyncPull(snapshot.project_dir);
      await onRefreshProject?.();
      onNotify?.(`✅ 已从飞书拉回 ${res.rows_pulled ?? 0} 条资产记录（同步更新提示词 ${res.prompts_updated ?? 0} 个）`);
    } catch (err) {
      onNotify?.(`⚠️ 从飞书拉取失败：${String(err)}`);
    } finally {
      setFeishuSyncing(null);
      onBgTaskChange?.("feishu_sync", null);
    }
  };

  // 未打开项目时的欢迎页
  if (!snapshot || !snapshot.state) {
    return (
      <div className="p-8 max-w-4xl mx-auto">
        <div className="rounded-2xl bg-gradient-to-br from-[#161b29] to-[#111520] border border-white/10 p-8 shadow-xl">
          <div className="flex items-center gap-3 mb-3">
            <span className="px-2.5 py-1 rounded-full text-xs bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
              精鹰全自动短剧流水线 · 桌面工作台
            </span>
          </div>
          <h1 className="text-2xl font-bold text-white">打开或新建一个短剧项目开始创作</h1>
          <p className="text-sm text-slate-400 mt-2 leading-relaxed">
            工作台完全兼容精鹰流水线目录规范与状态文件。打开现有项目文件夹（例如{" "}
            <span className="text-indigo-300 font-medium">等风等雨等不到你</span>），即可一站式管理资产、提交即梦生图、三视图精修对比、9:16 竖屏审片、一键导出剪映/PR，并随时切换顶部「无限节点画布」。
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <button
              onClick={handleOpenExisting}
              className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium flex items-center gap-2 transition"
            >
              <FolderOpen className="w-4 h-4" /> 打开现有项目文件夹
            </button>
            <button
              onClick={() => setShowNewModal(true)}
              className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-sm font-medium flex items-center gap-2 border border-white/10 transition"
            >
              <FolderPlus className="w-4 h-4" /> 新建短剧项目
            </button>
          </div>

          {settings.recent_projects.length > 0 && (
            <div className="mt-8 pt-6 border-t border-white/10">
              <h3 className="text-xs font-medium text-slate-400 mb-3">最近打开的项目</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {settings.recent_projects.map((dir) => (
                  <button
                    key={dir}
                    onClick={() => onSelectProject(dir)}
                    className="p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 text-left transition group"
                  >
                    <div className="text-sm font-medium text-slate-100 group-hover:text-indigo-300 truncate">
                      {dir.split(/[\\/]/).pop()}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5 font-mono">{dir}</div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {showNewModal && (
          <NewProjectDialog
            newName={newName}
            parentDir={parentDir}
            runMode={runMode}
            creating={creating}
            onChangeName={setNewName}
            onChangeParent={setParentDir}
            onChangeMode={setRunMode}
            onPickParent={async () => {
              const d = await pickDirectory("选择项目保存父目录");
              if (d) setParentDir(d);
            }}
            onClose={() => setShowNewModal(false)}
            onCreate={handleCreateProject}
          />
        )}
      </div>
    );
  }

  const st = snapshot.state;
  const stages = st.stages || {};
  const gates = st.gates || {};
  const jobs = Object.values(snapshot.manifest?.jobs || {});
  const preflight = snapshot.preflight;
  const dreaminaAuth = preflight?.cli?.["dreamina-canvas"]?.auth;

  return (
    <div className="p-6 space-y-6 max-w-[1440px] mx-auto">
      {/* 顶部标题与快捷操作 */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold text-white">{st.project.name}</h1>
            <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-300 text-xs border border-indigo-400/25">
              范围：{st.inputs?.scope || "全剧"}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-white/5 text-slate-300 text-xs border border-white/10">
              {RUN_MODE_LABELS[st.run_mode] || st.run_mode}
            </span>
          </div>
          <div className="text-xs text-slate-400 font-mono mt-1.5 flex items-center gap-2">
            <span>{snapshot.project_dir}</span>
            <button
              onClick={() => openInExplorer(snapshot.project_dir)}
              className="text-indigo-400 hover:underline flex items-center gap-0.5 font-sans"
            >
              在文件夹中打开 <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleImportScripts}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5 text-indigo-400" /> 导入剧本 ({snapshot.files.scripts.length})
          </button>
          <button
            onClick={handleImportRefFilm}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <Film className="w-3.5 h-3.5 text-cyan-400" /> 导入参考片 ({snapshot.files.ref_film.length})
          </button>
          <button
            onClick={handleRunPreflight}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <Activity className="w-3.5 h-3.5 text-emerald-400" /> 刷新体检
          </button>
          <button
            onClick={() => handleVerify()}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" /> 门禁核验
          </button>
          <button
            onClick={() => setShowNewModal(true)}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FolderPlus className="w-3.5 h-3.5" /> 新建项目
          </button>
          <button
            onClick={() => onJumpTab("ai")}
            className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" /> 推进下一阶段
          </button>
        </div>
      </div>

      {/* 核心平台连接双卡（即梦画布 + 飞书本地双表协同） */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl bg-[#141822] border border-white/10 p-4">
          <div className="text-xs text-slate-400 flex items-center justify-between">
            <span>即梦画布与授权</span>
            {dreaminaAuth?.logged_in || dreaminaCredits?.ok ? (
              <span className="text-emerald-400 text-[11px] flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> 已登录
              </span>
            ) : (
              <span className="text-amber-400 text-[11px] flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> 待授权
              </span>
            )}
          </div>
          <div className="text-sm font-semibold text-white mt-2 truncate">
            {st.canvas?.name || "尚未绑定即梦画布"}
          </div>
          {accountHint && <div className="text-[11px] text-emerald-300 mt-1 truncate">{accountHint}</div>}
          <div className="mt-2.5 flex flex-wrap items-center gap-3">
            {st.canvas?.web_url && (
              <button
                onClick={() => openExternalUrl(st.canvas!.web_url!)}
                className="text-[11px] text-indigo-400 hover:underline flex items-center gap-1"
              >
                打开网页画布 <ExternalLink className="w-3 h-3" />
              </button>
            )}
            <button onClick={handleCheckDreamina} className="text-[11px] text-cyan-300 hover:underline">
              检测账号
            </button>
            <button
              onClick={handleDreaminaLogin}
              className="text-[11px] text-amber-300 hover:underline flex items-center gap-0.5"
            >
              <LogIn className="w-3 h-3" /> 授权登录
            </button>
          </div>
        </div>

        {/* 飞书接入 + 本地/飞书双表协同卡片 */}
        <div className="rounded-xl bg-[#141822] border border-cyan-400/25 p-4">
          <div className="text-xs text-slate-400 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-cyan-200 font-medium">
              <Table2 className="w-3.5 h-3.5 text-cyan-400" />
              飞书接入 · 本地 + 飞书双表协同
            </span>
            {feishuStatus?.logged_in ? (
              <span className="text-emerald-400 text-[11px] flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> {feishuStatus.user_name || "已接入"}
              </span>
            ) : (
              <button
                onClick={onOpenFeishuAuth}
                className="px-2 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-[10px] text-cyan-200 flex items-center gap-1"
              >
                <QrCode className="w-3 h-3" /> 扫码接入飞书
              </button>
            )}
          </div>
          <div className="text-sm font-semibold text-white mt-2 flex items-center justify-between gap-2">
            <span className="truncate">
              {st.sheet?.url ? `《${st.project.name}_资产表》（本地 CSV + 飞书在线）` : `当前仅本地 CSV（${snapshot.files.sheets.length} 份），可一键建飞书表`}
            </span>
            {st.sheet?.synced_at && (
              <span className="text-[10px] font-mono text-slate-400 shrink-0">同步于 {st.sheet.synced_at}</span>
            )}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
            {st.sheet?.url && (
              <button
                onClick={() => openExternalUrl(st.sheet!.url!)}
                className="text-[11px] text-cyan-300 hover:underline flex items-center gap-1 font-medium"
              >
                打开飞书表格 <ExternalLink className="w-3 h-3" />
              </button>
            )}
            <button
              onClick={handleFeishuPush}
              disabled={feishuSyncing !== null}
              className="px-2 py-1 rounded-md bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-400/35 text-[11px] text-cyan-100 flex items-center gap-1 disabled:opacity-50"
            >
              {feishuSyncing === "push" ? <Loader2 className="w-3 h-3 animate-spin" /> : <UploadCloud className="w-3 h-3" />}
              {st.sheet?.url ? "推送更新至飞书(含成图)" : "一键生成飞书资产表"}
            </button>
            {st.sheet?.url && (
              <button
                onClick={handleFeishuPull}
                disabled={feishuSyncing !== null}
                className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/15 text-[11px] text-slate-200 flex items-center gap-1 disabled:opacity-50"
              >
                {feishuSyncing === "pull" ? <Loader2 className="w-3 h-3 animate-spin" /> : <DownloadCloud className="w-3 h-3" />}
                从飞书拉回本地
              </button>
            )}
            <button onClick={onOpenFeishuAuth} className="text-[11px] text-slate-400 hover:text-white flex items-center gap-1">
              <QrCode className="w-3 h-3" /> 扫码管理
            </button>
          </div>
        </div>
      </div>

      {/* 核心数据指标三卡 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">

        <div className="rounded-xl bg-[#141822] border border-white/10 p-4">
          <div className="text-xs text-slate-400 flex items-center justify-between">
            <span>资产成图与提示词</span>
            <span className="text-[11px] text-slate-500">阶段 1–5</span>
          </div>
          <div className="text-lg font-bold text-white mt-1.5 font-mono">
            {snapshot.files.scenes.length + snapshot.files.characters.length + snapshot.files.props.length} 张成图
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            场景 {snapshot.files.scenes.length} · 角色 {snapshot.files.characters.length} · 精修 {snapshot.files.refined.length} · 提示词 {Object.keys(snapshot.files.asset_prompts).length}
          </div>
        </div>

        <div className="rounded-xl bg-[#141822] border border-white/10 p-4">
          <div className="text-xs text-slate-400 flex items-center justify-between">
            <span>分段视频与成片</span>
            <span className="text-[11px] text-slate-500">阶段 6–10</span>
          </div>
          <div className="text-lg font-bold text-white mt-1.5 font-mono">
            {snapshot.files.samples.length} 样片 / {snapshot.files.finals.length} 高清
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            导演稿 {snapshot.files.director.length} 份 · 已登记任务 {jobs.length} 项
          </div>
        </div>

        {(() => {
          const g2 = getGateBudgetSummary(st, "G2");
          const g4 = getGateBudgetSummary(st, "G4");
          const totalApproved = g2.approved + g4.approved;
          const totalCommitted = g2.committed + g4.committed;
          const totalRemaining = Math.max(0, totalApproved - totalCommitted);
          const liveCredits =
            dreaminaCredits?.ok && typeof dreaminaCredits.available === "number"
              ? Math.floor(dreaminaCredits.available)
              : null;
          const g2Pct = g2.approved > 0 ? Math.min(100, Math.round((g2.committed / g2.approved) * 100)) : 0;
          const g4Pct = g4.approved > 0 ? Math.min(100, Math.round((g4.committed / g4.approved) * 100)) : 0;

          return (
            <div className="rounded-xl bg-[#141822] border border-amber-400/20 p-4 flex flex-col justify-between">
              <div>
                <div className="text-xs text-slate-400 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <Coins className="w-3.5 h-3.5 text-amber-400" />
                    即梦积分与额度分配
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => onRefreshCredits?.()}
                      title="同步即梦账户实时积分"
                      className="p-1 rounded bg-white/5 hover:bg-white/10 text-slate-300 transition"
                    >
                      <RefreshCw className={`w-3 h-3 ${creditsLoading ? "animate-spin" : ""}`} />
                    </button>
                    <button
                      onClick={() => {
                        setG2Input(String(Math.round(g2.approved || 600)));
                        setG4Input(String(Math.round(g4.approved || 1200)));
                        setShowBudgetModal(true);
                      }}
                      className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-[10px] font-medium text-amber-200 flex items-center gap-1 transition"
                    >
                      <SlidersHorizontal className="w-2.5 h-2.5" /> 分配额度
                    </button>
                  </div>
                </div>

                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <div className="text-lg font-bold text-amber-200 font-mono">
                    {liveCredits !== null ? `${liveCredits.toLocaleString()} 积分` : creditsLoading ? "同步中..." : "点击刷新同步"}
                  </div>
                  <span className="text-[10px] text-slate-400 truncate">
                    {dreaminaCredits?.display_name ? `即梦账号: ${dreaminaCredits.display_name}` : "即梦实时余额"}
                  </span>
                </div>

                <div className="text-[11px] text-slate-200 mt-2 space-y-1.5">
                  <div>
                    <div className="flex justify-between gap-1">
                      <span className="text-slate-400">门禁2 资产</span>
                      <span className="font-mono text-[10px]">
                        {g2.hasApproved ? (
                          <>
                            配 {g2.approved} · 用 {g2.committed} ·{" "}
                            <span className={g2.remaining <= 20 ? "text-amber-300 font-semibold" : "text-emerald-300 font-semibold"}>
                              剩 {g2.remaining}
                            </span>
                          </>
                        ) : (
                          <span className="text-slate-500">未分配</span>
                        )}
                      </span>
                    </div>
                    {g2.approved > 0 && (
                      <div className="h-1 rounded-full bg-white/10 mt-0.5 overflow-hidden">
                        <div className="h-full bg-indigo-400 rounded-full" style={{ width: `${g2Pct}%` }} />
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="flex justify-between gap-1">
                      <span className="text-slate-400">门禁4 样片</span>
                      <span className="font-mono text-[10px]">
                        {g4.hasApproved ? (
                          <>
                            配 {g4.approved} · 用 {g4.committed} ·{" "}
                            <span className={g4.remaining <= 50 ? "text-amber-300 font-semibold" : "text-emerald-300 font-semibold"}>
                              剩 {g4.remaining}
                            </span>
                          </>
                        ) : (
                          <span className="text-slate-500">未分配</span>
                        )}
                      </span>
                    </div>
                    {g4.approved > 0 && (
                      <div className="h-1 rounded-full bg-white/10 mt-0.5 overflow-hidden">
                        <div className="h-full bg-cyan-400 rounded-full" style={{ width: `${g4Pct}%` }} />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {totalApproved > 0 && (
                <div className="text-[10px] text-slate-400 border-t border-white/10 mt-2 pt-1.5 flex justify-between font-mono">
                  <span>项目总分配 {totalApproved.toLocaleString()}</span>
                  <span className="text-emerald-300">项目总剩余 {totalRemaining.toLocaleString()}</span>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* 11 阶段全流程交互看板 */}
      <div className="rounded-2xl bg-[#141822] border border-white/10 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-white">全自动短剧流水线（阶段 0 – 阶段 10）与 6 大门禁</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              每阶段支持一键核验完整性；点击右侧门禁按钮可直接走状态机审批并记录积分预算，随时断点续跑。
            </p>
          </div>
          <div className="text-[11px] text-slate-400">
            视频规格：{st.settings?.video?.ratio || "9:16"} · {st.settings?.video?.resolution || "480p"} · 图片模型：{st.settings?.image?.model || "Seedream 5.5"}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {PIPELINE_STAGES.map((stage) => {
            const sState = stages[stage.id];
            const gState = stage.gate ? gates[stage.gate] : undefined;
            return (
              <div
                key={stage.id}
                className="rounded-xl bg-[#0f131c] border border-white/10 hover:border-indigo-400/30 p-3.5 flex items-center justify-between gap-3 transition"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[11px] font-semibold">
                      {stage.code}
                    </span>
                    <span className="text-sm font-medium text-white truncate">{stage.label}</span>
                    {statusBadge(sState?.status)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1 truncate">{stage.desc}</div>
                  <div className="text-[10px] text-slate-500 mt-1">
                    负责技能：{SKILL_CN_NAMES[stage.skill] || stage.skill}
                    {sState?.note ? ` · ${sState.note}` : ""}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {stage.id === "S10_promote" && sState?.status !== "skipped" && sState?.status !== "done" && (
                    <button
                      onClick={async () => {
                        await onRunScript("跳过可选的阶段 10（直接交付 480p）", "state", [
                          "stage",
                          snapshot.project_dir,
                          "S10_promote",
                          "skipped",
                          "--note",
                          "用户选择直接交付 480p 成片与剪辑工程",
                        ]);
                        await onSelectProject(snapshot.project_dir);
                      }}
                      title="非必须项，可跳过"
                      className="px-2 py-1.5 rounded-lg bg-slate-500/20 hover:bg-slate-500/30 border border-slate-400/30 text-[11px] text-slate-200"
                    >
                      跳过
                    </button>
                  )}
                  <button
                    onClick={() => handleVerify(stage.id)}
                    title="检查本阶段产物是否达标"
                    className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-slate-300"
                  >
                    核验
                  </button>
                  {stage.gate && (
                    <button
                      onClick={() => onOpenGate(stage.gate!)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition flex items-center gap-1 ${
                        gState?.status === "approved"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : gState?.status === "rejected"
                          ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                          : "bg-amber-500/15 text-amber-200 border-amber-500/30 hover:bg-amber-500/25"
                      }`}
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {GATE_SHORT_LABELS[stage.gate]} {gState?.status === "approved" ? "已通过" : "审批"}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (["S1_asset_list", "S2_asset_prompts", "S3_asset_images", "S4_character_refine", "S5_review_gapfill"].includes(stage.id)) {
                        onJumpTab("assets");
                      } else if (["S3b_director", "S6_segment_prompts", "S7_samples"].includes(stage.id)) {
                        onJumpTab("video");
                      } else if (["S7b_music_prompts", "S8_rough_cut", "S9_music_edit", "S10_promote"].includes(stage.id)) {
                        onJumpTab("edit");
                      } else {
                        onJumpTab("ai");
                      }
                    }}
                    title="进入对应工作区"
                    className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300"
                  >
                    <PlayCircle className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 环境体检与最近审计日志 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-[#141822] border border-white/10 p-5">
          <h3 className="text-sm font-semibold text-white mb-3">环境体检与已装技能账本</h3>
          {!preflight ? (
            <p className="text-xs text-slate-400">尚未生成体检报告，请点击上方「刷新体检」。</p>
          ) : (
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-white/5">
                <span className="text-slate-400">内置运行引擎</span>
                <span className="font-mono text-emerald-300">Python {preflight.python}（随包内置）</span>
              </div>
              <div className="flex justify-between py-1 border-b border-white/5">
                <span className="text-slate-400">即梦生成客户端</span>
                <span className="text-slate-200">
                  {preflight.cli?.["dreamina-canvas"]?.found
                    ? `v${preflight.cli["dreamina-canvas"].version}（${dreaminaAuth?.logged_in ? "已登录" : "未登录"}）`
                    : "未检测到，请在系统设置配置"}
                </span>
              </div>
              <div className="pt-2">
                <div className="text-[11px] text-slate-400 mb-2">
                  已挂载核心技能模块（共 {preflight.skills?.required?.length || 0} 项）
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(preflight.skills?.required || []).map((sk: any) => (
                    <span
                      key={sk.name}
                      title={sk.name}
                      className={`px-2 py-0.5 rounded text-[11px] border ${
                        sk.found
                          ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                          : "bg-rose-500/10 text-rose-300 border-rose-500/25"
                      }`}
                    >
                      {SKILL_CN_NAMES[sk.name] || sk.name} {sk.version ? `v${sk.version}` : ""}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#141822] border border-white/10 p-5">
          <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-400" /> 项目状态变更记录
          </h3>
          <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
            {snapshot.logs.length === 0 ? (
              <p className="text-xs text-slate-500">暂无状态变更记录。</p>
            ) : (
              [...snapshot.logs].reverse().slice(0, 15).map((entry, idx) => (
                <div key={idx} className="text-[11px] px-2.5 py-1.5 rounded bg-[#0f131c] border border-white/5 flex items-center justify-between gap-2">
                  <div className="truncate">
                    <span className="text-indigo-300 mr-2">{entry.op}</span>
                    <span className="text-slate-200">{entry.id}</span>
                  </div>
                  <span className="text-[10px] text-slate-500 font-mono shrink-0">
                    {entry.t?.replace("T", " ").slice(0, 19)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {showBudgetModal && (() => {
        const g2 = getGateBudgetSummary(st, "G2");
        const g4 = getGateBudgetSummary(st, "G4");
        const g2Val = Math.max(0, Number(g2Input) || 0);
        const g4Val = Math.max(0, Number(g4Input) || 0);
        const g2RemainNext = Math.max(0, g2Val - g2.committed);
        const g4RemainNext = Math.max(0, g4Val - g4.committed);
        const totalRemainNext = g2RemainNext + g4RemainNext;
        const liveCredits =
          dreaminaCredits?.ok && typeof dreaminaCredits.available === "number"
            ? Math.floor(dreaminaCredits.available)
            : null;
        const overBalance = liveCredits !== null && totalRemainNext > liveCredits;

        const handleSaveBudget = async () => {
          setSavingBudget(true);
          try {
            const res = await onRunScript("更新项目积分预算分配", "state", [
              "budget",
              snapshot.project_dir,
              "--set",
              `G2=${g2Val}`,
              "--set",
              `G4=${g4Val}`,
              "--json",
            ]);
            if (res.ok) {
              setShowBudgetModal(false);
              await onRefreshProject?.();
            }
          } finally {
            setSavingBudget(false);
          }
        };

        return (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-lg rounded-2xl bg-[#141824] border border-amber-400/30 p-5 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Coins className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-semibold text-white">即梦积分同步与项目额度分配</h3>
                </div>
                <button
                  onClick={() => setShowBudgetModal(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 p-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] text-amber-200/80">
                    即梦账户实时可用积分{dreaminaCredits?.display_name ? `（${dreaminaCredits.display_name}）` : ""}
                  </div>
                  <div className="text-xl font-bold font-mono text-amber-200 mt-0.5">
                    {liveCredits !== null ? `${liveCredits.toLocaleString()} 积分` : "未同步"}
                  </div>
                </div>
                <button
                  onClick={() => onRefreshCredits?.()}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-xs text-amber-100 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${creditsLoading ? "animate-spin" : ""}`} />
                  实时同步
                </button>
              </div>

              <div className="space-y-3">
                <div className="rounded-xl bg-[#0d1017] border border-white/10 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-white">门禁2 · 资产成图与角色精修上限</span>
                    <span className="text-[11px] font-mono text-slate-400">
                      已用 {g2.committed} · 调整后剩余{" "}
                      <span className="text-emerald-300 font-semibold">{g2RemainNext.toLocaleString()}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      value={g2Input}
                      onChange={(e) => setG2Input(e.target.value)}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#141824] border border-white/15 text-xs font-mono text-white"
                    />
                    {[500, 1000, 2000].map((add) => (
                      <button
                        key={add}
                        type="button"
                        onClick={() => setG2Input(String(Math.round(g2Val + add)))}
                        className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-[11px] font-mono text-indigo-200"
                      >
                        +{add}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl bg-[#0d1017] border border-white/10 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-white">门禁4 · 480p 样片与视频生成上限</span>
                    <span className="text-[11px] font-mono text-slate-400">
                      已用 {g4.committed} · 调整后剩余{" "}
                      <span className="text-emerald-300 font-semibold">{g4RemainNext.toLocaleString()}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      value={g4Input}
                      onChange={(e) => setG4Input(e.target.value)}
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#141824] border border-white/15 text-xs font-mono text-white"
                    />
                    {[1000, 3000, 5000].map((add) => (
                      <button
                        key={add}
                        type="button"
                        onClick={() => setG4Input(String(Math.round(g4Val + add)))}
                        className="px-2 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-[11px] font-mono text-cyan-200"
                      >
                        +{add}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-white/[0.03] border border-white/10 px-3.5 py-2.5 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-400">本项目调整后总剩余可用额度</span>
                  <span className={`font-mono font-semibold ${overBalance ? "text-rose-300" : "text-emerald-300"}`}>
                    {totalRemainNext.toLocaleString()} 积分
                  </span>
                </div>
                {liveCredits !== null && (
                  <div className="flex justify-between text-[11px]">
                    <span className="text-slate-500">扣除本项目预留后，即梦账户未分配余量</span>
                    <span className={`font-mono ${overBalance ? "text-rose-400" : "text-slate-300"}`}>
                      {overBalance
                        ? `超出账户余额 ${(totalRemainNext - liveCredits).toLocaleString()} 积分`
                        : `${(liveCredits - totalRemainNext).toLocaleString()} 积分`}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  onClick={() => setShowBudgetModal(false)}
                  className="px-3.5 py-2 rounded-lg text-xs text-slate-300 hover:bg-white/10"
                >
                  取消
                </button>
                <button
                  onClick={handleSaveBudget}
                  disabled={savingBudget}
                  className="px-4 py-2 rounded-lg text-xs font-medium bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-semibold disabled:opacity-50"
                >
                  {savingBudget ? "保存中..." : "保存预算分配"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {showNewModal && (
        <NewProjectDialog
          newName={newName}
          parentDir={parentDir}
          runMode={runMode}
          creating={creating}
          onChangeName={setNewName}
          onChangeParent={setParentDir}
          onChangeMode={setRunMode}
          onPickParent={async () => {
            const d = await pickDirectory("选择项目保存父目录");
            if (d) setParentDir(d);
          }}
          onClose={() => setShowNewModal(false)}
          onCreate={handleCreateProject}
        />
      )}
    </div>
  );
};

interface NewProjectDialogProps {
  newName: string;
  parentDir: string;
  runMode: "standard" | "auto" | "step";
  creating: boolean;
  onChangeName: (v: string) => void;
  onChangeParent: (v: string) => void;
  onChangeMode: (v: "standard" | "auto" | "step") => void;
  onPickParent: () => void;
  onClose: () => void;
  onCreate: () => void;
}

const NewProjectDialog: React.FC<NewProjectDialogProps> = ({
  newName,
  parentDir,
  runMode,
  creating,
  onChangeName,
  onChangeParent,
  onChangeMode,
  onPickParent,
  onClose,
  onCreate,
}) => (
  <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
    <div className="w-full max-w-md rounded-2xl bg-[#141822] border border-white/15 p-6 shadow-2xl space-y-4">
      <h3 className="text-base font-semibold text-white">新建短剧流水线项目</h3>
      <div>
        <label className="block text-xs text-slate-300 mb-1">项目名称（将作为文件夹与即梦画布名称）</label>
        <input
          value={newName}
          onChange={(e) => onChangeName(e.target.value)}
          placeholder="例如：雨夜回响_第1集"
          className="w-full px-3 py-2 rounded-lg bg-[#0d1017] border border-white/15 text-sm text-white focus:outline-none focus:border-indigo-400"
        />
      </div>
      <div>
        <label className="block text-xs text-slate-300 mb-1">保存位置（父目录）</label>
        <div className="flex gap-2">
          <input
            value={parentDir}
            onChange={(e) => onChangeParent(e.target.value)}
            className="flex-1 px-3 py-2 rounded-lg bg-[#0d1017] border border-white/15 text-xs font-mono text-slate-200 focus:outline-none focus:border-indigo-400"
          />
          <button
            onClick={onPickParent}
            className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white"
          >
            选择
          </button>
        </div>
      </div>
      <div>
        <label className="block text-xs text-slate-300 mb-1">默认运行模式</label>
        <select
          value={runMode}
          onChange={(e) => onChangeMode(e.target.value as any)}
          className="w-full px-3 py-2 rounded-lg bg-[#0d1017] border border-white/15 text-xs text-white"
        >
          <option value="standard">关键节点确认（推荐）</option>
          <option value="auto">全自动按推荐</option>
          <option value="step">逐项确认</option>
        </select>
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <button onClick={onClose} className="px-3.5 py-2 rounded-lg text-xs text-slate-300 hover:bg-white/10">
          取消
        </button>
        <button
          onClick={onCreate}
          disabled={creating || !newName.trim()}
          className="px-4 py-2 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50"
        >
          {creating ? "初始化中..." : "创建并体检"}
        </button>
      </div>
    </div>
  </div>
);
