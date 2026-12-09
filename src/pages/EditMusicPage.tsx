import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Scissors,
  Music,
  Upload,
  CheckCircle2,
  FileCode2,
  Clapperboard,
  Copy,
  Check,
  Sparkles,
  FolderOpen,
  Save,
  AlignLeft,
  ExternalLink,
  Radio,
  Disc3,
  Film,
  ChevronDown,
  ChevronRight,
  PackageCheck,
  Wand2,
  RotateCcw,
  Zap,
  Loader2,
} from "lucide-react";
import type { AppSettings, CmdResult, ProjectSnapshot } from "../types/pipeline";
import {
  aiDirectorGenerateEdl,
  copyFilesToDir,
  generateSunoMusic,
  joinPath,
  mediaUrl,
  onSunoMusicImported,
  openExternalUrl,
  openInExplorer,
  openJianyingOtioz,
  openSunoWindow,
  pickFiles,
  readTextFile,
  startMusicDownloadWatch,
  stopMusicDownloadWatch,
  writeTextFile,
} from "../services/tauri";

interface EditMusicPageProps {
  snapshot: ProjectSnapshot | null;
  settings: AppSettings;
  onRefresh: () => Promise<void>;
  onRunScript: (title: string, script: string, args: string[]) => Promise<CmdResult>;
  onJumpSettings: () => void;
  onBgTaskChange?: (
    id: string,
    task: { label: string; detail: string; targetTab: "overview" | "assets" | "video" | "edit" | "ai" | "settings" } | null
  ) => void;
  onNotify?: (msg: string) => void;
}

interface ParsedCue {
  id: string;
  title: string;
  anchorText: string;
  style: string;
  exclude: string;
  hasAudio: boolean;
}

