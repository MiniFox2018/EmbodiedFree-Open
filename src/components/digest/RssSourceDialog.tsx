'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Plus, Rss, X } from 'lucide-react';

const RSS_CATEGORIES = ['顶刊', '顶会', '综述', '论文', '灵巧触觉', '数据集', '产业媒体'] as const;

interface RssSourceDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    kind: 'url' | 'file';
    location: string;
    name?: string;
    category: string;
  }) => Promise<void>;
}

export function RssSourceDialog({
  open,
  onClose,
  onSubmit,
}: RssSourceDialogProps) {
  const [kind, setKind] = useState<'url' | 'file'>('url');
  const [location, setLocation] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>('阅读');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className="no-translate m-auto w-11/12 max-w-md overflow-visible bg-transparent p-0 backdrop:bg-black/50 backdrop:backdrop-blur-sm"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      aria-label="添加自定义 RSS 订阅"
    >
      <div
        className="brutalist-shadow w-full max-w-md rounded-2xl border-2 border-[#1C1F26] bg-slate-900 p-5"
      >
        <div className="mb-4 flex items-center justify-between border-b-2 border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]">
              <Rss className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-black text-slate-100">添加自定义 RSS 订阅</h2>
              <p className="text-[11px] text-slate-400">
                验证 RSS 2.0 / Atom / JSON Feed 后入列，下次检查自动建基线并采集
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="关闭添加订阅"
            onClick={onClose}
            className="rounded-full border border-slate-800 p-1 text-slate-400 hover:text-[#FF5A26]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            const trimmedLocation = location.trim();
            if (!trimmedLocation) {
              setError('请输入有效的订阅地址或路径');
              return;
            }
            if (kind === 'url' && !/^https?:\/\/\S+/i.test(trimmedLocation)) {
              setError('请输入以 http:// 或 https:// 开头的有效订阅 URL');
              return;
            }
            setBusy(true);
            try {
              await onSubmit({
                kind,
                location: trimmedLocation,
                name: name.trim() || undefined,
                category,
              });
              setLocation('');
              setName('');
              onClose();
            } catch (err) {
              setError(err instanceof Error ? err.message : '添加失败');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3"
        >
          <div className="flex gap-2">
            {(['url', 'file'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKind(k)}
                className={`flex-1 rounded-xl border-2 px-3 py-1.5 text-xs font-extrabold transition ${
                  kind === k
                    ? 'border-[#1C1F26] bg-[#007F83] text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-300'
                }`}
              >
                {k === 'url' ? '🌐 在线订阅 URL' : '📄 本地 XML 文件'}
              </button>
            ))}
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-200">
              {kind === 'url' ? 'Feed URL *' : '项目 feeds/ 相对路径 *'}
            </label>
            <input
              type={kind === 'url' ? 'url' : 'text'}
              required
              placeholder={
                kind === 'url'
                  ? 'https://example.com/feed.xml'
                  : 'feeds/custom.xml'
              }
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#007F83]"
            />
            {kind === 'file' && (
              <p className="mt-1 font-mono text-[10px] text-slate-400">
                文件须位于项目的 <code className="text-[#007F83]">feeds/</code> 目录下。
                可填写 <code className="text-[#007F83]">feeds/custom.xml</code> 或 <code className="text-[#007F83]">custom.xml</code>。
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-200">
                自定义名称（可选）
              </label>
              <input
                type="text"
                placeholder="自动从 Feed 识别"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 outline-none focus:border-[#007F83]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-200">
                频道分组
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-3 py-2 text-xs font-bold text-slate-100 outline-none focus:border-[#007F83]"
              >
                {RSS_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border-2 border-[#FF5A26] bg-[#FF5A26]/10 px-3 py-2 text-xs font-bold text-[#FF5A26]">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border-2 border-slate-800 bg-slate-950 px-4 py-2 text-xs font-bold text-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={busy}
              className="te-keycap inline-flex items-center gap-1.5 rounded-xl border-2 border-[#1C1F26] bg-[#007F83] px-4 py-2 text-xs font-extrabold text-white transition hover:bg-[#FF5A26] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {busy ? '验证 Feed 有效性...' : '确认验证并添加'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
