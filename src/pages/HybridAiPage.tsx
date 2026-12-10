import React, { useCallback, useEffect, useMemo, useState } from "react";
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
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  AlertTriangle,
  SlidersHorizontal,
} from "lucide-react";
import {
  PIPELINE_STAGES,
  SKILL_CN_NAMES,
  type AppSettings,
  type ProjectSnapshot,
} from "../types/pipeline";
import {
  joinPath,
  listSkills,
  llmChat,
  readSkill,
  readTextFile,
  saveAppSettings,
  writeTextFile,
  type SkillInfoItem,
} from "../services/tauri";

interface HybridAiPageProps {
  snapshot: ProjectSnapshot | null;
  settings: AppSettings;
  watching: boolean;
  initialPresetId?: string;
  skillsVersion?: number;
  onRefresh: () => Promise<void>;
  onUpdateSettings: (next: AppSettings) => void;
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
  skillsVersion = 0,
  onRefresh,
  onUpdateSettings,
  onJumpSettings,
  onBgTaskChange,
  onNotify,
}) => {
  const [mode, setMode] = useState<"companion" | "api">("companion");
  const [presetId, setPresetId] = useState<string>(initialPresetId || AI_TASK_PRESETS[0].id);
  const [extraNote, setExtraNote] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const [availableSkills, setAvailableSkills] = useState<SkillInfoItem[]>([]);
  const [loadingSkills, setLoadingSkills] = useState(false);

  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [saveRel, setSaveRel] = useState<string>(AI_TASK_PRESETS[0].defaultSaveRel);
  const [savedNotice, setSavedNotice] = useState(false);

  const fetchSkills = useCallback(async () => {
    setLoadingSkills(true);
    try {
      const res = await listSkills();
      if (res.ok && Array.isArray(res.skills)) {
        setAvailableSkills(res.skills);
      }
    } catch {
      // 忽略单次扫描失败
    } finally {
      setLoadingSkills(false);
    }
  }, []);

  useEffect(() => {
    fetchSkills();
  }, [fetchSkills, skillsVersion]);

  useEffect(() => {
    if (initialPresetId) {
      setPresetId(initialPresetId);
      const p = AI_TASK_PRESETS.find((x) => x.id === initialPresetId);
      if (p) setSaveRel(p.defaultSaveRel);
      setMode("api");
    }
  }, [initialPresetId]);

  const skillByName = useMemo(() => {
    const map: Record<string, SkillInfoItem> = {};
    for (const s of availableSkills) {
      map[s.name] = s;
    }
    return map;
  }, [availableSkills]);

  const overrides = settings.stage_skill_overrides || {};
  const preset = AI_TASK_PRESETS.find((p) => p.id === presetId) || AI_TASK_PRESETS[0];
  const getBoundSkill = (stageId: string, fallback: string) => {
    const custom = overrides[stageId]?.trim();
    return custom || fallback;
  };

  const activeSkillName = getBoundSkill(preset.id, preset.skill);
  const activeSkillInfo = skillByName[activeSkillName];
  const isOverridden = activeSkillName !== preset.skill;

  // 所有 React Hooks 已声明完毕，允许在此之后做空项目早退
  if (!snapshot || !snapshot.state) {
    return <div className="p-8 text-sm text-slate-400">请先在「总览驾驶舱」打开一个短剧项目。</div>;
  }

  const handleSelectPreset = (id: string) => {
    setPresetId(id);
    const p = AI_TASK_PRESETS.find((x) => x.id === id);
    if (p) setSaveRel(p.defaultSaveRel);
  };

  const handleChangeStageSkill = async (nextSkillName: string) => {
    const nextOverrides = { ...(settings.stage_skill_overrides || {}) };
    if (!nextSkillName || nextSkillName === preset.skill) {
      delete nextOverrides[preset.id];
    } else {
      nextOverrides[preset.id] = nextSkillName;
    }
    const nextSettings: AppSettings = {
      ...settings,
      stage_skill_overrides: nextOverrides,
    };
    onUpdateSettings(nextSettings);
    try {
      await saveAppSettings(nextSettings);
      onNotify?.(
        nextSkillName === preset.skill
          ? `已将「${preset.label}」恢复默认绑定技能：${preset.skill}`
          : `已将「${preset.label}」改绑为：${nextSkillName}（外部协同指令与内置模式已同步）`
      );
    } catch (err) {
      onNotify?.(`保存技能绑定失败：${String(err)}`);
    }
  };

  const buildCompanionBrief = () => {
    const st = snapshot.state!;
    const stageMeta = PIPELINE_STAGES.find((s) => s.id === preset.id);
    const verLabel = activeSkillInfo?.version ? `（版本 ${activeSkillInfo.version}）` : "";
    const primarySkillPath = activeSkillInfo?.path || "";
    const codexSkillPath = activeSkillInfo?.codex_path || "";
    const feishuSheetUrl = st.sheet?.url || "";
    const localCsvName = snapshot.files.sheets[0]?.name
      ? `01_assets/sheets/${snapshot.files.sheets[0].name}`
      : "01_assets/sheets/";

    const lines = [
      `请继续推进精鹰全自动短剧流水线：`,
      `- 项目名称：${st.project.name}`,
      `- 项目目录：${snapshot.project_dir}`,
      `- 目标阶段：${stageMeta ? `${stageMeta.code} ${stageMeta.label}` : preset.label}`,
      `- 指定调用技能：${activeSkillName}${verLabel}`,
      primarySkillPath
        ? `- 技能规范主文件：${primarySkillPath}`
        : `- 技能规范主文件：（本机未检测到，请先核实技能名称「${activeSkillName}」是否已安装）`,
      codexSkillPath && codexSkillPath !== primarySkillPath
        ? `- Codex 目录对应路径：${codexSkillPath}`
        : "",
      `- 资产表格模式：本地 CSV + 飞书在线双表协同（本地：${localCsvName}${feishuSheetUrl ? ` ｜ 飞书：${feishuSheetUrl}` : " ｜ 飞书表待同步创建"}）`,
      `- 当前运行模式：${st.run_mode}`,
      `- 平台默认规格：图片 ${st.settings?.image?.model || "Seedream 5.5"} / 视频 ${st.settings?.video?.model || "Seedance 2.5 样片模式"} ${st.settings?.video?.ratio || "9:16"} ${st.settings?.video?.resolution || "480p"}`,
      `- 已有剧本文件：${snapshot.files.scripts.map((f) => f.name).join("、") || "无"}`,
      extraNote.trim() ? `- 导演补充要求：${extraNote.trim()}` : "",
      ``,
      `【强制防偏航执行规则（必须严格遵守）】`,
      `1. 动笔前必须先完整读取上述「指定调用技能（${activeSkillName}）」的 SKILL.md 及其同目录 references/ 规范与校验脚本，严格按其格式、字段与质检规则执行。`,
      `2. 严禁盲跑或自行发挥：如果在你的技能目录和上述绝对路径下都找不到该 SKILL.md，或发现技能名称/版本不一致，必须【立即停止执行】并向我报错确认，绝对不要跳过技能文件按通用模板脑补往下写。`,
      `3. 双表同步要求：若本阶段涉及资产清单/提示词/成图更新，请同时维护本地 CSV 资产表与飞书在线表格（如已绑定，使用 lark-cli --as user 同步），确保双端数据一致。`,
      `4. 仅推进本次指定的目标阶段，不得擅自修改或删除已完成阶段的历史成图、即梦画布节点绑定或无关文件。`,
      `5. 完成后请将结果直接写回项目对应目录并更新 state/pipeline_state.json，我的精鹰桌面工作台已开启实时目录监听，写回后会自动同步刷新界面。`,
    ];
    return lines.filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n");
  };

  const handleCopyBrief = async () => {
    await navigator.clipboard.writeText(buildCompanionBrief());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleRunBuiltInLlm = async () => {
    setRunning(true);
    setErrorMsg("");
    setOutput("");
    onBgTaskChange?.("hybrid_ai", {
      label: "混合智能引擎",
      detail: `正在后台生成：${preset.label}（技能：${activeSkillName}）...`,
      targetTab: "ai",
    });
    try {
      const skRes = await readSkill(activeSkillName);
      if (!skRes.ok || !skRes.content) {
        const err = `未找到本机技能「${activeSkillName}」的 SKILL.md 文件，已停止执行以防脱离规范乱跑。请在上方切换已安装的技能，或前往「系统设置」一键导入该 Skill。`;
        setErrorMsg(err);
        onNotify?.(`⚠️ 找不到技能 ${activeSkillName}，已自动停止生成`);
        return;
      }
      const skillContent = skRes.content;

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
        `\n当前项目状态：项目名=${snapshot.state?.project.name}，范围=${snapshot.state?.inputs?.scope || "全剧"}，绑定技能=${activeSkillName}`,
        `\n以下是项目上下文素材：\n${contextParts.join("\n\n") || "（项目目录暂无剧本文本，请先在总览驾驶舱导入剧本）"}`,
      ].join("\n");

      const resp = await llmChat([
        {
          role: "system",
          content: `你正在精鹰短剧桌面工作台中执行专业阶段创作任务，请全程使用简体中文回复（提示词按技能规范要求输出），并严格遵守以下本地加载的最新技能规范（${activeSkillName}）：\n\n${skillContent.slice(0, 24000)}`,
        },
        { role: "user", content: userPrompt },
      ]);

      if (!resp.ok) {
        setErrorMsg(resp.error || "调用大模型接口失败");
        onNotify?.(`混合智能引擎失败：${resp.error || "未知错误"}`);
      } else {
        setOutput(resp.content);
        onNotify?.(`✨ 混合智能引擎已完成：${preset.label}`);
      }
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setRunning(false);
      onBgTaskChange?.("hybrid_ai", null);
    }
  };

  const handleSaveOutput = async () => {
    if (!output.trim() || !saveRel.trim()) return;
    const fullPath = joinPath(snapshot.project_dir, saveRel);
    await writeTextFile(fullPath, output);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
    await onRefresh();
  };

  // 下拉列表选项：确保当前绑定的 skill 即使缺失也会出现在列表中避免受控 select 漂移
  const selectableSkills = availableSkills.some((s) => s.name === activeSkillName)
    ? availableSkills
    : [
        {
          name: activeSkillName,
          found: false,
          path: null,
          source: "missing" as const,
        },
        ...availableSkills,
      ];

  return (
    <div className="p-6 space-y-5 max-w-[1440px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-indigo-400" /> 混合智能创作引擎（双模式自由切换）
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            各阶段支持自由切换本机任意改名新版或自定义 Skill，外部同步指令已内置真实路径与“找不到即停止”防乱跑红线。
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
            {AI_TASK_PRESETS.map((item) => {
              const bound = getBoundSkill(item.id, item.skill);
              const changed = bound !== item.skill;
              const info = skillByName[bound];
              return (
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
                  <div className="text-[10px] text-slate-400 mt-1 flex items-center justify-between gap-2">
                    <span className="truncate">
                      绑定技能：{SKILL_CN_NAMES[bound] || bound}
                      {info?.version ? ` (${info.version})` : ""}
                    </span>
                    {changed && (
                      <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/35 shrink-0 text-[9px]">
                        已改绑
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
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

        <div className="lg:col-span-8 space-y-4">
          {/* 当前阶段绑定 Skill 自由选择与真实路径校验条（外部同步与内置模式共用） */}
          <div className="rounded-2xl bg-[#141822] border border-white/10 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
                当前阶段绑定技能（Skill 改名或换新版时直接在此切换）
              </div>
              <div className="flex items-center gap-1.5">
                {isOverridden && (
                  <button
                    type="button"
                    onClick={() => handleChangeStageSkill(preset.skill)}
                    className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-300 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" /> 恢复默认
                  </button>
                )}
                <button
                  type="button"
                  onClick={fetchSkills}
                  disabled={loadingSkills}
                  className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-300 flex items-center gap-1"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingSkills ? "animate-spin" : ""}`} /> 刷新技能
                </button>
                <button
                  type="button"
                  onClick={onJumpSettings}
                  className="px-2.5 py-1 rounded-md bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-[11px] text-indigo-200"
                >
                  去导入/同步 Skill
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeSkillName}
                onChange={(e) => handleChangeStageSkill(e.target.value)}
                className="flex-1 min-w-[260px] px-3 py-2 rounded-lg bg-[#0b0e15] border border-white/15 text-xs text-slate-100 font-mono focus:outline-none focus:border-cyan-400"
              >
                {selectableSkills.map((sk) => {
                  const cn = SKILL_CN_NAMES[sk.name] ? `${SKILL_CN_NAMES[sk.name]} · ` : "";
                  const ver = sk.version ? ` [${sk.version}]` : "";
                  const src =
                    sk.source === "external"
                      ? "（本机新版）"
                      : sk.source === "bundled"
                      ? "（软件内置）"
                      : "（未找到！）";
                  return (
                    <option key={sk.name} value={sk.name}>
                      {cn}
                      {sk.name}
                      {ver} {src}
                    </option>
                  );
                })}
              </select>
            </div>

            {activeSkillInfo?.found ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-[#0b0e15] rounded-lg px-3 py-2 border border-white/5">
                <div className="flex items-center gap-1.5 text-emerald-300 min-w-0">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate font-mono" title={activeSkillInfo.path || ""}>
                    生效路径：{activeSkillInfo.path}
                  </span>
                </div>
                {activeSkillInfo.in_codex ? (
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-[10px] shrink-0">
                    ✓ Codex 目录已同步
                  </span>
                ) : (
                  <span
                    className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[10px] shrink-0"
                    title="指令已自动附带上方绝对路径让 Codex 直接读取；如需离线随喊随用，也可在系统设置一键同步至 ~/.codex/skills"
                  >
                    未同步至 ~/.codex/skills（指令已附绝对路径兜底）
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-start gap-2 text-[11px] bg-rose-500/10 rounded-lg px-3 py-2 border border-rose-400/35 text-rose-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>
                  未在本机找到技能「{activeSkillName}」，为防止 AI 脱离规范乱跑，请先在上方切换一个本机已安装的技能，或点右上角「去导入/同步 Skill」导入。
                </span>
              </div>
            )}
          </div>

          {mode === "companion" ? (
            <div className="rounded-2xl bg-[#141822] border border-white/10 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">外部智能助手协同指令包（防偏航增强版）</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    复制下方标准化指令发给 Codex / Claude / Antigravity；对方写回项目目录后，本工作台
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
                  <h3 className="text-sm font-semibold text-white">内置智能引擎直连生成（自动读取当前绑定技能）</h3>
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
                placeholder="点击右上角「立即运行该阶段」后，模型会自动读取上方绑定的本地技能规范与剧本上下文并在此输出结果，你可以微调后一键保存到项目目录..."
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
