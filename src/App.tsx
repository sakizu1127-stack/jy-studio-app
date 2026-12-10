import React, { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Sidebar, type NavTab } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { ConsoleDrawer } from "./components/ConsoleDrawer";
import { GateModal } from "./components/GateModal";
import { FeishuAuthModal } from "./components/FeishuAuthModal";
import { OverviewPage } from "./pages/OverviewPage";
import { AssetsPage } from "./pages/AssetsPage";
import { VideoPage } from "./pages/VideoPage";
import { EditMusicPage } from "./pages/EditMusicPage";
import { HybridAiPage } from "./pages/HybridAiPage";
import { SettingsPage } from "./pages/SettingsPage";
import { CanvasWorkflowPage } from "./pages/CanvasWorkflowPage";
import {
  getGateBudgetSummary,
  type AppSettings,
  type CmdResult,
  type DreaminaCreditsInfo,
  type FeishuStatusInfo,
  type LogEntry,
  type ProjectSnapshot,
} from "./types/pipeline";
import {
  getDreaminaCredits,
  getFeishuStatus,
  loadAppSettings,
  onProjectChanged,
  pickDirectory,
  runDreaminaCli,
  runPipelineScript,
  scanProject,
  watchProject,
} from "./services/tauri";

const DEFAULT_SETTINGS: AppSettings = {
  recent_projects: [],
  dreamina_path: "",
  python_path: "",
  llm_provider: "agy_cli",
  llm_cli_path: "",
  llm_cli_model: "",
  llm_base_url: "https://api.openai.com/v1",
  llm_model: "gpt-4o",
  llm_api_key: "",
  suno_api_base_url: "",
  suno_api_key: "",
  suno_api_mode: "suno_proxy",
  update_manifest_url: "https://github.com/sakizu1127-stack/jy-studio-app/releases/latest/download/latest.json",
  lark_cli_path: "",
  stage_skill_overrides: {},
};

export interface BgTaskInfo {
  id: string;
  label: string;
  detail: string;
  targetTab: NavTab;
}

