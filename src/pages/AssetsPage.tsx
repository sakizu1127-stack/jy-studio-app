import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Image as ImageIcon,
  Users,
  Package,
  Table2,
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
  ChevronDown,
  Layers,
  Link2,
} from "lucide-react";
import type { AssetVersionItem, CmdResult, FileItem, ManifestJob, ProjectSnapshot } from "../types/pipeline";
import {
  archiveExtraAssetVersion,
  copyFilesToDir,
  joinPath,
  listAssetVersions,
  mediaUrl,
  openInExplorer,
  pickFiles,
  readTextFile,
  switchAssetVersion,
  writeTextFile,
} from "../services/tauri";

interface AssetsPageProps {
  snapshot: ProjectSnapshot | null;
  onRefresh: () => Promise<void>;
  onRunScript: (title: string, script: string, args: string[]) => Promise<CmdResult>;
  onRunDreamina: (title: string, args: string[]) => Promise<CmdResult>;
}

type AssetSubTab = "characters" | "scenes" | "props" | "sheets";
type GenKind = "scene" | "character" | "prop" | "board" | "refined";

interface SubmittedTask {
  assetId: string;
  label: string;
  kind: GenKind;
  submitId: string;
  projectId: string;
  outputPath: string;
  statusText: string;
  modeTag: string;
}

function isCleanTopAsset(f: FileItem): boolean {
  const rel = (f.rel || "").replace(/\\/g, "/");
  if (!rel || rel.includes("/")) return false;
  const lower = f.name.toLowerCase();
  if (f.name.startsWith(".") || lower.includes(".prev.") || lower.includes(".__cand_")) return false;
  return !f.stem.toLowerCase().endsWith(".prev");
}

