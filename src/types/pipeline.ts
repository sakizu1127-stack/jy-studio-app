export interface FileItem {
  name: string;
  stem: string;
  rel: string;
  path: string;
  size: number;
  mtime: number;
  ext: string;
  content?: string;
}

export interface CsvSheet {
  name: string;
  path: string;
  columns: string[];
  rows: Record<string, string>[];
  error?: string;
}

export interface StageState {
  status: "pending" | "in_progress" | "awaiting_user" | "done" | "skipped" | "stale";
  updated_at?: string;
  note?: string;
}

export interface GateState {
  status: "pending" | "approved" | "rejected";
  updated_at?: string;
  budget?: number | null;
  note?: string;
}

export interface ManifestJob {
  id: string;
  kind: string;
  stage?: string;
  order?: number;
  depends_on?: string[];
  status: string;
  prompt_file?: string;
  settings?: Record<string, unknown>;
  canvas_id?: string;
  node_id?: string;
  submit_id?: string;
  resource_id?: string;
  file?: string;
  quote?: number;
  attempts?: number;
  auto_rerolls?: number;
  duration?: number;
  refs?: string[];
  shots?: number[];
  note?: string;
  updated_at?: string;
  video_ref?: string;
}

export interface PipelineState {
  schema: string;
  project: {
    name: string;
    dir: string;
    created_at?: string;
  };
  run_mode: "standard" | "auto" | "step";
  settings: {
    image?: {
      model?: string;
      resolution?: string;
      count?: number;
      rerolls?: number;
      ratio?: { scene?: string; character?: string; prop?: string };
    };
    refine?: {
      board_ratio?: string;
      board_resolution?: string;
      sheet_ratio?: string;
      sheet_resolution?: string;
    };
    video?: {
      model?: string;
      resolution?: string;
      ratio?: string;
      max_duration?: number;
      rerolls?: number;
      max_parallel?: number;
    };
    edit?: { nle?: string; width?: number; height?: number; fps?: string };
    music?: { target_lufs?: number; duck?: string; fade_in?: number; fade_out?: number };
  };
  inputs?: {
    scripts?: string[];
    ref_films?: string[];
    scope?: string;
    dialogue_language?: string;
    draft_shots?: number;
  };
  canvas?: {
    project_id?: string | null;
    name?: string | null;
    web_url?: string | null;
  };
  sheet?: {
    kind?: string;
    url?: string | null;
    token?: string | null;
    path?: string | null;
    synced_at?: string | null;
  };
  budgets?: Record<string, { approved?: number; committed?: number; remaining?: number } | number>;
  stages?: Record<string, StageState>;
  gates?: Record<string, GateState>;
  skills?: Record<string, { version?: string | null; path?: string; sha256?: string }>;
}

export interface ProjectSnapshot {
  ok: boolean;
  error?: string;
  project_dir: string;
  is_initialized: boolean;
  state: PipelineState | null;
  manifest: { schema?: string; jobs?: Record<string, ManifestJob> } | null;
  preflight: any | null;
  edit_plan: any | null;
  timeline_actual: any | null;
  cues: any | null;
  conform_report: any | null;
  logs: Array<{ t?: string; op?: string; id?: string; changes?: any }>;
  files: {
    scripts: FileItem[];
    ref_film: FileItem[];
    ref_notes: string;
    sheets: CsvSheet[];
    asset_prompts: Record<string, FileItem>;
    scenes: FileItem[];
    characters: FileItem[];
    props: FileItem[];
    refined: FileItem[];
    review: FileItem[];
    director: FileItem[];
    video_prompts: FileItem[];
    video_work: FileItem[];
    samples: FileItem[];
    finals: FileItem[];
    qc: FileItem[];
    posmap: FileItem[];
    edit_exports: FileItem[];
    renders: FileItem[];
    music_prompts: FileItem[];
    music_inbox: FileItem[];
    music_conformed: FileItem[];
    cue_sheet: string;
  };
}

export interface CmdResult {
  ok: boolean;
  code: number;
  stdout: string;
  stderr: string;
  command: string;
}

export interface AssetVersionItem {
  version_name: string;
  label: string;
  path: string;
  size: number;
  mtime: number;
  is_active: boolean;
}

export interface DreaminaCreditsInfo {
  ok: boolean;
  available?: number | null;
  display_name?: string | null;
  vip_level?: string | null;
  expires_at?: string | null;
  synced_at: number;
  error?: string | null;
}

