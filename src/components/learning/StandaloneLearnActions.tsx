'use client';

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  FlaskConical,
  Moon,
  Sun,
} from 'lucide-react';
import { useStudyProgress } from '@/lib/study-progress/client';

const THEME_STORAGE_KEY = 'embodiedfree_theme_googie_v1';

export function StandaloneThemeButton() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      const initial = saved === 'dark' ? 'dark' : 'light';
      setTheme(initial);
      document.documentElement.setAttribute('data-theme', initial);
    } catch {
      document.documentElement.setAttribute('data-theme', 'light');
    }

    function onStorage(e: StorageEvent) {
      if (e.key === THEME_STORAGE_KEY && e.newValue) {
        const next = e.newValue === 'dark' ? 'dark' : 'light';
        setTheme(next);
        document.documentElement.setAttribute('data-theme', next);
      }
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage error
    }
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={theme === 'light' ? '切换至星夜霓虹主题' : '切换至原子日光主题'}
      title={
        theme === 'light'
          ? '当前：Googie 原子日光模式 · 点击切换至星夜霓虹'
          : '当前：Googie 星夜霓虹模式 · 点击切换至原子日光'
      }
      className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs font-extrabold text-slate-100 transition hover:bg-[#FFB800] hover:text-[#1C1F26]"
    >
      <span className="inline-flex items-center gap-1.5 dark:hidden">
        <Sun className="h-3.5 w-3.5 text-[#FF5A26]" />
        <span className="hidden sm:inline">日光太空</span>
      </span>
      <span className="hidden items-center gap-1.5 dark:inline-flex">
        <Moon className="h-3.5 w-3.5 text-[#007F83]" />
        <span className="hidden sm:inline">星夜霓虹</span>
      </span>
    </button>
  );
}

export function StandaloneLabBadge({ nodeId }: { nodeId: string }) {
  const { verifiedLabs } = useStudyProgress();
  if (!verifiedLabs.includes(nodeId)) return null;
  return (
    <span
      title="本章浏览器 Pyodide 实验已成功运行并通过核验（已跨浏览器持久化）"
      className="inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 font-mono text-xs font-black text-white"
    >
      <FlaskConical className="h-3.5 w-3.5 text-[#FFB800]" />
      <span>🧪 实验已核验</span>
    </span>
  );
}

export function StandaloneCompleteButton({ nodeId }: { nodeId: string }) {
  const { completedNodes, persisted, toggleCompletedNode } = useStudyProgress();
  const completed = completedNodes.includes(nodeId);

  return (
    <button
      type="button"
      onClick={() => toggleCompletedNode(nodeId)}
      title={
        persisted
          ? '通关记录已与服务端 data/study-progress.json 跨浏览器同步'
          : '通关记录保存在当前浏览器本地缓存'
      }
      className={`te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] px-4 py-2 font-mono text-xs font-black transition ${
        completed
          ? 'bg-[#007F83] text-white'
          : 'bg-[#FFB800] text-[#1C1F26] hover:bg-[#FF5A26] hover:text-white'
      }`}
    >
      {completed ? (
        <>
          <CheckCircle2 className="h-4 w-4" />
          <span>已打卡通关</span>
        </>
      ) : (
        <>
          <Circle className="h-4 w-4" />
          <span>原地打卡通关</span>
        </>
      )}
    </button>
  );
}

export function StandaloneWorkflowActions(_props: {
  nodeId: string;
  title: string;
  summary: string;
  category: string;
  compact?: boolean;
}) {
  return null;
}
