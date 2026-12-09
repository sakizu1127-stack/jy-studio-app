import React, { useState } from "react";
import { Terminal, ChevronUp, ChevronDown, CheckCircle2, XCircle, Trash2 } from "lucide-react";
import type { LogEntry } from "../types/pipeline";

interface ConsoleDrawerProps {
  logs: LogEntry[];
  onClear: () => void;
}

export const ConsoleDrawer: React.FC<ConsoleDrawerProps> = ({ logs, onClear }) => {
  const [open, setOpen] = useState(false);
  const latest = logs[0];

  return (
    <div className="border-t border-white/10 bg-[#0b0d12] shrink-0">
      <div
        onClick={() => setOpen((v) => !v)}
        className="px-4 py-2 flex items-center justify-between cursor-pointer hover:bg-white/[0.03] select-none"
      >
        <div className="flex items-center gap-2 text-xs text-slate-300 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
          <span className="font-medium shrink-0">执行终端与调度日志</span>
          <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] text-slate-300 font-mono">
            {logs.length}
          </span>
          {latest && (
            <span className="text-[11px] text-slate-400 truncate ml-2">
              最近：[{latest.time}] {latest.title} {latest.ok ? "✓" : "✗"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {logs.length > 0 && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
              className="text-[11px] text-slate-400 hover:text-rose-300 flex items-center gap-1 px-2 py-0.5 rounded hover:bg-white/5"
            >
              <Trash2 className="w-3 h-3" /> 清空
            </button>
          )}
          {open ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronUp className="w-4 h-4 text-slate-400" />}
        </div>
      </div>

      {open && (
        <div className="h-56 overflow-y-auto px-4 pb-3 space-y-2 border-t border-white/5 bg-[#090b0f]">
          {logs.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">暂无命令执行记录。操作脚本或即梦 CLI 时日志会在此实时输出。</div>
          ) : (
            logs.map((item) => (
              <div key={item.id} className="rounded-lg border border-white/10 bg-[#121620] p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 font-medium text-slate-200">
                    {item.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-rose-400" />
                    )}
                    <span>{item.title}</span>
                  </div>
                  <span className="text-[10px] font-mono text-slate-500">{item.time}</span>
                </div>
                <div className="text-[11px] font-mono text-indigo-300/80 break-all mb-1.5">$ {item.command}</div>
                {item.stdout && (
                  <pre className="text-[11px] font-mono text-slate-300 bg-black/40 p-2 rounded max-h-28 overflow-auto whitespace-pre-wrap">
                    {item.stdout}
                  </pre>
                )}
                {item.stderr && (
                  <pre className="text-[11px] font-mono text-rose-300 bg-rose-950/30 p-2 rounded mt-1 max-h-24 overflow-auto whitespace-pre-wrap">
                    {item.stderr}
                  </pre>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
