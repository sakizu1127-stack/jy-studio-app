import React from "react";
import {
  Workflow,
  LayoutDashboard,
  Coins,
  ShieldCheck,
  FolderOpen,
  RefreshCw,
  QrCode,
} from "lucide-react";
import {
  GATE_SHORT_LABELS,
  GATE_STATUS_LABELS,
  RUN_MODE_LABELS,
  getGateBudgetSummary,
  type DreaminaCreditsInfo,
  type FeishuStatusInfo,
  type ProjectSnapshot,
} from "../types/pipeline";

interface TopBarProps {
  snapshot: ProjectSnapshot | null;
  viewCanvas: boolean;
  loading: boolean;
  dreaminaCredits?: DreaminaCreditsInfo | null;
  creditsLoading?: boolean;
  feishuStatus?: FeishuStatusInfo | null;
  onRefreshCredits?: () => void;
  onOpenFeishuAuth?: () => void;
  onToggleCanvas: (v: boolean) => void;
  onOpenGate: (gateId: string) => void;
  onOpenProject: () => void;
  onRefresh: () => void;
  onChangeRunMode: (mode: string) => void;
}

const GATES_ORDER = ["G0", "G1", "G2", "G3", "G4", "G5"];

export const TopBar: React.FC<TopBarProps> = ({
  snapshot,
  viewCanvas,
  loading,
  dreaminaCredits,
  creditsLoading,
  feishuStatus,
  onRefreshCredits,
  onOpenFeishuAuth,
  onToggleCanvas,
  onOpenGate,
  onOpenProject,
  onRefresh,
  onChangeRunMode,
}) => {
  const st = snapshot?.state;
  const gates = st?.gates || {};

  const nextPendingGate =
    GATES_ORDER.find((g) => gates[g]?.status !== "approved") || "G5";

  const g2 = getGateBudgetSummary(st, "G2");
  const g4 = getGateBudgetSummary(st, "G4");
  const totalApproved = g2.approved + g4.approved;
  const totalCommitted = g2.committed + g4.committed;
  const totalRemaining = Math.max(0, totalApproved - totalCommitted);
  const liveBalance =
    dreaminaCredits?.ok && typeof dreaminaCredits.available === "number"
      ? Math.floor(dreaminaCredits.available)
      : null;

  return (
    <header className="h-14 shrink-0 bg-[#0f121a]/95 backdrop-blur-md border-b border-white/10 px-4 flex items-center justify-between gap-2 select-none overflow-x-auto">
      {/* 左侧：视图切换（单行不折行）+ 模式 */}
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="flex items-center gap-1 bg-[#161b27] p-1 rounded-xl border border-white/10 shrink-0">
          <button
            onClick={() => onToggleCanvas(false)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
              !viewCanvas
                ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5 shrink-0" /> 导演台
          </button>
          <button
            onClick={() => onToggleCanvas(true)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition ${
              viewCanvas
                ? "bg-gradient-to-r from-indigo-600 to-cyan-600 text-white shadow-sm shadow-cyan-500/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            <Workflow className="w-3.5 h-3.5 shrink-0" /> 节点画布
          </button>
        </div>

        {st ? (
          <div className="hidden 2xl:flex items-center gap-2 shrink-0">
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400 border border-white/10 whitespace-nowrap">
              {st.inputs?.scope || "第1集"}
            </span>
            <select
              value={st.run_mode}
              onChange={(e) => onChangeRunMode(e.target.value)}
              className="px-2 py-1 rounded-md bg-[#161b27] border border-white/10 text-[11px] text-slate-300 focus:outline-none focus:border-indigo-400"
            >
              {Object.entries(RUN_MODE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <button
            onClick={onOpenProject}
            className="text-xs text-indigo-300 hover:text-indigo-200 flex items-center gap-1 whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 打开短剧项目
          </button>
        )}
      </div>

      {/* 中间：门禁0–门禁5 单行发光胶囊 */}
      {st && (
        <div className="hidden lg:flex items-center gap-1 bg-[#141824] px-2 py-1 rounded-xl border border-white/10 shrink-0">
          {GATES_ORDER.map((g) => {
            const gs = gates[g]?.status || "pending";
            const cls =
              gs === "approved"
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                : gs === "rejected"
                ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                : g === nextPendingGate
                ? "bg-amber-500/20 text-amber-200 border-amber-400/40"
                : "bg-white/[0.03] text-slate-500 border-white/5 hover:text-slate-300";
            return (
              <button
                key={g}
                onClick={() => onOpenGate(g)}
                title={`${GATE_SHORT_LABELS[g]}：${GATE_STATUS_LABELS[gs] || gs}`}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium border whitespace-nowrap shrink-0 transition ${cls}`}
              >
                {GATE_SHORT_LABELS[g]}
              </button>
            );
          })}
        </div>
      )}

      {/* 右侧：飞书扫码接入 + 积分预算 + 审批主按钮 */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={onOpenFeishuAuth}
          title={
            feishuStatus?.logged_in
              ? `飞书已接入（${feishuStatus.user_name || "已登录"}），点击管理扫码授权或退出`
              : "点击打开飞书扫码接入弹窗（开通本地 + 飞书双表协同）"
          }
          className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs whitespace-nowrap shrink-0 transition ${
            feishuStatus?.logged_in
              ? "bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-400/35 text-emerald-200"
              : "bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-400/40 text-cyan-200"
          }`}
        >
          <QrCode className="w-3.5 h-3.5 shrink-0" />
          <span className="font-medium">
            {feishuStatus?.logged_in
              ? `飞书 · ${feishuStatus.user_name || "已连接"}`
              : "飞书扫码接入"}
          </span>
        </button>

        {st && (
          <>
            <button
              onClick={onRefreshCredits}
              title={
                liveBalance !== null
                  ? `即梦账号 ${dreaminaCredits?.display_name || ""} 实时剩余 ${liveBalance.toLocaleString()} 积分｜本项目已分配 ${totalApproved.toLocaleString()} / 已用 ${totalCommitted.toLocaleString()} / 剩余 ${totalRemaining.toLocaleString()}（点击刷新）`
                  : "点击同步即梦账户实时积分余额"
              }
              className="hidden xl:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#151926] hover:bg-[#1c2233] border border-amber-400/25 text-xs whitespace-nowrap shrink-0 transition"
            >
              <Coins className={`w-3.5 h-3.5 text-amber-400 shrink-0 ${creditsLoading ? "animate-pulse" : ""}`} />
              <span className="text-slate-400 text-[11px]">即梦积分</span>
              <span className="font-mono font-semibold text-amber-200">
                {liveBalance !== null
                  ? liveBalance.toLocaleString()
                  : totalApproved > 0
                  ? `${totalRemaining.toLocaleString()}/${totalApproved.toLocaleString()}`
                  : creditsLoading
                  ? "同步中..."
                  : "点此同步"}
              </span>
              {totalApproved > 0 && liveBalance !== null && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 font-mono">
                  项目剩 {totalRemaining.toLocaleString()}
                </span>
              )}
            </button>
            <button
              onClick={() => onOpenGate(nextPendingGate)}
              className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-xs font-medium text-white shadow-lg shadow-indigo-500/25 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> {GATE_SHORT_LABELS[nextPendingGate]} 审批
            </button>
          </>
        )}
        <button
          onClick={onRefresh}
          disabled={!snapshot || loading}
          title="重新扫描项目文件"
          className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 disabled:opacity-40 shrink-0 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>
    </header>
  );
};