export interface FeishuStatusInfo {
  installed: boolean;
  bin_path?: string | null;
  configured: boolean;
  logged_in: boolean;
  user_name?: string | null;
  user_open_id?: string | null;
  app_id?: string | null;
  expires_at?: string | null;
  refresh_expires_at?: string | null;
  error?: string | null;
}

export interface FeishuQrSession {
  ok: boolean;
  stage: "config_init" | "user_login" | string;
  url: string;
  device_code?: string | null;
  qr_data_url?: string | null;
  expires_in?: number | null;
  message: string;
}

export interface GateBudgetSummary {
  approved: number;
  committed: number;
  remaining: number;
  hasApproved: boolean;
}

export function getGateBudgetSummary(
  state: PipelineState | null | undefined,
  gateKey: "G2" | "G4" | string
): GateBudgetSummary {
  const raw = state?.budgets?.[gateKey];
  const gateFallback = state?.gates?.[gateKey]?.budget;
  if (typeof raw === "number") {
    return {
      approved: raw,
      committed: 0,
      remaining: Math.max(0, raw),
      hasApproved: raw > 0,
    };
  }
  if (raw && typeof raw === "object") {
    const approved = typeof raw.approved === "number" ? raw.approved : 0;
    const committed = typeof raw.committed === "number" ? raw.committed : 0;
    const remaining =
      typeof raw.remaining === "number" ? raw.remaining : Math.max(0, approved - committed);
    return {
      approved,
      committed,
      remaining,
      hasApproved: approved > 0 || committed > 0,
    };
  }
  if (typeof gateFallback === "number" && gateFallback > 0) {
    return {
      approved: gateFallback,
      committed: 0,
      remaining: gateFallback,
      hasApproved: true,
    };
  }
  return { approved: 0, committed: 0, remaining: 0, hasApproved: false };
}

export interface AppSettings {
  recent_projects: string[];
  dreamina_path: string;
  python_path: string;
  llm_provider: "api" | "agy_cli" | "claude_cli" | "codex_cli" | string;
  llm_cli_path: string;
  llm_cli_model: string;
  llm_base_url: string;
  llm_model: string;
  llm_api_key: string;
  suno_api_base_url: string;
  suno_api_key: string;
  suno_api_mode: string;
  update_manifest_url: string;
  lark_cli_path?: string;
  stage_skill_overrides?: Record<string, string>;
}

export interface AiCliStatus {
  provider: string;
  label: string;
  installed: boolean;
  path?: string | null;
  login_hint: string;
}

export interface LogEntry {
  id: string;
  time: string;
  title: string;
  command: string;
  ok: boolean;
  stdout: string;
  stderr: string;
}

export interface StageMeta {
  id: string;
  code: string;
  label: string;
  skill: string;
  gate?: string;
  desc: string;
}

export const PIPELINE_STAGES: StageMeta[] = [
  { id: "S0_setup", code: "阶段0", label: "项目初始化与体检", skill: "jy-aigc-auto-pipeline", gate: "G0", desc: "导入剧本与参考片，体检环境并确认运行模式" },
  { id: "S1_asset_list", code: "阶段1", label: "资产清单与表格", skill: "jy-series-assets-pipeline", gate: "G1", desc: "提炼场景、角色与核心道具清单并建表" },
  { id: "S2_asset_prompts", code: "阶段2", label: "资产提示词与写实", skill: "jy-assets-prompt", gate: "G2", desc: "编写定妆与场景写实提示词，建节点并询价" },
  { id: "S3_asset_images", code: "阶段3", label: "即梦资产出图", skill: "dreamina-canvas-cli", desc: "批量提交即梦生图并校验入库" },
  { id: "S3b_director", code: "阶段3b", label: "导演稿与分镜设计", skill: "jy-director-screenplay", desc: "并行编写导演稿、镜头调度与表演状态" },
  { id: "S4_character_refine", code: "阶段4", label: "角色质感精修", skill: "jy-character-texture-refine", desc: "生成 4:3 微距质感板与 16:9 角色三视图" },
  { id: "S5_review_gapfill", code: "阶段5", label: "审图与缺口补齐", skill: "jy-aigc-auto-pipeline", gate: "G3", desc: "拼接审核图、对照导演稿补齐缺失资产" },
  { id: "S6_segment_prompts", code: "阶段6", label: "30秒分段提示词", skill: "jy-shortdrama-30s-pipeline-v4", gate: "G4", desc: "生成逐镜 Seedance 提示词与定位帧计划" },
  { id: "S7_samples", code: "阶段7", label: "480p 样片生成", skill: "dreamina-canvas-cli", desc: "按依赖波次并发生成样片与自动抽帧质检" },
  { id: "S7b_music_prompts", code: "阶段7b", label: "配乐方案与提示词", skill: "jy-ai-music-for-suno-prompt", desc: "并行输出配乐单与英文音乐提示词" },
  { id: "S8_rough_cut", code: "阶段8", label: "自动粗剪与导出", skill: "jy-aigc-auto-pipeline", gate: "G5", desc: "生成时间线，一键导出剪映草稿 (.otioz) 与 PR 工程 (.xml)" },
  { id: "S9_music_edit", code: "阶段9", label: "配乐对轨与混音", skill: "jy-aigc-auto-pipeline", gate: "G_final", desc: "响度规范化、人声闪避与自动落轨" },
  { id: "S10_promote", code: "阶段10", label: "可选 · 样片转高清", skill: "dreamina-canvas-cli", desc: "非必须项：默认直接交付 480p 成片与剪辑工程；需要高清时再手动启用" },
];

