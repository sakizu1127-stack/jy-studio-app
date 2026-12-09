import React, { useEffect, useState } from "react";
import {
  Sparkles,
  Bot,
  Copy,
  Check,
  Send,
  Save,
  Radio,
  BookOpen,
  AlertCircle,
} from "lucide-react";
import {
  PIPELINE_STAGES,
  SKILL_CN_NAMES,
  type AppSettings,
  type ProjectSnapshot,
} from "../types/pipeline";
import { joinPath, llmChat, readSkill, readTextFile, writeTextFile } from "../services/tauri";

interface HybridAiPageProps {
  snapshot: ProjectSnapshot | null;
  settings: AppSettings;
  watching: boolean;
  initialPresetId?: string;
  onRefresh: () => Promise<void>;
  onJumpSettings: () => void;
  onBgTaskChange?: (
    id: string,
    task: { label: string; detail: string; targetTab: "overview" | "assets" | "video" | "edit" | "ai" | "settings" } | null
  ) => void;
  onNotify?: (msg: string) => void;
}

const AI_TASK_PRESETS = [
  {
    id: "S1_asset_list",
    label: "阶段1 · 从剧本提取资产清单与表格",
    skill: "jy-series-assets-pipeline",
    defaultSaveRel: "01_assets/sheets/资产清单_初稿.md",
    instruction: "请严格遵循上述技能规范，基于以下剧本提取本集场景、角色定妆与核心道具清单，并输出规范表格供门禁1确认。",
  },
  {
    id: "S2_asset_prompts",
    label: "阶段2 · 生成场景写实 / 角色 / 道具提示词",
    skill: "jy-assets-prompt",
    defaultSaveRel: "01_assets/prompts/资产提示词汇总.md",
    instruction: "请严格遵循上述技能规范，为当前项目生成场景（21:9 写实）、角色（2:3 定妆）与道具（1:1）独立生图提示词。",
  },
  {
    id: "S3b_director",
    label: "阶段3b · 编写完整导演稿与角色表演状态",
    skill: "jy-director-screenplay",
    defaultSaveRel: "02_director/导演稿_完整版.md",
    instruction: "请严格遵循上述技能规范，对以下剧本进行结构诊断并输出完整连续的导演稿（保留原台词，写清镜头视角、表演状态与剪切点）。",
  },
  {
    id: "S4_character_refine",
    label: "阶段4 · 生成角色微距质感板与三视图提示词",
    skill: "jy-character-texture-refine",
    defaultSaveRel: "01_assets/prompts/角色质感精修提示词.md",
    instruction: "请严格遵循上述技能规范，为项目角色输出 4:3 微距质感板提示词与 16:9 角色三视图提示词。",
  },
  {
    id: "S6_segment_prompts",
    label: "阶段6 · 拆分 30秒 Seedance 逐镜视频提示词",
    skill: "jy-shortdrama-30s-pipeline-v4",
    defaultSaveRel: "03_video/work/分段视频提示词.md",
    instruction: "请严格遵循上述规范，将当前导演稿按单段不超过 30 秒（9:16 样片模式）拆分为逐镜整合中文视频提示词，并标注定位帧需求。",
  },
  {
    id: "S7b_music_prompts",
    label: "阶段7b · 生成影视配乐单与 Suno 英文提示词",
    skill: "jy-ai-music-for-suno-prompt",
    defaultSaveRel: "05_music/cue_sheet.md",
    instruction: "请严格遵循上述规范，基于导演稿与分段时长输出影视配乐方案、配乐单与每条配乐的独立英文音乐提示词。",
  },
];

