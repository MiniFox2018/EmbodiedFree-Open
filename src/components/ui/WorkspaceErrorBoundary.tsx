'use client';

import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface WorkspaceErrorBoundaryProps {
  resetKey: string;
  label?: string;
  children: React.ReactNode;
}

interface WorkspaceErrorBoundaryState {
  error: Error | null;
}

export class WorkspaceErrorBoundary extends React.Component<
  WorkspaceErrorBoundaryProps,
  WorkspaceErrorBoundaryState
> {
  state: WorkspaceErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): WorkspaceErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: WorkspaceErrorBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error) {
    console.error('[WorkspaceErrorBoundary]', error);
  }

  render() {
    if (this.state.error) {
      const isChunkError =
        this.state.error.name === 'ChunkLoadError' ||
        /Loading chunk|Failed to fetch dynamically imported module/i.test(
          this.state.error.message || ''
        );
      return (
        <div
          role="alert"
          className="brutalist-shadow mx-auto my-6 max-w-2xl rounded-2xl border-2 border-[#FF5A26]/60 bg-slate-900 p-6 text-slate-200"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#FF5A26]" />
            <div className="min-w-0 flex-1 space-y-2">
              <h2 className="text-sm font-black text-slate-100">
                {this.props.label ? `${this.props.label} 渲染异常` : '当前模块渲染异常'}
              </h2>
              <p className="text-xs leading-relaxed text-slate-400">
                {isChunkError
                  ? '模块资源可能已在服务端更新，请点击重试或刷新页面加载最新版本。其他模块仍可从顶部导航栏正常切换。'
                  : this.state.error.message || '发生了未预期的前端渲染错误，其他模块不受影响。'}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => this.setState({ error: null })}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#007F83] bg-[#007F83]/15 px-3.5 py-1.5 font-mono text-xs font-bold text-[#007F83] transition hover:bg-[#007F83] hover:text-white"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  重试渲染
                </button>
                {isChunkError && (
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="rounded-full border border-slate-700 bg-slate-950 px-3.5 py-1.5 font-mono text-xs font-bold text-slate-300 transition hover:border-slate-500"
                  >
                    刷新页面
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
