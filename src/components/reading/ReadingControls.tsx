'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  EyeOff,
  SlidersHorizontal,
} from 'lucide-react';
import type { ReadingPreferences } from '@/lib/read-state/types';

/** Shared dimming classes for already-read cards across 01 Frontier and 02 Twitter. */
export function readCardDimClass(isRead: boolean, dimReadItems: boolean): string {
  if (!isRead || !dimReadItems) return '';
  return 'opacity-60 saturate-[0.72] hover:opacity-100 hover:saturate-100';
}

function PreferenceToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-extrabold text-slate-100">{title}</span>
        <span className="mt-0.5 block text-[11px] leading-snug text-slate-400">
          {description}
        </span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'border-[#1C1F26] bg-[#FF5A26]'
            : 'border-slate-700 bg-slate-800'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[18px]' : 'translate-x-0.5'
          }`}
        />
      </button>
    </label>
  );
}

export function ReadingSettingsPopover({
  preferences,
  persisted,
  retentionDays = 100,
  showVideoOption = false,
  onUpdate,
}: {
  preferences: ReadingPreferences;
  persisted: boolean;
  retentionDays?: number;
  showVideoOption?: boolean;
  onUpdate: (patch: Partial<ReadingPreferences>) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="阅读与已读偏好设置"
        title="阅读与已读偏好设置（滚出已读 / 淡化已读 / 仅显示未读）"
        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[11px] font-extrabold transition ${
          open
            ? 'border-[#1C1F26] bg-[#007F83] text-white'
            : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-[#007F83] hover:text-[#007F83]'
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">阅读偏好</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="阅读与已读偏好设置"
          className="brutalist-shadow-lg absolute right-0 z-50 mt-2 w-[310px] rounded-2xl border-2 border-[#1C1F26] bg-slate-900 p-4 text-left sm:w-[340px]"
        >
          <div className="mb-1 text-[11px] font-black tracking-wide text-slate-400">
            时间线
          </div>
          <div className="divide-y divide-slate-800/80">
            <PreferenceToggleRow
              title="仅显示未读"
              description="时间线中只显示未读条目。顶部未读筛选按钮也会同步开关，下次启动保持不变。"
              checked={preferences.onlyUnread}
              onChange={(v) => onUpdate({ onlyUnread: v })}
            />
            {showVideoOption && (
              <PreferenceToggleRow
                title="自动播放视频"
                description="视口内静音自动播放视频与动图。关闭后，视频需要点击才会播放。"
                checked={preferences.autoPlayVideo}
                onChange={(v) => onUpdate({ autoPlayVideo: v })}
              />
            )}
            <PreferenceToggleRow
              title="淡化已读条目"
              description="淡化时间线中已读条目的显示颜色，悬停时恢复清晰。"
              checked={preferences.dimReadItems}
              onChange={(v) => onUpdate({ dimReadItems: v })}
            />
          </div>

          <div className="mt-3 mb-1 border-t border-slate-800 pt-3 text-[11px] font-black tracking-wide text-slate-400">
            标记已读
          </div>
          <div className="divide-y divide-slate-800/80">
            <PreferenceToggleRow
              title="滚动浏览文章时"
              description="当条目滚动出可视区域顶部时自动将其标记为已读。"
              checked={preferences.markReadOnScroll}
              onChange={(v) => onUpdate({ markReadOnScroll: v })}
            />
            <PreferenceToggleRow
              title="悬停在文章上时"
              description="当鼠标悬停在条目上片刻时自动将其标记为已读。"
              checked={preferences.markReadOnHover}
              onChange={(v) => onUpdate({ markReadOnHover: v })}
            />
            <PreferenceToggleRow
              title="单项内容进入视图时"
              description="当条目进入可视区域时立即将其标记为已读。"
              checked={preferences.markReadOnView}
              onChange={(v) => onUpdate({ markReadOnView: v })}
            />
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-slate-800 pt-2.5 font-mono text-[10px] font-bold text-slate-400">
            <span>
              {persisted ? '● 已持久化至 data/read-state.json' : '○ 仅当前浏览器缓存'}
            </span>
            <span>保留 {retentionDays} 天</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function ReadingToolbarControls({
  unreadCount,
  sessionReadCount = 0,
  preferences,
  persisted,
  retentionDays = 100,
  showVideoOption = false,
  markAllLabel = '本页标为已读',
  onUpdatePreferences,
  onMarkAllRead,
  onClearSessionPins,
}: {
  unreadCount: number;
  sessionReadCount?: number;
  preferences: ReadingPreferences;
  persisted: boolean;
  retentionDays?: number;
  showVideoOption?: boolean;
  markAllLabel?: string;
  onUpdatePreferences: (patch: Partial<ReadingPreferences>) => void;
  onMarkAllRead: () => void;
  onClearSessionPins?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-extrabold">
      <button
        type="button"
        onClick={() => onUpdatePreferences({ onlyUnread: !preferences.onlyUnread })}
        title={preferences.onlyUnread ? '点击显示全部条目' : '仅显示未读条目（自动记忆偏好）'}
        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 transition ${
          preferences.onlyUnread
            ? 'border-[#1C1F26] bg-[#FF5A26] text-white'
            : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-[#FF5A26]'
        }`}
      >
        <span>仅看未读</span>
        <span
          className={`rounded-full px-1.5 text-[10px] ${
            preferences.onlyUnread ? 'bg-black/20 text-white' : 'bg-slate-800 text-slate-200'
          }`}
        >
          {unreadCount}
        </span>
      </button>

      {preferences.onlyUnread && sessionReadCount > 0 && onClearSessionPins && (
        <button
          type="button"
          onClick={onClearSessionPins}
          title="隐藏本次浏览刚标记为已读的条目"
          className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
        >
          <EyeOff className="h-3 w-3" />
          <span>隐藏刚读完 ({sessionReadCount})</span>
        </button>
      )}

      <button
        type="button"
        disabled={unreadCount === 0}
        onClick={onMarkAllRead}
        title="仅将当前筛选范围内的未读条目标记为已读，不影响其他频道或账号"
        className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83] disabled:cursor-not-allowed disabled:opacity-45"
      >
        <CheckCheck className="h-3.5 w-3.5 text-[#007F83]" />
        <span>{markAllLabel}</span>
      </button>

      <ReadingSettingsPopover
        preferences={preferences}
        persisted={persisted}
        retentionDays={retentionDays}
        showVideoOption={showVideoOption}
        onUpdate={onUpdatePreferences}
      />
    </div>
  );
}

export function ReadStatusDotButton({
  isRead,
  onToggle,
  size = 'sm',
}: {
  isRead: boolean;
  onToggle: () => void;
  size?: 'xs' | 'sm';
}) {
  const dim = size === 'xs' ? 'h-5 w-5' : 'h-6 w-6';
  return (
    <button
      type="button"
      onClick={(ev) => {
        ev.stopPropagation();
        onToggle();
      }}
      aria-label={isRead ? '已读，点击标回未读' : '未读，点击标为已读'}
      title={isRead ? '已读 · 点击标回未读' : '未读 · 点击标为已读'}
      className={`inline-flex ${dim} shrink-0 items-center justify-center rounded-full border transition ${
        isRead
          ? 'border-slate-700/80 bg-slate-950/70 text-slate-500 hover:border-[#FF5A26] hover:text-[#FF5A26]'
          : 'border-[#FF5A26]/60 bg-[#FF5A26]/15 text-[#FF5A26] hover:bg-[#FF5A26] hover:text-white'
      }`}
    >
      {isRead ? (
        <Check className="h-3 w-3" />
      ) : (
        <span className="h-2 w-2 rounded-full bg-current" />
      )}
    </button>
  );
}
