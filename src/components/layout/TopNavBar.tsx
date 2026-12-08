'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  AtSign,
  GitBranch,
  Github,
  Moon,
  Plus,
  Radio,
  Search,
  Sun,
} from 'lucide-react';
import { IS_STATIC_DEMO, PUBLIC_GITHUB_REPO_URL } from '@/lib/static-demo-mode';
import { NavMode } from '@/lib/types';
import { GoogieOrbitAtom } from '../ui/GoogieEmblems';

interface TopNavBarProps {
  activeMode: NavMode;
  onModeChange: (mode: NavMode) => void;
  onOpenSearch: () => void;
  onOpenSubmit: () => void;
}

const THEME_STORAGE_KEY = 'embodiedfree_theme_googie_v1';

export function TopNavBar({
  activeMode,
  onModeChange,
  onOpenSearch,
  onOpenSubmit,
}: TopNavBarProps) {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const syncFromStorage = () => {
      try {
        const saved = localStorage.getItem(THEME_STORAGE_KEY);
        const resolved = saved === 'dark' ? 'dark' : 'light';
        setTheme(resolved);
        document.documentElement.setAttribute('data-theme', resolved);
      } catch {
        document.documentElement.setAttribute('data-theme', 'light');
      }
    };
    syncFromStorage();
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === THEME_STORAGE_KEY) syncFromStorage();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const activeTabRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeTabRef.current?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [activeMode]);

  function handleToggleTheme() {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage error
    }
  }

  const channels: {
    id: NavMode;
    code: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'feed', code: '01', label: '前沿情报', icon: Radio },
    { id: 'twitter', code: '02', label: '推特信息流', icon: AtSign },
    { id: 'learning', code: '03', label: '学习手册', icon: GitBranch },
  ];

  return (
    <header className="sticky top-0 z-40 border-b-2 border-slate-800 bg-[#007F83] text-[#FAF5E8] dark:bg-[#141C2B]">
      {/* Googie Mid-Century Rocket-Fin Tricolor Marquee Trim */}
      <div className="h-1.5 w-full bg-gradient-to-r from-[#FF5A26] via-[#FFB800] to-[#38B5B0]" />

      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-3 py-2.5 lg:px-5 xl:flex-nowrap">
        {/* Left: Googie Atomic Orbit Logo + Tilted Space-Age Signboard */}
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => onModeChange('feed')}
            className="group flex items-center gap-2 text-left"
          >
            <span className="te-keycap flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]">
              <GoogieOrbitAtom className="h-5 w-5" />
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="whitespace-nowrap font-display text-base tracking-wider text-[#FAF5E8] drop-shadow-[2px_2px_0px_#1C1F26] sm:text-lg">
                  EMBODIED FREE
                </span>
                <span className="-skew-x-6 shrink-0 whitespace-nowrap rounded-md border-2 border-[#1C1F26] bg-[#FF5A26] px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-white shadow-[2px_2px_0px_#1C1F26]">
                  <span className="inline-block skew-x-6">具身自由</span>
                </span>
              </div>
            </div>
          </button>
        </div>

        {/* Center: Space-Age Pill Tabs (01 - 06) */}
        <nav
          aria-label="主频道切换"
          className="order-3 flex w-full items-center gap-1 overflow-x-auto py-1 xl:order-2 xl:w-auto xl:min-w-0 xl:gap-1.5 xl:py-0"
        >
          {channels.map((ch) => {
            const Icon = ch.icon;
            const active = activeMode === ch.id;
            return (
              <button
                key={ch.id}
                ref={active ? activeTabRef : undefined}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onModeChange(ch.id)}
                className={`te-keycap flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border-2 border-[#1C1F26] px-2 py-1 font-mono text-[11px] font-extrabold transition-all 2xl:gap-1.5 2xl:px-3.5 2xl:py-1.5 2xl:text-xs ${
                  active
                    ? 'bg-[#FF5A26] text-white'
                    : 'bg-[#FAF5E8] text-[#1C1F26] hover:bg-[#FFB800]'
                }`}
              >
                <span className={active ? 'text-[#FFB800]' : 'text-[#007F83]'}>
                  {ch.code}
                </span>
                <Icon className="h-3.5 w-3.5" />
                <span>{ch.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Pill Controls */}
        <div className="order-2 flex shrink-0 items-center gap-1.5 xl:order-3 2xl:gap-2">
          <button
            type="button"
            onClick={onOpenSearch}
            className="te-keycap flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-[#1C1F26] bg-[#FAF5E8] px-2.5 py-1 font-mono text-[11px] font-extrabold text-[#1C1F26] transition hover:bg-[#FFB800] 2xl:px-3 2xl:py-1.5 2xl:text-xs"
            title="全局搜索 (⌘K / Ctrl+K)"
          >
            <Search className="h-3.5 w-3.5 text-[#007F83]" />
            <span className="hidden md:inline 2xl:hidden">检索</span>
            <span className="hidden 2xl:inline">检索档案...</span>
            <kbd className="rounded-full border border-[#1C1F26] bg-[#FFB800] px-1.5 py-0.5 font-mono text-[10px] font-black text-[#1C1F26]">
              ⌘K
            </kbd>
          </button>

          {/* Daytime Atomic Pavilion / Midnight Neon Lounge Toggle (CSS-driven icons avoid hydration flash) */}
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={theme === 'light' ? '切换至星夜霓虹暗色主题' : '切换至日光太空亮色主题'}
            className="te-keycap inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-[#1C1F26] bg-[#FAF5E8] px-2.5 py-1 font-mono text-[11px] font-extrabold text-[#1C1F26] transition hover:bg-[#FFB800] 2xl:px-3 2xl:py-1.5 2xl:text-xs"
            title={
              theme === 'light'
                ? '当前：Googie 原子日光模式 · 点击切换至星夜霓虹'
                : '当前：Googie 星夜霓虹模式 · 点击切换至原子日光'
            }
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

          {IS_STATIC_DEMO ? (
            <a
              href={PUBLIC_GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="查看 GitHub 开源仓库"
              title="查看 EmbodiedFree-Open GitHub 源码仓库"
              className="te-keycap inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-2.5 py-1 font-mono text-[11px] font-extrabold text-[#1C1F26] transition hover:bg-[#FF5A26] hover:text-white 2xl:px-3.5 2xl:py-1.5 2xl:text-xs"
            >
              <Github className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">GitHub 源码</span>
              <ArrowUpRight className="h-3 w-3" />
            </a>
          ) : (
            <button
              type="button"
              onClick={onOpenSubmit}
              aria-label="投递信源"
              className="te-keycap inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-2.5 py-1 font-mono text-[11px] font-extrabold text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26] 2xl:px-3.5 2xl:py-1.5 2xl:text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">投递信源</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