export const HybridAiPage: React.FC<HybridAiPageProps> = ({
  snapshot,
  settings,
  watching,
  initialPresetId,
  onRefresh,
  onJumpSettings,
  onBgTaskChange,
  onNotify,
}) => {
  const [mode, setMode] = useState<"companion" | "api">("companion");
  const [presetId, setPresetId] = useState<string>(initialPresetId || AI_TASK_PRESETS[0].id);
  const [extraNote, setExtraNote] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [saveRel, setSaveRel] = useState<string>(AI_TASK_PRESETS[0].defaultSaveRel);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (initialPresetId) {
      handleSelectPreset(initialPresetId);
      setMode("api");
    }
  }, [initialPresetId]);

  const preset = AI_TASK_PRESETS.find((p) => p.id === presetId) || AI_TASK_PRESETS[0];

  const handleSelectPreset = (id: string) => {
    setPresetId(id);
    const p = AI_TASK_PRESETS.find((x) => x.id === id);
    if (p) setSaveRel(p.defaultSaveRel);
  };

  const buildCompanionBrief = () => {
    if (!snapshot || !snapshot.state) return "";
    const st = snapshot.state;
    const stageMeta = PIPELINE_STAGES.find((s) => s.id === preset.id);
    return [
      `请继续推进精鹰全自动短剧流水线：`,
      `- 项目名称：${st.project.name}`,
      `- 项目目录：${snapshot.project_dir}`,
      `- 目标阶段：${stageMeta ? `${stageMeta.code} ${stageMeta.label}` : preset.label}（调用技能：${preset.skill}）`,
      `- 当前运行模式：${st.run_mode}`,
      `- 平台默认规格：图片 ${st.settings?.image?.model || "Seedream 5.5"} / 视频 ${st.settings?.video?.model || "Seedance 2.5 样片模式"} ${st.settings?.video?.ratio || "9:16"} ${st.settings?.video?.resolution || "480p"}`,
      `- 已有剧本文件：${snapshot.files.scripts.map((f) => f.name).join("、") || "无"}`,
      extraNote.trim() ? `- 补充要求：${extraNote.trim()}` : "",
      `请直接把结果写回项目目录并更新状态文件，我的精鹰桌面工作台已开启实时目录监听，写回后会自动刷新界面。`,
    ]
      .filter(Boolean)
      .join("\n");
  };

  const handleCopyBrief = async () => {
    await navigator.clipboard.writeText(buildCompanionBrief());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleRunBuiltInLlm = async () => {
    if (!snapshot) return;
    setRunning(true);
    setErrorMsg("");
    setOutput("");
    onBgTaskChange?.("hybrid_ai", {
      label: "混合智能引擎",
      detail: `正在后台生成：${preset.label}...`,
      targetTab: "ai",
    });
    try {
      const skRes = await readSkill(preset.skill);
      const skillContent =
        skRes.ok && skRes.content
          ? skRes.content
          : `（未找到本地技能文件 ${preset.skill}，按通用影视专业规范执行）`;

      const contextParts: string[] = [];
      for (const f of snapshot.files.scripts.slice(0, 3)) {
        const txt = await readTextFile(f.path).catch(() => "");
        if (txt) contextParts.push(`=== 剧本文件：${f.name} ===\n${txt.slice(0, 14000)}`);
      }
      if (["S6_segment_prompts", "S7b_music_prompts"].includes(preset.id)) {
        for (const f of snapshot.files.director.slice(0, 2)) {
          const txt = await readTextFile(f.path).catch(() => "");
          if (txt) contextParts.push(`=== 导演稿：${f.name} ===\n${txt.slice(0, 14000)}`);
        }
      }

      const userPrompt = [
        preset.instruction,
        extraNote.trim() ? `\n导演补充要求：\n${extraNote.trim()}` : "",
        `\n当前项目状态：项目名=${snapshot.state?.project.name}，范围=${snapshot.state?.inputs?.scope || "全剧"}`,
        `\n以下是项目上下文素材：\n${contextParts.join("\n\n") || "（项目目录暂无剧本文本，请先在总览驾驶舱导入剧本）"}`,
      ].join("\n");

      const resp = await llmChat([
        {
          role: "system",
          content: `你正在精鹰短剧桌面工作台中执行专业阶段创作任务，请全程使用简体中文回复（提示词按技能规范要求输出），并严格遵守以下本地加载的最新技能规范：\n\n${skillContent.slice(0, 24000)}`,
        },
        { role: "user", content: userPrompt },
      ]);

      if (!resp.ok) {
        setErrorMsg(resp.error || "调用大模型接口失败");
        onNotify?.(`混合智能引擎失败：${resp.error || "未知错误"}`);
      } else {
        setOutput(resp.content);
        onNotify?.(`混合智能引擎已完成：${preset.label}`);
      }
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setRunning(false);
      onBgTaskChange?.("hybrid_ai", null);
    }
  };

  const handleSaveOutput = async () => {
    if (!snapshot || !output.trim() || !saveRel.trim()) return;
    const fullPath = joinPath(snapshot.project_dir, saveRel);
    await writeTextFile(fullPath, output);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
    await onRefresh();
  };

  if (!snapshot || !snapshot.state) {
    return <div className="p-8 text-sm text-slate-400">请先在「总览驾驶舱」打开一个短剧项目。</div>;
  }

  return (
    <div className="p-6 space-y-5 max-w-[1440px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-indigo-400" /> 混合智能创作引擎（双模式自由切换）
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            既可与外部智能助手实时伴生协同，也可直接调用内置大模型接口自动加载最新本地技能规范，生成后一键保存回项目目录。
          </p>
        </div>

        <div className="flex items-center gap-2 bg-[#141822] p-1 rounded-xl border border-white/10">
          <button
            onClick={() => setMode("companion")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
              mode === "companion" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Radio className="w-3.5 h-3.5" /> 外部助手同步模式
          </button>
          <button
            onClick={() => setMode("api")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition ${
              mode === "api" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Bot className="w-3.5 h-3.5" /> 内置大模型接口模式
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 space-y-3">
          <div className="rounded-2xl bg-[#141822] border border-white/10 p-4 space-y-2">
            <h3 className="text-xs font-semibold text-slate-300 mb-2 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-indigo-400" /> 选择要执行的创作阶段
            </h3>
            {AI_TASK_PRESETS.map((item) => (
              <button
                key={item.id}
                onClick={() => handleSelectPreset(item.id)}
                className={`w-full text-left p-3 rounded-xl border transition ${
                  presetId === item.id
                    ? "bg-indigo-500/20 border-indigo-400/40 text-white"
                    : "bg-[#0f131c] border-white/5 text-slate-300 hover:border-white/15"
                }`}
              >
                <div className="text-xs font-medium">{item.label}</div>
                <div className="text-[10px] text-slate-400 mt-1">
                  调用技能：{SKILL_CN_NAMES[item.skill] || item.skill}
                </div>
              </button>
            ))}
          </div>

          <div className="rounded-2xl bg-[#141822] border border-white/10 p-4">
            <label className="block text-xs font-medium text-slate-300 mb-1.5">导演补充要求（可选）</label>
            <textarea
              rows={4}
              value={extraNote}
              onChange={(e) => setExtraNote(e.target.value)}
              placeholder="例如：本集主打冷色调雨夜电影质感，重点细化女主雨中回眸的情绪转折..."
              className="w-full rounded-lg bg-[#0b0e15] border border-white/10 p-2.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-400"
            />
          </div>
        </div>

        <div className="lg:col-span-8">
          {mode === "companion" ? (
            <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">外部智能助手协同指令包</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    复制下方标准化指令发给外部对话助手；对方写回项目目录后，本工作台
                    <span className={watching ? "text-emerald-400 font-medium mx-1" : "text-amber-400 mx-1"}>
                      {watching ? "已开启自动监听，将秒级同步刷新界面" : "请先打开项目启用监听"}
                    </span>
                    。
                  </p>
                </div>
                <button
                  onClick={handleCopyBrief}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white flex items-center gap-1.5"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? "已复制到剪贴板" : "一键复制指令"}
                </button>
              </div>

              <pre className="rounded-xl bg-[#0b0e15] border border-white/10 p-4 text-xs font-mono text-slate-200 leading-relaxed whitespace-pre-wrap">
                {buildCompanionBrief()}
              </pre>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">内置智能引擎直连生成（自动读取最新本地技能规范）</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    当前引擎：
                    <span className="text-indigo-300 font-mono">
                      {settings.llm_provider === "agy_cli"
                        ? `Antigravity OAuth CLI (${settings.llm_cli_model || "默认模型"})`
                        : settings.llm_provider === "claude_cli"
                        ? `Claude Code OAuth CLI (${settings.llm_cli_model || "默认模型"})`
                        : settings.llm_provider === "codex_cli"
                        ? `OpenAI Codex OAuth CLI (${settings.llm_cli_model || "默认模型"})`
                        : `API Key · ${settings.llm_model}`}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {(!settings.llm_provider || settings.llm_provider === "api") && !settings.llm_api_key && (
                    <button
                      onClick={onJumpSettings}
                      className="px-3 py-1.5 rounded-lg bg-amber-500/20 text-amber-200 border border-amber-500/30 text-xs"
                    >
                      去配置 OAuth CLI / API 密钥
                    </button>
                  )}
                  <button
                    onClick={handleRunBuiltInLlm}
                    disabled={running}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-xs font-medium text-white flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" /> {running ? "智能引擎正在生成中..." : "立即运行该阶段"}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-200 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                  <span className="whitespace-pre-wrap">{errorMsg}</span>
                </div>
              )}

              <textarea
                rows={16}
                value={output}
                onChange={(e) => setOutput(e.target.value)}
                placeholder="点击右上角「立即运行该阶段」后，模型会自动读取对应本地技能规范与剧本上下文并在此输出结果，你可以微调后一键保存到项目目录..."
                className="w-full rounded-xl bg-[#0b0e15] border border-white/10 p-3.5 text-xs font-mono text-slate-200 leading-relaxed focus:outline-none focus:border-indigo-400"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2 flex-1 min-w-[260px]">
                  <span className="text-xs text-slate-400 shrink-0">保存到项目路径：</span>
                  <input
                    value={saveRel}
                    onChange={(e) => setSaveRel(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[#0b0e15] border border-white/15 text-xs font-mono text-slate-200"
                  />
                </div>
                <button
                  onClick={handleSaveOutput}
                  disabled={!output.trim()}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-medium text-white flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" /> {savedNotice ? "已保存至项目目录 ✓" : "保存结果到项目"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
