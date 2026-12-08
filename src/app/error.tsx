'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { AtomicStarburst, GoogieOrbitAtom } from '@/components/ui/GoogieEmblems';

export default function GlobalErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[EmbodiedFree ErrorBoundary]', error);
  }, [error]);

  return (
    <div className="bg-tactical-grid flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-200">
      <div className="brutalist-shadow-lg w-full max-w-xl overflow-hidden rounded-3xl border-2 border-slate-800 bg-slate-900">
        {/* Googie Tricolor Rocket-Fin Trim */}
        <div className="h-2 w-full bg-gradient-to-r from-[#FF5A26] via-[#FFB800] to-[#007F83]" />

        {/* Header */}
        <div className="flex items-center justify-between border-b-2 border-slate-800 bg-[#FF5A26] px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#1C1F26] bg-[#FFB800] text-[#1C1F26] shadow-[2px_2px_0px_#1C1F26]">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div>
              <div className="font-mono text-[10px] font-black uppercase tracking-widest text-[#FAF5E8]/90">
                ✦ TELEMETRY FAULT // 轨道异常拦截
              </div>
              <h1 className="font-display text-lg tracking-wide text-white">
                控制台组件发生意外中断
              </h1>
            </div>
          </div>
          <GoogieOrbitAtom className="h-7 w-7 text-[#FAF5E8]" />
        </div>

        {/* Body */}
        <div className="space-y-4 p-6">
          <p className="text-sm font-medium leading-relaxed text-slate-200">
            《具身自由 EmbodiedFree》前端容错护栏已自动隔离当前异常，您的本地打卡进度、自定义投递记录与双模档案均安全无损。
          </p>

          <div className="rounded-2xl border-2 border-slate-800 border-l-8 border-l-[#FF5A26] bg-slate-950 p-4 font-mono text-xs">
            <div className="mb-1 flex items-center gap-1.5 font-extrabold text-[#007F83]">
              <AtomicStarburst className="h-3 w-3 text-[#FFB800]" />
              <span>DIAGNOSTIC_LOG</span>
              {error.digest && (
                <span className="ml-auto rounded-full border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-400">
                  DIGEST: {error.digest}
                </span>
              )}
            </div>
            <p className="break-words text-slate-300">
              {error.message || '未知运行时渲染异常'}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <Link
              href="/"
              className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-950 px-4 py-2 font-mono text-xs font-extrabold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <Home className="h-3.5 w-3.5" />
              <span>返回门户总台</span>
            </Link>
            <button
              type="button"
              onClick={() => reset()}
              className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-5 py-2 font-mono text-xs font-extrabold text-white transition hover:bg-[#FF5A26]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>⚡ 重新挂载控制台</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