function nowTime(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>("overview");
  const [viewCanvas, setViewCanvas] = useState<boolean>(false);
  const [aiPresetId, setAiPresetId] = useState<string | undefined>(undefined);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [watching, setWatching] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [activeGate, setActiveGate] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [bgTasks, setBgTasks] = useState<Record<string, BgTaskInfo>>({});
  const [dreaminaCredits, setDreaminaCredits] = useState<DreaminaCreditsInfo | null>(null);
  const [creditsLoading, setCreditsLoading] = useState(false);
  const [feishuStatus, setFeishuStatus] = useState<FeishuStatusInfo | null>(null);
  const [feishuLoading, setFeishuLoading] = useState(false);
  const [showFeishuModal, setShowFeishuModal] = useState(false);
  const [skillsVersion, setSkillsVersion] = useState(0);

  const refreshFeishuStatus = useCallback(async (): Promise<FeishuStatusInfo | null> => {
    setFeishuLoading(true);
    try {
      const info = await getFeishuStatus();
      setFeishuStatus(info);
      return info;
    } catch {
      return null;
    } finally {
      setFeishuLoading(false);
    }
  }, []);

  const refreshDreaminaCredits = useCallback(async (silent = true) => {
    setCreditsLoading(true);
    try {
      const info = await getDreaminaCredits();
      setDreaminaCredits(info);
      if (!silent) {
        if (info.ok && typeof info.available === "number") {
          setToast(`已同步即梦实时积分：${Math.floor(info.available).toLocaleString()} 积分`);
          setTimeout(() => setToast(null), 3200);
        } else if (info.error) {
          setToast(`同步即梦积分失败：${info.error}`);
          setTimeout(() => setToast(null), 3800);
        }
      }
    } catch (err) {
      if (!silent) {
        setToast(`查询即梦积分异常：${String(err)}`);
        setTimeout(() => setToast(null), 3800);
      }
    } finally {
      setCreditsLoading(false);
    }
  }, []);

  const updateBgTask = useCallback((id: string, task: Omit<BgTaskInfo, "id"> | null) => {
    setBgTasks((prev) => {
      if (!task) {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: { id, ...task } };
    });
  }, []);

  const pushToast = useCallback((msg: string) => {
    setToast(msg);
    const duration = msg.startsWith("✨") || msg.startsWith("✅") ? 5500 : 4200;
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), duration);
  }, []);

  const pushLog = useCallback((entry: Omit<LogEntry, "id" | "time">) => {
    setLogs((prev) => [
      { ...entry, id: `${Date.now()}-${Math.random()}`, time: nowTime() },
      ...prev.slice(0, 49),
    ]);
  }, []);

  const loadProject = useCallback(async (dir: string, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await scanProject(dir);
      setSnapshot(data);
      if (data.ok) {
        await watchProject(dir).then(() => setWatching(true)).catch(() => setWatching(false));
        const refreshedSettings = await loadAppSettings();
        setSettings(refreshedSettings);
      } else if (data.error) {
        pushToast(data.error);
      }
    } catch (err) {
      pushToast(`加载项目失败: ${String(err)}`);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshDreaminaCredits(true);
    refreshFeishuStatus();
    loadAppSettings()
      .then((s) => {
        setSettings(s);
        if (s.recent_projects.length > 0) {
          loadProject(s.recent_projects[0]);
        }
      })
      .catch(() => {});
  }, [loadProject, refreshDreaminaCredits, refreshFeishuStatus]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    onProjectChanged((changedDir) => {
      loadProject(changedDir, true);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [loadProject]);

  const handleOpenProject = async () => {
    const dir = await pickDirectory("选择短剧项目文件夹");
    if (dir) await loadProject(dir);
  };

  const handleRunScript = async (title: string, script: string, args: string[]): Promise<CmdResult> => {
    try {
      const res = await runPipelineScript(script, args, snapshot?.project_dir);
      pushLog({
        title,
        command: res.command,
        ok: res.ok,
        stdout: res.stdout,
        stderr: res.stderr,
      });
      pushToast(res.ok ? `${title} · 完成` : `${title} · 返回提示（请展开底部终端查看）`);
      return res;
    } catch (err) {
      const fallback: CmdResult = {
        ok: false,
        code: -1,
        stdout: "",
        stderr: String(err),
        command: `${script} ${args.join(" ")}`,
      };
      pushLog({ title, command: fallback.command, ok: false, stdout: "", stderr: fallback.stderr });
      pushToast(`${title} 执行异常`);
      return fallback;
    }
  };

  const handleRunDreamina = async (title: string, args: string[]): Promise<CmdResult> => {
    try {
      const res = await runDreaminaCli(args, snapshot?.project_dir);
      pushLog({
        title,
        command: res.command,
        ok: res.ok,
        stdout: res.stdout,
        stderr: res.stderr,
      });
      pushToast(res.ok ? `${title} · 完成` : `${title} · 失败（请展开底部终端查看）`);
      if (res.ok) {
        refreshDreaminaCredits(true);
      }
      return res;
    } catch (err) {
      const fallback: CmdResult = {
        ok: false,
        code: -1,
        stdout: "",
        stderr: String(err),
        command: `dreamina-canvas ${args.join(" ")}`,
      };
      pushLog({ title, command: fallback.command, ok: false, stdout: "", stderr: fallback.stderr });
      pushToast(`${title} 调用失败`);
      return fallback;
    }
  };

  const handleChangeRunMode = async (mode: string) => {
    if (!snapshot) return;
    await handleRunScript("切换运行模式", "state", ["set", snapshot.project_dir, `run_mode=${mode}`]);
    await loadProject(snapshot.project_dir, true);
  };

  const handleGateSubmit = async (
    gateId: string,
    decision: "approved" | "rejected",
    budget?: number,
    note?: string
  ) => {
    if (!snapshot) return;
    const args = ["gate", snapshot.project_dir, gateId, decision, "--json"];
    if (budget !== undefined) args.push("--budget", String(budget));
    if (note) args.push("--note", note);
    await handleRunScript(`门禁 ${gateId} ${decision === "approved" ? "批准" : "驳回"}`, "state", args);
    await loadProject(snapshot.project_dir, true);
  };

  const refreshCurrent = async () => {
    refreshDreaminaCredits(true);
    if (snapshot?.project_dir) {
      await loadProject(snapshot.project_dir);
    }
  };

  return (
    <div className="h-screen w-screen flex bg-[#0d0f14] text-[#e6e8ef] overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onChangeTab={(tab) => {
          setViewCanvas(false);
          setActiveTab(tab);
        }}
        snapshot={snapshot}
        watching={watching}
        loading={loading}
        onOpenProject={handleOpenProject}
        onRefresh={refreshCurrent}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full">
        <TopBar
          snapshot={snapshot}
          viewCanvas={viewCanvas}
          loading={loading}
          dreaminaCredits={dreaminaCredits}
          creditsLoading={creditsLoading}
          feishuStatus={feishuStatus}
          onRefreshCredits={() => refreshDreaminaCredits(false)}
          onOpenFeishuAuth={() => setShowFeishuModal(true)}
          onToggleCanvas={setViewCanvas}
          onOpenGate={(g) => setActiveGate(g)}
          onOpenProject={handleOpenProject}
          onRefresh={refreshCurrent}
          onChangeRunMode={handleChangeRunMode}
        />

        {/* 全局后台任务进度条：固定在 TopBar 下方，不遮挡各页面内部的吸顶导航栏 */}
        {Object.keys(bgTasks).length > 0 && (
          <div className="shrink-0 z-30 bg-[#121728]/95 backdrop-blur-md border-b border-violet-400/30 px-4 py-2 flex flex-wrap items-center justify-between gap-2 shadow-md">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              {Object.values(bgTasks).map((t) => (
                <button
                  key={t.id}
                  onClick={() => {
                    setViewCanvas(false);
                    setActiveTab(t.targetTab);
                  }}
                  className="flex items-center gap-2 text-xs text-violet-100 hover:text-white transition text-left"
                >
                  <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin shrink-0" />
                  <span className="font-semibold text-violet-200 shrink-0">{t.label}</span>
                  <span className="text-slate-300 truncate max-w-[520px]">{t.detail}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/25 text-violet-200 shrink-0">
                    后台运行中 · 点击查看
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <main className="flex-1 overflow-y-auto relative min-h-0">

          {/* 所有核心页面保持挂载（CSS hidden 保活），切页绝不中断或重置后台任务与表单状态 */}
          {viewCanvas && (
            <CanvasWorkflowPage
              snapshot={snapshot}
              onRefresh={refreshCurrent}
              onRunScript={handleRunScript}
              onJumpAi={(preset) => {
                setAiPresetId(preset);
                setViewCanvas(false);
                setActiveTab("ai");
              }}
              onJumpTab={(tab) => {
                setViewCanvas(false);
                setActiveTab(tab);
              }}
            />
          )}

          <div className={!viewCanvas && activeTab === "overview" ? "" : "hidden"}>
            <OverviewPage
              snapshot={snapshot}
              settings={settings}
              dreaminaCredits={dreaminaCredits}
              creditsLoading={creditsLoading}
              feishuStatus={feishuStatus}
              onRefreshCredits={() => refreshDreaminaCredits(false)}
              onOpenFeishuAuth={() => setShowFeishuModal(true)}
              onRefreshProject={refreshCurrent}
              onSelectProject={(dir) => loadProject(dir)}
              onRunScript={handleRunScript}
              onRunDreamina={handleRunDreamina}
              onOpenGate={(g) => setActiveGate(g)}
              onJumpTab={(t) => setActiveTab(t)}
              onBgTaskChange={updateBgTask}
              onNotify={pushToast}
            />
          </div>
          <div className={!viewCanvas && activeTab === "assets" ? "" : "hidden"}>
            <AssetsPage
              snapshot={snapshot}
              feishuStatus={feishuStatus}
              onOpenFeishuAuth={() => setShowFeishuModal(true)}
              onRefresh={refreshCurrent}
              onRunScript={handleRunScript}
              onRunDreamina={handleRunDreamina}
              onBgTaskChange={updateBgTask}
              onNotify={pushToast}
            />
          </div>
          <div className={!viewCanvas && activeTab === "video" ? "" : "hidden"}>
            <VideoPage
              snapshot={snapshot}
              onRefresh={refreshCurrent}
              onRunScript={handleRunScript}
            />
          </div>
          <div className={!viewCanvas && activeTab === "edit" ? "" : "hidden"}>
            <EditMusicPage
              snapshot={snapshot}
              settings={settings}
              onRefresh={refreshCurrent}
              onRunScript={handleRunScript}
              onJumpSettings={() => setActiveTab("settings")}
              onBgTaskChange={updateBgTask}
              onNotify={pushToast}
            />
          </div>
          <div className={!viewCanvas && activeTab === "ai" ? "" : "hidden"}>
            <HybridAiPage
              snapshot={snapshot}
              settings={settings}
              watching={watching}
              initialPresetId={aiPresetId}
              skillsVersion={skillsVersion}
              onRefresh={refreshCurrent}
              onUpdateSettings={setSettings}
              onJumpSettings={() => setActiveTab("settings")}
              onBgTaskChange={updateBgTask}
              onNotify={pushToast}
            />
          </div>
          <div className={!viewCanvas && activeTab === "settings" ? "" : "hidden"}>
            <SettingsPage
              settings={settings}
              feishuStatus={feishuStatus}
              onOpenFeishuAuth={() => setShowFeishuModal(true)}
              onRefreshFeishu={refreshFeishuStatus}
              onUpdateSettings={setSettings}
              onRunDreamina={handleRunDreamina}
              onSkillsChanged={() => setSkillsVersion((v) => v + 1)}
            />
          </div>

          {toast && (
            <div className="fixed top-16 right-6 z-50 px-4 py-2.5 rounded-xl bg-[#1a2030] border border-indigo-400/40 text-xs text-white shadow-xl">
              {toast}
            </div>
          )}
        </main>

        <ConsoleDrawer logs={logs} onClear={() => setLogs([])} />
      </div>

      {activeGate && (
        <GateModal
          gateId={activeGate}
          currentStatus={snapshot?.state?.gates?.[activeGate]?.status}
          currentBudget={
            getGateBudgetSummary(snapshot?.state, activeGate).hasApproved
              ? getGateBudgetSummary(snapshot?.state, activeGate).approved
              : snapshot?.state?.gates?.[activeGate]?.budget
          }
          onClose={() => setActiveGate(null)}
          onSubmit={handleGateSubmit}
        />
      )}

      {showFeishuModal && (
        <FeishuAuthModal
          status={feishuStatus}
          loading={feishuLoading}
          onRefreshStatus={refreshFeishuStatus}
          onClose={() => setShowFeishuModal(false)}
          onNotify={pushToast}
        />
      )}
    </div>
  );
};

export default App;