export const GATE_SHORT_LABELS: Record<string, string> = {
  G0: "门禁0",
  G1: "门禁1",
  G2: "门禁2",
  G3: "门禁3",
  G4: "门禁4",
  G5: "门禁5",
  G_final: "终审",
};

export const GATE_LABELS: Record<string, { title: string; hasBudget: boolean; desc: string }> = {
  G0: { title: "门禁 0 · 开工确认", hasBudget: false, desc: "确认制作范围、运行模式（关键节点/全自动/逐项）与资产表形式。" },
  G1: { title: "门禁 1 · 资产清单确认", hasBudget: false, desc: "确认本集全部场景、角色与道具编号清单，通过后开始写提示词与导演稿。" },
  G2: { title: "门禁 2 · 资产提示词与生图预算", hasBudget: true, desc: "确认资产提示词，并批准资产出图与角色精修的积分上限。" },
  G3: { title: "门禁 3 · 资产审图与缺口确认", hasBudget: false, desc: "审核场景图、角色原图与精修三视图，确认全部通过或标记需重做的资产。" },
  G4: { title: "门禁 4 · 导演稿、分段提示词与样片预算", hasBudget: true, desc: "确认导演稿与逐段视频提示词，批准 480p 样片及定位帧的积分上限。" },
  G5: { title: "门禁 5 · 粗剪审核确认", hasBudget: false, desc: "审核粗剪成片节奏与样片质量，确认通过、局部重抽或手动剪辑回读。" },
  G_final: { title: "终审门禁 · 配乐与成片交付", hasBudget: false, desc: "确认配乐对轨响度与最终交付状态。" },
};

export const RUN_MODE_LABELS: Record<string, string> = {
  standard: "关键节点确认（推荐）",
  auto: "全自动按推荐",
  step: "逐项确认",
};

export const GATE_STATUS_LABELS: Record<string, string> = {
  pending: "待审批",
  approved: "已通过",
  rejected: "已驳回",
};

export const JOB_STATUS_LABELS: Record<string, string> = {
  planned: "已规划",
  saved: "已建节点",
  submitted: "生成中",
  done: "已完成",
  accepted: "已通过",
  rejected: "已驳回",
  failed: "失败",
  stale: "待重做",
};

export const SKILL_CN_NAMES: Record<string, string> = {
  "jy-aigc-auto-pipeline": "精鹰全自动总控流水线",
  "jy-series-assets-pipeline": "剧集资产清单与建表",
  "jy-assets-prompt": "场景角色道具提示词",
  "jy-scene-realism": "场景实拍级写实增强",
  "jy-character-texture-refine": "角色微距质感与三视图精修",
  "jy-director-screenplay": "导演稿与分镜调度设计",
  "jy-shortdrama-30s-pipeline-v4": "30秒竖屏短剧逐镜提示词",
  "jy-ai-music-for-suno-prompt": "影视配乐方案与音乐提示词",
  "dreamina-canvas-cli": "即梦画布生成引擎",
};
