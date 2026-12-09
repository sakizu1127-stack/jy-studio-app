import React, { useEffect, useMemo, useState } from "react";
import {
  FileText,
  Film,
  Play,
  RotateCcw,
  Camera,
  Save,
  FolderOpen,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Upload,
  Grid,
  Coins,
  Clock,
  Layers,
  Clapperboard,
  BookOpen,
} from "lucide-react";
import {
  JOB_STATUS_LABELS,
  type CmdResult,
  type FileItem,
  type ManifestJob,
  type ProjectSnapshot,
} from "../types/pipeline";
import {
  copyFilesToDir,
  joinPath,
  mediaUrl,
  openInExplorer,
  pickFiles,
  readTextFile,
  writeTextFile,
} from "../services/tauri";

interface VideoPageProps {
  snapshot: ProjectSnapshot | null;
  onRefresh: () => Promise<void>;
  onRunScript: (title: string, script: string, args: string[]) => Promise<CmdResult>;
}

interface ExtendedJob extends ManifestJob {
  submitted_quote?: number;
  scene?: string;
}

/** 从文件名或任务 ID 中解析分集编号（如 E1S2_SEG01 -> E1，EP03_xxx -> E3） */
function extractEpisodeId(text: string): string | null {
  if (!text) return null;
  const m = text.match(/(?:^|[^A-Za-z0-9])E(?:P)?0*(\d+)(?:S\d+|_|\b)/i);
  if (m) return `E${parseInt(m[1], 10)}`;
  const mCn = text.match(/第\s*0*(\d+)\s*集/);
  if (mCn) return `E${parseInt(mCn[1], 10)}`;
  return null;
}

function episodeNum(ep: string): number {
  const m = ep.match(/^E(\d+)$/i);
  return m ? parseInt(m[1], 10) : 9999;
}

function calcJobCredits(job: ExtendedJob): number {
  const unit =
    typeof job.submitted_quote === "number" && job.submitted_quote > 0
      ? job.submitted_quote
      : typeof job.quote === "number" && job.quote > 0
      ? job.quote
      : 0;
  const attempts = typeof job.attempts === "number" && job.attempts > 0 ? job.attempts : 0;
  // 若已提交/完成则按 attempts * unit 计算实际已耗；否则按预估 unit
  if (attempts > 0) return Math.round(unit * attempts);
  if (job.status === "done" || job.status === "accepted" || job.status === "submitted") {
    return Math.round(unit);
  }
  return 0;
}

function calcJobEstimated(job: ExtendedJob): number {
  if (typeof job.quote === "number" && job.quote > 0) return Math.round(job.quote);
  if (typeof job.submitted_quote === "number" && job.submitted_quote > 0) return Math.round(job.submitted_quote);
  return 0;
}

