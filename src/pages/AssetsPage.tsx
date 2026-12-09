import React, { useMemo, useRef, useState } from "react";
import {
  Image as ImageIcon,
  Users,
  Package,
  Table2,
  Grid,
  Save,
  RotateCcw,
  CloudUpload,
  FolderOpen,
  Sparkles,
  CheckCircle2,
  Plus,
  Send,
  Download,
  Upload,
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

interface AssetsPageProps {
  snapshot: ProjectSnapshot | null;
  onRefresh: () => Promise<void>;
  onRunScript: (title: string, script: string, args: string[]) => Promise<CmdResult>;
  onRunDreamina: (title: string, args: string[]) => Promise<CmdResult>;
}

type AssetSubTab = "characters" | "scenes" | "props" | "sheets" | "review";
type GenKind = "scene" | "character" | "prop" | "refined";

interface SubmittedTask {
  assetId: string;
  kind: GenKind;
  submitId: string;
  projectId: string;
  statusText: string;
}

export const AssetsPage: React.FC<AssetsPageProps> = ({
  snapshot,
  onRefresh,
  onRunScript,
  onRunDreamina,
}) => {
  const [subTab, setSubTab] = useState<AssetSubTab>("characters");
  const [selectedPromptId, setSelectedPromptId] = useState<string | null>(null);
  const [promptDraft, setPromptDraft] = useState<string>("");
  const [savingPrompt, setSavingPrompt] = useState(false);

  const [newAssetId, setNewAssetId] = useState("");
  const [showNewPrompt, setShowNewPrompt] = useState(false);

  const [genKind, setGenKind] = useState<GenKind>("character");
  const [submittingGen, setSubmittingGen] = useState(false);
  const [tasks, setTasks] = useState<SubmittedTask[]>([]);
  const [promptFlash, setPromptFlash] = useState(false);
  const promptChipRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const flashTimerRef = useRef<number | null>(null);

  const refinedMap = useMemo(() => {
    const map: Record<string, { board?: FileItem; sheet?: FileItem }> = {};
    if (!snapshot) return map;

    const charStems = snapshot.files.characters.map((c) => c.stem);
    // 剥离所有已知质感板 / 三视图精修后缀（兼容 _TEX_BOARD_3K4X3_v01 / _REFINED_INSET16X9_v01 / .board / .sheet / 中文后缀等）
    const stripSuffix = (stem: string) =>
      stem.replace(
        /(_TEX_BOARD(?:_[A-Za-z0-9]+)*|_REFINED(?:_[A-Za-z0-9]+)*|_BOARD(?:_[A-Za-z0-9]+)*|_SHEET(?:_[A-Za-z0-9]+)*|\.board|\.sheet|_质感板.*|_三视图.*)$/i,
        ""
      );

    // 按 mtime 升序遍历，若存在 v01/v02 多版本则保留最新版本
    const sortedRefined = [...snapshot.files.refined].sort((a, b) => (a.mtime || 0) - (b.mtime || 0));
    for (const f of sortedRefined) {
      const lower = f.name.toLowerCase();
      let baseId = stripSuffix(f.stem);
      // 兜底：若剥离后仍未命中角色列表，按最长前缀匹配对应角色定装名
      if (!charStems.includes(baseId)) {
        const matched = charStems
          .filter((cs) => f.stem === cs || f.stem.startsWith(`${cs}_`) || f.stem.startsWith(`${cs}.`))
          .sort((a, b) => b.length - a.length)[0];
        if (matched) baseId = matched;
      }
      if (!map[baseId]) map[baseId] = {};
      if (lower.includes("board") || lower.includes("tex_board") || lower.includes("质感")) {
        map[baseId].board = f;
      } else {
        map[baseId].sheet = f;
      }
    }
    return map;
  }, [snapshot]);

  if (!snapshot || !snapshot.state) {
    return <div className="p-8 text-sm text-slate-400">请先在「总览驾驶舱」打开一个短剧项目。</div>;
  }

  const promptEntries = Object.entries(snapshot.files.asset_prompts);

  const openPromptEditor = (id: string, kindHint?: GenKind) => {
    setSelectedPromptId(id);
    setPromptDraft(snapshot.files.asset_prompts[id]?.content || "");
    if (kindHint) {
      setGenKind(kindHint);
    } else if (snapshot.files.scenes.some((s) => s.stem === id)) {
      setGenKind("scene");
    } else if (snapshot.files.props.some((p) => p.stem === id)) {
      setGenKind("prop");
    } else if (snapshot.files.characters.some((c) => c.stem === id)) {
      setGenKind("character");
    }

    // 右侧提示词库自动滚动定位 + 脉冲发光反馈
    setPromptFlash(true);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setPromptFlash(false), 650);
    window.requestAnimationFrame(() => {
      promptChipRefs.current[id]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  };

  const handleCreateNewPrompt = async () => {
    const id = newAssetId.trim();
    if (!id) return;
    const path = joinPath(snapshot.project_dir, "01_assets", "prompts", `${id}.txt`);
    await writeTextFile(path, "");
    setNewAssetId("");
    setShowNewPrompt(false);
    await onRefresh();
    setSelectedPromptId(id);
    setPromptDraft("");
  };

  const handleSavePrompt = async () => {
    if (!selectedPromptId) return;
    setSavingPrompt(true);
    try {
      const path =
        snapshot.files.asset_prompts[selectedPromptId]?.path ||
        joinPath(snapshot.project_dir, "01_assets", "prompts", `${selectedPromptId}.txt`);
      await writeTextFile(path, promptDraft);
      await onRefresh();
    } finally {
      setSavingPrompt(false);
    }
  };

  const handleImportImage = async (target: "scenes" | "characters" | "props" | "refined") => {
    const files = await pickFiles("选择要导入的资产成图", [
      { name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp"] },
    ]);
    if (files.length === 0) return;
    const dest =
      target === "refined"
        ? joinPath(snapshot.project_dir, "01_assets", "refined")
        : joinPath(snapshot.project_dir, "01_assets", "images", target);
    await copyFilesToDir(files, dest);
    await onRefresh();
  };

  const handleMarkRedo = async (assetId: string) => {
    await onRunScript(`标记资产 ${assetId} 重做`, "state", [
      "job",
      "stale",
      snapshot.project_dir,
      "--id",
      assetId,
      "--include-self",
      "--note",
      "用户从工作台标记重做",
    ]);
    await onRefresh();
  };

  const handleBuildContactSheets = async () => {
    const groups: Array<[string, FileItem[]]> = [
      ["scenes", snapshot.files.scenes],
      ["characters", [...snapshot.files.characters, ...snapshot.files.refined]],
      ["props", snapshot.files.props],
    ];
    for (const [label, list] of groups) {
      if (list.length === 0) continue;
      await onRunScript(`生成 ${label} 审图拼图`, "media", [
        "sheet",
        ...list.map((f) => f.path),
        "--out",
        joinPath(snapshot.project_dir, "01_assets", "review", `${label}_review.png`),
      ]);
    }
    await onRefresh();
    setSubTab("review");
  };

  // 真闭环：在即梦创建画布，并自动写回 pipeline_state.json
  const handleCreateCanvas = async () => {
    const name = snapshot.state?.project.name || "短剧项目画布";
    const res = await onRunDreamina("在即梦创建并绑定项目画布", [
      "canvas",
      "create",
      name,
      "--use",
      "--non-interactive",
      "--format",
      "json",
    ]);
    if (res.ok) {
      try {
        const parsed = JSON.parse(res.stdout);
        const pid = parsed?.data?.project?.projectId || "";
        const webUrl = parsed?.data?.project?.webUrl || "";
        if (pid) {
          const kv = [`canvas.project_id=${pid}`, `canvas.name=${name}`];
          if (webUrl) kv.push(`canvas.web_url=${webUrl}`);
          await onRunScript("写入即梦画布编号到项目状态", "state", ["set", snapshot.project_dir, ...kv]);
          await onRefresh();
        }
      } catch {
        // 原始输出已在底部终端可见
      }
    }
  };

  // 真闭环：把当前提示词直接发给即梦画布生成图片
  const handleSubmitDreaminaImage = async () => {
    if (!selectedPromptId || !promptDraft.trim()) return;
    setSubmittingGen(true);
    try {
      await handleSavePrompt();
      let projectId = snapshot.state?.canvas?.project_id || "";
      if (!projectId) {
        const name = snapshot.state?.project.name || "短剧项目画布";
        const cRes = await onRunDreamina("自动创建即梦画布", [
          "canvas",
          "create",
          name,
          "--use",
          "--non-interactive",
          "--format",
          "json",
        ]);
        if (cRes.ok) {
          try {
            const parsed = JSON.parse(cRes.stdout);
            projectId = parsed?.data?.project?.projectId || "";
            const webUrl = parsed?.data?.project?.webUrl || "";
            if (projectId) {
              const kv = [`canvas.project_id=${projectId}`, `canvas.name=${name}`];
              if (webUrl) kv.push(`canvas.web_url=${webUrl}`);
              await onRunScript("保存即梦画布编号", "state", ["set", snapshot.project_dir, ...kv]);
            }
          } catch {}
        }
      }
      if (!projectId) return;

      const ratioMap: Record<GenKind, string> = {
        scene: "21:9",
        character: "2:3",
        prop: "1:1",
        refined: "16:9",
      };

      const res = await onRunDreamina(`即梦生图：${selectedPromptId}`, [
        "node",
        "create",
        "image",
        "--project-id",
        projectId,
        "--mode",
        "t2i",
        "--model",
        "seedream_5.5",
        "--ratio",
        ratioMap[genKind],
        "--resolution",
        "2K",
        "--count",
        "1",
        "--prompt",
        promptDraft.trim(),
        "--title",
        selectedPromptId,
        "--run",
        "--non-interactive",
        "--format",
        "json",
      ]);

      if (res.ok) {
        try {
          const parsed = JSON.parse(res.stdout);
          const submitId =
            parsed?.data?.submission?.submitId ||
            parsed?.data?.submitId ||
            "";
          if (submitId) {
            setTasks((prev) => [
              {
                assetId: selectedPromptId,
                kind: genKind,
                submitId,
                projectId,
                statusText: "已提交，点击右侧按钮等待并下载",
              },
              ...prev,
            ]);
          }
        } catch {}
      }
    } finally {
      setSubmittingGen(false);
    }
  };

  // 真闭环：等待任务完成并下载到对应资产目录
  const handleWaitAndDownload = async (task: SubmittedTask) => {
    setTasks((prev) =>
      prev.map((t) => (t.submitId === task.submitId ? { ...t, statusText: "正在等待即梦出图..." } : t))
    );
    const waitRes = await onRunDreamina(`查询即梦任务：${task.assetId}`, [
      "operation",
      "wait",
      task.submitId,
      "--project-id",
      task.projectId,
      "--format",
      "json",
    ]);
    if (!waitRes.ok) {
      setTasks((prev) =>
        prev.map((t) => (t.submitId === task.submitId ? { ...t, statusText: "查询失败，请看底部终端" } : t))
      );
      return;
    }

    try {
      const parsed = JSON.parse(waitRes.stdout);
      const resourceId =
        parsed?.data?.resources?.[0]?.resourceId ||
        parsed?.data?.resource?.resourceId ||
        parsed?.data?.resourceId ||
        "";
      if (!resourceId) {
        setTasks((prev) =>
          prev.map((t) => (t.submitId === task.submitId ? { ...t, statusText: "已返回但未解析到资源号，请看终端" } : t))
        );
        return;
      }

      const dirMap: Record<GenKind, string> = {
        scene: joinPath(snapshot.project_dir, "01_assets", "images", "scenes"),
        character: joinPath(snapshot.project_dir, "01_assets", "images", "characters"),
        prop: joinPath(snapshot.project_dir, "01_assets", "images", "props"),
        refined: joinPath(snapshot.project_dir, "01_assets", "refined"),
      };
      const outPath = joinPath(dirMap[task.kind], `${task.assetId}.png`);

      const dlRes = await onRunDreamina(`下载成图：${task.assetId}`, [
        "resource",
        "download",
        resourceId,
        "--project-id",
        task.projectId,
        "--output",
        outPath,
        "--format",
        "json",
      ]);

      setTasks((prev) =>
        prev.map((t) =>
          t.submitId === task.submitId
            ? { ...t, statusText: dlRes.ok ? "下载入库完成 ✓" : "下载失败，请查看终端" }
            : t
        )
      );
      if (dlRes.ok) await onRefresh();
    } catch {
      setTasks((prev) =>
        prev.map((t) => (t.submitId === task.submitId ? { ...t, statusText: "结果解析异常，请查看终端" } : t))
      );
    }
  };

  return (
    <div className="p-6 space-y-5 max-w-[1440px] mx-auto">
      {/* 头部操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">资产工坊（阶段 1 – 阶段 5）</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            管理 21:9 场景空景、2:3 角色定妆与 16:9 精修三视图、1:1 核心道具；支持直接编辑提示词并一键发往即梦出图与下载入库。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCreateCanvas}
            className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white flex items-center gap-1.5"
          >
            <CloudUpload className="w-3.5 h-3.5" /> 创建/绑定即梦画布
          </button>
          <button
            onClick={handleBuildContactSheets}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <Grid className="w-3.5 h-3.5 text-amber-400" /> 一键生成审图拼图
          </button>
          <button
            onClick={() => openInExplorer(joinPath(snapshot.project_dir, "01_assets"))}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 打开资产目录
          </button>
        </div>
      </div>

      {/* 子标签页与导入按钮 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: "characters", label: `角色与精修对照 (${snapshot.files.characters.length})`, icon: <Users className="w-3.5 h-3.5" /> },
            { id: "scenes", label: `场景空景 (${snapshot.files.scenes.length})`, icon: <ImageIcon className="w-3.5 h-3.5" /> },
            { id: "props", label: `核心道具 (${snapshot.files.props.length})`, icon: <Package className="w-3.5 h-3.5" /> },
            { id: "sheets", label: `本地资产表 (${snapshot.files.sheets.length})`, icon: <Table2 className="w-3.5 h-3.5" /> },
            { id: "review", label: `审图拼图 (${snapshot.files.review.length})`, icon: <Grid className="w-3.5 h-3.5" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setSubTab(tab.id as AssetSubTab)}
              className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition ${
                subTab === tab.id
                  ? "bg-indigo-500/20 text-indigo-200 border border-indigo-400/30"
                  : "text-slate-400 hover:text-white hover:bg-white/5"
              }`}
            >
              {tab.icon} {tab.label}
            </button>
          ))}
        </div>

        {(subTab === "characters" || subTab === "scenes" || subTab === "props") && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => handleImportImage(subTab)}
              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 flex items-center gap-1"
            >
              <Upload className="w-3 h-3 text-indigo-400" /> 导入本地成图
            </button>
            {subTab === "characters" && (
              <button
                onClick={() => handleImportImage("refined")}
                className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-emerald-300 flex items-center gap-1"
              >
                <Upload className="w-3 h-3" /> 导入精修三视图
              </button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* 左侧主展示区 */}
        <div className="xl:col-span-2 space-y-4">
          {subTab === "characters" && (
            <div className="space-y-4">
              {snapshot.files.characters.length === 0 ? (
                <EmptyHint text="暂无角色定妆成图。你可以在右侧编辑提示词直接发往即梦生图，或点击上方「导入本地成图」。" />
              ) : (
                snapshot.files.characters
                  .filter((c) => !c.stem.toLowerCase().endsWith(".prev"))
                  .map((charImg) => {
                  const ref = refinedMap[charImg.stem];
                  const isSelected = selectedPromptId === charImg.stem;
                  return (
                    <div
                      key={charImg.path}
                      onClick={() => openPromptEditor(charImg.stem, "character")}
                      className={`rounded-xl bg-[#141822] border p-4 space-y-3 cursor-pointer transition-all duration-200 active:scale-[0.995] ${
                        isSelected
                          ? "border-cyan-400/80 ring-2 ring-cyan-400/35 shadow-[0_0_24px_rgba(34,211,238,0.18)]"
                          : "border-white/10 hover:border-indigo-400/45"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={`text-sm font-semibold truncate ${isSelected ? "text-cyan-200" : "text-white"}`}>
                            {charImg.stem}
                          </div>
                          {isSelected && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 shrink-0">
                              ✓ 已选中 · 右侧编辑
                            </span>
                          )}
                          <div className="text-[11px] text-slate-400 font-mono truncate">{charImg.name}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              openPromptEditor(charImg.stem, "character");
                            }}
                            className="px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-[11px] text-indigo-300"
                          >
                            查看/编辑提示词
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMarkRedo(charImg.stem);
                            }}
                            className="px-2.5 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 text-[11px] text-rose-300 flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" /> 标记重做
                          </button>
                        </div>
                      </div>

                      {/* 原图 vs 质感板 vs 三视图 并排对比 */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="rounded-lg bg-black/40 border border-white/10 overflow-hidden">
                          <div className="px-2.5 py-1 text-[10px] text-slate-400 bg-white/[0.03]">原始定妆照 (2:3)</div>
                          <img src={mediaUrl(charImg.path, charImg.mtime)} alt={charImg.name} className="w-full h-56 object-contain bg-black/60" />
                        </div>
                        <div className="rounded-lg bg-black/40 border border-white/10 overflow-hidden">
                          <div className="px-2.5 py-1 text-[10px] text-slate-400 bg-white/[0.03]">微距质感板 (4:3)</div>
                          {ref?.board ? (
                            <img src={mediaUrl(ref.board.path, ref.board.mtime)} alt={ref.board.name} className="w-full h-56 object-contain bg-black/60" />
                          ) : (
                            <div className="h-56 flex items-center justify-center text-[11px] text-slate-500">待阶段 4 生成质感板</div>
                          )}
                        </div>
                        <div className="rounded-lg bg-black/40 border border-white/10 overflow-hidden">
                          <div className="px-2.5 py-1 text-[10px] text-emerald-300 bg-emerald-500/10 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> 精修三视图 (16:9 · 视频参考)
                          </div>
                          {ref?.sheet ? (
                            <img src={mediaUrl(ref.sheet.path, ref.sheet.mtime)} alt={ref.sheet.name} className="w-full h-56 object-contain bg-black/60" />
                          ) : (
                            <div className="h-56 flex items-center justify-center text-[11px] text-slate-500">待阶段 4 生成三视图</div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {subTab === "scenes" && (
            <MediaGrid
              items={snapshot.files.scenes.filter((f) => !f.stem.toLowerCase().endsWith(".prev"))}
              selectedId={selectedPromptId}
              emptyText="暂无场景空景图（默认 21:9 电影宽幅）。可在右侧编写提示词后直接发往即梦出图，或导入本地成图。"
              aspectClass="aspect-[21/9]"
              onEditPrompt={(id) => openPromptEditor(id, "scene")}
              onRedo={handleMarkRedo}
            />
          )}

          {subTab === "props" && (
            <MediaGrid
              items={snapshot.files.props.filter((f) => !f.stem.toLowerCase().endsWith(".prev"))}
              selectedId={selectedPromptId}
              emptyText="暂无核心道具成图（默认 1:1）。"
              aspectClass="aspect-square"
              onEditPrompt={(id) => openPromptEditor(id, "prop")}
              onRedo={handleMarkRedo}
            />
          )}

          {subTab === "sheets" && (
            <div className="space-y-4">
              {snapshot.files.sheets.length === 0 ? (
                <EmptyHint text="暂无本地 CSV 资产表（如项目走飞书表格路线，链接记录在项目状态中）。" />
              ) : (
                snapshot.files.sheets.map((sheet) => (
                  <div key={sheet.path} className="rounded-xl bg-[#141822] border border-white/10 overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between">
                      <span className="text-xs font-semibold text-white">{sheet.name}</span>
                      <span className="text-[11px] text-slate-400">共 {sheet.rows.length} 条记录</span>
                    </div>
                    <div className="overflow-x-auto max-h-96">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-white/[0.04] text-slate-300 sticky top-0">
                          <tr>
                            {sheet.columns.map((col) => (
                              <th key={col} className="px-3 py-2 border-b border-white/10 whitespace-nowrap font-medium">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5 text-slate-300">
                          {sheet.rows.map((row, idx) => (
                            <tr key={idx} className="hover:bg-white/[0.02]">
                              {sheet.columns.map((col) => (
                                <td key={col} className="px-3 py-2 max-w-xs truncate" title={row[col] || ""}>
                                  {row[col] || ""}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {subTab === "review" && (
            <div className="space-y-4">
              {snapshot.files.review.length === 0 ? (
                <EmptyHint text="暂无审图拼图，点击右上角「一键生成审图拼图」即可自动拼接场景、角色与道具总览图。" />
              ) : (
                snapshot.files.review.map((img) => (
                  <div key={img.path} className="rounded-xl bg-[#141822] border border-white/10 overflow-hidden">
                    <div className="px-4 py-2 border-b border-white/10 text-xs text-slate-300">{img.name}</div>
                    <img src={mediaUrl(img.path, img.mtime)} alt={img.name} className="w-full max-h-[540px] object-contain bg-black" />
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* 右侧：提示词库 + 一键即梦生图控制台 */}
        <div
          className={`rounded-2xl bg-[#141822] border p-4 flex flex-col gap-3 h-[calc(100vh-230px)] sticky top-6 transition-all duration-300 ${
            promptFlash
              ? "border-cyan-400/80 ring-2 ring-cyan-400/35 shadow-[0_0_24px_rgba(34,211,238,0.2)]"
              : "border-white/10"
          }`}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-indigo-400" /> 资产提示词库 ({promptEntries.length})
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowNewPrompt((v) => !v)}
                className="px-2 py-1 rounded-md bg-white/10 hover:bg-white/15 text-[11px] text-white flex items-center gap-1"
              >
                <Plus className="w-3 h-3" /> 新建
              </button>
              {selectedPromptId && (
                <button
                  onClick={handleSavePrompt}
                  disabled={savingPrompt}
                  className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-[11px] text-white flex items-center gap-1"
                >
                  <Save className="w-3 h-3" /> {savingPrompt ? "保存中" : "保存"}
                </button>
              )}
            </div>
          </div>

          {showNewPrompt && (
            <div className="flex gap-1.5">
              <input
                value={newAssetId}
                onChange={(e) => setNewAssetId(e.target.value)}
                placeholder="输入资产编号，如 林晓_定装01"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0b0e15] border border-white/15 text-xs text-white"
              />
              <button
                onClick={handleCreateNewPrompt}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs text-white"
              >
                创建
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pb-2 border-b border-white/10">
            {promptEntries.length === 0 ? (
              <span className="text-xs text-slate-500">暂无提示词文件，点上方「新建」创建</span>
            ) : (
              promptEntries.map(([id]) => (
                <button
                  key={id}
                  ref={(el) => {
                    promptChipRefs.current[id] = el;
                  }}
                  onClick={() => openPromptEditor(id)}
                  className={`px-2 py-1 rounded text-[11px] border transition-all ${
                    selectedPromptId === id
                      ? "bg-cyan-500/25 text-cyan-100 border-cyan-400/60 shadow-sm shadow-cyan-500/25 font-medium"
                      : "bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/10"
                  }`}
                >
                  {id}
                </button>
              ))
            )}
          </div>

          <div className="flex-1 flex flex-col min-h-0">
            <div className="text-[11px] text-slate-400 mb-1">
              {selectedPromptId ? `当前编辑：${selectedPromptId}.txt` : "点选或新建资产编号后可在此编写生图提示词"}
            </div>
            <textarea
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              disabled={!selectedPromptId}
              placeholder="在此输入生图提示词，支持直接点击下方按钮发送给即梦出图..."
              className="flex-1 w-full rounded-xl bg-[#0b0e15] border border-white/10 p-3 text-xs font-mono text-slate-200 leading-relaxed resize-none focus:outline-none focus:border-indigo-400 disabled:opacity-50"
            />
          </div>

          {/* 即梦直连生图操作条 */}
          <div className="pt-2 border-t border-white/10 space-y-2">
            <div className="flex items-center gap-2">
              <select
                value={genKind}
                onChange={(e) => setGenKind(e.target.value as GenKind)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0b0e15] border border-white/15 text-xs text-slate-200"
              >
                <option value="character">角色定妆 (2:3 · 2K)</option>
                <option value="scene">场景空景 (21:9 · 2K)</option>
                <option value="prop">核心道具 (1:1 · 2K)</option>
                <option value="refined">精修三视图 (16:9 · 2K)</option>
              </select>
              <button
                onClick={handleSubmitDreaminaImage}
                disabled={!selectedPromptId || !promptDraft.trim() || submittingGen}
                className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 disabled:opacity-40 text-xs font-medium text-white flex items-center gap-1 shrink-0"
              >
                <Send className="w-3.5 h-3.5" /> {submittingGen ? "提交中..." : "发往即梦生图"}
              </button>
            </div>

            {tasks.length > 0 && (
              <div className="space-y-1.5 max-h-28 overflow-y-auto">
                {tasks.map((task) => (
                  <div
                    key={task.submitId}
                    className="px-2.5 py-1.5 rounded-lg bg-[#0b0e15] border border-white/10 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="text-slate-200 truncate font-medium">{task.assetId}</div>
                      <div className="text-[10px] text-slate-400 truncate">{task.statusText}</div>
                    </div>
                    <button
                      onClick={() => handleWaitAndDownload(task)}
                      className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/30 text-emerald-200 flex items-center gap-1 shrink-0"
                    >
                      <Download className="w-3 h-3" /> 查询并下载
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const EmptyHint: React.FC<{ text: string }> = ({ text }) => (
  <div className="rounded-xl bg-[#141822] border border-dashed border-white/15 p-10 text-center text-xs text-slate-400">
    {text}
  </div>
);

const MediaGrid: React.FC<{
  items: FileItem[];
  selectedId?: string | null;
  emptyText: string;
  aspectClass: string;
  onEditPrompt: (id: string) => void;
  onRedo: (id: string) => void;
}> = ({ items, selectedId, emptyText, aspectClass, onEditPrompt, onRedo }) => {
  if (items.length === 0) return <EmptyHint text={emptyText} />;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {items.map((item) => {
        const isSelected = selectedId === item.stem;
        return (
          <div
            key={item.path}
            onClick={() => onEditPrompt(item.stem)}
            className={`group rounded-xl bg-[#141822] border overflow-hidden cursor-pointer transition-all duration-200 active:scale-[0.985] ${
              isSelected
                ? "border-cyan-400/85 ring-2 ring-cyan-400/40 shadow-[0_0_24px_rgba(34,211,238,0.22)]"
                : "border-white/10 hover:border-indigo-400/50 hover:shadow-lg hover:shadow-black/30"
            }`}
          >
            <div className={`relative w-full ${aspectClass} bg-black/70 overflow-hidden`}>
              <img
                src={mediaUrl(item.path, item.mtime)}
                alt={item.name}
                className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-[1.03]"
              />
              {isSelected ? (
                <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/90 text-slate-950 shadow-md">
                  ✓ 已选中 · 右侧编辑
                </span>
              ) : (
                <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] bg-black/65 text-slate-200 border border-white/15 opacity-0 group-hover:opacity-100 transition-opacity">
                  点击编辑提示词
                </span>
              )}
            </div>
            <div className="p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className={`text-xs font-semibold truncate transition-colors ${isSelected ? "text-cyan-200" : "text-white"}`}>
                  {item.stem}
                </div>
                <div className="text-[10px] text-slate-500 font-mono truncate">{item.name}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onEditPrompt(item.stem);
                  }}
                  className={`px-2 py-1 rounded text-[11px] transition ${
                    isSelected
                      ? "bg-cyan-500/25 text-cyan-200 border border-cyan-400/40"
                      : "bg-white/5 hover:bg-white/10 text-indigo-300"
                  }`}
                >
                  提示词
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRedo(item.stem);
                  }}
                  className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-[11px] text-rose-300"
                >
                  重做
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