function formatShortTime(mtimeSec?: number): string {
  if (!mtimeSec || mtimeSec <= 0) return "";
  const d = new Date(mtimeSec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const AssetsPage: React.FC<AssetsPageProps> = ({
  snapshot,
  onRefresh,
  onRunScript,
  onRunDreamina,
}) => {
  const [subTab, setSubTab] = useState<AssetSubTab>("characters");
  const [selectedPromptId, setSelectedPromptId] = useState<string | null>(null);
  const [selectedPromptPath, setSelectedPromptPath] = useState<string | null>(null);
  const [selectedOutputPath, setSelectedOutputPath] = useState<string | null>(null);
  const [selectedSlotLabel, setSelectedSlotLabel] = useState<string>("");
  const [promptDraft, setPromptDraft] = useState<string>("");
  const [savingPrompt, setSavingPrompt] = useState(false);

  const [newAssetId, setNewAssetId] = useState("");
  const [showNewPrompt, setShowNewPrompt] = useState(false);

  const [genKind, setGenKind] = useState<GenKind>("character");
  const [genReplaceInPlace, setGenReplaceInPlace] = useState<boolean>(true);
  const [genMode, setGenMode] = useState<"t2i" | "i2i">("t2i");
  const [genCount, setGenCount] = useState<1 | 2 | 4>(1);
  const [submittingGen, setSubmittingGen] = useState(false);
  const [tasks, setTasks] = useState<SubmittedTask[]>([]);
  const [promptFlash, setPromptFlash] = useState(false);
  const [versionBump, setVersionBump] = useState<number>(0);

  const promptChipRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const flashTimerRef = useRef<number | null>(null);

  const jobsById = useMemo(() => {
    const map: Record<string, ManifestJob & { refs_saved?: string[]; refs_expected?: string[] }> = {};
    const raw = (snapshot?.manifest as any)?.jobs;
    const list: any[] = Array.isArray(raw) ? raw : raw ? Object.values(raw) : [];
    for (const j of list) {
      if (j && j.id) map[String(j.id)] = j;
    }
    return map;
  }, [snapshot]);

  const refinedMap = useMemo(() => {
    const map: Record<string, { board?: FileItem; sheet?: FileItem }> = {};
    if (!snapshot) return map;

    const charStems = snapshot.files.characters.map((c) => c.stem);
    const stripSuffix = (stem: string) =>
      stem.replace(
        /(_TEX_BOARD(?:_[A-Za-z0-9]+)*|_REFINED(?:_[A-Za-z0-9]+)*|_BOARD(?:_[A-Za-z0-9]+)*|_SHEET(?:_[A-Za-z0-9]+)*|\.board|\.sheet|_质感板.*|_三视图.*)$/i,
        ""
      );

    const sortedRefined = [...snapshot.files.refined]
      .filter(isCleanTopAsset)
      .sort((a, b) => (a.mtime || 0) - (b.mtime || 0));
    for (const f of sortedRefined) {
      const lower = f.name.toLowerCase();
      let baseId = stripSuffix(f.stem);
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

  const triggerPromptFlash = (chipId?: string) => {
    setPromptFlash(true);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setPromptFlash(false), 650);
    if (chipId) {
      window.requestAnimationFrame(() => {
        promptChipRefs.current[chipId]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }
  };

  const openPromptEditor = async (
    id: string,
    kindHint?: GenKind,
    opts?: {
      promptPath?: string;
      outputPath?: string;
      slotLabel?: string;
      chipId?: string;
    }
  ) => {
    setSelectedPromptId(id);
    const resolvedKind: GenKind =
      kindHint ||
      (id.endsWith(".board")
        ? "board"
        : id.endsWith(".sheet")
        ? "refined"
        : snapshot.files.scenes.some((s) => s.stem === id)
        ? "scene"
        : snapshot.files.props.some((p) => p.stem === id)
        ? "prop"
        : "character");
    setGenKind(resolvedKind);

    const job = jobsById[id];
    const defaultPromptPath =
      opts?.promptPath ||
      (job?.prompt_file ? joinPath(snapshot.project_dir, job.prompt_file) : undefined) ||
      snapshot.files.asset_prompts[id]?.path ||
      (resolvedKind === "board" || resolvedKind === "refined"
        ? joinPath(snapshot.project_dir, "01_assets", "refined", `${id}.txt`)
        : joinPath(snapshot.project_dir, "01_assets", "prompts", `${id}.txt`));
    setSelectedPromptPath(defaultPromptPath);

    const defaultOutDir =
      resolvedKind === "scene"
        ? joinPath(snapshot.project_dir, "01_assets", "images", "scenes")
        : resolvedKind === "prop"
        ? joinPath(snapshot.project_dir, "01_assets", "images", "props")
        : resolvedKind === "character"
        ? joinPath(snapshot.project_dir, "01_assets", "images", "characters")
        : joinPath(snapshot.project_dir, "01_assets", "refined");
    const defaultOutPath =
      opts?.outputPath ||
      (job?.file ? joinPath(snapshot.project_dir, job.file) : joinPath(defaultOutDir, `${id}.png`));
    setSelectedOutputPath(defaultOutPath);
    setSelectedSlotLabel(opts?.slotLabel || "");

    // 质感板/三视图默认图生图（保持上游定妆照与质感板连线），其他默认按是否已有节点由用户选择
    if (resolvedKind === "board" || resolvedKind === "refined") {
      setGenMode("i2i");
    } else {
      setGenMode("t2i");
    }
    setGenReplaceInPlace(Boolean(job?.node_id));

    if (snapshot.files.asset_prompts[id]?.content !== undefined && !opts?.promptPath) {
      setPromptDraft(snapshot.files.asset_prompts[id]?.content || "");
    } else {
      try {
        const text = await readTextFile(defaultPromptPath);
        setPromptDraft(text);
      } catch {
        setPromptDraft(snapshot.files.asset_prompts[id]?.content || "");
      }
    }

    triggerPromptFlash(opts?.chipId || id);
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
    setSelectedPromptPath(path);
    setSelectedOutputPath(null);
    setSelectedSlotLabel("");
    setPromptDraft("");
  };

  const handleSavePrompt = async () => {
    if (!selectedPromptId) return;
    setSavingPrompt(true);
    try {
      const path =
        selectedPromptPath ||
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
        const projectId = parsed?.data?.project?.projectId || "";
        const webUrl = parsed?.data?.project?.webUrl || "";
        if (projectId) {
          const kv = [`canvas.project_id=${projectId}`, `canvas.name=${name}`];
          if (webUrl) kv.push(`canvas.web_url=${webUrl}`);
          await onRunScript("将即梦画布写入项目状态", "state", ["set", snapshot.project_dir, ...kv]);
          await onRefresh();
        }
      } catch {}
    }
  };

  const currentJob = selectedPromptId ? jobsById[selectedPromptId] : undefined;
  const currentNodeId = currentJob?.node_id || "";
  const rawUpstreamRefs = currentJob?.refs_saved || currentJob?.refs_expected || currentJob?.refs || [];
  const currentUpstreamRefs: string[] = Array.isArray(rawUpstreamRefs) ? rawUpstreamRefs.filter(Boolean) : [];

  // 真闭环：支持「原地编辑画布原节点（保连线 + 累加画布版本）」或「新建画布节点」+ 多张抽卡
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
        board: "4:3",
        refined: "16:9",
      };
      const resMap: Record<GenKind, string> = {
        scene: "2K",
        character: "2K",
        prop: "2K",
        board: "3K",
        refined: "2K",
      };

      const useEditInPlace = genReplaceInPlace && Boolean(currentNodeId);
      const effectiveMode: "t2i" | "i2i" =
        genKind === "board" || genKind === "refined" ? "i2i" : genMode;

      const cliArgs: string[] = useEditInPlace
        ? [
            "node",
            "edit",
            "image",
            "--node-id",
            currentNodeId,
            "--project-id",
            projectId,
          ]
        : [
            "node",
            "create",
            "image",
            "--project-id",
            projectId,
            "--title",
            selectedPromptId,
          ];

      cliArgs.push(
        "--mode",
        effectiveMode,
        "--model",
        "seedream_5.5",
        "--ratio",
        ratioMap[genKind],
        "--resolution",
        resMap[genKind],
        "--count",
        String(genCount),
        "--prompt",
        promptDraft.trim()
      );

      // 图生图时保留上游连线引用（质感板/三视图用原 refs_saved；单资产 i2i 引用原节点）
      if (effectiveMode === "i2i") {
        const refsToBind =
          currentUpstreamRefs.length > 0
            ? currentUpstreamRefs
            : currentNodeId
            ? [currentNodeId]
            : [];
        for (const r of refsToBind) {
          cliArgs.push("--ref", r.includes(":") ? r : `node:${r}`);
        }
      }

      cliArgs.push("--run", "--non-interactive", "--format", "json");

      const modeTag = useEditInPlace
        ? `原地替换原节点 (${effectiveMode} · ${genCount}张)`
        : `新建节点 (${effectiveMode} · ${genCount}张)`;

      const res = await onRunDreamina(
        `即梦生图 [${useEditInPlace ? "原地保连线" : "新建"}]：${selectedPromptId}`,
        cliArgs
      );

      if (res.ok) {
        try {
          const parsed = JSON.parse(res.stdout);
          const submitId =
            parsed?.data?.submission?.submitId ||
            parsed?.data?.submitId ||
            "";
          if (submitId) {
            const fallbackDir =
              genKind === "scene"
                ? joinPath(snapshot.project_dir, "01_assets", "images", "scenes")
                : genKind === "prop"
                ? joinPath(snapshot.project_dir, "01_assets", "images", "props")
                : genKind === "character"
                ? joinPath(snapshot.project_dir, "01_assets", "images", "characters")
                : joinPath(snapshot.project_dir, "01_assets", "refined");
            const outPath = selectedOutputPath || joinPath(fallbackDir, `${selectedPromptId}.png`);
            setTasks((prev) => [
              {
                assetId: selectedPromptId,
                label: selectedSlotLabel ? `${selectedPromptId} (${selectedSlotLabel})` : selectedPromptId,
                kind: genKind,
                submitId,
                projectId,
                outputPath: outPath,
                modeTag,
                statusText: "已提交，点击右侧按钮等待并下载入版本库",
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

  // 等待任务完成：第 1 张下载并设为当前正式图（自动归档新版本）；多张抽卡时把其余张全部收入版本选择器！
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
      const resList: string[] = [];
      if (Array.isArray(parsed?.data?.resources)) {
        for (const item of parsed.data.resources) {
          if (item?.resourceId) resList.push(String(item.resourceId));
        }
      }
      if (resList.length === 0) {
        const single =
          parsed?.data?.resource?.resourceId ||
          parsed?.data?.resourceId ||
          "";
        if (single) resList.push(String(single));
      }
      if (resList.length === 0) {
        setTasks((prev) =>
          prev.map((t) => (t.submitId === task.submitId ? { ...t, statusText: "已返回但未解析到资源号，请看终端" } : t))
        );
        return;
      }

      // 第 1 张：直接覆盖正式图并自动归档进 .versions/
      const dlFirst = await onRunDreamina(`下载成图：${task.assetId}`, [
        "resource",
        "download",
        resList[0],
        "--project-id",
        task.projectId,
        "--output",
        task.outputPath,
        "--format",
        "json",
      ]);

      // 第 2..N 张：下载到临时路径并归档进版本选择器供挑选
      let extraOk = 0;
      for (let i = 1; i < resList.length; i++) {
        const tempOut = task.outputPath.replace(/(\.[^.]+)$/, `.__cand_${i}$1`);
        const dlExtra = await onRunDreamina(`下载候选图 #${i + 1}：${task.assetId}`, [
          "resource",
          "download",
          resList[i],
          "--project-id",
          task.projectId,
          "--output",
          tempOut,
          "--format",
          "json",
        ]);
        if (dlExtra.ok) {
          try {
            await archiveExtraAssetVersion(task.outputPath, tempOut);
            extraOk++;
          } catch {}
        }
      }

      setTasks((prev) =>
        prev.map((t) =>
          t.submitId === task.submitId
            ? {
                ...t,
                statusText: dlFirst.ok
                  ? `已入库 ${1 + extraOk} 张 ✓（可在卡片左上角切换版本）`
                  : "下载失败，请查看终端",
              }
            : t
        )
      );
      if (dlFirst.ok) {
        setVersionBump((v) => v + 1);
        await onRefresh();
      }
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
            点击任意场景、道具或人物三格中的单张图即可在右侧修改提示词并原地重绘（保画布连线），卡片左上角支持多版本随时对比切换。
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
            onClick={() => openInExplorer(joinPath(snapshot.project_dir, "01_assets"))}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 打开资产目录
          </button>
        </div>
      </div>

      {/* 子标签页与导入按钮（已移除冗余审图拼图页） */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          {[
            {
              id: "characters",
              label: `角色与精修对照 (${snapshot.files.characters.filter(isCleanTopAsset).length})`,
              icon: <Users className="w-3.5 h-3.5" />,
            },
            {
              id: "scenes",
              label: `场景空景 (${snapshot.files.scenes.filter(isCleanTopAsset).length})`,
              icon: <ImageIcon className="w-3.5 h-3.5" />,
            },
            {
              id: "props",
              label: `核心道具 (${snapshot.files.props.filter(isCleanTopAsset).length})`,
              icon: <Package className="w-3.5 h-3.5" />,
            },
            {
              id: "sheets",
              label: `本地资产表 (${snapshot.files.sheets.length})`,
              icon: <Table2 className="w-3.5 h-3.5" />,
            },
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
                  .filter(isCleanTopAsset)
                  .map((charImg) => {
                    const ref = refinedMap[charImg.stem];
                    const boardJobId = `${charImg.stem}.board`;
                    const sheetJobId = `${charImg.stem}.sheet`;
                    const isBaseSel = selectedPromptId === charImg.stem;
                    const isBoardSel = selectedPromptId === boardJobId;
                    const isSheetSel = selectedPromptId === sheetJobId;
                    const isCardActive = isBaseSel || isBoardSel || isSheetSel;

                    return (
                      <div
                        key={charImg.path}
                        className={`rounded-xl bg-[#141822] border p-4 space-y-3 transition-all duration-200 ${
                          isCardActive
                            ? "border-cyan-400/60 shadow-[0_0_24px_rgba(34,211,238,0.14)]"
                            : "border-white/10 hover:border-indigo-400/35"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className={`text-sm font-semibold truncate ${isCardActive ? "text-cyan-200" : "text-white"}`}>
                              {charImg.stem}
                            </div>
                            {isCardActive && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 shrink-0">
                                ✓ 正在编辑：{isBaseSel ? "原始定妆照" : isBoardSel ? "微距质感板" : "精修三视图"}
                              </span>
                            )}
                            <span className="text-[10px] text-slate-500 hidden sm:inline">
                              点击下方任意单张图可单独修改与切换版本
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={() =>
                                handleMarkRedo(isBoardSel ? boardJobId : isSheetSel ? sheetJobId : charImg.stem)
                              }
                              className="px-2.5 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 text-[11px] text-rose-300 flex items-center gap-1"
                            >
                              <RotateCcw className="w-3 h-3" /> 标记重做
                            </button>
                          </div>
                        </div>

                        {/* 原图 vs 质感板 vs 三视图：3 张图各自独立点选、独立提示词、独立多版本选择！ */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          {/* 槽位 1：原始定妆照 (2:3) */}
                          <div
                            onClick={() =>
                              openPromptEditor(charImg.stem, "character", {
                                outputPath: charImg.path,
                                slotLabel: "原始定妆照 2:3",
                                chipId: charImg.stem,
                              })
                            }
                            className={`rounded-lg bg-black/40 border overflow-visible cursor-pointer transition-all active:scale-[0.985] ${
                              isBaseSel
                                ? "border-cyan-400 ring-2 ring-cyan-400/40 shadow-[0_0_16px_rgba(34,211,238,0.2)]"
                                : "border-white/10 hover:border-indigo-400/50"
                            }`}
                          >
                            <div className="px-2.5 py-1 text-[10px] flex items-center justify-between bg-white/[0.03] rounded-t-lg">
                              <span className={isBaseSel ? "text-cyan-200 font-semibold" : "text-slate-400"}>
                                ① 原始定妆照 (2:3)
                              </span>
                              {isBaseSel && <span className="text-cyan-300 font-semibold">✓ 编辑中</span>}
                            </div>
                            <div className="relative">
                              <img
                                src={mediaUrl(charImg.path, charImg.mtime)}
                                alt={charImg.name}
                                className="w-full h-56 object-contain bg-black/60"
                              />
                              <AssetVersionPicker
                                filePath={charImg.path}
                                refreshKey={`${charImg.mtime}_${versionBump}`}
                                onSwitched={onRefresh}
                              />
                            </div>
                          </div>

                          {/* 槽位 2：微距质感板 (4:3) */}
                          <div
                            onClick={() =>
                              openPromptEditor(boardJobId, "board", {
                                promptPath: joinPath(snapshot.project_dir, "01_assets", "refined", `${charImg.stem}.board.txt`),
                                outputPath:
                                  ref?.board?.path ||
                                  joinPath(snapshot.project_dir, "01_assets", "refined", `${charImg.stem}_TEX_BOARD_3K4X3_v01.png`),
                                slotLabel: "微距质感板 4:3",
                                chipId: charImg.stem,
                              })
                            }
                            className={`rounded-lg bg-black/40 border overflow-visible cursor-pointer transition-all active:scale-[0.985] ${
                              isBoardSel
                                ? "border-cyan-400 ring-2 ring-cyan-400/40 shadow-[0_0_16px_rgba(34,211,238,0.2)]"
                                : "border-white/10 hover:border-indigo-400/50"
                            }`}
                          >
                            <div className="px-2.5 py-1 text-[10px] flex items-center justify-between bg-white/[0.03] rounded-t-lg">
                              <span className={isBoardSel ? "text-cyan-200 font-semibold" : "text-slate-400"}>
                                ② 微距质感板 (4:3)
                              </span>
                              {isBoardSel && <span className="text-cyan-300 font-semibold">✓ 编辑中</span>}
                            </div>
                            <div className="relative">
                              {ref?.board ? (
                                <>
                                  <img
                                    src={mediaUrl(ref.board.path, ref.board.mtime)}
                                    alt={ref.board.name}
                                    className="w-full h-56 object-contain bg-black/60"
                                  />
                                  <AssetVersionPicker
                                    filePath={ref.board.path}
                                    refreshKey={`${ref.board.mtime}_${versionBump}`}
                                    onSwitched={onRefresh}
                                  />
                                </>
                              ) : (
                                <div className="h-56 flex items-center justify-center text-[11px] text-slate-500">
                                  点击可编写提示词并生成质感板
                                </div>
                              )}
                            </div>
                          </div>

                          {/* 槽位 3：精修三视图 (16:9) */}
                          <div
                            onClick={() =>
                              openPromptEditor(sheetJobId, "refined", {
                                promptPath: joinPath(snapshot.project_dir, "01_assets", "refined", `${charImg.stem}.sheet.txt`),
                                outputPath:
                                  ref?.sheet?.path ||
                                  joinPath(snapshot.project_dir, "01_assets", "refined", `${charImg.stem}_REFINED_INSET16X9_v01.png`),
                                slotLabel: "精修三视图 16:9",
                                chipId: charImg.stem,
                              })
                            }
                            className={`rounded-lg bg-black/40 border overflow-visible cursor-pointer transition-all active:scale-[0.985] ${
                              isSheetSel
                                ? "border-cyan-400 ring-2 ring-cyan-400/40 shadow-[0_0_16px_rgba(34,211,238,0.2)]"
                                : "border-white/10 hover:border-emerald-400/50"
                            }`}
                          >
                            <div className="px-2.5 py-1 text-[10px] bg-emerald-500/10 flex items-center justify-between rounded-t-lg">
                              <span className="text-emerald-300 flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" /> ③ 精修三视图 (16:9)
                              </span>
                              {isSheetSel && <span className="text-cyan-300 font-semibold">✓ 编辑中</span>}
                            </div>
                            <div className="relative">
                              {ref?.sheet ? (
                                <>
                                  <img
                                    src={mediaUrl(ref.sheet.path, ref.sheet.mtime)}
                                    alt={ref.sheet.name}
                                    className="w-full h-56 object-contain bg-black/60"
                                  />
                                  <AssetVersionPicker
                                    filePath={ref.sheet.path}
                                    refreshKey={`${ref.sheet.mtime}_${versionBump}`}
                                    onSwitched={onRefresh}
                                  />
                                </>
                              ) : (
                                <div className="h-56 flex items-center justify-center text-[11px] text-slate-500">
                                  点击可编写提示词并生成三视图
                                </div>
                              )}
                            </div>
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
              items={snapshot.files.scenes.filter(isCleanTopAsset)}
              selectedId={selectedPromptId}
              versionBump={versionBump}
              emptyText="暂无场景空景图（默认 21:9 电影宽幅）。可在右侧编写提示词后直接发往即梦出图，或导入本地成图。"
              aspectClass="aspect-[21/9]"
              onEditPrompt={(item) =>
                openPromptEditor(item.stem, "scene", { outputPath: item.path, slotLabel: "场景空景 21:9" })
              }
              onRedo={handleMarkRedo}
              onSwitched={onRefresh}
            />
          )}

          {subTab === "props" && (
            <MediaGrid
              items={snapshot.files.props.filter(isCleanTopAsset)}
              selectedId={selectedPromptId}
              versionBump={versionBump}
              emptyText="暂无核心道具成图（默认 1:1）。"
              aspectClass="aspect-square"
              onEditPrompt={(item) =>
                openPromptEditor(item.stem, "prop", { outputPath: item.path, slotLabel: "核心道具 1:1" })
              }
              onRedo={handleMarkRedo}
              onSwitched={onRefresh}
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
        </div>

        {/* 右侧：提示词库 + 一键即梦原地生图控制台 */}
        <div
          className={`rounded-2xl bg-[#141822] border p-4 flex flex-col gap-3 h-[calc(100vh-220px)] sticky top-6 transition-all duration-300 ${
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

          <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto pb-2 border-b border-white/10">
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
                    selectedPromptId === id || selectedPromptId === `${id}.board` || selectedPromptId === `${id}.sheet`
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
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 mb-1">
              <span className="truncate">
                {selectedPromptId
                  ? `当前编辑：${selectedPromptId}.txt${selectedSlotLabel ? ` · ${selectedSlotLabel}` : ""}`
                  : "点选左侧任意图片或上方编号开始编辑"}
              </span>
              {currentNodeId && (
                <span className="text-[10px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5 rounded shrink-0 flex items-center gap-1">
                  <Link2 className="w-2.5 h-2.5" /> {currentNodeId}
                </span>
              )}
            </div>
            <textarea
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              disabled={!selectedPromptId}
              placeholder="在此输入生图提示词，支持原地替换画布原节点并保连线..."
              className="flex-1 w-full rounded-xl bg-[#0b0e15] border border-white/10 p-3 text-xs font-mono text-slate-200 leading-relaxed resize-none focus:outline-none focus:border-indigo-400 disabled:opacity-50"
            />
          </div>

          {/* 即梦直连生图操作条（支持原地替换原节点保连线 + t2i/i2i + 多张抽卡） */}
          <div className="pt-2 border-t border-white/10 space-y-2">
            {/* 原地替换节点 / 生图模式 / 出图张数 */}
            <div className="rounded-lg bg-[#0b0e15] border border-white/10 p-2 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <label
                  className={`flex items-center gap-1.5 select-none ${
                    currentNodeId ? "cursor-pointer text-emerald-200" : "opacity-50 text-slate-500"
                  }`}
                  title={
                    currentNodeId
                      ? `直接编辑即梦原节点 ${currentNodeId} 并重跑，下游连线 100% 保留`
                      : "该资产尚未记录画布原节点，将自动新建画布节点"
                  }
                >
                  <input
                    type="checkbox"
                    checked={genReplaceInPlace && Boolean(currentNodeId)}
                    disabled={!currentNodeId}
                    onChange={(e) => setGenReplaceInPlace(e.target.checked)}
                    className="rounded border-white/20 bg-black/40 accent-emerald-500"
                  />
                  原地替换画布原节点（保连线）
                </label>

                <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-md">
                  {([1, 2, 4] as const).map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setGenCount(cnt)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition ${
                        genCount === cnt ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {cnt}张
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-md">
                  <button
                    type="button"
                    onClick={() => setGenMode("t2i")}
                    disabled={genKind === "board" || genKind === "refined"}
                    className={`px-2 py-0.5 rounded text-[10px] transition disabled:opacity-40 ${
                      genMode === "t2i" ? "bg-cyan-600 text-white" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    文生图 (t2i)
                  </button>
                  <button
                    type="button"
                    onClick={() => setGenMode("i2i")}
                    className={`px-2 py-0.5 rounded text-[10px] transition ${
                      genMode === "i2i" ? "bg-cyan-600 text-white" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    参考原图改图 (i2i)
                  </button>
                </div>
                <span className="text-[10px] text-slate-500 truncate">
                  {genCount > 1 ? "多张自动进左上角版本选择" : "旧图自动存为历史版本"}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={genKind}
                onChange={(e) => setGenKind(e.target.value as GenKind)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0b0e15] border border-white/15 text-xs text-slate-200"
              >
                <option value="character">角色定妆 (2:3 · 2K)</option>
                <option value="board">微距质感板 (4:3 · 3K)</option>
                <option value="refined">精修三视图 (16:9 · 2K)</option>
                <option value="scene">场景空景 (21:9 · 2K)</option>
                <option value="prop">核心道具 (1:1 · 2K)</option>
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
                      <div className="text-slate-200 truncate font-medium flex items-center gap-1.5">
                        <span className="truncate">{task.label}</span>
                        <span className="text-[9px] px-1 py-0.5 rounded bg-white/10 text-slate-300 shrink-0">
                          {task.modeTag}
                        </span>
                      </div>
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

/* 卡片左上角「可选择」多版本切换器（类似即梦画布的 2 v 版本切换，随时回滚与对比） */
const AssetVersionPicker: React.FC<{
  filePath: string;
  refreshKey: string;
  onSwitched: () => Promise<void>;
}> = ({ filePath, refreshKey, onSwitched }) => {
  const [versions, setVersions] = useState<AssetVersionItem[]>([]);
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    listAssetVersions(filePath)
      .then((list) => {
        if (alive) setVersions(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [filePath, refreshKey]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  if (versions.length === 0) return null;

  const active = versions.find((v) => v.is_active) || versions[versions.length - 1];
  const hasMulti = versions.length > 1;

  const handleSelect = async (ver: AssetVersionItem) => {
    if (ver.is_active || switching) {
      setOpen(false);
      return;
    }
    setSwitching(true);
    try {
      await switchAssetVersion(filePath, ver.path);
      const latest = await listAssetVersions(filePath);
      setVersions(latest);
      setOpen(false);
      await onSwitched();
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div
      ref={boxRef}
      onClick={(e) => e.stopPropagation()}
      className="absolute top-2 left-2 z-20"
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="切换此资产的历史生成版本（选中即设为当前正式生效图）"
        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold flex items-center gap-1 backdrop-blur-md border shadow-md transition ${
          hasMulti
            ? "bg-indigo-600/90 hover:bg-indigo-500 text-white border-indigo-300/60"
            : "bg-black/65 hover:bg-black/80 text-slate-200 border-white/20"
        }`}
      >
        <Layers className="w-2.5 h-2.5" />
        <span>
          {active.label}
          {hasMulti ? ` / 共${versions.length}版` : ""}
        </span>
        <ChevronDown className={`w-2.5 h-2.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="mt-1.5 w-52 rounded-xl bg-[#111520]/95 backdrop-blur-md border border-white/15 shadow-2xl p-1.5 space-y-1 max-h-64 overflow-y-auto">
          <div className="px-2 py-1 text-[10px] text-slate-400 border-b border-white/10 flex items-center justify-between">
            <span>选择正式生效版本</span>
            <span className="font-mono">{versions.length} 个版本</span>
          </div>
          {[...versions].reverse().map((ver) => (
            <button
              key={ver.path}
              type="button"
              disabled={switching}
              onClick={() => handleSelect(ver)}
              className={`w-full p-1.5 rounded-lg flex items-center gap-2 text-left transition ${
                ver.is_active
                  ? "bg-cyan-500/20 border border-cyan-400/50"
                  : "hover:bg-white/10 border border-transparent"
              }`}
            >
              <img
                src={mediaUrl(ver.path, ver.mtime)}
                alt={ver.label}
                className="w-9 h-9 rounded object-cover bg-black shrink-0 border border-white/10"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-mono font-semibold text-white">{ver.label}</span>
                  {ver.is_active && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200">
                      当前生效
                    </span>
                  )}
                </div>
                <div className="text-[9px] text-slate-400 font-mono truncate">
                  {formatShortTime(ver.mtime)} · {(ver.size / 1024 / 1024).toFixed(1)}MB
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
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
  versionBump: number;
  emptyText: string;
  aspectClass: string;
  onEditPrompt: (item: FileItem) => void;
  onRedo: (id: string) => void;
  onSwitched: () => Promise<void>;
}> = ({ items, selectedId, versionBump, emptyText, aspectClass, onEditPrompt, onRedo, onSwitched }) => {
  if (items.length === 0) return <EmptyHint text={emptyText} />;
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {items.map((item) => {
        const isSelected = selectedId === item.stem;
        return (
          <div
            key={item.path}
            onClick={() => onEditPrompt(item)}
            className={`group rounded-xl bg-[#141822] border overflow-visible cursor-pointer transition-all duration-200 active:scale-[0.985] ${
              isSelected
                ? "border-cyan-400/85 ring-2 ring-cyan-400/40 shadow-[0_0_24px_rgba(34,211,238,0.22)]"
                : "border-white/10 hover:border-indigo-400/50 hover:shadow-lg hover:shadow-black/30"
            }`}
          >
            <div className={`relative w-full ${aspectClass} bg-black/70 rounded-t-xl`}>
              <img
                src={mediaUrl(item.path, item.mtime)}
                alt={item.name}
                className="w-full h-full object-contain rounded-t-xl transition-transform duration-300 group-hover:scale-[1.02]"
              />
              {/* 卡片左上角多版本选择器 */}
              <AssetVersionPicker
                filePath={item.path}
                refreshKey={`${item.mtime}_${versionBump}`}
                onSwitched={onSwitched}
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
                    onEditPrompt(item);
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
