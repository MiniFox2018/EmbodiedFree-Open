'use client';

import React from 'react';
import { CheckSquare, Download, Trash2, X } from 'lucide-react';

interface PickerBarProps {
  active: boolean;
  selectedCount: number;
  totalVisibleCount: number;
  downloading?: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onDownloadSelected: () => void;
  onExit: () => void;
}

export function PickerBar({
  active,
  selectedCount,
  totalVisibleCount,
  downloading = false,
  onSelectAll,
  onClear,
  onDownloadSelected,
  onExit,
}: PickerBarProps) {
  if (!active) return null;

  return (
    <div className="no-translate fixed bottom-4 left-1/2 z-40 w-[min(94vw,680px)] -translate-x-1/2">
      <div className="brutalist-shadow flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#1C1F26] bg-slate-900 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-xs font-extrabold text-[#1C1F26]">
            <CheckSquare className="h-3.5 w-3.5" />
            已选 {selectedCount} 条
          </span>
          {totalVisibleCount > 0 && (
            <button
              type="button"
              onClick={onSelectAll}
              className="rounded-full border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-bold text-slate-200 transition hover:bg-[#007F83] hover:text-white"
            >
              全选当前 ({totalVisibleCount})
            </button>
          )}
          {selectedCount > 0 && (
            <button
              type="button"
              onClick={onClear}
              className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-bold text-slate-300 transition hover:text-[#FF5A26]"
            >
              <Trash2 className="h-3 w-3" />
              清空
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={selectedCount === 0 || downloading}
            onClick={onDownloadSelected}
            className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3.5 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#FF5A26] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" />
            {downloading
              ? '打包导出中...'
              : `下载所选 (${selectedCount}) Markdown`}
          </button>
          <button
            type="button"
            onClick={onExit}
            title="退出选择模式"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-slate-800 bg-slate-950 text-slate-300 transition hover:border-[#FF5A26] hover:text-[#FF5A26]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
