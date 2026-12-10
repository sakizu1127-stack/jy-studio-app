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
  Loader2,
  Maximize2,
  ZoomIn,
  ZoomOut,
  X,
  ExternalLink,
  QrCode,
  UploadCloud,
  DownloadCloud,
} from "lucide-react";
import type { NavTab } from "../components/Sidebar";
import type { AssetVersionItem, CmdResult, FeishuStatusInfo, FileItem, ManifestJob, ProjectSnapshot } from "../types/pipeline";
import {
  archiveExtraAssetVersion,
  copyFilesToDir,
  feishuSyncPull,
  feishuSyncPush,
  feishuUpdateSingleAsset,
  joinPath,
  listAssetVersions,
  mediaUrl,
  openExternalUrl,
  openInExplorer,
  pickFiles,
  readTextFile,
  switchAssetVersion,
  syncCanvasAssetVersion,
  writeTextFile,
} from "../services/tauri";

interface AssetsPageProps {
  snapshot: ProjectSnapshot | null;
  feishuStatus?: FeishuStatusInfo | null;
  onOpenFeishuAuth?: () => void;
  onRefresh: () => Promise<void>;
  onRunScript: (title: string, script: string, args: string[]) => Promise<CmdResult>;
  onRunDreamina: (title: string, args: string[]) => Promise<CmdResult>;
  onBgTaskChange?: (
    id: string,
    task: { label: string; detail: string; targetTab: NavTab } | null
  ) => void;
  onNotify?: (msg: string) => void;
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
  state: "waiting" | "downloading" | "done" | "error";
}

interface PreviewImageTarget {
  path: string;
  mtime?: number;
  title: string;
  subtitle?: string;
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
  feishuStatus,
  onOpenFeishuAuth,
  onRefresh,
  onRunScript,
  onRunDreamina,
  onBgTaskChange,
  onNotify,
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
  const [previewImage, setPreviewImage] = useState<PreviewImageTarget | null>(null);
  const [feishuSyncing, setFeishuSyncing] = useState<"push" | "push_text" | "pull" | null>(null);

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

  // 注意：所有 React Hooks 必须在此条件返回之前声明！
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

  // 后台自动等待即梦出图 -> 自动下载入库并归档历史版本 -> 弹出完成提示（切页也不中断）
  const handleWaitAndDownload = async (task: SubmittedTask) => {
    const bgId = `asset_gen_${task.submitId}`;
    setTasks((prev) =>
      prev.map((t) =>
        t.submitId === task.submitId
          ? { ...t, state: "waiting", statusText: "即梦云端生成中，完成后将自动下载入库..." }
          : t
      )
    );
    onBgTaskChange?.(bgId, {
      label: `即梦生图 · ${task.assetId}`,
      detail: "正在等待即梦出图，生成完毕后自动下载入库...",
      targetTab: "assets",
    });

    try {
      const waitRes = await onRunDreamina(`等待即梦出图：${task.assetId}`, [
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
          prev.map((t) =>
            t.submitId === task.submitId
              ? { ...t, state: "error", statusText: "等待超时或失败，可点右侧重试下载" }
              : t
          )
        );
        onNotify?.(`⚠️ 「${task.label}」查询生图状态未完成，可点击重试下载或查看底部终端`);
        return;
      }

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
          prev.map((t) =>
            t.submitId === task.submitId
              ? { ...t, state: "error", statusText: "未解析到图片资源号，请看终端或点重试" }
              : t
          )
        );
        onNotify?.(`⚠️ 「${task.label}」已返回但未找到图片资源号，请查看底部终端`);
        return;
      }

      setTasks((prev) =>
        prev.map((t) =>
          t.submitId === task.submitId
            ? { ...t, state: "downloading", statusText: "已生成完成，正在自动下载入库..." }
            : t
        )
      );
      onBgTaskChange?.(bgId, {
        label: `自动入库 · ${task.assetId}`,
        detail: `已生成 ${resList.length} 张图片，正在自动下载入库...`,
        targetTab: "assets",
      });