export const VideoPage: React.FC<VideoPageProps> = ({ snapshot, onRefresh, onRunScript }) => {
  const [selectedEpisode, setSelectedEpisode] = useState<string>("ALL");
  const [docCategory, setDocCategory] = useState<"segments" | "global">("segments");
  const [selectedDoc, setSelectedDoc] = useState<FileItem | null>(null);
  const [docContent, setDocContent] = useState<string>("");
  const [savingDoc, setSavingDoc] = useState(false);

  const [selectedVideo, setSelectedVideo] = useState<FileItem | null>(null);
  const [viewMode, setViewMode] = useState<"samples" | "finals">("samples");
  const [directorEpisodes, setDirectorEpisodes] = useState<string[]>([]);
  const [onlyProducedEps, setOnlyProducedEps] = useState<boolean>(true);

  // 1. 解析 manifest.json 里的所有分段任务（兼容数组与对象两种结构）
  const allVideoJobs = useMemo<ExtendedJob[]>(() => {
    const raw = (snapshot?.manifest as any)?.jobs;
    const list: ExtendedJob[] = Array.isArray(raw) ? raw : raw ? Object.values(raw) : [];
    return list
      .filter((j) => j && (j.kind === "segment" || j.kind === "final"))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [snapshot]);

  const segmentJobs = useMemo(
    () => allVideoJobs.filter((j) => j.kind === "segment"),
    [allVideoJobs]
  );

  const jobBySegId = useMemo(() => {
    const map: Record<string, ExtendedJob> = {};
    for (const j of segmentJobs) {
      map[j.id] = j;
    }
    return map;
  }, [segmentJobs]);

  // 2. 自动扫描导演稿里出现的全部集数（如 第1集 ~ 第26集）
  useEffect(() => {
    let alive = true;
    const mainDirector =
      snapshot?.files.director.find((d) => d.name.includes("导演稿")) ||
      snapshot?.files.director[0];
    if (!mainDirector) {
      setDirectorEpisodes([]);
      return;
    }
    readTextFile(mainDirector.path)
      .then((text) => {
        if (!alive) return;
        const set = new Set<string>();
        const re = /^#{1,3}\s*第\s*0*(\d+)\s*集/gm;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
          set.add(`E${parseInt(m[1], 10)}`);
        }
        setDirectorEpisodes(Array.from(set).sort((a, b) => episodeNum(a) - episodeNum(b)));
      })
      .catch(() => {
        if (alive) setDirectorEpisodes([]);
      });
    return () => {
      alive = false;
    };
  }, [snapshot?.files.director]);

  // 3. 汇总所有分集的统计信息（已制作集 vs 导演稿规划集）
  const episodeStats = useMemo(() => {
    const map: Record<
      string,
      {
        ep: string;
        sampleCount: number;
        finalCount: number;
        promptCount: number;
        jobCount: number;
        doneCount: number;
        durationSec: number;
        sampleCredits: number;
        finalCredits: number;
        estimatedCredits: number;
        hasContent: boolean;
      }
    > = {};

    const ensure = (ep: string) => {
      if (!map[ep]) {
        map[ep] = {
          ep,
          sampleCount: 0,
          finalCount: 0,
          promptCount: 0,
          jobCount: 0,
          doneCount: 0,
          durationSec: 0,
          sampleCredits: 0,
          finalCredits: 0,
          estimatedCredits: 0,
          hasContent: false,
        };
      }
      return map[ep];
    };

    for (const ep of directorEpisodes) ensure(ep);

    for (const f of snapshot?.files.samples || []) {
      const ep = extractEpisodeId(f.stem) || "OTHER";
      const s = ensure(ep);
      s.sampleCount += 1;
      s.hasContent = true;
    }
    for (const f of snapshot?.files.finals || []) {
      const ep = extractEpisodeId(f.stem) || "OTHER";
      const s = ensure(ep);
      s.finalCount += 1;
      s.hasContent = true;
    }
    for (const f of snapshot?.files.video_prompts || []) {
      const ep = extractEpisodeId(f.stem) || "OTHER";
      const s = ensure(ep);
      s.promptCount += 1;
      s.hasContent = true;
    }
    for (const j of allVideoJobs) {
      const ep = extractEpisodeId(j.id) || extractEpisodeId(j.scene || "") || "OTHER";
      const s = ensure(ep);
      s.hasContent = true;
      const spent = calcJobCredits(j);
      if (j.kind === "final") {
        s.finalCredits += spent;
      } else {
        s.jobCount += 1;
        if (j.status === "done" || j.status === "accepted") s.doneCount += 1;
        s.durationSec += Number(j.duration || (j.settings as any)?.duration || 0);
        s.sampleCredits += spent;
        s.estimatedCredits += calcJobEstimated(j);
      }
    }

    return Object.values(map).sort((a, b) => episodeNum(a.ep) - episodeNum(b.ep));
  }, [snapshot, allVideoJobs, directorEpisodes]);

  const producedEpisodes = useMemo(
    () => episodeStats.filter((e) => e.hasContent),
    [episodeStats]
  );

  // 默认自动选中第一个已有制作内容的集（如 E1），避免进入时全集混在一起
  useEffect(() => {
    if (producedEpisodes.length > 0 && selectedEpisode === "ALL") {
      setSelectedEpisode(producedEpisodes[0].ep);
    }
  }, [producedEpisodes]);

  // 当前视图汇总统计（单集或全部）
  const activeSummary = useMemo(() => {
    const targetList =
      selectedEpisode === "ALL"
        ? producedEpisodes
        : episodeStats.filter((e) => e.ep === selectedEpisode);
    return targetList.reduce(
      (acc, cur) => ({
        sampleCount: acc.sampleCount + cur.sampleCount,
        finalCount: acc.finalCount + cur.finalCount,
        promptCount: acc.promptCount + cur.promptCount,
        jobCount: acc.jobCount + cur.jobCount,
        doneCount: acc.doneCount + cur.doneCount,
        durationSec: acc.durationSec + cur.durationSec,
        sampleCredits: acc.sampleCredits + cur.sampleCredits,
        finalCredits: acc.finalCredits + cur.finalCredits,
        estimatedCredits: acc.estimatedCredits + cur.estimatedCredits,
      }),
      {
        sampleCount: 0,
        finalCount: 0,
        promptCount: 0,
        jobCount: 0,
        doneCount: 0,
        durationSec: 0,
        sampleCredits: 0,
        finalCredits: 0,
        estimatedCredits: 0,
      }
    );
  }, [selectedEpisode, producedEpisodes, episodeStats]);

  const matchEp = (text: string) => {
    if (selectedEpisode === "ALL") return true;
    const ep = extractEpisodeId(text) || "OTHER";
    return ep === selectedEpisode;
  };

  const filteredSamples = useMemo(
    () => (snapshot?.files.samples || []).filter((f) => matchEp(f.stem)),
    [snapshot, selectedEpisode]
  );
  const filteredFinals = useMemo(
    () => (snapshot?.files.finals || []).filter((f) => matchEp(f.stem)),
    [snapshot, selectedEpisode]
  );
  const filteredPrompts = useMemo(
    () => (snapshot?.files.video_prompts || []).filter((f) => matchEp(f.stem)),
    [snapshot, selectedEpisode]
  );
  const filteredJobs = useMemo(
    () => segmentJobs.filter((j) => matchEp(j.id) || matchEp(j.scene || "")),
    [segmentJobs, selectedEpisode]
  );

  const globalDocs = useMemo(
    () => [
      ...(snapshot?.files.scripts || []).map((f) => ({ ...f, tag: "剧本" })),
      ...(snapshot?.files.director || []).map((f) => ({ ...f, tag: "导演稿" })),
    ],
    [snapshot]
  );

  const videos = viewMode === "samples" ? filteredSamples : filteredFinals;

  const loadDoc = async (doc: FileItem) => {
    setSelectedDoc(doc);
    try {
      const text = await readTextFile(doc.path);
      setDocContent(text);
    } catch (err) {
      setDocContent(`读取失败: ${String(err)}`);
    }
  };

  // 切换分集或模式时自动同步选中第一个视频和分段提示词
  useEffect(() => {
    if (!snapshot) return;
    if (videos.length > 0) {
      if (!selectedVideo || !videos.some((v) => v.path === selectedVideo.path)) {
        setSelectedVideo(videos[0]);
      }
    } else {
      setSelectedVideo(null);
    }
  }, [snapshot, viewMode, selectedEpisode, videos]);

  useEffect(() => {
    if (!snapshot) return;
    const list = docCategory === "segments" ? filteredPrompts : globalDocs;
    if (list.length > 0) {
      if (!selectedDoc || !list.some((d) => d.path === selectedDoc.path)) {
        loadDoc(list[0]);
      }
    } else if (docCategory === "segments" && globalDocs.length > 0) {
      setDocCategory("global");
    }
  }, [snapshot, selectedEpisode, docCategory]);

  const handleSaveDoc = async () => {
    if (!selectedDoc) return;
    setSavingDoc(true);
    try {
      await writeTextFile(selectedDoc.path, docContent);
      await onRefresh();
    } finally {
      setSavingDoc(false);
    }
  };

  if (!snapshot || !snapshot.state) {
    return <div className="p-8 text-sm text-slate-400">请先在「总览驾驶舱」打开一个短剧项目。</div>;
  }

  const matchingQc = selectedVideo
    ? snapshot.files.qc.find(
        (q) => q.stem.toLowerCase().startsWith(selectedVideo.stem.toLowerCase()) && q.ext !== ".json"
      )
    : undefined;

  const handleSelectVideoAndSyncPrompt = (v: FileItem) => {
    setSelectedVideo(v);
    const matchedPrompt = filteredPrompts.find((p) =>
      p.stem.toLowerCase().startsWith(v.stem.toLowerCase())
    );
    if (matchedPrompt) {
      setDocCategory("segments");
      loadDoc(matchedPrompt);
    }
  };

  const handleCreateDirectorDraft = async () => {
    const path = joinPath(snapshot.project_dir, "02_director", "导演稿_初稿.md");
    await writeTextFile(
      path,
      `# ${snapshot.state?.project.name || "短剧"} · 导演稿\n\n## 第1集\n- 本场角色状态：\n- 镜头 01：\n`
    );
    await onRefresh();
    setDocCategory("global");
    loadDoc({
      name: "导演稿_初稿.md",
      stem: "导演稿_初稿",
      rel: "导演稿_初稿.md",
      path,
      size: 0,
      mtime: Date.now() / 1000,
      ext: ".md",
    });
  };

  const handleImportVideos = async () => {
    const files = await pickFiles(
      viewMode === "samples" ? "导入 480p 样片视频" : "导入高清成片视频",
      [{ name: "视频文件", extensions: ["mp4", "mov", "mkv"] }]
    );
    if (files.length === 0) return;
    const dest =
      viewMode === "samples"
        ? joinPath(snapshot.project_dir, "03_video", "samples")
        : joinPath(snapshot.project_dir, "03_video", "finals");
    await copyFilesToDir(files, dest);
    await onRefresh();
  };

  const handleExtractTail = async (vid: FileItem) => {
    const outPath = joinPath(snapshot.project_dir, "03_video", "posmap", `${vid.stem}.tail.png`);
    await onRunScript(`抽取 ${vid.stem} 尾帧定位图`, "media", [
      "frame",
      vid.path,
      "--at",
      "tail",
      "--out",
      outPath,
    ]);
    await onRefresh();
  };

  const handleMakeQcSheet = async (vid: FileItem) => {
    const outPath = joinPath(snapshot.project_dir, "03_video", "qc", `${vid.stem}_qc.png`);
    await onRunScript(`生成 ${vid.stem} 抽帧质检图`, "media", [
      "sheet",
      vid.path,
      "--out",
      outPath,
    ]);
    await onRefresh();
  };

  const handleMarkSegmentRedo = async (segId: string) => {
    await onRunScript(`标记分段 ${segId} 重抽`, "state", [
      "job",
      "stale",
      snapshot.project_dir,
      "--id",
      segId,
      "--include-self",
      "--note",
      "审片标记重抽",
    ]);
    await onRefresh();
  };

  const visibleEpisodePills = onlyProducedEps ? producedEpisodes : episodeStats;
  const totalEpCredits = activeSummary.sampleCredits + activeSummary.finalCredits;
  const epLabel =
    selectedEpisode === "ALL"
      ? `全剧汇总 (${producedEpisodes.length} 集已出片)`
      : selectedEpisode === "OTHER"
      ? "未分集素材"
      : `第 ${episodeNum(selectedEpisode)} 集 (${selectedEpisode})`;

  return (
    <div className="p-6 space-y-4 max-w-[1440px] mx-auto">
      {/* 顶部标题栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">导演稿与分段视频工作台（阶段 3b, 6 – 7）</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            按集独立管理分段提示词、9:16 竖屏审片、单集积分消耗与任务账本；哪怕几十集也能清爽切换不拥挤。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCreateDirectorDraft}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> 新建导演稿
          </button>
          <button
            onClick={() => openInExplorer(joinPath(snapshot.project_dir, "02_director"))}
            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 导演稿目录
          </button>
          <button
            onClick={() => openInExplorer(joinPath(snapshot.project_dir, "03_video"))}
            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <Film className="w-3.5 h-3.5 text-indigo-400" /> 视频目录
          </button>
        </div>
      </div>

      {/* 分集导航 + 单集积分消耗统计卡片（专为多集长剧防拥挤设计） */}
      <div className="rounded-2xl bg-[#141822] border border-indigo-400/20 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="text-xs font-semibold text-indigo-200 flex items-center gap-1.5 shrink-0">
              <Clapperboard className="w-4 h-4 text-indigo-400" /> 分集切换
            </span>

            {/* 快速下拉选集（多达 50~100 集也能 1 秒直达） */}
            <select
              value={selectedEpisode}
              onChange={(e) => setSelectedEpisode(e.target.value)}
              className="px-2.5 py-1 rounded-lg bg-[#0b0e15] border border-indigo-400/35 text-xs font-medium text-white focus:outline-none focus:border-cyan-400"
            >
              <option value="ALL">全部集数（共 {episodeStats.length} 集 / 已出片 {producedEpisodes.length} 集）</option>
              {episodeStats.map((es) => {
                const cr = es.sampleCredits + es.finalCredits;
                const label = es.ep === "OTHER" ? "未分集素材" : `第 ${episodeNum(es.ep)} 集 (${es.ep})`;
                return (
                  <option key={es.ep} value={es.ep}>
                    {label} · {es.hasContent ? `${es.sampleCount}样片 / ${cr}积分` : "待制作"}
                  </option>
                );
              })}
            </select>

            {directorEpisodes.length > producedEpisodes.length && (
              <label className="flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer select-none ml-1 shrink-0">
                <input
                  type="checkbox"
                  checked={onlyProducedEps}
                  onChange={(e) => setOnlyProducedEps(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 accent-indigo-500"
                />
                只显示已出片集 ({producedEpisodes.length}/{episodeStats.length})
              </label>
            )}
          </div>

          {/* 当前分集实时积分与时长统计条 */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/30 flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-amber-100/80 text-[11px]">{selectedEpisode === "ALL" ? "全剧视频耗分" : "本集已耗积分"}</span>
              <span className="font-mono font-bold text-amber-200">{totalEpCredits.toLocaleString()}</span>
              {activeSummary.finalCredits > 0 && (
                <span className="text-[10px] text-amber-300/80 font-mono">
                  (样片 {activeSummary.sampleCredits} + 高清 {activeSummary.finalCredits})
                </span>
              )}
            </div>

            <div className="px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 flex items-center gap-1.5 text-[11px]">
              <Layers className="w-3.5 h-3.5 text-cyan-400" />
              <span className="text-slate-300 font-mono">
                {activeSummary.doneCount}/{activeSummary.jobCount || activeSummary.sampleCount} 段
              </span>
            </div>

            <div className="px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 flex items-center gap-1.5 text-[11px]">
              <Clock className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-slate-300 font-mono">
                {activeSummary.durationSec > 0 ? `${activeSummary.durationSec}s` : "--"}
              </span>
              {activeSummary.durationSec > 0 && totalEpCredits > 0 && (
                <span className="text-[10px] text-slate-500 font-mono">
                  (约 {(totalEpCredits / activeSummary.durationSec).toFixed(1)}分/秒)
                </span>
              )}
            </div>
          </div>
        </div>

        {/* 单行横向可滚动集数快捷胶囊（集数再多也绝不把页面撑炸） */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            onClick={() => setSelectedEpisode("ALL")}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 border transition ${
              selectedEpisode === "ALL"
                ? "bg-indigo-600 text-white border-indigo-400 shadow-sm"
                : "bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/10"
            }`}
          >
            全部 ({producedEpisodes.length}集)
          </button>
          {visibleEpisodePills.map((es) => {
            const active = selectedEpisode === es.ep;
            const cr = es.sampleCredits + es.finalCredits;
            return (
              <button
                key={es.ep}
                onClick={() => setSelectedEpisode(es.ep)}
                className={`px-2.5 py-1 rounded-lg text-[11px] whitespace-nowrap shrink-0 border flex items-center gap-1.5 transition ${
                  active
                    ? "bg-cyan-500/20 text-cyan-100 border-cyan-400/70 font-semibold shadow-sm shadow-cyan-500/20"
                    : es.hasContent
                    ? "bg-white/[0.04] text-slate-200 border-white/10 hover:border-indigo-400/40"
                    : "bg-white/[0.015] text-slate-500 border-white/5 hover:text-slate-300"
                }`}
              >
                <span>{es.ep === "OTHER" ? "其他" : `第${episodeNum(es.ep)}集`}</span>
                {es.hasContent ? (
                  <span className="text-[10px] font-mono px-1 rounded bg-black/35 text-amber-300">
                    {cr > 0 ? `${cr}分` : `${es.sampleCount}段`}
                  </span>
                ) : (
                  <span className="text-[9px] text-slate-600">待拍</span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 主工作区：左 5 栏文档编辑器 + 右 7 栏审片与账本 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* 左侧 5 列：分组清晰的「本集分段词 / 全剧剧本与导演稿」编辑器 */}
        <div className="xl:col-span-5 rounded-2xl bg-[#141822] border border-white/10 p-4 flex flex-col h-[calc(100vh-305px)] min-h-[520px]">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-1 bg-[#0b0e15] p-1 rounded-lg border border-white/10">
              <button
                onClick={() => setDocCategory("segments")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition ${
                  docCategory === "segments"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <FileText className="w-3 h-3" /> 本集分段词 ({filteredPrompts.length})
              </button>
              <button
                onClick={() => setDocCategory("global")}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition ${
                  docCategory === "global"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <BookOpen className="w-3 h-3" /> 全剧剧本/导演稿 ({globalDocs.length})
              </button>
            </div>
            {selectedDoc && (
              <button
                onClick={handleSaveDoc}
                disabled={savingDoc}
                className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-xs text-white flex items-center gap-1 shrink-0"
              >
                <Save className="w-3 h-3" /> {savingDoc ? "保存中" : "保存"}
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 pb-2.5 mb-2.5 border-b border-white/10 max-h-24 overflow-y-auto">
            {docCategory === "segments" ? (
              filteredPrompts.length === 0 ? (
                <span className="text-[11px] text-slate-500 py-1">
                  {epLabel} 暂无分段提示词（可切换到「全剧剧本/导演稿」查看该集分镜，或启动阶段 6 生成）
                </span>
              ) : (
                filteredPrompts.map((doc) => {
                  const baseId = doc.stem.replace(/\.submit$/i, "");
                  const job = jobBySegId[baseId];
                  const active = selectedDoc?.path === doc.path;
                  return (
                    <button
                      key={doc.path}
                      onClick={() => loadDoc(doc)}
                      className={`px-2.5 py-1 rounded-md text-[11px] border flex items-center gap-1.5 transition ${
                        active
                          ? "bg-cyan-500/20 text-cyan-100 border-cyan-400/60 font-medium"
                          : "bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/10"
                      }`}
                    >
                      <span className="font-mono">{baseId}</span>
                      {job && calcJobCredits(job) > 0 && (
                        <span className="text-[9px] text-amber-300 font-mono">{calcJobCredits(job)}分</span>
                      )}
                    </button>
                  );
                })
              )
            ) : (
              globalDocs.map((doc) => (
                <button
                  key={doc.path}
                  onClick={() => loadDoc(doc)}
                  className={`px-2.5 py-1 rounded-md text-[11px] border transition ${
                    selectedDoc?.path === doc.path
                      ? "bg-indigo-500/25 text-indigo-200 border-indigo-400/50"
                      : "bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/10"
                  }`}
                >
                  <span className="text-[9px] text-slate-400 mr-1">[{doc.tag}]</span>
                  {doc.name}
                </button>
              ))
            )}
          </div>

          {selectedDoc && (
            <div className="text-[10px] font-mono text-slate-500 mb-1 truncate">
              当前文件：{selectedDoc.name}
            </div>
          )}

          <textarea
            value={docContent}
            onChange={(e) => setDocContent(e.target.value)}
            placeholder="点击上方任意分段提示词、剧本或导演稿即可在线查看与编辑..."
            className="flex-1 w-full rounded-xl bg-[#0b0e15] border border-white/10 p-3 text-xs font-mono text-slate-200 leading-relaxed resize-none focus:outline-none focus:border-indigo-400"
          />
        </div>

        {/* 右侧 7 列：9:16 竖屏播放器 + 本集分段列表 + 质检图 + 本集账本 */}
        <div className="xl:col-span-7 space-y-4">
          <div className="rounded-2xl bg-[#141822] border border-white/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setViewMode("samples")}
                  className={`px-3 py-1 rounded-lg text-xs font-medium ${
                    viewMode === "samples"
                      ? "bg-indigo-600 text-white"
                      : "bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  480p 样片 ({filteredSamples.length})
                </button>
                <button
                  onClick={() => setViewMode("finals")}
                  className={`px-3 py-1 rounded-lg text-xs font-medium ${
                    viewMode === "finals"
                      ? "bg-emerald-600 text-white"
                      : "bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  高清成片 ({filteredFinals.length})
                </button>
                <button
                  onClick={handleImportVideos}
                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 flex items-center gap-1"
                >
                  <Upload className="w-3 h-3 text-indigo-400" /> 导入视频
                </button>
              </div>
              {selectedVideo && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => handleMakeQcSheet(selectedVideo)}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 flex items-center gap-1"
                  >
                    <Grid className="w-3.5 h-3.5 text-cyan-400" /> 生成质检图
                  </button>
                  <button
                    onClick={() => handleExtractTail(selectedVideo)}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 flex items-center gap-1"
                  >
                    <Camera className="w-3.5 h-3.5 text-amber-400" /> 抽尾帧定位图
                  </button>
                  <button
                    onClick={() => handleMarkSegmentRedo(selectedVideo.stem)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-[11px] text-rose-300 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> 标记重抽
                  </button>
                </div>
              )}
            </div>

            {videos.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 py-10 text-center space-y-1.5">
                <div className="text-xs text-slate-300 font-medium">{epLabel} 暂无{viewMode === "samples" ? " 480p 样片" : "高清成片"}</div>
                <div className="text-[11px] text-slate-500">
                  {selectedEpisode !== "ALL"
                    ? "该集导演稿已就绪，可直接启动阶段 6 分段提示词与阶段 7 生成，或点击上方「导入视频」。"
                    : "完成阶段 7 生成或点击上方「导入视频」后，即可在此 9:16 竖屏审片。"}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-5 flex flex-col items-center justify-center bg-black rounded-xl border border-white/10 overflow-hidden p-2">
                  {selectedVideo ? (
                    <video
                      key={`${selectedVideo.path}_${selectedVideo.mtime}`}
                      src={mediaUrl(selectedVideo.path, selectedVideo.mtime)}
                      controls
                      className="max-h-[360px] rounded-lg w-auto"
                    />
                  ) : null}
                  {selectedVideo && (
                    <div className="text-[11px] font-mono text-slate-400 mt-2 flex items-center gap-2">
                      <span>{selectedVideo.name}</span>
                      {jobBySegId[selectedVideo.stem] && calcJobCredits(jobBySegId[selectedVideo.stem]) > 0 && (
                        <span className="text-amber-300">{calcJobCredits(jobBySegId[selectedVideo.stem])} 积分</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="md:col-span-7 flex flex-col gap-3">
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {videos.map((v) => {
                      const job = jobBySegId[v.stem];
                      const segCredits = job ? calcJobCredits(job) : 0;
                      const segDur = job?.duration || (job?.settings as any)?.duration;
                      const isSel = selectedVideo?.path === v.path;
                      return (
                        <button
                          key={v.path}
                          onClick={() => handleSelectVideoAndSyncPrompt(v)}
                          className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 border transition ${
                            isSel
                              ? "bg-cyan-500/15 border-cyan-400/50 text-white shadow-sm shadow-cyan-500/15"
                              : "bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.06]"
                          }`}
                        >
                          <span className="flex items-center gap-2 font-mono truncate">
                            <Play className={`w-3 h-3 shrink-0 ${isSel ? "text-cyan-300" : "text-indigo-400"}`} />
                            <span className="truncate">{v.name}</span>
                            {segDur && <span className="text-[10px] text-slate-400 shrink-0">{segDur}s</span>}
                          </span>
                          <span className="flex items-center gap-2 shrink-0 font-mono text-[10px]">
                            {segCredits > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25">
                                {segCredits} 积分
                              </span>
                            )}
                            <span className="text-slate-500">{(v.size / 1024 / 1024).toFixed(1)} MB</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* 自动抽帧质检图预览 */}
                  <div className="rounded-xl bg-[#0b0e15] border border-white/10 p-2.5 flex-1">
                    <div className="text-[11px] text-slate-400 mb-1.5">自动抽帧质检图（核查人物数量、空间与人脸崩坏）</div>
                    {matchingQc ? (
                      <img
                        src={mediaUrl(matchingQc.path, matchingQc.mtime)}
                        alt={matchingQc.name}
                        className="w-full max-h-40 object-contain rounded"
                      />
                    ) : (
                      <div className="h-28 flex items-center justify-center text-[11px] text-slate-500">
                        该片段暂无质检图，点击上方「生成质检图」即可立即抽取。
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 本集分段任务与积分明细账本 */}
          <div className="rounded-2xl bg-[#141822] border border-white/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-white">
                {epLabel} · 分段任务与积分明细（{filteredJobs.length} 段）
              </h3>
              {filteredJobs.length > 0 && (
                <span className="text-xs font-mono text-amber-300">
                  合计已耗：{totalEpCredits.toLocaleString()} 积分
                </span>
              )}
            </div>
            {filteredJobs.length === 0 ? (
              <div className="text-xs text-slate-500 py-4 text-center">
                {epLabel} 尚未登记分段视频任务（将在阶段 6 生成分段提示词后自动按集登记）。
              </div>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {filteredJobs.map((job) => {
                  const spent = calcJobCredits(job);
                  const isActiveRow = selectedVideo?.stem === job.id;
                  return (
                    <div
                      key={job.id}
                      onClick={() => {
                        const matchedVid = videos.find((v) => v.stem === job.id);
                        if (matchedVid) handleSelectVideoAndSyncPrompt(matchedVid);
                      }}
                      className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer transition ${
                        isActiveRow
                          ? "bg-cyan-500/10 border-cyan-400/40"
                          : "bg-[#0f131c] border-white/10 hover:border-white/20"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-indigo-300">{job.id}</span>
                          {job.duration && <span className="text-[11px] text-slate-400">{job.duration} 秒</span>}
                          {job.shots && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400">
                              第 {job.shots[0]}–{job.shots[1]} 镜
                            </span>
                          )}
                          {spent > 0 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25 font-mono">
                              {spent} 积分{(job.attempts || 1) > 1 ? ` (${job.attempts}次)` : ""}
                            </span>
                          )}
                        </div>
                        {job.refs && job.refs.length > 0 && (
                          <div className="text-[10px] text-slate-500 truncate mt-0.5">
                            挂载参考资产：{job.refs.join(" · ")}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {job.status === "done" || job.status === "accepted" ? (
                          <span className="text-emerald-400 text-[11px] flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" /> {JOB_STATUS_LABELS[job.status] || job.status}
                          </span>
                        ) : job.status === "failed" || job.status === "stale" ? (
                          <span className="text-rose-400 text-[11px] flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" /> {JOB_STATUS_LABELS[job.status] || job.status}
                          </span>
                        ) : (
                          <span className="text-slate-400 text-[11px]">
                            {JOB_STATUS_LABELS[job.status] || job.status}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