function formatDateTime(mtimeSec?: number): string {
  if (!mtimeSec || !Number.isFinite(mtimeSec) || mtimeSec <= 0) return "未知时间";
  const d = new Date(mtimeSec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function nowDateTimeLabel(): string {
  return formatDateTime(Math.floor(Date.now() / 1000));
}

function parseCuesFromProject(snapshot: ProjectSnapshot): ParsedCue[] {
  const md = snapshot.files.cue_sheet || "";
  const inboxNames = snapshot.files.music_inbox.map((f) => f.name.toLowerCase());
  const promptFiles = snapshot.files.music_prompts || [];
  const cuesJson: any[] = snapshot.cues?.cues || [];

  const promptById: Record<string, string> = {};
  for (const pf of promptFiles) {
    const m = pf.stem.match(/^(C\d+)/i);
    if (m && pf.content?.trim()) {
      promptById[m[1].toUpperCase()] = pf.content.trim();
    }
  }

  const sections: Record<string, { title: string; style: string; exclude: string }> = {};
  const headingRe = /^#{2,4}\s+(C\d+)\s*(?:[—\-–:：]\s*(.*))?$/gim;
  const matches = [...md.matchAll(headingRe)];

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const id = m[1].toUpperCase();
    const title = (m[2] || "").trim();
    const start = (m.index ?? 0) + m[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index ?? md.length : md.length;
    const block = md.slice(start, end);

    const codeBlocks = [...block.matchAll(/```[^\n]*\r?\n([\s\S]*?)```/g)].map((b) => b[1].trim());
    let style = "";
    let exclude = "";
    if (codeBlocks.length >= 1) style = codeBlocks[0];
    if (codeBlocks.length >= 2) exclude = codeBlocks[1];
    if (!exclude) {
      const exInline = block.match(/Exclude[^:\n：]*[:：]\s*`?([^\n`]+)`?/i);
      if (exInline && exInline[1].trim()) {
        exclude = exInline[1].trim();
      }
    }

    sections[id] = { title, style, exclude };
  }

  const allIds = Array.from(
    new Set([
      ...cuesJson.map((c) => String(c.cue || "").toUpperCase()).filter(Boolean),
      ...Object.keys(sections),
      ...Object.keys(promptById),
    ])
  );

  return allIds.map((id) => {
    const jsonItem = cuesJson.find((c) => String(c.cue || "").toUpperCase() === id);
    const sec = sections[id];
    const inAnchor = jsonItem?.in?.segment
      ? `${jsonItem.in.segment} +${jsonItem.in.offset ?? 0}秒`
      : jsonItem?.in?.start_of
      ? `${jsonItem.in.start_of} 开头`
      : "见配乐单";
    const outAnchor = jsonItem?.out?.end_of
      ? `${jsonItem.out.end_of} 结尾`
      : jsonItem?.out?.segment
      ? `${jsonItem.out.segment} +${jsonItem.out.offset ?? 0}秒`
      : "";
    const hasAudio = inboxNames.some((n) => n.startsWith(id.toLowerCase()));

    return {
      id,
      title: jsonItem?.title || sec?.title || "影视配乐",
      anchorText: outAnchor ? `${inAnchor} → ${outAnchor}` : inAnchor,
      style: sec?.style || promptById[id] || "",
      exclude: sec?.exclude || "",
      hasAudio,
    };
  });
}

export const EditMusicPage: React.FC<EditMusicPageProps> = ({
  snapshot,
  settings,
  onRefresh,
  onRunScript,
  onJumpSettings,
  onBgTaskChange,
  onNotify,
}) => {
  const [copiedKey, setCopiedKey] = useState<string>("");
  const [cueDraft, setCueDraft] = useState("");
  const [savingCue, setSavingCue] = useState(false);

  const [activeCueId, setActiveCueId] = useState<string>("C01");
  const [autoCatch, setAutoCatch] = useState<boolean>(false);
  const [watchDirText, setWatchDirText] = useState<string>("");
  const [importNotice, setImportNotice] = useState<string>("");
  const [autoConformAfterMusic, setAutoConformAfterMusic] = useState<boolean>(true);
  const [autoPushJyAfterMusic, setAutoPushJyAfterMusic] = useState<boolean>(false);
  const [apiGenCueId, setApiGenCueId] = useState<string>("");

  const [aiStyle, setAiStyle] = useState<"drama_hook" | "narrative" | "fast_punch">("drama_hook");
  const [aiEnableJlCut, setAiEnableJlCut] = useState<boolean>(true);
  const [aiEnableSfx, setAiEnableSfx] = useState<boolean>(true);
  const [aiEnableMusicDrop, setAiEnableMusicDrop] = useState<boolean>(true);
  const [aiDynamicZoom, setAiDynamicZoom] = useState<boolean>(true);
  const [aiUseVision, setAiUseVision] = useState<boolean>(true);
  const [aiSyncRender480p, setAiSyncRender480p] = useState<boolean>(true);
  const [runningAiCut, setRunningAiCut] = useState<boolean>(false);
  const [aiStatusText, setAiStatusText] = useState<string>("");
  const [showExternalEdl, setShowExternalEdl] = useState<boolean>(false);
  const [edlDraft, setEdlDraft] = useState<string>("");

  const [rendering480p, setRendering480p] = useState<boolean>(false);
  const [selectedRenderPath, setSelectedRenderPath] = useState<string>("");
  const [exportingJy, setExportingJy] = useState<boolean>(false);
  const [jyNotice, setJyNotice] = useState<string>("");
  const [autoSkipS10, setAutoSkipS10] = useState<boolean>(true);
  const [showOptionalHd, setShowOptionalHd] = useState<boolean>(false);

  const autoPipelineRef = useRef({
    autoConform: true,
    autoPushJy: false,
    runAfterMusic: async (_fileName: string, _cueId: string) => {},
  });

  const parsedCues = useMemo(
    () => (snapshot ? parseCuesFromProject(snapshot) : []),
    [snapshot]
  );

  useEffect(() => {
    setCueDraft(snapshot?.files.cue_sheet || "");
  }, [snapshot?.files.cue_sheet]);

  useEffect(() => {
    if (parsedCues.length > 0 && !parsedCues.some((c) => c.id === activeCueId)) {
      setActiveCueId(parsedCues[0].id);
    }
  }, [parsedCues, activeCueId]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    onSunoMusicImported((payload) => {
      if (autoPipelineRef.current.autoConform) {
        autoPipelineRef.current.runAfterMusic(payload.file_name, payload.cue_id);
      } else {
        setImportNotice(`已自动捕获并归档：${payload.file_name}（编号 ${payload.cue_id}），可直接点「执行自动对轨」！`);
        onRefresh();
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [onRefresh]);

  useEffect(() => {
    if (autoCatch && snapshot?.project_dir && activeCueId) {
      startMusicDownloadWatch(snapshot.project_dir, activeCueId)
        .then((dir) => setWatchDirText(dir))
        .catch(() => {});
    }
  }, [autoCatch, activeCueId, snapshot?.project_dir]);

  if (!snapshot || !snapshot.state) {
    return <div className="p-8 text-sm text-slate-400">请先在「总览驾驶舱」打开一个短剧项目。</div>;
  }

  const plan = snapshot.edit_plan;
  const planPath = joinPath(snapshot.project_dir, "04_edit", "edit_plan.json");
  const otiozPath = joinPath(snapshot.project_dir, "04_edit", `${snapshot.state.project.name}_剪映工程.otioz`);
  const xmlPath = joinPath(snapshot.project_dir, "04_edit", `${snapshot.state.project.name}_PR工程.xml`);
  const cuesPath = joinPath(snapshot.project_dir, "05_music", "cues.json");
  const inboxDir = joinPath(snapshot.project_dir, "05_music", "inbox");
  const conformedDir = joinPath(snapshot.project_dir, "05_music", "conformed");
  const renders = [...(snapshot.files.renders || [])].sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  const activeRender = renders.find((r) => r.path === selectedRenderPath) || renders[0] || null;
  const otiozFiles = snapshot.files.edit_exports
    .filter((f) => f.ext === ".otioz")
    .sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  const xmlFiles = snapshot.files.edit_exports
    .filter((f) => f.ext === ".xml" || f.ext === ".fcpxml")
    .sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  const exportFiles = [...otiozFiles, ...xmlFiles].sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  const latestExportMtime = exportFiles.reduce((mx, f) => Math.max(mx, f.mtime || 0), 0);
  const s10Status = snapshot.state.stages?.S10_promote?.status || "pending";

  const copyText = async (key: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? "" : cur)), 1800);
  };

  const handleOpenSuno = async () => {
    try {
      await openSunoWindow("https://suno.com/create");
      if (!autoCatch) {
        const dir = await startMusicDownloadWatch(snapshot.project_dir, activeCueId);
        setAutoCatch(true);
        setWatchDirText(dir);
      }
    } catch (err) {
      setImportNotice(`打开内置 Suno 窗口失败: ${String(err)}`);
    }
  };

  const handleOpenSunoExternal = async () => {
    await openExternalUrl("https://suno.com/create");
    if (!autoCatch) {
      const dir = await startMusicDownloadWatch(snapshot.project_dir, activeCueId);
      setAutoCatch(true);
      setWatchDirText(dir);
    }
  };

  const handleToggleAutoCatch = async () => {
    if (autoCatch) {
      await stopMusicDownloadWatch();
      setAutoCatch(false);
    } else {
      const dir = await startMusicDownloadWatch(snapshot.project_dir, activeCueId);
      setAutoCatch(true);
      setWatchDirText(dir);
    }
  };

  // 核心交付：一键合成 480P 成片 MP4 + 导出剪映草稿 (.otioz 含字幕/配乐轨) + Premiere Pro 工程 (.xml)
  const handleDeliver480pBundle = async () => {
    setRendering480p(true);
    onBgTaskChange?.("render_480p", {
      label: "导出成片与工程",
      detail: "正在后台生成剪映 .otioz、PR .xml 并渲染 480P 成片 MP4...",
      targetTab: "edit",
    });
    try {
      if (!plan) {
        await onRunScript("构建粗剪时间线计划", "edit_plan", ["build", snapshot.project_dir]);
      }
      await onRunScript("导出剪映专业版草稿 (.otioz 含字幕与配乐轨)", "export_otioz", [
        planPath,
        "--out",
        otiozPath,
        "--project-dir",
        snapshot.project_dir,
      ]);
      await onRunScript("导出 Premiere Pro 工程文件 (.xml)", "export_xml", [planPath, "--out", xmlPath]);
      await onRunScript("合成导出 480P 成片 MP4", "render-480p", [snapshot.project_dir]);
      if (autoSkipS10 && s10Status !== "skipped" && s10Status !== "done") {
        await onRunScript("跳过可选阶段 10（直接交付 480p）", "state", [
          "stage",
          snapshot.project_dir,
          "S10_promote",
          "skipped",
          "--note",
          "用户选择直接交付 480p 成片与剪映/PR 剪辑工程",
        ]);
      }
      await onRefresh();
      onNotify?.("480P 成片与剪映/PR 工程导出完成！");
    } finally {
      setRendering480p(false);
      onBgTaskChange?.("render_480p", null);
    }
  };

  const handleSkipStage10 = async () => {
    await onRunScript("将阶段 10（样片转高清）标为跳过", "state", [
      "stage",
      snapshot.project_dir,
      "S10_promote",
      "skipped",
      "--note",
      "用户选择直接交付 480p 成片与剪映/PR 剪辑工程",
    ]);
    await onRefresh();
  };

  const handleBuildPlan = async (useFinals = false) => {
    const args = ["build", snapshot.project_dir];
    if (useFinals) args.push("--use", "finals");
    await onRunScript(useFinals ? "基于高清成片重建时间线计划" : "构建粗剪时间线计划", "edit_plan", args);
    await onRunScript("校验粗剪计划完整性", "edit_plan", ["validate", planPath]);
    await onRefresh();
  };

  const handleRipplePlan = async () => {
    await onRunScript("执行波纹修剪对齐时间线", "edit_plan", ["ripple", planPath]);
    await onRunScript("校验对齐后时间线", "edit_plan", ["validate", planPath]);
    await onRefresh();
  };

  const handleImportExistingOtioz = async (targetPath: string) => {
    try {
      await openJianyingOtioz(targetPath);
      setJyNotice(
        "已唤起剪映专业版（12.0+）导入工程：请确保剪映停留在「首页」，并在首页右下角任务列表查看导入进度。"
      );
    } catch (err) {
      setJyNotice(`唤起剪映导入失败：${String(err)}（你也可以在剪映首页点「… → 导入外部剪映草稿」手动选择 .otioz 文件）`);
    }
  };

  const handleExportOtioz = async (autoImport = false) => {
    setExportingJy(true);
    try {
      if (!plan) {
        await onRunScript("构建粗剪时间线计划", "edit_plan", ["build", snapshot.project_dir]);
      }
      const res = await onRunScript("导出剪映专业版草稿 (.otioz 含字幕与配乐轨)", "export_otioz", [
        planPath,
        "--out",
        otiozPath,
        "--project-dir",
        snapshot.project_dir,
      ]);
      await onRefresh();
      if (res.ok && autoImport) {
        await handleImportExistingOtioz(otiozPath);
      } else if (res.ok) {
        setJyNotice("已生成剪映草稿 (.otioz，含视频、可编辑字幕轨与对轨配乐)，点击「导入剪映」即可一键打开。");
      }
    } finally {
      setExportingJy(false);
    }
  };

  const handleExportXml = async () => {
    await onRunScript("导出 Premiere Pro 工程 (.xml)", "export_xml", [planPath, "--out", xmlPath]);
    await onRefresh();
  };

  const handleExportAllProjects = async () => {
    await handleExportOtioz(false);
    await handleExportXml();
  };

  // 配乐入库后的全自动串联流水线：对轨混音 -> 更新剪映/PR 工程 -> 可选自动唤起剪映
  const runAutoMusicPipeline = async (fileName: string, cueId: string) => {
    setImportNotice(`已入库 ${fileName}（${cueId}），正在自动执行对轨混音与剪映/PR 工程打包...`);
    if (!plan) {
      await onRunScript("构建粗剪时间线计划", "edit_plan", ["build", snapshot.project_dir]);
    }
    await onRunScript("解析配乐锚点到时间线", "edit_plan", [
      "music",
      planPath,
      "--cues",
      cuesPath,
      "--inbox",
      inboxDir,
    ]);
    await onRunScript("自动响度规范化、对话闪避与对轨渲染", "music_conform", [
      "conform",
      planPath,
      "--out-dir",
      conformedDir,
    ]);
    const otRes = await onRunScript("自动更新剪映草稿 (.otioz 含字幕与配乐)", "export_otioz", [
      planPath,
      "--out",
      otiozPath,
      "--project-dir",
      snapshot.project_dir,
    ]);
    await onRunScript("自动更新 Premiere Pro 工程 (.xml)", "export_xml", [planPath, "--out", xmlPath]);
    await onRefresh();
    if (otRes.ok && autoPushJyAfterMusic) {
      await handleImportExistingOtioz(otiozPath);
      setImportNotice(`全自动完成：${fileName} 已完成对轨混音、更新剪映/PR 工程，并已推送剪映导入！`);
    } else {
      setImportNotice(`全自动完成：${fileName} 已完成对轨混音并自动更新剪映 (.otioz) 与 PR (.xml) 工程！`);
    }
  };

  autoPipelineRef.current = {
    autoConform: autoConformAfterMusic,
    autoPushJy: autoPushJyAfterMusic,
    runAfterMusic: runAutoMusicPipeline,
  };

  const hasSunoApi = Boolean(settings.suno_api_base_url?.trim() && settings.suno_api_key?.trim());

  const handleSunoApiGenerate = async (cue: ParsedCue) => {
    if (!hasSunoApi) {
      setImportNotice("尚未配置 Suno API 地址与密钥，请点击右侧「去配置 Suno API」填写后再一键全自动生成。");
      return;
    }
    setApiGenCueId(cue.id);
    setImportNotice(`正在通过 Suno API 自动生成 ${cue.id}（${cue.title}），通常需要 30–90 秒，请稍候...`);
    onBgTaskChange?.("suno_api", {
      label: `Suno 配乐生成 (${cue.id})`,
      detail: `正在后台调用 Suno API 生成 ${cue.title} 并等待落轨...`,
      targetTab: "edit",
    });
    try {
      const res = await generateSunoMusic({
        project_dir: snapshot.project_dir,
        cue_id: cue.id,
        title: cue.title,
        style: cue.style || "cinematic ambient underscore, instrumental",
        exclude: cue.exclude || "",
        instrumental: true,
      });
      if (!res.ok || !res.file_name) {
        setImportNotice(`Suno API 生成失败：${res.error || "未知错误"}`);
        onNotify?.(`Suno API 生成失败：${res.error || "未知错误"}`);
        return;
      }
      if (autoConformAfterMusic) {
        await runAutoMusicPipeline(res.file_name, cue.id);
        onNotify?.(`Suno 配乐 ${cue.id} 已完成生成并自动对轨更新工程！`);
      } else {
        setImportNotice(`Suno API 生成成功并入库：${res.file_name}，可点「执行自动对轨」。`);
        onNotify?.(`Suno 配乐 ${res.file_name} 已入库！`);
        await onRefresh();
      }
    } catch (err) {
      setImportNotice(`Suno API 调用异常：${String(err)}`);
    } finally {
      setApiGenCueId("");
      onBgTaskChange?.("suno_api", null);
    }
  };

  const aiCutDir = joinPath(snapshot.project_dir, "04_edit", "ai_cut");
  const aiPromptPath = joinPath(aiCutDir, "director_prompt.md");
  const aiEdlPath = joinPath(aiCutDir, "cut_edl.json");
  const isOAuthCli = ["agy_cli", "claude_cli", "codex_cli"].includes(settings.llm_provider || "");
  const aiEngineLabel =
    settings.llm_provider === "agy_cli"
      ? "Antigravity CLI"
      : settings.llm_provider === "claude_cli"
      ? "Claude Code CLI"
      : settings.llm_provider === "codex_cli"
      ? "Codex CLI"
      : settings.llm_model || "API";
  const hasAiEngineReady = isOAuthCli || Boolean(settings.llm_api_key?.trim());

  // AI 导演 2.0 —— 模式 A：一键全自动（后台持久运行，切页不中断不重置）
  const handleRunAiDirectorApi = async () => {
    if (!hasAiEngineReady) {
      setAiStatusText("尚未配置 AI 引擎：请点右侧去「系统设置」切换为「官方 OAuth CLI 模式（agy / claude / codex）」或填写 API Key。");
      return;
    }
    setRunningAiCut(true);
    const step1 = "步骤 1/3：正在本地抽帧生成时间码接触表，并提取真实音频 VAD 语音区间与配乐节拍...";
    setAiStatusText(step1);
    onBgTaskChange?.("ai_director", {
      label: `AI 导演精剪 (${aiEngineLabel})`,
      detail: step1,
      targetTab: "edit",
    });
    try {
      if (!plan) {
        await onRunScript("构建粗剪时间线计划", "edit_plan", ["build", snapshot.project_dir]);
      }
      const prepRes = await onRunScript("生成 AI 导演精剪分析包（抽帧+VAD对齐）", "ai_director_cut", [
        "prepare",
        planPath,
        "--project-dir",
        snapshot.project_dir,
        "--style",
        aiStyle,
      ]);
      if (!prepRes.ok) {
        setAiStatusText("生成抽帧与语音分析包失败，请查看底部执行终端日志。");
        onNotify?.("AI 精剪分析包生成失败，请查看底部日志");
        return;
      }

      const step2 = `步骤 2/3：正在后台调用 ${aiEngineLabel}（${isOAuthCli ? "官方 OAuth 订阅账号直连看帧" : aiUseVision ? "多模态视觉看帧" : "纯文本"}）编写导演剪辑单 (cut_edl.json)，你可以自由切换其他页面...`;
      setAiStatusText(step2);
      onBgTaskChange?.("ai_director", {
        label: `AI 导演精剪 (${aiEngineLabel})`,
        detail: step2,
        targetTab: "edit",
      });
      const llmRes = await aiDirectorGenerateEdl(snapshot.project_dir, aiUseVision);
      if (!llmRes.ok || !llmRes.edl_path) {
        setAiStatusText(`大模型生成剪辑单失败：${llmRes.error || "未知错误"}`);
        onNotify?.(`AI 导演精剪失败：${llmRes.error || "未知错误"}`);
        return;
      }
      setEdlDraft(llmRes.raw_content);

      const step3 = "步骤 3/3：正在将 AI 导演决策单编译为 5 轨剪映 OTIO (.otioz) 与 PR (.xml)...";
      setAiStatusText(step3);
      onBgTaskChange?.("ai_director", {
        label: `AI 导演精剪 (${aiEngineLabel})`,
        detail: step3,
        targetTab: "edit",
      });
      const applyRes = await onRunScript("编译 AI 导演决策单 (EDL → 5 轨时间线)", "ai_director_cut", [
        "apply",
        planPath,
        "--edl",
        llmRes.edl_path,
        "--project-dir",
        snapshot.project_dir,
      ]);
      if (applyRes.ok) {
        await onRunScript("导出 5 轨剪映草稿 (.otioz 含 J/L-Cut·SFX·音乐骤停·字幕)", "export_otioz", [
          planPath,
          "--out",
          otiozPath,
          "--project-dir",
          snapshot.project_dir,
        ]);
        await onRunScript("导出 PR 工程 (.xml)", "export_xml", [planPath, "--out", xmlPath]);
        if (aiSyncRender480p) {
          const step4 = "步骤 4/4：正在同步渲染最新 480P 预览成片 MP4，确保顶部交付中心与精剪工程完全同步...";
          setAiStatusText(step4);
          onBgTaskChange?.("ai_director", {
            label: `AI 导演精剪 (${aiEngineLabel})`,
            detail: step4,
            targetTab: "edit",
          });
          await onRunScript("同步渲染最新 480P 成片 MP4", "render-480p", [snapshot.project_dir]);
          setSelectedRenderPath("");
        }
        const ts = nowDateTimeLabel();
        setAiStatusText(
          `[${ts}] AI 导演精剪 2.0 完成（${llmRes.model}${llmRes.used_vision ? " · 已看视觉接触表" : ""}），已同步更新 5 轨剪映草稿 (.otioz)、PR (.xml)${aiSyncRender480p ? " 与顶部 480P 成片" : ""}！`
        );
        setJyNotice(
          `[${ts}] AI 导演精剪 2.0 已同步生成 5 轨剪映 .otioz、PR .xml${aiSyncRender480p ? " 及最新 480P 成片预览" : ""}，点击「一键导入剪映」即可打开！`
        );
        onNotify?.(`[${ts}] 后台 AI 导演精剪已完成！剪映工程与成片已同步更新`);
      }
      await onRefresh();
    } finally {
      setRunningAiCut(false);
      onBgTaskChange?.("ai_director", null);
    }
  };

  // AI 导演 2.0 —— 模式 C：离线 5 轨智能精剪（后台运行，切页不中断）
  const handleRunAiDirectorOffline = async () => {
    setRunningAiCut(true);
    const msg = "正在后台执行离线 AI 导演 2.0（真实音频 VAD 校准 + J/L-Cut + SFX + 音乐骤停）...";
    setAiStatusText(msg);
    onBgTaskChange?.("ai_director", {
      label: "离线 AI 精剪 2.0",
      detail: msg,
      targetTab: "edit",
    });
    try {
      if (!plan) {
        await onRunScript("构建粗剪时间线计划", "edit_plan", ["build", snapshot.project_dir]);
      }
      const args = [
        "auto-edl",
        planPath,
        "--project-dir",
        snapshot.project_dir,
        "--style",
        aiStyle,
        aiEnableJlCut ? "--jl-cut" : "--no-jl-cut",
        aiEnableSfx ? "--sfx" : "--no-sfx",
        aiEnableMusicDrop ? "--music-drop" : "--no-music-drop",
        aiDynamicZoom ? "--dynamic-zoom" : "--no-dynamic-zoom",
      ];
      const res = await onRunScript("执行离线 AI 导演 2.0（5 轨全自动精剪）", "ai_director_cut", args);
      if (res.ok) {
        await onRunScript("导出 5 轨剪映草稿 (.otioz 含 J/L-Cut·SFX·音乐骤停·字幕)", "export_otioz", [
          planPath,
          "--out",
          otiozPath,
          "--project-dir",
          snapshot.project_dir,
        ]);
        await onRunScript("导出 PR 工程 (.xml)", "export_xml", [planPath, "--out", xmlPath]);
        if (aiSyncRender480p) {
          await onRunScript("同步渲染最新 480P 成片 MP4", "render-480p", [snapshot.project_dir]);
          setSelectedRenderPath("");
        }
        try {
          const savedEdl = await readTextFile(aiEdlPath);
          setEdlDraft(savedEdl);
        } catch {}
        const ts = nowDateTimeLabel();
        setAiStatusText(`[${ts}] 离线 AI 导演 2.0 已完成 5 轨编译并同步更新工程${aiSyncRender480p ? "与 480P 成片" : ""}！点击「一键导入剪映」查看效果。`);
        setJyNotice(`[${ts}] 已生成 5 轨 AI 精剪版剪映 .otioz${aiSyncRender480p ? " 并同步刷新 480P 成片预览" : ""}，可直接一键导入剪映！`);
        onNotify?.(`[${ts}] 离线 AI 精剪 2.0 已完成，工程与成片已同步更新！`);
      }
      await onRefresh();
    } finally {
      setRunningAiCut(false);
      onBgTaskChange?.("ai_director", null);
    }
  };

  // AI 导演 2.0 —— 模式 B1：导出外部 AI 协同材料包（提示词 + 带时间码抽帧接触表，零 API 费）
  const handlePrepareExternalPackage = async () => {
    setRunningAiCut(true);
    setAiStatusText("正在生成带时间码接触表与 AI 剪辑导演提示词包...");
    try {
      if (!plan) {
        await onRunScript("构建粗剪时间线计划", "edit_plan", ["build", snapshot.project_dir]);
      }
      const res = await onRunScript("打包外部 AI 精剪材料（抽帧图 + VAD 提示词）", "ai_director_cut", [
        "prepare",
        planPath,
        "--project-dir",
        snapshot.project_dir,
        "--style",
        aiStyle,
      ]);
      if (res.ok) {
        const md = await readTextFile(aiPromptPath);
        await navigator.clipboard.writeText(md);
        setShowExternalEdl(true);
        setAiStatusText(
          "已复制完整《AI 剪辑导演提示词》到剪贴板！请将它连同 04_edit/ai_cut/frames_*.jpg 抽帧图发给外部 AI（如 Antigravity / Gemini），把 AI 回复的 JSON 粘贴到下方即可编译成 5 轨剪映草稿。"
        );
      }
    } finally {
      setRunningAiCut(false);
    }
  };

  // AI 导演 2.0 —— 模式 B2：将外部 AI 返回的 EDL JSON 编译为 5 轨剪映工程
  const handleCompileExternalEdl = async () => {
    if (!edlDraft.trim()) {
      setAiStatusText("请先在下方文本框粘贴外部 AI 输出的 cut_edl.json（支持直接粘贴含 ```json 代码块的完整回复）。");
      return;
    }
    setRunningAiCut(true);
    setAiStatusText("正在校验并编译你的 AI 导演剪辑单 (cut_edl.json) 为 5 轨剪映工程...");
    try {
      await writeTextFile(aiEdlPath, edlDraft);
      const res = await onRunScript("编译外部 AI 导演剪辑单 (EDL → 5 轨时间线)", "ai_director_cut", [
        "apply",
        planPath,
        "--edl",
        aiEdlPath,
        "--project-dir",
        snapshot.project_dir,
      ]);
      if (res.ok) {
        await onRunScript("导出 5 轨剪映草稿 (.otioz)", "export_otioz", [
          planPath,
          "--out",
          otiozPath,
          "--project-dir",
          snapshot.project_dir,
        ]);
        await onRunScript("导出 PR 工程 (.xml)", "export_xml", [planPath, "--out", xmlPath]);
        if (aiSyncRender480p) {
          await onRunScript("同步渲染最新 480P 成片 MP4", "render-480p", [snapshot.project_dir]);
          setSelectedRenderPath("");
        }
        const ts = nowDateTimeLabel();
        setAiStatusText(`[${ts}] 外部 AI 剪辑单编译成功！已同步生成 5 轨剪映 .otioz、PR .xml${aiSyncRender480p ? " 与 480P 成片" : ""}。`);
        setJyNotice(`[${ts}] 已根据你的外部 AI 导演 EDL 编译生成 5 轨剪映 .otioz${aiSyncRender480p ? " 并刷新 480P 成片" : ""}！`);
      }
      await onRefresh();
    } finally {
      setRunningAiCut(false);
    }
  };

  const handleRestoreRawCut = async () => {
    setRunningAiCut(true);
    try {
      const res = await onRunScript("还原原始粗剪时间线", "ai_director_cut", ["restore", planPath]);
      if (res.ok) {
        await onRunScript("重新导出原始粗剪版剪映草稿 (.otioz)", "export_otioz", [
          planPath,
          "--out",
          otiozPath,
          "--project-dir",
          snapshot.project_dir,
        ]);
        await onRunScript("重新导出原始粗剪版 PR 工程 (.xml)", "export_xml", [planPath, "--out", xmlPath]);
        if (aiSyncRender480p) {
          await onRunScript("同步渲染原始粗剪版 480P 成片 MP4", "render-480p", [snapshot.project_dir]);
          setSelectedRenderPath("");
        }
        const ts = nowDateTimeLabel();
        setAiStatusText(`[${ts}] 已还原原始粗剪时间线并同步更新工程与成片。`);
        setJyNotice(`[${ts}] 已还原原始粗剪时间线并同步更新工程与成片。`);
      }
      await onRefresh();
    } finally {
      setRunningAiCut(false);
    }
  };

  const handleImportMusic = async () => {
    const files = await pickFiles("选择下载好的配乐音频（文件名以配乐编号开头，如 C01_开场.mp3）", [
      { name: "音频文件", extensions: ["mp3", "wav", "flac", "m4a"] },
    ]);
    if (files.length === 0) return;
    await copyFilesToDir(files, inboxDir);
    await onRefresh();
  };

  const handleMusicConform = async () => {
    await onRunScript("解析配乐锚点到时间线", "edit_plan", [
      "music",
      planPath,
      "--cues",
      cuesPath,
      "--inbox",
      inboxDir,
    ]);
    await onRunScript("自动响度规范化、对话闪避与对轨渲染", "music_conform", [
      "conform",
      planPath,
      "--out-dir",
      conformedDir,
    ]);
    await onRefresh();
  };

  const handleSaveCueSheet = async () => {
    setSavingCue(true);
    try {
      await writeTextFile(joinPath(snapshot.project_dir, "05_music", "cue_sheet.md"), cueDraft);
      await onRefresh();
    } finally {
      setSavingCue(false);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-[1440px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">粗剪配乐与最终交付（剪映草稿 + PR 工程 + 480P 成片）</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            一键导出剪映专业版 12.0+ OTIO 草稿（含视频、可编辑字幕轨与对轨配乐）、Premiere Pro XML 工程与 480P 成品 MP4；「样片转高清」为非必须项，可在底部按需启用或跳过。
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => openInExplorer(joinPath(snapshot.project_dir, "04_edit"))}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 剪辑与成片目录
          </button>
          <button
            onClick={() => openInExplorer(joinPath(snapshot.project_dir, "05_music"))}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <Music className="w-3.5 h-3.5 text-indigo-400" /> 配乐目录
          </button>
        </div>
      </div>

      {/* 区块 0（核心主角）：最终交付中心 —— 480P 成片 MP4 + 剪辑工程文件 */}
      <div className="rounded-2xl bg-gradient-to-br from-[#131f24] via-[#141825] to-[#141822] border border-emerald-400/30 p-5 space-y-4 shadow-lg shadow-emerald-950/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <PackageCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                最终交付中心：剪映草稿 (.otioz) + PR 工程 (.xml) + 480P 成片 MP4
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                自动拼接 480p 样片并混入已对轨配乐，同步打包剪映专业版 12.0+ 草稿（含视频/配乐/字幕轨）与 Premiere Pro XML（无需等待转高清）。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoSkipS10}
                onChange={(e) => setAutoSkipS10(e.target.checked)}
                className="rounded border-white/20 bg-black/40 accent-emerald-500"
              />
              出片后自动跳过阶段10（转高清）
            </label>
            <button
              onClick={handleDeliver480pBundle}
              disabled={rendering480p}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 text-xs font-semibold text-white shadow-lg shadow-emerald-600/25 flex items-center gap-1.5 transition"
            >
              <Film className="w-4 h-4" />
              {rendering480p ? "正在生成成片与工程..." : "一键导出成片 + 剪映/PR 工程"}
            </button>
          </div>
        </div>

        {jyNotice && (
          <div className="text-xs text-cyan-200 bg-cyan-500/15 border border-cyan-400/35 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>{jyNotice}</span>
            </span>
            <button
              onClick={() => setJyNotice("")}
              className="text-[11px] text-cyan-300/80 hover:text-white shrink-0"
            >
              关闭
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
          {/* 左：480P 成片视频预览 */}
          <div className="lg:col-span-6 rounded-xl bg-[#0c1018] border border-white/10 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-emerald-300 flex items-center gap-1.5">
                <Film className="w-3.5 h-3.5" /> 480P 成片视频 ({renders.length})
              </span>
              {renders[0] && (
                <button
                  onClick={() => openInExplorer(renders[0].path)}
                  className="text-[11px] text-indigo-300 hover:underline flex items-center gap-1"
                >
                  打开所在文件夹 <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>
            {renders.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                尚未合成 480P 成片，点击右上角「一键导出成片 + 剪映/PR 工程」即可秒级生成。
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center gap-3">
                {activeRender && (
                  <video
                    key={`${activeRender.path}_${activeRender.mtime}`}
                    src={mediaUrl(activeRender.path, activeRender.mtime)}
                    controls
                    className="max-h-56 rounded-lg bg-black border border-white/10"
                  />
                )}
                <div className="flex-1 min-w-0 space-y-1.5 w-full max-h-56 overflow-y-auto pr-0.5">
                  {renders.map((r, idx) => {
                    const isPlaying = activeRender?.path === r.path;
                    const isNewest = idx === 0;
                    return (
                      <div
                        key={r.path}
                        onClick={() => setSelectedRenderPath(r.path)}
                        className={`px-2.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                          isPlaying
                            ? "bg-emerald-500/15 border-emerald-400/50"
                            : "bg-white/[0.03] border-white/10 hover:border-white/20"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            {isNewest && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200 text-[10px] font-semibold shrink-0">
                                最新
                              </span>
                            )}
                            <span className="text-slate-100 truncate font-medium">{r.name}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                            {(r.size / 1024 / 1024).toFixed(2)} MB · {formatDateTime(r.mtime)}
                          </div>
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openInExplorer(r.path);
                          }}
                          className="px-2 py-1 rounded bg-white/10 hover:bg-white/15 text-[10px] text-slate-200 shrink-0"
                        >
                          定位
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 右：剪辑工程文件（剪映 OTIO + Premiere Pro XML） */}
          <div className="lg:col-span-6 rounded-xl bg-[#0c1018] border border-white/10 p-3.5 flex flex-col justify-between gap-3">
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-cyan-300 flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5" /> 剪映 / PR 剪辑工程 ({exportFiles.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => handleExportOtioz(true)}
                    disabled={exportingJy}
                    className="px-2.5 py-1 rounded-md bg-gradient-to-r from-cyan-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 disabled:opacity-50 text-[11px] font-medium text-white flex items-center gap-1"
                  >
                    <Clapperboard className="w-3 h-3" />
                    {exportingJy ? "生成中..." : "一键导入剪映"}
                  </button>
                  <button
                    onClick={() => handleExportOtioz(false)}
                    disabled={exportingJy}
                    className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/15 disabled:opacity-50 text-[11px] text-slate-200"
                  >
                    导出 .otioz
                  </button>
                  <button
                    onClick={handleExportXml}
                    className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/15 text-[11px] text-slate-200"
                  >
                    导出 PR XML
                  </button>
                </div>
              </div>

              {exportFiles.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">
                  暂无工程文件，点击「一键导入剪映」可直接打包 .otioz（含视频/配乐/字幕轨）并拉起剪映专业版 12.0+。
                </div>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                  {exportFiles.map((ef) => {
                    const isOtioz = ef.ext === ".otioz";
                    const isFresh = latestExportMtime > 0 && Math.abs((ef.mtime || 0) - latestExportMtime) <= 15;
                    return (
                      <div
                        key={ef.path}
                        className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 text-xs ${
                          isOtioz
                            ? "bg-cyan-500/10 border-cyan-400/30"
                            : "bg-amber-500/10 border-amber-400/25"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                                isOtioz
                                  ? "bg-cyan-500/25 text-cyan-200"
                                  : "bg-amber-500/25 text-amber-200"
                              }`}
                            >
                              {isOtioz ? "剪映 OTIO" : "PR XML"}
                            </span>
                            {isFresh && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200 text-[10px] font-semibold shrink-0">
                                最新
                              </span>
                            )}
                            <span className={`font-medium truncate ${isOtioz ? "text-cyan-100" : "text-amber-100"}`}>
                              {ef.name}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                            {formatDateTime(ef.mtime)} ·{" "}
                            {isOtioz
                              ? `剪映 12.0+ 草稿（${(ef.size / 1024 / 1024).toFixed(1)} MB）`
                              : `PR XML（${(ef.size / 1024).toFixed(0)} KB）`}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {isOtioz && (
                            <button
                              onClick={() => handleImportExistingOtioz(ef.path)}
                              className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-[11px] font-medium text-white"
                            >
                              导入剪映
                            </button>
                          )}
                          <button
                            onClick={() => openInExplorer(ef.path)}
                            className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] text-white"
                          >
                            打开位置
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="text-[11px] text-slate-400 border-t border-white/10 pt-2.5 flex items-center justify-between">
              <span>
                阶段 10（样片转高清）：
                <span className="text-slate-200 font-medium ml-1">
                  {s10Status === "skipped" ? "已跳过（采用 480P 交付）" : s10Status === "done" ? "已完成高清" : "可选未启用"}
                </span>
              </span>
              {s10Status !== "skipped" && s10Status !== "done" && (
                <button
                  onClick={handleSkipStage10}
                  className="text-emerald-300 hover:underline"
                >
                  直接标为跳过（结束全流程）
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 区块 1：内置 Suno 账号直连创作台 */}
      <div className="rounded-2xl bg-gradient-to-br from-[#161c2c] to-[#131722] border border-indigo-400/25 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 flex items-center justify-center shadow-lg shadow-amber-500/20">
              <Disc3 className="w-5 h-5 text-white" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Suno 配乐创作工作台（半自动接管 + API 全自动双模式）</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                半自动：打开内置 Suno 窗挑歌点下载即自动对轨出工程；全自动：在系统设置配置 Suno API 后可直接点「API 一键生成并落轨」。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleToggleAutoCatch}
              className={`px-3 py-2 rounded-xl text-xs font-medium border flex items-center gap-1.5 transition ${
                autoCatch
                  ? "bg-emerald-500/20 text-emerald-200 border-emerald-500/40"
                  : "bg-white/5 text-slate-300 border-white/10 hover:bg-white/10"
              }`}
            >
              <Radio className={`w-3.5 h-3.5 ${autoCatch ? "text-emerald-400 animate-pulse" : "text-slate-500"}`} />
              {autoCatch ? `自动接管下载中（归档为 ${activeCueId}_）` : "开启自动接收下载"}
            </button>
            <button
              onClick={handleOpenSuno}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 hover:from-amber-400 hover:to-rose-400 text-xs font-semibold text-white shadow-lg shadow-amber-500/20 flex items-center gap-1.5 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" /> 打开内置 Suno 创作窗
            </button>
            <button
              onClick={handleOpenSunoExternal}
              title="如果系统代理仅对 Chrome/Edge 生效，可用系统浏览器打开，同样支持自动接管下载入库"
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5 transition"
            >
              <ExternalLink className="w-3.5 h-3.5 text-amber-300" /> 用系统浏览器打开
            </button>
            <button
              onClick={onJumpSettings}
              className={`px-3 py-2 rounded-xl text-xs border flex items-center gap-1.5 transition ${
                hasSunoApi
                  ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-200 hover:bg-emerald-500/25"
                  : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
              }`}
            >
              <Zap className="w-3.5 h-3.5 text-amber-400" />
              {hasSunoApi ? "Suno API 已就绪" : "配置 Suno API"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-300 bg-[#0d111a] border border-white/10 rounded-xl px-3.5 py-2">
          <label className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoConformAfterMusic}
              onChange={(e) => setAutoConformAfterMusic(e.target.checked)}
              className="rounded border-white/20 bg-black/40 accent-emerald-500"
            />
            配乐下载 / API 生成后，自动完成「对轨混音 → 更新剪映/PR 工程」
          </label>
          {autoConformAfterMusic && (
            <label className="flex items-center gap-1.5 cursor-pointer select-none text-cyan-200">
              <input
                type="checkbox"
                checked={autoPushJyAfterMusic}
                onChange={(e) => setAutoPushJyAfterMusic(e.target.checked)}
                className="rounded border-white/20 bg-black/40 accent-cyan-500"
              />
              并自动唤起剪映专业版导入（需剪映停留在首页）
            </label>
          )}
        </div>

        {autoCatch && watchDirText && (
          <div className="text-[11px] text-emerald-300/90 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3.5 py-2">
            已开启自动捕获：在 Suno 中点击下载音频到 <span className="font-mono">{watchDirText}</span> 后，将自动重命名为{" "}
            <span className="font-mono font-semibold">{activeCueId}_原文件名.mp3</span> 并移入项目配乐收件箱。
          </div>
        )}

        {importNotice && (
          <div className="text-xs text-emerald-200 bg-emerald-500/15 border border-emerald-400/35 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{importNotice}</span>
          </div>
        )}

        {parsedCues.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {parsedCues.map((cue) => {
              const selected = activeCueId === cue.id;
              return (
                <div
                  key={cue.id}
                  onClick={() => setActiveCueId(cue.id)}
                  className={`rounded-xl p-3.5 border cursor-pointer transition space-y-2.5 ${
                    selected
                      ? "bg-indigo-500/15 border-indigo-400/50"
                      : "bg-[#0e121b] border-white/10 hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded bg-indigo-500/25 text-indigo-200 font-mono text-xs font-semibold">
                        {cue.id}
                      </span>
                      <span className="text-xs font-semibold text-white truncate">{cue.title}</span>
                      {selected && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/30">
                          当前接收目标
                        </span>
                      )}
                    </div>
                    {cue.hasAudio ? (
                      <span className="text-[11px] text-emerald-400 flex items-center gap-1 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" /> 已入库
                      </span>
                    ) : (
                      <span className="text-[11px] text-amber-300 shrink-0">待生成</span>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-400">
                    时间锚点：{cue.anchorText} · 请在 Suno 开启 <span className="text-slate-200">Instrumental（纯音乐）</span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSunoApiGenerate(cue);
                      }}
                      disabled={apiGenCueId !== ""}
                      title={hasSunoApi ? "调用已配置的 Suno API 全自动生成并落轨" : "需先在系统设置填写 Suno API 地址与 Key"}
                      className="px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-amber-600 to-rose-600 hover:from-amber-500 hover:to-rose-500 disabled:opacity-45 text-[11px] font-medium text-white flex items-center gap-1"
                    >
                      {apiGenCueId === cue.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Zap className="w-3 h-3" />
                      )}
                      {apiGenCueId === cue.id ? "API 生成中..." : "API 一键生成并落轨"}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        copyText(`${cue.id}_style`, cue.style);
                      }}
                      disabled={!cue.style}
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-[11px] font-medium text-white flex items-center gap-1"
                    >
                      {copiedKey === `${cue.id}_style` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === `${cue.id}_style` ? "已复制风格词" : "一键复制风格词 (Style)"}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        copyText(`${cue.id}_exclude`, cue.exclude);
                      }}
                      disabled={!cue.exclude}
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40 text-[11px] text-slate-200 flex items-center gap-1"
                    >
                      {copiedKey === `${cue.id}_exclude` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      {copiedKey === `${cue.id}_exclude` ? "已复制排除词" : "复制排除词 (Exclude)"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 区块 2：AI 导演精剪 2.0（双模 EDL + 5 轨剪映 OTIO 编译器） */}
      <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white flex items-center gap-2">
              <Scissors className="w-4 h-4 text-violet-400" /> AI 导演精剪 2.0（双模 EDL + 5 轨 OTIO 编译）
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              本地抽帧 + 真实音频 VAD 校准 → AI 导演决策单（内置多模态 API / 外部 AI 提示词 / 离线 2.0 三选一）→ 自动编译 5 轨剪映草稿（主视频变速推拉 + 字幕 + J/L-Cut 人声 + SFX 音效 + 音乐骤停）。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => handleBuildPlan(false)}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
            >
              1. 构建粗剪计划
            </button>
            <button
              onClick={handleRipplePlan}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5"
            >
              <AlignLeft className="w-3.5 h-3.5 text-cyan-400" /> 波纹对齐
            </button>
            <button
              onClick={() => handleExportOtioz(true)}
              disabled={exportingJy}
              className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-medium text-white flex items-center gap-1.5"
            >
              <Clapperboard className="w-3.5 h-3.5" /> 一键导入剪映
            </button>
            <button
              onClick={() => handleExportOtioz(false)}
              disabled={exportingJy}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 text-xs text-white flex items-center gap-1.5"
            >
              <FileCode2 className="w-3.5 h-3.5 text-cyan-400" /> 导出剪映 (.otioz)
            </button>
            <button
              onClick={handleExportXml}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5"
            >
              <FileCode2 className="w-3.5 h-3.5 text-amber-400" /> 导出 PR (.xml)
            </button>
          </div>
        </div>

        {/* AI 导演 2.0 双模控制台 */}
        <div className="rounded-xl bg-gradient-to-r from-violet-950/45 via-[#121629] to-cyan-950/35 border border-violet-400/30 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-violet-200 flex items-center gap-1.5">
                <Wand2 className="w-4 h-4 text-violet-400" /> 导演风格：
              </span>
              <div className="inline-flex rounded-lg bg-[#0b0e15] border border-white/10 p-0.5 text-[11px]">
                {(
                  [
                    { id: "drama_hook", label: "竖屏爽剧强钩子" },
                    { id: "narrative", label: "现代情感电影感" },
                    { id: "fast_punch", label: "解说漫高能快切" },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setAiStyle(p.id)}
                    className={`px-2.5 py-1 rounded-md transition ${
                      aiStyle === p.id
                        ? "bg-violet-600 text-white font-medium"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={aiEnableJlCut}
                  onChange={(e) => setAiEnableJlCut(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 accent-violet-500"
                />
                J/L-Cut 声画错位
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={aiEnableSfx}
                  onChange={(e) => setAiEnableSfx(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 accent-violet-500"
                />
                短剧 SFX 音效轨
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={aiEnableMusicDrop}
                  onChange={(e) => setAiEnableMusicDrop(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 accent-violet-500"
                />
                反转音乐骤停
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={aiDynamicZoom}
                  onChange={(e) => setAiDynamicZoom(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 accent-violet-500"
                />
                变速与人脸推拉
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none text-cyan-200">
                <input
                  type="checkbox"
                  checked={aiUseVision}
                  onChange={(e) => setAiUseVision(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 accent-cyan-500"
                />
                多模态视觉看帧
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer select-none text-emerald-200">
                <input
                  type="checkbox"
                  checked={aiSyncRender480p}
                  onChange={(e) => setAiSyncRender480p(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 accent-emerald-500"
                />
                同步刷新 480P 预览成片
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleRunAiDirectorApi}
                disabled={runningAiCut}
                title={hasAiEngineReady ? `通过 ${aiEngineLabel} 自动看帧并编译 5 轨剪映工程` : "请先在系统设置选择官方 OAuth CLI 或填写 API Key"}
                className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 shadow-lg shadow-violet-600/25"
              >
                {runningAiCut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                模式 A：AI 导演一键精剪（{aiEngineLabel}）
              </button>
              <button
                onClick={handlePrepareExternalPackage}
                disabled={runningAiCut}
                className="px-3 py-1.5 rounded-lg bg-cyan-600/25 hover:bg-cyan-600/35 border border-cyan-400/35 disabled:opacity-50 text-xs font-medium text-cyan-100 flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" /> 模式 B：复制提示词 + 抽帧图给外部 AI
              </button>
              <button
                onClick={handleRunAiDirectorOffline}
                disabled={runningAiCut}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 text-xs text-slate-100 flex items-center gap-1.5"
              >
                <Wand2 className="w-3.5 h-3.5 text-emerald-400" /> 离线 5 轨智能精剪（免 API）
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setShowExternalEdl((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-300"
              >
                {showExternalEdl ? "收起 EDL 编辑器" : "粘贴外部 AI 剪辑单 (EDL)"}
              </button>
              <button
                onClick={() => openInExplorer(aiCutDir)}
                className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-300 flex items-center gap-1"
              >
                <FolderOpen className="w-3 h-3" /> 抽帧目录
              </button>
              {plan?.ai_cut && (
                <button
                  onClick={handleRestoreRawCut}
                  disabled={runningAiCut}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 disabled:opacity-50 text-[11px] text-amber-200 flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" /> 还原粗剪
                </button>
              )}
            </div>
          </div>

          {aiStatusText && (
            <div className="text-xs text-violet-100 bg-violet-500/15 border border-violet-400/30 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
              <span>{aiStatusText}</span>
              {!hasAiEngineReady && aiStatusText.includes("系统设置") && (
                <button onClick={onJumpSettings} className="text-cyan-300 hover:underline shrink-0">
                  前往系统设置 →
                </button>
              )}
            </div>
          )}

          {showExternalEdl && (
            <div className="rounded-xl bg-[#0b0e15] border border-white/10 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-300 font-medium">
                  外部 AI 剪辑决策单（粘贴 AI 返回的 `cut_edl.json` 即可直接编译成 5 轨剪映 `.otioz`）
                </span>
                <button
                  onClick={handleCompileExternalEdl}
                  disabled={runningAiCut || !edlDraft.trim()}
                  className="px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-xs font-medium text-white flex items-center gap-1.5"
                >
                  <FileCode2 className="w-3.5 h-3.5" /> 编译为 5 轨剪映工程
                </button>
              </div>
              <textarea
                rows={8}
                value={edlDraft}
                onChange={(e) => setEdlDraft(e.target.value)}
                placeholder='点上方「模式 B：复制提示词 + 抽帧图给外部 AI」，将提示词和 04_edit/ai_cut/frames_*.jpg 发给 AI 后，把 AI 回复的 JSON 代码块直接粘贴到这里...'
                className="w-full rounded-lg bg-[#07090e] border border-white/10 p-2.5 text-[11px] font-mono text-slate-200 leading-relaxed focus:outline-none focus:border-violet-400"
              />
            </div>
          )}
        </div>

        {!plan ? (
          <div className="rounded-xl border border-dashed border-white/15 py-10 text-center text-xs text-slate-400">
            尚未生成粗剪时间线计划。完成阶段 7 样片入库后点击「1. 构建粗剪计划」。
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 bg-[#0d1017] px-4 py-2.5 rounded-xl border border-white/5">
              <span>时间线：{plan.timeline?.name}</span>
              <span>画布：{plan.timeline?.width}×{plan.timeline?.height}</span>
              <span>子镜头：{plan.video?.length || 0} 刀</span>
              <span>配乐：{plan.music?.length || 0} 轨</span>
              {plan.voice_stems?.length > 0 && (
                <span className="text-cyan-300">J/L-Cut 独立人声：{plan.voice_stems.length} 段</span>
              )}
              {plan.sfx?.length > 0 && (
                <span className="text-amber-300">AI 音效 SFX：{plan.sfx.length} 处</span>
              )}
              {plan.music_drops?.length > 0 && (
                <span className="text-rose-300">音乐骤停：{plan.music_drops.length} 处</span>
              )}
              {plan.ai_cut && (
                <span className="px-2 py-0.5 rounded-full bg-violet-500/20 border border-violet-400/35 text-violet-200 text-[11px]">
                  {plan.ai_cut.preset_label}：{plan.ai_cut.original_duration_sec}s → {plan.ai_cut.result_duration_sec}s（裁气口 {plan.ai_cut.trimmed_sec}s）
                </span>
              )}
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-2">
              {(plan.video || []).map((clip: any) => (
                <div
                  key={clip.id}
                  title={clip.director_reason || clip.id}
                  className={`min-w-[170px] rounded-lg border p-2.5 shrink-0 ${
                    clip.cut_reason === "punch_in"
                      ? "bg-violet-500/15 border-violet-400/40"
                      : "bg-indigo-500/15 border-indigo-400/30"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-mono font-semibold text-indigo-200">{clip.id}</span>
                    {clip.ai_effect && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-violet-500/25 text-violet-200 truncate max-w-[105px]">
                        {clip.ai_effect}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono mt-1">
                    {Number(clip.src_in).toFixed(2)}s – {Number(clip.src_out).toFixed(2)}s
                  </div>
                  <div className="text-[10px] text-slate-500 truncate mt-0.5">
                    {clip.director_reason || `${clip.frames} 帧`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 区块 3：音乐收件箱对轨 + 完整配乐单编辑 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white">音乐收件箱与自动对轨混音</h3>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={handleImportMusic}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-white flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5 text-indigo-400" /> 手动导入音乐
              </button>
              <button
                onClick={handleMusicConform}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
              >
                执行自动对轨
              </button>
              <button
                onClick={handleExportAllProjects}
                disabled={exportingJy}
                className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 disabled:opacity-50 text-xs text-emerald-200"
              >
                更新剪映/PR 带配乐工程
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] text-slate-400">
              待对轨音乐收件箱（{snapshot.files.music_inbox.length} 首）
            </div>
            {snapshot.files.music_inbox.length === 0 ? (
              <div className="text-xs text-slate-500 bg-[#0d1017] rounded-lg p-3 border border-white/5">
                点上方「打开内置 Suno 创作窗」生成并下载音乐（会自动捕获归档到这里），或手动点「手动导入音乐」。
              </div>
            ) : (
              <div className="space-y-1.5">
                {snapshot.files.music_inbox.map((f) => (
                  <div key={f.path} className="px-3 py-2 rounded-lg bg-[#0d1017] border border-white/10 flex items-center justify-between text-xs">
                    <span className="text-slate-200 truncate">{f.name}</span>
                    <audio controls src={mediaUrl(f.path)} className="h-7 max-w-[200px]" />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t border-white/10">
            <div className="text-[11px] text-emerald-300 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> 对轨成品音轨（{snapshot.files.music_conformed.length} 条 WAV）
            </div>
            {snapshot.files.music_conformed.length === 0 ? (
              <div className="text-xs text-slate-500">音乐入库后点上方「执行自动对轨」，将在此直接试听成品混音。</div>
            ) : (
              snapshot.files.music_conformed.map((f) => (
                <div key={f.path} className="px-3 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between text-xs">
                  <span className="text-emerald-200 truncate">{f.name}</span>
                  <audio controls src={mediaUrl(f.path)} className="h-7 max-w-[200px]" />
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Music className="w-4 h-4 text-amber-400" /> 完整配乐单文档 (cue_sheet.md)
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleSaveCueSheet}
                disabled={savingCue}
                className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-xs text-white flex items-center gap-1"
              >
                <Save className="w-3 h-3" /> {savingCue ? "保存中" : "保存"}
              </button>
              <button
                onClick={() => copyText("full_cue", cueDraft)}
                className="px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/10 text-xs text-slate-200 flex items-center gap-1"
              >
                {copiedKey === "full_cue" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === "full_cue" ? "已复制" : "复制全文"}
              </button>
            </div>
          </div>
          <textarea
            rows={12}
            value={cueDraft}
            onChange={(e) => setCueDraft(e.target.value)}
            placeholder="尚未生成配乐单（可在「混合智能引擎」中选择阶段 7b 自动生成，或直接在此编写并保存）..."
            className="flex-1 rounded-xl bg-[#0b0e15] border border-white/10 p-3 text-xs font-mono text-slate-300 leading-relaxed resize-none focus:outline-none focus:border-indigo-400"
          />
        </div>
      </div>

      {/* 区块 4（折叠可选）：阶段 10 样片转高清 */}
      <div className="rounded-2xl bg-[#121620] border border-white/10 overflow-hidden">
        <button
          onClick={() => setShowOptionalHd((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-white/[0.02] transition"
        >
          <div className="flex items-center gap-2">
            {showOptionalHd ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
            <Sparkles className="w-4 h-4 text-slate-400" />
            <span className="text-xs font-semibold text-slate-200">
              可选进阶：阶段 10 · 样片转高清成片（非必须项，按需手动展开）
            </span>
          </div>
          <span className="text-[11px] text-slate-400">
            {s10Status === "skipped" ? "已跳过" : s10Status === "done" ? "已完成" : "可跳过"}
          </span>
        </button>

        {showOptionalHd && (
          <div className="px-5 pb-4 pt-1 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              仅当你额外需要 1080p/4K 高清版本时使用：将高清视频放入 <code>03_video/finals/</code> 后点右侧按钮重连或重建工程。
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => handleBuildPlan(true)}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-slate-200"
              >
                用高清成片重建时间线
              </button>
              <button
                onClick={handleExportAllProjects}
                disabled={exportingJy}
                className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/30 disabled:opacity-50 text-xs text-emerald-200"
              >
                导出高清剪映/PR 工程
              </button>
              <button
                onClick={handleSkipStage10}
                className="px-3 py-1.5 rounded-lg bg-slate-500/20 hover:bg-slate-500/30 text-xs text-slate-200"
              >
                标记跳过阶段 10
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