      // 第 1 张：直接覆盖正式图并自动归档进 01_assets/_versions/
      const dlFirst = await onRunDreamina(`自动下载成图：${task.assetId}`, [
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
        const dlExtra = await onRunDreamina(`自动下载候选图 #${i + 1}：${task.assetId}`, [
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

      if (dlFirst.ok) {
        const totalSaved = 1 + extraOk;
        setTasks((prev) =>
          prev.map((t) =>
            t.submitId === task.submitId
              ? {
                  ...t,
                  state: "done",
                  statusText: `已自动下载入库 ${totalSaved} 张 ✓（可在卡片左上角切换版本）`,
                }
              : t
          )
        );
        setVersionBump((v) => v + 1);
        await onRefresh();
        onNotify?.(`✨ 「${task.label}」已生成好并自动下载入库（共 ${totalSaved} 张）！`);
        // 若项目已绑定飞书表格且飞书已登录，静默同步更新飞书对应单元格成图与提示词
        if (snapshot.state?.sheet?.url && feishuStatus?.logged_in) {
          void feishuUpdateSingleAsset(snapshot.project_dir, task.assetId, task.outputPath).catch(() => {});
        }
      } else {
        setTasks((prev) =>
          prev.map((t) =>
            t.submitId === task.submitId
              ? { ...t, state: "error", statusText: "下载入库失败，请点右侧重试" }
              : t
          )
        );
        onNotify?.(`⚠️ 「${task.label}」下载入库失败，请在资产工坊点击重试`);
      }
    } catch {
      setTasks((prev) =>
        prev.map((t) =>
          t.submitId === task.submitId
            ? { ...t, state: "error", statusText: "结果解析异常，请点右侧重试" }
            : t
        )
      );
      onNotify?.(`⚠️ 「${task.label}」自动下载解析异常，请展开底部终端查看`);
    } finally {
      onBgTaskChange?.(bgId, null);
    }
  };

  // 真闭环：支持「原地编辑画布原节点（保连线 + 累加画布版本）」或「新建画布节点」+ 提交后自动后台等待并下载入库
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
            const newTask: SubmittedTask = {
              assetId: selectedPromptId,
              label: selectedSlotLabel ? `${selectedPromptId} (${selectedSlotLabel})` : selectedPromptId,
              kind: genKind,
              submitId,
              projectId,
              outputPath: outPath,
              modeTag,
              state: "waiting",
              statusText: "即梦云端生成中，完成后将自动下载入库...",
            };
            setTasks((prev) => [newTask, ...prev]);
            // 自动在后台轮询并在生成完成后自动下载入库 + 弹窗通知（不阻塞当前编辑）
            void handleWaitAndDownload(newTask);
          }
        } catch {}
      }
    } finally {
      setSubmittingGen(false);
    }
  };

  const feishuSheetUrl = snapshot.state?.sheet?.url || "";
  const feishuSyncedAt = snapshot.state?.sheet?.synced_at || "";

  const handleFeishuPush = async (skipImages = false) => {
    if (feishuSyncing) return;
    if (!feishuStatus?.logged_in) {
      onOpenFeishuAuth?.();
      return;
    }
    setFeishuSyncing(skipImages ? "push_text" : "push");
    onBgTaskChange?.("feishu_assets_sync", {
      label: "飞书双表同步",
      detail: skipImages
        ? "正在快速同步本地文字与最新提示词到飞书表格..."
        : "正在将本地资产表、提示词与全部成图同步到飞书表格...",
      targetTab: "assets",
    });
    try {
      const res = await feishuSyncPush(snapshot.project_dir, skipImages);
      await onRefresh();
      onNotify?.(
        skipImages
          ? `✅ 已将文字与提示词同步至飞书表格（场景 ${res.scenes ?? 0} / 角色 ${res.characters ?? 0} / 道具 ${res.props ?? 0}）`
          : `✨ 已同步至飞书表格并嵌入 ${res.images_uploaded ?? 0} 张高清预览成图！`
      );
    } catch (err) {
      onNotify?.(`⚠️ 推送飞书表格失败：${String(err)}`);
    } finally {
      setFeishuSyncing(null);
      onBgTaskChange?.("feishu_assets_sync", null);
    }
  };

  const handleFeishuPull = async () => {
    if (feishuSyncing) return;
    if (!feishuStatus?.logged_in) {
      onOpenFeishuAuth?.();
      return;
    }
    setFeishuSyncing("pull");
    onBgTaskChange?.("feishu_assets_sync", {
      label: "飞书表格拉取",
      detail: "正在从飞书在线表格拉取团队修改并回写本地 CSV 与提示词...",
      targetTab: "assets",
    });
    try {
      const res = await feishuSyncPull(snapshot.project_dir);
      await onRefresh();
      onNotify?.(`✅ 已从飞书拉回 ${res.rows_pulled ?? 0} 条资产记录，更新 ${res.prompts_updated ?? 0} 份本地提示词`);
    } catch (err) {
      onNotify?.(`⚠️ 从飞书拉取失败：${String(err)}`);
    } finally {
      setFeishuSyncing(null);
      onBgTaskChange?.("feishu_assets_sync", null);
    }
  };

  return (
    <div className="px-6 pb-6 max-w-[1440px] mx-auto">
      {/* 顶部吸顶固定栏：下滑浏览长列表时始终固定在顶部，随时一键切换分类或同步飞书 */}
      <div className="sticky top-0 z-30 -mx-6 px-6 pt-4 pb-2.5 mb-5 bg-[#0d0f14]/95 backdrop-blur-md border-b border-white/10 shadow-lg shadow-black/30 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-white">资产工坊（阶段 1 – 阶段 5 · 本地 + 飞书双表）</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              点击任意图片在右侧改词并原地生图（自动入库），左上角切版本同步即梦画布与飞书表格，右下角可高清放大。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {feishuSheetUrl ? (
              <button
                onClick={() => openExternalUrl(feishuSheetUrl)}
                className="px-3 py-2 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 border border-cyan-400/40 text-xs font-medium text-cyan-200 flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" /> 打开飞书表格
              </button>
            ) : null}
            <button
              onClick={() => handleFeishuPush(false)}
              disabled={feishuSyncing !== null}
              className="px-3 py-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-400/35 text-xs font-medium text-emerald-200 flex items-center gap-1.5 disabled:opacity-50"
            >
              {feishuSyncing === "push" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5" />}
              {feishuSheetUrl ? "同步飞书表格" : "生成飞书表格"}
            </button>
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

        {/* 子标签页与导入按钮 */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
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
                label: `资产表（本地+飞书 · ${snapshot.files.sheets.length}）`,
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

                        {/* 原图 vs 质感板 vs 三视图：3 张图各自独立点选、独立提示词、独立版本同步、右下角独立放大查看 */}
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
                            className={`group/slot rounded-lg bg-black/40 border overflow-visible cursor-pointer transition-all active:scale-[0.985] ${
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
                                className="w-full h-56 object-contain bg-black/60 rounded-b-lg"
                              />
                              <AssetVersionPicker
                                projectDir={snapshot.project_dir}
                                assetId={charImg.stem}
                                filePath={charImg.path}
                                refreshKey={`${charImg.mtime}_${versionBump}`}
                                onSwitched={onRefresh}
                                onBgTaskChange={onBgTaskChange}
                                onNotify={onNotify}
                              />
                              <ImageZoomButton
                                onClick={() =>
                                  setPreviewImage({
                                    path: charImg.path,
                                    mtime: charImg.mtime,
                                    title: `${charImg.stem} · 原始定妆照 (2:3)`,
                                    subtitle: charImg.name,
                                  })
                                }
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
                            className={`group/slot rounded-lg bg-black/40 border overflow-visible cursor-pointer transition-all active:scale-[0.985] ${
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
                                    className="w-full h-56 object-contain bg-black/60 rounded-b-lg"
                                  />
                                  <AssetVersionPicker
                                    projectDir={snapshot.project_dir}
                                    assetId={boardJobId}
                                    filePath={ref.board.path}
                                    refreshKey={`${ref.board.mtime}_${versionBump}`}
                                    onSwitched={onRefresh}
                                    onBgTaskChange={onBgTaskChange}
                                    onNotify={onNotify}
                                  />
                                  <ImageZoomButton
                                    onClick={() =>
                                      setPreviewImage({
                                        path: ref.board!.path,
                                        mtime: ref.board!.mtime,
                                        title: `${charImg.stem} · 微距质感板 (4:3)`,
                                        subtitle: ref.board!.name,
                                      })
                                    }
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
                            className={`group/slot rounded-lg bg-black/40 border overflow-visible cursor-pointer transition-all active:scale-[0.985] ${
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
                                    className="w-full h-56 object-contain bg-black/60 rounded-b-lg"
                                  />
                                  <AssetVersionPicker
                                    projectDir={snapshot.project_dir}
                                    assetId={sheetJobId}
                                    filePath={ref.sheet.path}
                                    refreshKey={`${ref.sheet.mtime}_${versionBump}`}
                                    onSwitched={onRefresh}
                                    onBgTaskChange={onBgTaskChange}
                                    onNotify={onNotify}
                                  />
                                  <ImageZoomButton
                                    onClick={() =>
                                      setPreviewImage({
                                        path: ref.sheet!.path,
                                        mtime: ref.sheet!.mtime,
                                        title: `${charImg.stem} · 精修三视图 (16:9)`,
                                        subtitle: ref.sheet!.name,
                                      })
                                    }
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
              projectDir={snapshot.project_dir}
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
              onPreview={(item) =>
                setPreviewImage({
                  path: item.path,
                  mtime: item.mtime,
                  title: `${item.stem} · 场景空景 (21:9)`,
                  subtitle: item.name,
                })
              }
              onBgTaskChange={onBgTaskChange}
              onNotify={onNotify}
            />
          )}

          {subTab === "props" && (
            <MediaGrid
              projectDir={snapshot.project_dir}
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
              onPreview={(item) =>
                setPreviewImage({
                  path: item.path,
                  mtime: item.mtime,
                  title: `${item.stem} · 核心道具 (1:1)`,
                  subtitle: item.name,
                })
              }
              onBgTaskChange={onBgTaskChange}
              onNotify={onNotify}
            />
          )}

          {subTab === "sheets" && (
            <div className="space-y-4">
              {/* 本地 + 飞书双表协同控制台 */}
              <div className="rounded-xl bg-[#141822] border border-cyan-400/25 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-white flex items-center gap-2">
                      <Table2 className="w-4 h-4 text-cyan-400" />
                      本地 CSV + 飞书在线表格双表协同
                      {feishuSheetUrl && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                          已绑定飞书云表
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-1">
                      {feishuSheetUrl
                        ? `云端飞书表已关联${feishuSyncedAt ? `（上次同步：${feishuSyncedAt}）` : ""}，支持把本地成图一键嵌入飞书单元格，也支持把团队在飞书改过的文字/备注拉回本地。`
                        : "当前仅存在本地 CSV，扫码接入飞书后可一键同步生成飞书在线《剧名_资产表》并嵌入成图，方便团队在线审图。"}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!feishuStatus?.logged_in && (
                      <button
                        onClick={onOpenFeishuAuth}
                        className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-medium text-white flex items-center gap-1.5"
                      >
                        <QrCode className="w-3.5 h-3.5" /> 扫码接入飞书
                      </button>
                    )}
                    {feishuSheetUrl && (
                      <button
                        onClick={() => openExternalUrl(feishuSheetUrl)}
                        className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-xs text-cyan-200 flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> 浏览器打开飞书表格
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/10">
                  <button
                    onClick={() => handleFeishuPush(false)}
                    disabled={feishuSyncing !== null}
                    className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-50 text-xs font-medium text-white flex items-center gap-1.5"
                  >
                    {feishuSyncing === "push" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5" />}
                    {feishuSheetUrl ? "推送本地→飞书（含全部成图）" : "一键新建并推送到飞书（含成图）"}
                  </button>
                  {feishuSheetUrl && (
                    <>
                      <button
                        onClick={() => handleFeishuPush(true)}
                        disabled={feishuSyncing !== null}
                        className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/15 text-xs text-slate-200 flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {feishuSyncing === "push_text" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UploadCloud className="w-3.5 h-3.5 text-cyan-300" />}
                        仅推送文字/提示词（极速）
                      </button>
                      <button
                        onClick={handleFeishuPull}
                        disabled={feishuSyncing !== null}
                        className="px-3 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-xs text-indigo-200 flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {feishuSyncing === "pull" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <DownloadCloud className="w-3.5 h-3.5" />}
                        从飞书拉回本地 CSV
                      </button>
                    </>
                  )}
                </div>
              </div>

              {snapshot.files.sheets.length === 0 ? (
                <EmptyHint text="暂无本地 CSV 资产表（点击上方按钮可从飞书拉回本地或由流水线自动生成）。" />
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

        {/* 右侧：提示词库 + 一键即梦原地生图控制台（紧贴顶部吸顶栏下方） */}
        <div
          className={`rounded-2xl bg-[#141822] border p-4 flex flex-col gap-3 h-[calc(100vh-215px)] sticky top-[118px] transition-all duration-300 ${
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
              placeholder="在此输入生图提示词，提交后将自动后台等待出图并自动下载入库..."
              className="flex-1 w-full rounded-xl bg-[#0b0e15] border border-white/10 p-3 text-xs font-mono text-slate-200 leading-relaxed resize-none focus:outline-none focus:border-indigo-400 disabled:opacity-50"
            />
          </div>

          {/* 即梦直连生图操作条（支持原地替换原节点保连线 + t2i/i2i + 多张抽卡 + 自动下载入库） */}
          <div className="pt-2 border-t border-white/10 space-y-2">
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
                  生成好自动下载入库并提示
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
                      <div
                        className={`text-[10px] truncate ${
                          task.state === "done"
                            ? "text-emerald-300"
                            : task.state === "error"
                            ? "text-rose-300"
                            : "text-cyan-300"
                        }`}
                      >
                        {task.statusText}
                      </div>
                    </div>

                    {task.state === "waiting" || task.state === "downloading" ? (
                      <span className="px-2 py-1 rounded bg-cyan-500/15 border border-cyan-400/30 text-cyan-200 flex items-center gap-1 shrink-0 text-[10px]">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        {task.state === "downloading" ? "入库中..." : "生成中..."}
                      </span>
                    ) : task.state === "done" ? (
                      <span className="px-2 py-1 rounded bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 flex items-center gap-1 shrink-0 text-[10px]">
                        <CheckCircle2 className="w-3 h-3" /> 已自动入库
                      </span>
                    ) : (
                      <button
                        onClick={() => handleWaitAndDownload(task)}
                        className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-amber-200 flex items-center gap-1 shrink-0 text-[10px]"
                      >
                        <Download className="w-3 h-3" /> 重试下载
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 高清大图查看灯箱（支持滚轮无级缩放、拖拽平移看细节、双击复位、ESC 关闭） */}
      {previewImage && (
        <ImageLightboxModal
          target={previewImage}
          onClose={() => setPreviewImage(null)}
        />
      )}
    </div>
  );
};

/* 每张资产图片画面右下角的「放大查看」按钮 */
const ImageZoomButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button
    type="button"
    onClick={(e) => {
      e.stopPropagation();
      onClick();
    }}
    title="放大查看高清原图（支持滚轮缩放与拖拽看细节）"
    className="absolute bottom-2 right-2 z-20 p-1.5 rounded-lg bg-black/65 hover:bg-indigo-600/95 text-slate-200 hover:text-white border border-white/20 backdrop-blur-md shadow-md transition-all opacity-85 hover:opacity-100 hover:scale-105"
  >
    <Maximize2 className="w-3.5 h-3.5" />
  </button>
);

/* 全屏高清图片放大查看器 */
const ImageLightboxModal: React.FC<{
  target: PreviewImageTarget;
  onClose: () => void;
}> = ({ target, onClose }) => {
  const [scale, setScale] = useState<number>(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number; ox: number; oy: number }>({
    x: 0,
    y: 0,
    ox: 0,
    oy: 0,
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const clampScale = (next: number) => Math.min(6, Math.max(0.5, Number(next.toFixed(2))));

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.2 : -0.2;
    setScale((prev) => {
      const next = clampScale(prev + delta);
      if (next <= 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  };

  const resetView = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  return (
    <div
      onClick={onClose}
      onWheel={handleWheel}
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col select-none"
    >
      {/* 顶部控制栏 */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="shrink-0 px-5 py-3 bg-[#111520]/90 border-b border-white/10 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <div className="text-sm font-semibold text-white truncate">{target.title}</div>
          {target.subtitle && (
            <div className="text-[11px] font-mono text-slate-400 truncate">
              {target.subtitle} · 滚轮缩放 / 按住拖拽平移 / 双击复位
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setScale((s) => clampScale(s - 0.25))}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200"
            title="缩小"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="px-2 py-1 rounded bg-black/50 border border-white/10 text-xs font-mono text-cyan-200 min-w-[56px] text-center">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => clampScale(s + 0.25))}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200"
            title="放大"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-slate-200"
          >
            1:1 复位
          </button>
          <button
            type="button"
            onClick={() => openInExplorer(target.path)}
            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-slate-200 flex items-center gap-1"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 定位文件
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/30 text-rose-200"
            title="关闭 (ESC)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 主画布预览区 */}
      <div
        className={`flex-1 overflow-hidden flex items-center justify-center p-6 ${
          dragging ? "cursor-grabbing" : scale > 1 ? "cursor-grab" : "cursor-zoom-out"
        }`}
        onMouseMove={(e) => {
          if (!dragging) return;
          setOffset({
            x: dragStartRef.current.ox + (e.clientX - dragStartRef.current.x),
            y: dragStartRef.current.oy + (e.clientY - dragStartRef.current.y),
          });
        }}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => setDragging(false)}
      >
        <img
          src={mediaUrl(target.path, target.mtime)}
          alt={target.title}
          draggable={false}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            resetView();
          }}
          onMouseDown={(e) => {
            e.stopPropagation();
            setDragging(true);
            dragStartRef.current = {
              x: e.clientX,
              y: e.clientY,
              ox: offset.x,
              oy: offset.y,
            };
          }}
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
            transition: dragging ? "none" : "transform 120ms ease-out",
          }}
          className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
        />
      </div>
    </div>
  );
};

/* 卡片左上角「可选择」多版本切换器（切换后自动 0 积分同步更新即梦画布节点与上下游连线） */
const AssetVersionPicker: React.FC<{
  projectDir: string;
  assetId: string;
  filePath: string;
  refreshKey: string;
  onSwitched: () => Promise<void>;
  onBgTaskChange?: (
    id: string,
    task: { label: string; detail: string; targetTab: NavTab } | null
  ) => void;
  onNotify?: (msg: string) => void;
}> = ({ projectDir, assetId, filePath, refreshKey, onSwitched, onBgTaskChange, onNotify }) => {
  const [versions, setVersions] = useState<AssetVersionItem[]>([]);
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [syncingCanvas, setSyncingCanvas] = useState(false);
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
    if (ver.is_active || switching || syncingCanvas) {
      setOpen(false);
      return;
    }
    setSwitching(true);
    try {
      // 1. 先立即切换本地正式生效图并刷新界面
      await switchAssetVersion(filePath, ver.path);
      const latest = await listAssetVersions(filePath);
      setVersions(latest);
      setOpen(false);
      await onSwitched();

      // 2. 自动 0 积分将即梦画布上的对应节点同步切换为所选版本，并保留全部上下游连线
      setSyncingCanvas(true);
      const bgId = `canvas_ver_sync_${assetId}`;
      onBgTaskChange?.(bgId, {
        label: `同步即梦画布 · ${assetId}`,
        detail: `正在将画布节点切换至 ${ver.label} 并无损重连上下游...`,
        targetTab: "assets",
      });
      try {
        const res = await syncCanvasAssetVersion(projectDir, filePath, assetId);
        // 若项目已绑定飞书表格，同时静默同步更新飞书对应单元格图片
        void feishuUpdateSingleAsset(projectDir, assetId, filePath).catch(() => {});
        await onSwitched();
        if (res.skipped) {
          onNotify?.(`已切换「${assetId}」至 ${ver.label}（${res.reason || "未绑定即梦画布节点"}）`);
        } else {
          onNotify?.(
            `✅ 「${assetId}」已切换至 ${ver.label}，即梦画布节点已同步更新（保连线 ${res.relinked_count ?? 0} 条 · 0积分）`
          );
        }
      } catch (err) {
        onNotify?.(`本地已切换至 ${ver.label}，但即梦画布同步失败：${String(err)}`);
      } finally {
        onBgTaskChange?.(bgId, null);
        setSyncingCanvas(false);
      }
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
        title="切换此资产的历史版本（选中后自动同步更新即梦画布对应节点并保留连线）"
        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold flex items-center gap-1 backdrop-blur-md border shadow-md transition ${
          syncingCanvas
            ? "bg-cyan-600/90 text-white border-cyan-300/70"
            : hasMulti
            ? "bg-indigo-600/90 hover:bg-indigo-500 text-white border-indigo-300/60"
            : "bg-black/65 hover:bg-black/80 text-slate-200 border-white/20"
        }`}
      >
        {syncingCanvas ? (
          <Loader2 className="w-2.5 h-2.5 animate-spin" />
        ) : (
          <Layers className="w-2.5 h-2.5" />
        )}
        <span>
          {syncingCanvas
            ? `${active.label} · 同步画布...`
            : `${active.label}${hasMulti ? ` / 共${versions.length}版` : ""}`}
        </span>
        <ChevronDown className={`w-2.5 h-2.5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="mt-1.5 w-56 rounded-xl bg-[#111520]/95 backdrop-blur-md border border-white/15 shadow-2xl p-1.5 space-y-1 max-h-64 overflow-y-auto">
          <div className="px-2 py-1 text-[10px] text-slate-400 border-b border-white/10 flex items-center justify-between">
            <span>选择版本（同步即梦画布）</span>
            <span className="font-mono">{versions.length} 版</span>
          </div>
          {[...versions].reverse().map((ver) => (
            <button
              key={ver.path}
              type="button"
              disabled={switching || syncingCanvas}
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
  projectDir: string;
  items: FileItem[];
  selectedId?: string | null;
  versionBump: number;
  emptyText: string;
  aspectClass: string;
  onEditPrompt: (item: FileItem) => void;
  onRedo: (id: string) => void;
  onSwitched: () => Promise<void>;
  onPreview: (item: FileItem) => void;
  onBgTaskChange?: (
    id: string,
    task: { label: string; detail: string; targetTab: NavTab } | null
  ) => void;
  onNotify?: (msg: string) => void;
}> = ({
  projectDir,
  items,
  selectedId,
  versionBump,
  emptyText,
  aspectClass,
  onEditPrompt,
  onRedo,
  onSwitched,
  onPreview,
  onBgTaskChange,
  onNotify,
}) => {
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
              {/* 卡片左上角多版本选择器（自动同步即梦画布） */}
              <AssetVersionPicker
                projectDir={projectDir}
                assetId={item.stem}
                filePath={item.path}
                refreshKey={`${item.mtime}_${versionBump}`}
                onSwitched={onSwitched}
                onBgTaskChange={onBgTaskChange}
                onNotify={onNotify}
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
              {/* 画面右下角放大查看按钮 */}
              <ImageZoomButton onClick={() => onPreview(item)} />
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
