import React, { useState } from "react";
import { ShieldCheck, X, AlertTriangle } from "lucide-react";
import { GATE_LABELS, GATE_STATUS_LABELS } from "../types/pipeline";

interface GateModalProps {
  gateId: string;
  currentStatus?: string;
  currentBudget?: number | null;
  onClose: () => void;
  onSubmit: (gateId: string, decision: "approved" | "rejected", budget?: number, note?: string) => Promise<void>;
}

export const GateModal: React.FC<GateModalProps> = ({
  gateId,
  currentStatus,
  currentBudget,
  onClose,
  onSubmit,
}) => {
  const meta = GATE_LABELS[gateId] || { title: gateId, hasBudget: false, desc: "确认本门禁审批状态。" };
  const [budget, setBudget] = useState<string>(currentBudget ? String(currentBudget) : "");
  const [note, setNote] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  const handleAction = async (decision: "approved" | "rejected") => {
    setSubmitting(true);
    try {
      const bNum = meta.hasBudget && budget.trim() ? Number(budget.trim()) : undefined;
      await onSubmit(gateId, decision, Number.isFinite(bNum) ? bNum : undefined, note.trim() || undefined);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#141822] border border-white/15 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">{meta.title}</h3>
              <p className="text-[11px] text-slate-400">
                当前状态：{GATE_STATUS_LABELS[currentStatus || "pending"] || "待审批"}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 hover:text-white rounded-md hover:bg-white/10">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">{meta.desc}</p>

          {meta.hasBudget && (
            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1.5">
                批准积分上限（本批次最多消耗的积分）
              </label>
              <input
                type="number"
                min={0}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="例如：1800（留空则保持当前预算）"
                className="w-full px-3 py-2 rounded-lg bg-[#0d1017] border border-white/15 text-sm text-white focus:outline-none focus:border-indigo-400"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-200 mb-1.5">审批备注（将自动记入项目审计日志）</label>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例如：资产图确认通过，或写明需要重做的资产编号与修改意见..."
              className="w-full px-3 py-2 rounded-lg bg-[#0d1017] border border-white/15 text-xs text-white focus:outline-none focus:border-indigo-400"
            />
          </div>

          <div className="rounded-lg bg-amber-500/10 border border-amber-500/20 p-3 flex items-start gap-2 text-[11px] text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              门禁审批会自动核验前置阶段是否已完成并通过质量检查；如前置阶段尚有缺失项，底部执行终端会列出具体原因。
            </span>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-white/[0.02] border-t border-white/10 flex items-center justify-end gap-2.5">
          <button
            onClick={onClose}
            disabled={submitting}
            className="px-3.5 py-2 rounded-lg text-xs text-slate-300 hover:bg-white/10 transition"
          >
            取消
          </button>
          <button
            onClick={() => handleAction("rejected")}
            disabled={submitting}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 border border-rose-500/30 hover:bg-rose-500/30 transition"
          >
            驳回退回修改
          </button>
          <button
            onClick={() => handleAction("approved")}
            disabled={submitting}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-500 transition disabled:opacity-50"
          >
            {submitting ? "正在校验提交..." : "批准通过"}
          </button>
        </div>
      </div>
    </div>
  );
};
