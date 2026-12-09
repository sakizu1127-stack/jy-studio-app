import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

interface ErrorBoundaryState {
  error: Error | null;
}

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("JY Studio UI Render Error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-screen w-screen bg-[#0d0f14] text-slate-200 flex items-center justify-center p-6">
          <div className="max-w-xl w-full rounded-2xl bg-[#141822] border border-rose-500/40 p-6 space-y-4">
            <h2 className="text-base font-bold text-rose-300">界面渲染遇到异常（已自动拦截防止黑屏）</h2>
            <pre className="text-xs font-mono bg-black/50 border border-white/10 rounded-xl p-3 overflow-auto max-h-56 text-rose-200 whitespace-pre-wrap">
              {this.state.error.message}
              {"\n"}
              {this.state.error.stack || ""}
            </pre>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
            >
              重新加载工作台
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </React.StrictMode>
);
