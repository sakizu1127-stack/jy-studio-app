import React, { useEffect, useState } from "react";
import {
  X,
  QrCode,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  LogOut,
  Loader2,
  Copy,
  Check,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import type { FeishuQrSession, FeishuStatusInfo } from "../types/pipeline";
import {
  feishuFinishLogin,
  feishuLogout,
  feishuStartConfigInit,
  feishuStartLogin,
  openExternalUrl,
} from "../services/tauri";

interface FeishuAuthModalProps {
  status: FeishuStatusInfo | null;
  loading?: boolean;
  onRefreshStatus: () => Promise<FeishuStatusInfo | null>;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export const FeishuAuthModal: React.FC<FeishuAuthModalProps> = ({
  status,
  loading = false,
  onRefreshStatus,
  onClose,
  onNotify,
}) => {
  const [session, setSession] = useState<FeishuQrSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [errMsg, setErrMsg] = useState<string>("");
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleStartConfigInit = async () => {
    setBusy(true);
    setErrMsg("");
    setSession(null);
    try {
      const res = await feishuStartConfigInit();
      setSession(res);
      if (res.url) {
        void openExternalUrl(res.url).catch(() => {});
      }
    } catch (err) {
      setErrMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartUserLogin = async () => {
    setBusy(true);
    setErrMsg("");
    setSession(null);
    try {
      const res = await feishuStartLogin();
      setSession(res);
      if (res.url) {
        void openExternalUrl(res.url).catch(() => {});
      }
    } catch (err) {
      setErrMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyStep = async () => {
    setVerifying(true);
    setErrMsg("");
    try {
      if (session?.stage === "user_login" && session.device_code) {
        await feishuFinishLogin(session.device_code);
        const latest = await onRefreshStatus();
        if (latest?.logged_in) {
          setSession(null);
          onNotify?.(`✅ 飞书账号「${latest.user_name || "用户"}」已接入成功，支持本地 + 飞书双表同步！`);
          return;
        }
        setErrMsg("尚未检测到完成授权，请先在手机飞书或浏览器点「确认授权」后再点验证。");
      } else {
        const latest = await onRefreshStatus();
        if (latest?.configured && !latest.logged_in) {
          setSession(null);
          onNotify?.("✅ 飞书应用凭证已配置成功，正在生成第 2 步用户扫码二维码...");
          await handleStartUserLogin();
        } else if (latest?.logged_in) {
          setSession(null);
          onNotify?.(`✅ 飞书账号「${latest.user_name || "用户"}」已就绪！`);
        } else {
          setErrMsg("尚未检测到应用凭证写入完成，请先在手机飞书或浏览器完成页面确认后再点验证。");
        }
      }
    } catch (err) {
      setErrMsg(String(err));
    } finally {
      setVerifying(false);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    setErrMsg("");
    try {
      await feishuLogout();
      setSession(null);
      await onRefreshStatus();
      onNotify?.("已退出当前飞书账号登录态");
    } catch (err) {
      setErrMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const installCmd = "npm install -g @larksuite/cli && npx -y skills add https://open.feishu.cn --skill \"*\" -y -g";

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-[#141822] border border-cyan-400/30 shadow-2xl overflow-hidden"
      >
        {/* 弹窗头部 */}
        <div className="px-5 py-4 bg-gradient-to-r from-cyan-500/15 via-indigo-500/15 to-transparent border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-cyan-500/20 border border-cyan-400/35 flex items-center justify-center text-cyan-300">
              <QrCode className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">飞书账号扫码接入（本地 + 飞书双表协同）</h2>
              <p className="text-[11px] text-slate-400">
                授权后可一键创建/同步《剧名_资产表》并把成图嵌进飞书单元格，团队在线审图
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* 当前状态条 */}
          <div className="rounded-xl bg-[#0b0e15] border border-white/10 p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold flex items-center gap-1.5">
                {status?.logged_in ? (
                  <span className="text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    已接入飞书 · {status.user_name || "用户身份已就绪"}
                  </span>
                ) : status?.installed && status.configured ? (
                  <span className="text-amber-300">飞书应用凭证已配置 · 待用户扫码登录</span>
                ) : status?.installed ? (
                  <span className="text-cyan-300">已检测到 lark-cli · 首次需 2 步扫码授权</span>
                ) : (
                  <span className="text-rose-300">本机尚未安装飞书 CLI（lark-cli）</span>
                )}
              </div>
              <div className="text-[11px] text-slate-400 font-mono truncate mt-1">
                {status?.logged_in
                  ? `App ID: ${status.app_id || "-"} · 权限：电子表格 / 云盘 / 云文档`
                  : status?.bin_path
                  ? `CLI: ${status.bin_path}`
                  : "需先在终端安装 @larksuite/cli（支持 Windows / macOS）"}
              </div>
            </div>
            <button
              onClick={() => onRefreshStatus()}
              disabled={loading}
              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 flex items-center gap-1 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> 刷新状态
            </button>
          </div>

          {errMsg && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-400/35 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span className="break-all">{errMsg}</span>
            </div>
          )}

          {/* 情况 1：未安装 lark-cli */}
          {!status?.installed && (
            <div className="rounded-xl bg-[#0b0e15] border border-white/10 p-4 space-y-3">
              <div className="text-xs font-medium text-white">请先在系统终端执行一行命令安装飞书 CLI：</div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded-lg bg-black/60 border border-white/10 text-[11px] font-mono text-cyan-200 overflow-x-auto">
                  {installCmd}
                </code>
                <button
                  onClick={async () => {
                    await navigator.clipboard.writeText(installCmd);
                    setCopiedCmd(true);
                    setTimeout(() => setCopiedCmd(false), 1800);
                  }}
                  className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs text-white flex items-center gap-1 shrink-0"
                >
                  {copiedCmd ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCmd ? "已复制" : "复制"}
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>安装完成后点右上角「刷新状态」即可开始软件内扫码。</span>
                <button
                  onClick={() =>
                    openExternalUrl("https://open.feishu.cn/document/no_class/mcp-archive/feishu-cli-installation-guide.md")
                  }
                  className="text-cyan-300 hover:underline flex items-center gap-1"
                >
                  官方文档 <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {/* 情况 2：已安装，展示扫码二维码会话 */}
          {status?.installed && session && (
            <div className="rounded-xl bg-[#0b0e15] border border-cyan-400/35 p-4 flex flex-col items-center text-center space-y-3">
              <div className="text-xs font-semibold text-cyan-200">
                {session.stage === "config_init"
                  ? "步骤 1 / 2：请用手机飞书扫码（或点下方浏览器打开）配置个人应用凭证"
                  : "步骤 2 / 2：请用手机飞书扫码（或点下方浏览器打开）完成表格与云盘授权"}
              </div>

              {session.qr_data_url ? (
                <div className="p-2.5 rounded-xl bg-white shadow-lg">
                  <img
                    src={session.qr_data_url}
                    alt="飞书扫码授权二维码"
                    className="w-44 h-44 object-contain"
                  />
                </div>
              ) : (
                <div className="text-xs text-amber-300 py-3">未能生成二维码图片，请直接点击下方「浏览器打开授权页」</div>
              )}

              <div className="text-[11px] text-slate-400 max-w-md">{session.message}</div>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  onClick={() => openExternalUrl(session.url)}
                  className="px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs text-white flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-cyan-300" /> 浏览器打开授权页
                </button>
                <button
                  onClick={handleVerifyStep}
                  disabled={verifying}
                  className="px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-cyan-600 hover:from-emerald-500 hover:to-cyan-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 shadow-lg shadow-emerald-500/20"
                >
                  {verifying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  {verifying ? "正在核验授权..." : "我已完成扫码，立即验证"}
                </button>
              </div>
            </div>
          )}

          {/* 情况 3：已安装且当前未显示二维码，提供操作入口 */}
          {status?.installed && !session && (
            <div className="space-y-3">
              {status.logged_in ? (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/25 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    飞书双表协同通道已连通（支持自动续期）
                  </div>
                  <div className="text-[11px] text-slate-300 leading-relaxed">
                    现在可以在「总览驾驶舱」或「资产工坊 → 资产表（本地 + 飞书）」一键推送本地成图到飞书在线表格，或将团队在飞书表格的修改拉回本地。
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      onClick={handleStartUserLogin}
                      disabled={busy}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-slate-200 flex items-center gap-1.5"
                    >
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <QrCode className="w-3.5 h-3.5" />}
                      重新扫码刷新权限
                    </button>
                    <button
                      onClick={handleLogout}
                      disabled={busy}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-xs text-rose-200 flex items-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" /> 退出飞书账号
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-[#0b0e15] border border-white/10 p-4 space-y-3">
                  <div className="text-xs text-slate-300 leading-relaxed">
                    {!status.configured
                      ? "首次接入飞书需要依次完成：① 扫码创建个人 CLI 应用凭证 → ② 扫码授权电子表格、云盘与云文档权限（全程在软件内扫码，约 30 秒）。"
                      : "检测到应用凭证已就绪，点击下方按钮生成飞书扫码二维码，完成电子表格 / 云盘 / 云文档权限授权即可。"}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!status.configured ? (
                      <button
                        onClick={handleStartConfigInit}
                        disabled={busy}
                        className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5"
                      >
                        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <QrCode className="w-3.5 h-3.5" />}
                        第 1 步：生成应用初始化二维码
                      </button>
                    ) : (
                      <button
                        onClick={handleStartUserLogin}
                        disabled={busy}
                        className="px-4 py-2 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-500 hover:to-indigo-500 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5"
                      >
                        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <QrCode className="w-3.5 h-3.5" />}
                        立即生成飞书扫码登录二维码
                      </button>
                    )}
                    {status.configured && (
                      <button
                        onClick={handleStartConfigInit}
                        disabled={busy}
                        className="px-3 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-300"
                      >
                        重新初始化应用凭证
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
