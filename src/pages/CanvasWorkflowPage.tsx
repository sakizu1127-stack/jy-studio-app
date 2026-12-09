import React, { useMemo, useRef, useState } from "react";
import {
  FileText,
  Image as ImageIcon,
  Users,
  Sparkles,
  Film,
  Scissors,
  ZoomIn,
  ZoomOut,
  Maximize2,
  X,
  Save,
  RotateCcw,
  Radio,
  Bot,
  ExternalLink,
  CheckCircle2,
  Clock,
  Upload,
  Copy,
  Check,
} from "lucide-react";
import type { CmdResult, FileItem, ProjectSnapshot } from "../types/pipeline";
import {
  copyFilesToDir,
  joinPath,
  mediaUrl,
  openInExplorer,
  pickFiles,
  writeTextFile,
} from "../services/tauri";

interface CanvasWorkflowPageProps {
  snapshot: ProjectSnapshot | null;
  onRefresh: () => Promise<void>;
  onRunScript: (title: string, script: string, args: string[]) => Promise<CmdResult>;
  onJumpAi: (presetId?: string) => void;
  onJumpTab: (tab: "overview" | "assets" | "video" | "edit" | "ai" | "settings") => void;
}

interface CanvasNode {
  id: string;
  col: number;
  kind: "script" | "scene" | "character" | "refine" | "segment" | "edit";
  title: string;
  subtitle: string;
  x: number;
  y: number;
  w: number;
  h: number;
  status: "done" | "pending" | "active";
  imagePath?: string;
  videoPath?: string;
  filePath?: string;
  promptId?: string;
  aiPresetId: string;
  tags?: string[];
  meta?: string;
}

interface CanvasEdge {
  from: string;
  to: string;
  color: string;
}

