import React, { useEffect, useState } from "react";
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

export const VideoPage: React.FC<VideoPageProps> = ({ snapshot, onRefresh, onRunScript }) => {
  const [selectedDoc, setSelectedDoc] = useState<FileItem | null>(null);
  const [docContent, setDocContent] = useState<string>("");
  const [savingDoc, setSavingDoc] = useState(false);

  const [selectedVideo, setSelectedVideo] = useState<FileItem | null>(null);
  const [viewMode, setViewMode] = useState<"samples" | "finals">("samples");

  useEffect(() => {
    if (!snapshot) return;
    const docs = [...snapshot.files.director, ...snapshot.files.scripts];
    if (docs.length > 0 && !selectedDoc) {
      loadDoc(docs[0]);
    }
    const vids = viewMode === "samples" ? snapshot.files.samples : snapshot.files.finals;
    if (vids.length > 0 && !selectedVideo) {
      setSelectedVideo(vids[0]);
    }
  }, [snapshot, viewMode]);

  const loadDoc = async (doc: FileItem) => {
    setSelectedDoc(doc);
    try {
      const text = await readTextFile(doc.path);
      setDocContent(text);
    } catch (err) {
      setDocContent(`读取失败: ${String(err)}`);
    }
  };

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

  const jobs = Object.values(snapshot.manifest?.jobs || {}).filter(
    (j: ManifestJob) => j.kind === "segment"
  );
  jobs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const videos = viewMode === "samples" ? snapshot.files.samples : snapshot.files.finals;
  const matchingQc = selectedVideo
    ? snapshot.files.qc.find(
        (q) => q.stem.toLowerCase().startsWith(selectedVideo.stem.toLowerCase()) && q.ext !== ".json"
      )
    : undefined;

  const handleCreateDirectorDraft = async () => {
    const path = joinPath(snapshot.project_dir, "02_director", "导演稿_初稿.md");
    await writeTextFile(
      path,
      `# ${snapshot.state?.project.name || "短剧"} · 导演稿\n\n## 第 1 场\n- 本场角色状态：\n- 镜头 01：\n`
    );
    await onRefresh();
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

  return (
    <div className="p-6 space-y-5 max-w-[1440px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">导演稿与分段视频工作台（阶段 3b, 6 – 7）</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            对照剧本与导演稿，在线编辑分段提示词，支持 9:16 竖屏审片、一键抽帧质检、抽取尾帧定位图与标记重抽。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCreateDirectorDraft}
            className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" /> 新建导演稿
          </button>
          <button
            onClick={() => openInExplorer(`${snapshot.project_dir}\\02_director`)}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" /> 导演稿目录
          </button>
          <button
            onClick={() => openInExplorer(`${snapshot.project_dir}\\03_video`)}
            className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 flex items-center gap-1.5"
          >
            <Film className="w-3.5 h-3.5 text-indigo-400" /> 视频目录
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* 左侧 5 列：剧本与导演稿编辑器 */}
        <div className="xl:col-span-5 rounded-2xl bg-[#141822] border border-white/10 p-4 flex flex-col h-[calc(100vh-220px)]">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-indigo-400" /> 剧本 / 导演稿 / 分段提示词
            </h3>
            {selectedDoc && (
              <button
                onClick={handleSaveDoc}
                disabled={savingDoc}
                className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-xs text-white flex items-center gap-1"
              >
                <Save className="w-3 h-3" /> {savingDoc ? "保存中" : "保存文档"}
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5 pb-2.5 mb-2.5 border-b border-white/10 max-h-28 overflow-y-auto">
            {[
              ...snapshot.files.scripts.map((f) => ({ ...f, tag: "剧本" })),
              ...snapshot.files.director.map((f) => ({ ...f, tag: "导演稿" })),
              ...snapshot.files.video_prompts.map((f) => ({ ...f, tag: "分段词" })),
            ].map((doc) => (
              <button
                key={doc.path}
                onClick={() => loadDoc(doc)}
                className={`px-2 py-1 rounded text-[11px] border transition ${
                  selectedDoc?.path === doc.path
                    ? "bg-indigo-500/25 text-indigo-200 border-indigo-400/40"
                    : "bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/10"
                }`}
              >
                <span className="text-[9px] text-slate-400 mr-1">[{doc.tag}]</span>
                {doc.name}
              </button>
            ))}
          </div>

          <textarea
            value={docContent}
            onChange={(e) => setDocContent(e.target.value)}
            placeholder="点击上方任意剧本、导演稿或分段提示词文件即可在线查看与编辑..."
            className="flex-1 w-full rounded-xl bg-[#0b0e15] border border-white/10 p-3 text-xs font-mono text-slate-200 leading-relaxed resize-none focus:outline-none focus:border-indigo-400"
          />
        </div>

        {/* 右侧 7 列：9:16 竖屏播放器 + 分段列表 + 抽帧质检图 */}
        <div className="xl:col-span-7 space-y-4">
          <div className="rounded-2xl bg-[#141822] border border-white/10 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setViewMode("samples");
                    setSelectedVideo(snapshot.files.samples[0] || null);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs ${
                    viewMode === "samples"
                      ? "bg-indigo-600 text-white"
                      : "bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  480p 样片 ({snapshot.files.samples.length})
                </button>
                <button
                  onClick={() => {
                    setViewMode("finals");
                    setSelectedVideo(snapshot.files.finals[0] || null);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs ${
                    viewMode === "finals"
                      ? "bg-emerald-600 text-white"
                      : "bg-white/5 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  高清成片 ({snapshot.files.finals.length})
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
              <div className="rounded-xl border border-dashed border-white/15 py-12 text-center text-xs text-slate-400">
                {viewMode === "samples"
                  ? "暂无 480p 样片。完成阶段 7 生成或点击上方「导入视频」后，即可在此 9:16 竖屏审片。"
                  : "暂无高清成片。粗剪定稿后可在阶段 10 升级高清，或点击上方「导入视频」。"}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                <div className="md:col-span-5 flex flex-col items-center justify-center bg-black rounded-xl border border-white/10 overflow-hidden p-2">
                  {selectedVideo ? (
                    <video
                      key={selectedVideo.path}
                      src={mediaUrl(selectedVideo.path)}
                      controls
                      className="max-h-[380px] rounded-lg w-auto"
                    />
                  ) : null}
                  {selectedVideo && (
                    <div className="text-[11px] font-mono text-slate-400 mt-2">{selectedVideo.name}</div>
                  )}
                </div>

                <div className="md:col-span-7 flex flex-col gap-3">
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {videos.map((v) => (
                      <button
                        key={v.path}
                        onClick={() => setSelectedVideo(v)}
                        className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between border transition ${
                          selectedVideo?.path === v.path
                            ? "bg-indigo-500/20 border-indigo-400/40 text-white"
                            : "bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/[0.06]"
                        }`}
                      >
                        <span className="flex items-center gap-2 font-mono truncate">
                          <Play className="w-3 h-3 text-indigo-400 shrink-0" /> {v.name}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono">
                          {(v.size / 1024 / 1024).toFixed(1)} MB
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* 自动抽帧质检图预览 */}
                  <div className="rounded-xl bg-[#0b0e15] border border-white/10 p-2.5 flex-1">
                    <div className="text-[11px] text-slate-400 mb-1.5">自动抽帧质检图（核查人物数量、空间与人脸崩坏）</div>
                    {matchingQc ? (
                      <img
                        src={mediaUrl(matchingQc.path)}
                        alt={matchingQc.name}
                        className="w-full max-h-44 object-contain rounded"
                      />
                    ) : (
                      <div className="h-32 flex items-center justify-center text-[11px] text-slate-500">
                        该片段暂无质检图，点击上方「生成质检图」即可立即抽取。
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 分段任务账本 */}
          <div className="rounded-2xl bg-[#141822] border border-white/10 p-4">
            <h3 className="text-sm font-semibold text-white mb-3">
              分段任务账本（共 {jobs.length} 段）
            </h3>
            {jobs.length === 0 ? (
              <div className="text-xs text-slate-500 py-4 text-center">
                尚未登记分段视频任务（将在阶段 6 生成分段提示词后自动登记）。
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="rounded-lg bg-[#0f131c] border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-indigo-300">{job.id}</span>
                        {job.duration && <span className="text-[11px] text-slate-400">{job.duration} 秒</span>}
                        {job.shots && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400">
                            第 {job.shots[0]}–{job.shots[1]} 镜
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
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
