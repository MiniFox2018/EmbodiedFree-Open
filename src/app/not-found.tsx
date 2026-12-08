import React from 'react';
import Link from 'next/link';
import { AtSign, Compass, GitBranch, Radio } from 'lucide-react';
import { AtomicStarburst, GoogieOrbitAtom } from '@/components/ui/GoogieEmblems';
import { SEED_LEARNING_NODES } from '@/lib/seed-data';

export default function NotFoundPage() {
  return (
    <div className="bg-tactical-grid flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-200">
      <div className="brutalist-shadow-lg w-full max-w-xl overflow-hidden rounded-3xl border-2 border-slate-800 bg-slate-900">
        {/* Googie Tricolor Rocket-Fin Trim */}
        <div className="h-2 w-full bg-gradient-to-r from-[#FF5A26] via-[#FFB800] to-[#38B5B0]" />

        {/* Header */}
        <div className="flex items-center justify-between border-b-2 border-slate-800 bg-[#007F83] px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#1C1F26] bg-[#FFB800] text-[#1C1F26] shadow-[2px_2px_0px_#1C1F26]">
              <GoogieOrbitAtom className="h-6 w-6" />
            </span>
            <div>
              <div className="font-mono text-[10px] font-black uppercase tracking-widest text-[#FAF5E8]/90">
                ✦ 404 // ORBITAL COORDINATE NOT FOUND
              </div>
              <h1 className="font-display text-lg tracking-wide text-white">
                信号偏离轨道 · 未找到目标页面
              </h1>
            </div>
          </div>
          <span className="-skew-x-6 rounded-md border-2 border-[#1C1F26] bg-[#FF5A26] px-2.5 py-0.5 font-mono text-xs font-black text-white shadow-[2px_2px_0px_#1C1F26]">
            <span className="inline-block skew-x-6">404</span>
          </span>
        </div>

        {/* Body */}
        <div className="space-y-4 p-6">
          <div className="rounded-2xl border-2 border-slate-800 border-l-8 border-l-[#007F83] bg-slate-800 px-4 py-3.5">
            <div className="mb-1 inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-[10px] font-black text-[#1C1F26]">
              <AtomicStarburst className="h-3 w-3 text-[#FF5A26]" />
              NAVIGATION HINT
            </div>
            <p className="mt-1 text-sm font-medium leading-relaxed text-slate-200">
              您访问的太空档案坐标不存在或已迁移。可通过下方快捷舱门直达《具身自由》具身智能前沿情报总台、推特学者信息流或 {SEED_LEARNING_NODES.length} 篇结构化学习手册。
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
            <Link
              href="/?mode=feed&channel=sources"
              className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-2 font-mono text-xs font-extrabold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <Compass className="h-3.5 w-3.5 text-[#007F83]" />
              <span>信源矩阵</span>
            </Link>
            <Link
              href="/?mode=twitter"
              className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-2 font-mono text-xs font-extrabold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <AtSign className="h-3.5 w-3.5 text-[#007F83]" />
              <span>02 推特信息流</span>
            </Link>
            <Link
              href="/?mode=learning"
              className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-2 font-mono text-xs font-extrabold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <GitBranch className="h-3.5 w-3.5 text-[#FF5A26]" />
              <span>03 学习手册</span>
            </Link>
            <Link
              href="/"
              className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-4 py-2 font-mono text-xs font-extrabold text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>⚡ 返回前沿情报总台</span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