export const CanvasWorkflowPage: React.FC<CanvasWorkflowPageProps> = ({
  snapshot,
  onRefresh,
  onRunScript,
  onJumpAi,
  onJumpTab,
}) => {
  const [pan, setPan] = useState({ x: 48, y: 44 });
  const [zoom, setZoom] = useState(0.88);
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const { nodes, edges } = useMemo(() => {
    const ns: CanvasNode[] = [];
    const es: CanvasEdge[] = [];
    if (!snapshot || !snapshot.state) return { nodes: ns, edges: es };

    // 第 1 列：剧本节点
    const scriptNames = snapshot.files.scripts.map((f) => f.name);
    ns.push({
      id: "node_script",
      col: 0,
      kind: "script",
      title: "剧本源输入",
      subtitle: scriptNames.length > 0 ? scriptNames.join(" / ") : "点击节点可导入剧本文件",
      x: 40,
      y: 220,
      w: 245,
      h: 170,
      status: scriptNames.length > 0 ? "done" : "pending",
      filePath: snapshot.files.scripts[0]?.path,
      aiPresetId: "S1_asset_list",
      tags: [snapshot.state.inputs?.scope || "第1集", `共 ${scriptNames.length} 份剧本`],
      meta: "阶段 0 · 剧本输入",
    });

    // 第 2 列：场景 21:9 与角色 2:3
    const scenes: Array<FileItem | null> =
      snapshot.files.scenes.length > 0 ? snapshot.files.scenes.slice(0, 4) : [null];
    const chars: Array<FileItem | null> =
      snapshot.files.characters.length > 0 ? snapshot.files.characters.slice(0, 4) : [null];

    let curY = 40;
    const sceneIds: string[] = [];
    scenes.forEach((sc, idx) => {
      const nid = sc ? `scene_${sc.stem}` : `scene_placeholder_${idx}`;
      sceneIds.push(nid);
      ns.push({
        id: nid,
        col: 1,
        kind: "scene",
        title: sc ? `场景 · ${sc.stem}` : "场景空景（21:9 待生成）",
        subtitle: sc ? sc.name : "阶段 2–3 · 场景写实底图",
        x: 360,
        y: curY,
        w: 260,
        h: 178,
        status: sc ? "done" : "pending",
        imagePath: sc?.path,
        filePath: sc?.path,
        promptId: sc?.stem,
        aiPresetId: "S2_asset_prompts",
        tags: ["21:9 电影宽幅", "即梦出图"],
      });
      es.push({ from: "node_script", to: nid, color: "#34d399" });
      curY += 205;
    });

    const charIds: string[] = [];
    chars.forEach((ch, idx) => {
      const nid = ch ? `char_${ch.stem}` : `char_placeholder_${idx}`;
      charIds.push(nid);
      ns.push({
        id: nid,
        col: 1,
        kind: "character",
        title: ch ? `角色 · ${ch.stem}` : "主角定妆照（2:3 待生成）",
        subtitle: ch ? ch.name : "阶段 2–3 · 角色定妆照",
        x: 360,
        y: curY,
        w: 260,
        h: 196,
        status: ch ? "done" : "pending",
        imagePath: ch?.path,
        filePath: ch?.path,
        promptId: ch?.stem,
        aiPresetId: "S2_asset_prompts",
        tags: ["2:3 竖幅", "角色定妆"],
      });
      es.push({ from: "node_script", to: nid, color: "#818cf8" });
      curY += 220;
    });

    // 第 3 列：角色精修三视图
    const refinedFiles = snapshot.files.refined.filter(
      (f) => !f.name.toLowerCase().includes("board") && !f.name.includes("质感")
    );
    const refNodes: Array<FileItem | null> =
      refinedFiles.length > 0 ? refinedFiles.slice(0, 4) : [null];
    const refIds: string[] = [];
    refNodes.forEach((rf, idx) => {
      const nid = rf ? `refine_${rf.stem}` : `refine_placeholder_${idx}`;
      refIds.push(nid);
      ns.push({
        id: nid,
        col: 2,
        kind: "refine",
        title: rf ? `角色精修 · ${rf.stem}` : "角色三视图精修（16:9）",
        subtitle: rf ? rf.name : "阶段 4 · 微距质感板与三视图",
        x: 700,
        y: 190 + idx * 215,
        w: 270,
        h: 195,
        status: rf ? "done" : "pending",
        imagePath: rf?.path,
        filePath: rf?.path,
        aiPresetId: "S4_character_refine",
        tags: ["16:9 三视图", "视频主参考"],
      });
      const srcChar = charIds[idx] || charIds[0];
      if (srcChar) es.push({ from: srcChar, to: nid, color: "#a78bfa" });
    });

    // 第 4 列：30秒分段视频节点
    const samples: Array<FileItem | null> =
      snapshot.files.samples.length > 0 ? snapshot.files.samples.slice(0, 4) : [null];
    const segIds: string[] = [];
    samples.forEach((sp, idx) => {
      const nid = sp ? `seg_${sp.stem}` : `seg_placeholder_${idx}`;
      segIds.push(nid);
      ns.push({
        id: nid,
        col: 3,
        kind: "segment",
        title: sp ? `30秒样片 · ${sp.stem}` : "30秒竖屏分段样片",
        subtitle: sp ? sp.name : "阶段 6–7 · 9:16 竖屏 480p 样片",
        x: 1055,
        y: 120 + idx * 255,
        w: 245,
        h: 235,
        status: sp ? "done" : "active",
        videoPath: sp?.path,
        filePath: sp?.path,
        aiPresetId: "S6_segment_prompts",
        tags: ["9:16 竖屏", "单段≤30秒"],
      });
      if (sceneIds[0]) es.push({ from: sceneIds[0], to: nid, color: "#38bdf8" });
      if (refIds[0]) es.push({ from: refIds[0], to: nid, color: "#818cf8" });
    });

    // 第 5 列：粗剪与配乐交付节点
    const editDone = Boolean(snapshot.edit_plan);
    ns.push({
      id: "node_edit_music",
      col: 4,
      kind: "edit",
      title: "粗剪时间线与配乐交付",
      subtitle: editDone
        ? `${snapshot.edit_plan.timeline?.name || "粗剪计划"} · ${snapshot.files.music_conformed.length} 轨配乐`
        : "阶段 8–10 · 剪映/PR 导出与自动混音",
      x: 1385,
      y: 190,
      w: 270,
      h: 200,
      status: editDone ? "done" : "pending",
      aiPresetId: "S7b_music_prompts",
      tags: ["剪映 / PR 工程", "自动闪避混音"],
      meta: `待对轨 ${snapshot.files.music_inbox.length} 首 · 高清成片 ${snapshot.files.finals.length} 段`,
    });
    segIds.forEach((sid) => {
      es.push({ from: sid, to: "node_edit_music", color: "#2dd4bf" });
    });

    return { nodes: ns, edges: es };
  }, [snapshot]);

  const nodeMap = useMemo(() => {
    const m: Record<string, CanvasNode> = {};
    nodes.forEach((n) => (m[n.id] = n));
    return m;
  }, [nodes]);

  const selectedNode = selectedNodeId ? nodeMap[selectedNodeId] : null;

  const handleSelectNode = (node: CanvasNode) => {
    setSelectedNodeId(node.id);
    if (node.promptId && snapshot?.files.asset_prompts[node.promptId]) {
      setPromptDraft(snapshot.files.asset_prompts[node.promptId].content || "");
    } else {
      setPromptDraft("");
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("[data-canvas-node='true']")) return;
    setDragging(true);
    dragStart.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    setPan({
      x: dragStart.current.panX + (e.clientX - dragStart.current.x),
      y: dragStart.current.panY + (e.clientY - dragStart.current.y),
    });
  };

  const handleMouseUp = () => setDragging(false);

  const handleWheel = (e: React.WheelEvent) => {
    const delta = e.deltaY > 0 ? -0.07 : 0.07;
    setZoom((z) => Math.min(1.5, Math.max(0.48, Number((z + delta).toFixed(2)))));
  };

  const handleSaveNodePrompt = async () => {
    if (!snapshot || !selectedNode?.promptId) return;
    setSaving(true);
    try {
      const target =
        snapshot.files.asset_prompts[selectedNode.promptId]?.path ||
        joinPath(snapshot.project_dir, "01_assets", "prompts", `${selectedNode.promptId}.txt`);
      await writeTextFile(target, promptDraft);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleRedoNode = async () => {
    if (!snapshot || !selectedNode?.promptId) return;
    await onRunScript(`画布节点标记重做：${selectedNode.promptId}`, "state", [
      "job",
      "stale",
      snapshot.project_dir,
      "--id",
      selectedNode.promptId,
      "--include-self",
      "--note",
      "从无限节点画布标记重做",
    ]);
    await onRefresh();
  };

  const handleCopyAgentBrief = async () => {
    if (!snapshot || !selectedNode) return;
    const text = `请继续推进项目「${snapshot.state?.project.name}」（目录：${snapshot.project_dir}）中节点「${selectedNode.title}」对应的流水线阶段，完成后直接写回项目目录，我的桌面工作台会自动刷新。`;
    await navigator.clipboard.writeText(text);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  const handleQuickAction = async () => {
    if (!snapshot || !selectedNode) return;
    if (selectedNode.kind === "script") {
      const files = await pickFiles("导入剧本文件", [
        { name: "剧本文档", extensions: ["md", "txt", "docx", "pdf"] },
      ]);
      if (files.length > 0) {
        await copyFilesToDir(files, joinPath(snapshot.project_dir, "00_input", "script"));
        await onRefresh();
      }
    } else if (selectedNode.kind === "scene" || selectedNode.kind === "character" || selectedNode.kind === "refine") {
      onJumpTab("assets");
    } else if (selectedNode.kind === "segment") {
      onJumpTab("video");
    } else if (selectedNode.kind === "edit") {
      await onRunScript("构建粗剪时间线计划", "edit_plan", ["build", snapshot.project_dir]);
      await onRefresh();
      onJumpTab("edit");
    }
  };

  if (!snapshot || !snapshot.state) {
    return (
      <div className="h-full flex items-center justify-center text-sm text-slate-400">
        请先在「总览驾驶舱」打开或新建短剧项目，即可自动生成全流程节点画布。
      </div>
    );
  }

  return (
    <div
      className="relative w-full h-full overflow-hidden select-none"
      style={{
        backgroundColor: "#0e1016",
        backgroundImage: "radial-gradient(rgba(148,163,184,0.18) 1px, transparent 1px)",
        backgroundSize: `${22 * zoom}px ${22 * zoom}px`,
        backgroundPosition: `${pan.x}px ${pan.y}px`,
        cursor: dragging ? "grabbing" : "grab",
      }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onWheel={handleWheel}
    >
      {/* 顶部居中浮动工具条 */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-2xl bg-[#161b26]/85 backdrop-blur-md border border-white/15 shadow-2xl">
        <span className="text-xs text-slate-300 font-medium px-2">
          {snapshot.state.project.name} · 全流程节点画布
        </span>
        <div className="h-4 w-px bg-white/15" />
        <button
          onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
          className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
          title="缩小画布"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className="text-[11px] font-mono text-slate-300 w-11 text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}
          className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
          title="放大画布"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => {
            setPan({ x: 48, y: 44 });
            setZoom(0.88);
          }}
          className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300"
          title="重置画布视角"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* 可缩放平移画布层 */}
      <div
        className="absolute inset-0 origin-top-left"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {/* 发光贝塞尔连线 */}
        <svg className="absolute inset-0 w-[2400px] h-[1600px] pointer-events-none overflow-visible">
          <defs>
            <filter id="glowLine">
              <feGaussianBlur stdDeviation="2.2" result="coloredBlur" />
              <feMerge>
                <feMergeNode in="coloredBlur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          {edges.map((edge, idx) => {
            const a = nodeMap[edge.from];
            const b = nodeMap[edge.to];
            if (!a || !b) return null;
            const x1 = a.x + a.w;
            const y1 = a.y + a.h / 2;
            const x2 = b.x;
            const y2 = b.y + b.h / 2;
            const dx = Math.max(60, Math.abs(x2 - x1) * 0.45);
            const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
            return (
              <g key={idx}>
                <path
                  d={path}
                  fill="none"
                  stroke={edge.color}
                  strokeOpacity={0.65}
                  strokeWidth={2}
                  filter="url(#glowLine)"
                />
                <circle cx={x1} cy={y1} r={4} fill={edge.color} />
                <circle cx={x2} cy={y2} r={4} fill={edge.color} />
              </g>
            );
          })}
        </svg>

        {/* 节点卡片 */}
        {nodes.map((node) => {
          const isSelected = selectedNodeId === node.id;
          return (
            <div
              key={node.id}
              data-canvas-node="true"
              onClick={() => handleSelectNode(node)}
              style={{ left: node.x, top: node.y, width: node.w }}
              className={`absolute rounded-2xl bg-[#151a26]/92 backdrop-blur-md border transition-all cursor-pointer shadow-xl overflow-hidden ${
                isSelected
                  ? "border-cyan-400 ring-2 ring-cyan-400/30 shadow-cyan-500/20"
                  : "border-white/12 hover:border-indigo-400/50"
              }`}
            >
              <div className="px-3 py-2 border-b border-white/10 bg-white/[0.03] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {nodeIcon(node.kind)}
                  <span className="text-xs font-semibold text-white truncate">{node.title}</span>
                </div>
                {node.status === "done" ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
              </div>

              <div className="p-2.5 space-y-2">
                {node.imagePath ? (
                  <div className="w-full h-28 rounded-lg bg-black/70 overflow-hidden border border-white/10">
                    <img
                      src={mediaUrl(node.imagePath)}
                      alt={node.title}
                      className="w-full h-full object-contain"
                    />
                  </div>
                ) : node.videoPath ? (
                  <div className="w-full h-36 rounded-lg bg-black overflow-hidden border border-white/10 flex items-center justify-center">
                    <video src={mediaUrl(node.videoPath)} controls className="h-full w-auto" />
                  </div>
                ) : (
                  <div className="w-full h-24 rounded-lg bg-[#0d1018] border border-dashed border-white/10 flex flex-col items-center justify-center px-3 text-center">
                    <span className="text-[11px] text-slate-300 line-clamp-2">{node.subtitle}</span>
                    {node.meta && (
                      <span className="text-[10px] text-slate-500 mt-1">{node.meta}</span>
                    )}
                  </div>
                )}

                {node.tags && node.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {node.tags.map((t) => (
                      <span
                        key={t}
                        className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-200 border border-indigo-400/20 text-[10px]"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 右侧浮动节点属性检查器（全中文 + 真执行） */}
      {selectedNode && (
        <div
          data-canvas-node="true"
          className="absolute top-4 right-4 bottom-4 w-80 z-30 rounded-2xl bg-[#141824]/95 backdrop-blur-xl border border-white/15 shadow-2xl flex flex-col overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">节点属性检查器</div>
              <div className="text-[11px] text-cyan-300 truncate">{selectedNode.title}</div>
            </div>
            <button
              onClick={() => setSelectedNodeId(null)}
              className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="text-xs text-slate-300 space-y-1">
              <div className="text-[11px] text-slate-400">当前节点说明</div>
              <div className="p-2.5 rounded-xl bg-[#0c0f17] border border-white/10 text-[11px]">
                {selectedNode.subtitle}
              </div>
            </div>

            <button
              onClick={handleQuickAction}
              className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white flex items-center justify-center gap-1.5"
            >
              {selectedNode.kind === "script" ? (
                <>
                  <Upload className="w-3.5 h-3.5" /> 导入剧本文档到此节点
                </>
              ) : selectedNode.kind === "edit" ? (
                <>
                  <Scissors className="w-3.5 h-3.5" /> 一键构建粗剪计划并进入导出
                </>
              ) : (
                <>
                  <ExternalLink className="w-3.5 h-3.5" /> 进入该节点专属工作区操作
                </>
              )}
            </button>

            {selectedNode.promptId && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-300">节点提示词</span>
                  <button
                    onClick={handleSaveNodePrompt}
                    disabled={saving}
                    className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-[11px] text-white flex items-center gap-1"
                  >
                    <Save className="w-3 h-3" /> {saving ? "保存中" : "保存"}
                  </button>
                </div>
                <textarea
                  rows={7}
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  placeholder="可在此直接修改该节点的生图提示词并保存..."
                  className="w-full rounded-xl bg-[#0b0e15] border border-white/10 p-2.5 text-[11px] font-mono text-slate-200 leading-relaxed focus:outline-none focus:border-cyan-400"
                />
              </div>
            )}

            {/* 混合智能引擎快捷执行 */}
            <div className="space-y-2 pt-2 border-t border-white/10">
              <div className="text-[11px] font-medium text-slate-300">智能协作执行</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={handleCopyAgentBrief}
                  className="py-2 px-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 flex items-center justify-center gap-1"
                >
                  {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Radio className="w-3.5 h-3.5 text-indigo-400" />}
                  {copiedCmd ? "已复制指令" : "复制外部协同"}
                </button>
                <button
                  onClick={() => onJumpAi(selectedNode.aiPresetId)}
                  className="py-2 px-2 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-500/30 text-[11px] text-cyan-200 flex items-center justify-center gap-1"
                >
                  <Bot className="w-3.5 h-3.5" /> 内置模型生成
                </button>
              </div>
            </div>

            {/* 节点文件操作 */}
            <div className="flex flex-wrap gap-2 pt-2 border-t border-white/10">
              {selectedNode.filePath && (
                <button
                  onClick={() => openInExplorer(selectedNode.filePath!)}
                  className="flex-1 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-slate-200 flex items-center justify-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" /> 打开文件位置
                </button>
              )}
              {selectedNode.promptId && (
                <button
                  onClick={handleRedoNode}
                  className="flex-1 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-[11px] text-rose-300 flex items-center justify-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> 标记重做
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 左下角画布操作提示 */}
      <div className="absolute bottom-4 left-4 z-20 px-3 py-1.5 rounded-xl bg-[#141824]/85 backdrop-blur border border-white/10 text-[11px] text-slate-400">
        左键拖动画布平移 · 滚轮缩放 · 点击任意节点即可在右侧直接操作
      </div>
    </div>
  );
};

function nodeIcon(kind: CanvasNode["kind"]) {
  switch (kind) {
    case "script":
      return <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    case "scene":
      return <ImageIcon className="w-3.5 h-3.5 text-cyan-400 shrink-0" />;
    case "character":
      return <Users className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
    case "refine":
      return <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />;
    case "segment":
      return <Film className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
    case "edit":
      return <Scissors className="w-3.5 h-3.5 text-teal-400 shrink-0" />;
  }
}
