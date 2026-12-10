import React from "react";
import {
  LayoutDashboard,
  Images,
  Clapperboard,
  Scissors,
  Sparkles,
  Settings,
  FolderOpen,
  Radio,
  CheckCircle2,
  Circle,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { PIPELINE_STAGES, type ProjectSnapshot } from "../types/pipeline";

export type NavTab = "overview" | "assets" | "video" | "edit" | "ai" | "settings";

interface SidebarProps {
  activeTab: NavTab;
  onChangeTab: (tab: NavTab) => void;
  snapshot: ProjectSnapshot | null;
  watching: boolean;
  loading: boolean;
  onOpenProject: () => void;
  onRefresh: () => void;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; sub: string; icon: React.ReactNode }> = [
  { id: "overview", label: "总览驾驶舱", sub: "项目体检 · 门禁 · 预算", icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: "assets", label: "资产工坊", sub: "场景 · 角色精修 · 即梦生图", icon: <Images className="w-4 h-4" /> },
  { id: "video", label: "导演与分段", sub: "剧本 · 导演稿 · 竖屏审片", icon: <Clapperboard className="w-4 h-4" /> },
  { id: "edit", label: "粗剪与配乐", sub: "剪映/PR导出 · 自动混音", icon: <Scissors className="w-4 h-4" /> },
  { id: "ai", label: "混合智能引擎", sub: "外部协同 & 内置大模型", icon: <Sparkles className="w-4 h-4" /> },
  { id: "settings", label: "系统设置", sub: "接口 · 工具链 · 检查更新", icon: <Settings className="w-4 h-4" /> },
];

function stageToTab(stageId: string): NavTab {
  if (["S1_asset_list", "S2_asset_prompts", "S3_asset_images", "S4_character_refine", "S5_review_gapfill"].includes(stageId)) {
    return "assets";
  }
  if (["S3b_director", "S6_segment_prompts", "S7_samples"].includes(stageId)) {
    return "video";
  }
  if (["S7b_music_prompts", "S8_rough_cut", "S9_music_edit", "S10_promote"].includes(stageId)) {
    return "edit";
  }
  return "overview";
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onChangeTab,
  snapshot,
  watching,
  onOpenProject,
}) => {
  const projectName = snapshot?.state?.project?.name || (snapshot ? "未初始化目录" : "未打开项目");
  const stages = snapshot?.state?.stages || {};
  const doneCount = PIPELINE_STAGES.filter((s) => stages[s.id]?.status === "done").length;

  return (
    <aside className="w-64 shrink-0 bg-[#10131b] border-r border-white/10 flex flex-col h-full select-none">
      {/* 品牌头部 */}
      <div className="px-4 py-3.5 border-b border-white/10 flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-lg shadow-indigo-500/20">
          <Clapperboard className="w-4 h-4 text-white" />
        </div>
        <div>
          <div className="text-sm font-semibold tracking-wide text-white">精鹰短剧工作台</div>
          <div className="text-[11px] text-slate-400">全流程可视化版 v0.3.6</div>
        </div>
      </div>

      {/* 当前项目切换卡 */}
      <div className="p-3 border-b border-white/10">
        <div className="rounded-xl bg-white/[0.04] border border-white/10 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">当前短剧项目</span>
            <button
              onClick={onOpenProject}
              className="text-[11px] text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
            >
              <FolderOpen className="w-3 h-3" /> 切换项目
            </button>
          </div>
          <div className="text-sm font-medium text-white truncate mt-1" title={snapshot?.project_dir || ""}>
            {projectName}
          </div>
          {snapshot?.state && (
            <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
              <span>整体进度</span>
              <span className="text-emerald-300 font-mono">
                {doneCount} / {PIPELINE_STAGES.length} 阶段
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 6 大功能工作区导航 */}
      <nav className="p-2.5 space-y-1 border-b border-white/10">
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onChangeTab(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition ${
                active
                  ? "bg-indigo-500/20 text-white border border-indigo-400/30"
                  : "text-slate-300 hover:bg-white/[0.05] border border-transparent"
              }`}
            >
              <div className={active ? "text-indigo-300" : "text-slate-400"}>{item.icon}</div>
              <div className="min-w-0">
                <div className="text-xs font-medium leading-tight">{item.label}</div>
                <div className="text-[10px] text-slate-400 truncate mt-0.5">{item.sub}</div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* 方案 A 纵向流水线进度轨 */}
      <div className="flex-1 overflow-y-auto px-3 py-2.5">
        <div className="text-[10px] font-medium text-slate-500 px-1 mb-2">流水线阶段进度（点击直达）</div>
        <div className="space-y-1">
          {PIPELINE_STAGES.map((st) => {
            const status = stages[st.id]?.status || "pending";
            return (
              <button
                key={st.id}
                onClick={() => onChangeTab(stageToTab(st.id))}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left text-[11px] transition ${
                  status === "in_progress"
                    ? "bg-indigo-500/15 text-indigo-200 border border-indigo-400/25"
                    : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200 border border-transparent"
                }`}
              >
                {status === "done" ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : status === "in_progress" ? (
                  <Loader2 className="w-3.5 h-3.5 text-indigo-400 animate-spin shrink-0" />
                ) : status === "stale" || status === "awaiting_user" ? (
                  <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <Circle className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                )}
                <span className="font-mono text-[10px] text-slate-500 w-10 shrink-0">{st.code}</span>
                <span className="truncate">{st.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 底部实时监听状态 */}
      <div className="px-4 py-2.5 border-t border-white/10 text-[11px] flex items-center justify-between text-slate-400">
        <span className="flex items-center gap-1.5">
          <Radio className={`w-3.5 h-3.5 ${watching ? "text-emerald-400" : "text-slate-600"}`} />
          {watching ? "目录实时监听已开启" : "未开启目录监听"}
        </span>
        <span className="text-[10px] text-slate-500">桌面版</span>
      </div>
    </aside>
  );
};
