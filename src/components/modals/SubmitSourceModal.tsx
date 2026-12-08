'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Loader2,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { fetchAdminJson } from '@/lib/admin-client';
import { CuratedItem } from '@/lib/types';

interface SubmitSourceModalProps {
  open: boolean;
  initialUrl?: string | null;
  onClose: () => void;
  onItemIngested: (item: CuratedItem) => void;
}

const SAMPLE_URLS = [
  'https://github.com/google-deepmind/mujoco_playground',
  'https://arxiv.org/abs/2502.12516',
  'https://github.com/huggingface/lerobot',
];

function buildBookmarkletCode(portalOrigin: string): string {
  return `javascript:void(window.open('${portalOrigin}/?ingest='+encodeURIComponent(location.href),'_blank','noopener'))`;
}

export function SubmitSourceModal({
  open,
  initialUrl,
  onClose,
  onItemIngested,
}: SubmitSourceModalProps) {
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ingestedResult, setIngestedResult] = useState<{
    item: CuratedItem;
    pipelineMode: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [portalOrigin, setPortalOrigin] = useState('http://localhost:3000');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const bookmarkletAnchorRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.origin) {
      setPortalOrigin(window.location.origin);
    }
  }, []);

  const bookmarkletCode = useMemo(
    () => buildBookmarkletCode(portalOrigin),
    [portalOrigin]
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setIngestedResult(null);
    setUrl(typeof initialUrl === 'string' && initialUrl.trim() ? initialUrl.trim() : '');
  }, [open, initialUrl]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    if (!dialog.open) {
      dialog.showModal();
    }
    const timer = window.setTimeout(() => urlInputRef.current?.focus(), 20);
    return () => {
      window.clearTimeout(timer);
      if (dialog.open) {
        dialog.close();
      }
    };
  }, [open]);

  useEffect(() => {
    if (open && bookmarkletAnchorRef.current) {
      bookmarkletAnchorRef.current.setAttribute('href', bookmarkletCode);
    }
  }, [open, bookmarkletCode]);

  if (!open) return null;

  async function handleIngest(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setLoading(true);
    setError(null);
    setIngestedResult(null);

    try {
      const res = await fetchAdminJson('/api/ingest', {
        url: url.trim(),
        note: note.trim() || undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || '采集入库失败');
      }
      if (data.item) {
        setIngestedResult({
          item: data.item as CuratedItem,
          pipelineMode: data.pipeline_mode || 'local_heuristic',
        });
        onItemIngested(data.item as CuratedItem);
        setUrl('');
        setNote('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '请求异常');
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyBookmarklet() {
    try {
      await navigator.clipboard.writeText(bookmarkletCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="m-auto w-full max-w-2xl overflow-visible border-none bg-transparent p-4 backdrop:bg-[#1C1F26]/55 backdrop:backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label="投递新信源与浏览器小书签"
    >
      <div
        className="brutalist-shadow-lg w-full max-w-2xl overflow-hidden rounded-3xl border-2 border-slate-800 bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b-2 border-slate-800 bg-[#007F83] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl border-2 border-[#1C1F26] bg-[#FFB800] p-1 text-[#1C1F26]">
              <Wand2 className="h-4 w-4" />
            </span>
            <h2 className="font-display text-sm font-extrabold tracking-wide text-white">
              ✦ AI 结构化去水入库 & 一秒采集小书签
            </h2>
          </div>
          <button
            type="button"
            aria-label="关闭投递弹窗"
            onClick={onClose}
            className="te-keycap rounded-full border-2 border-[#1C1F26] bg-[#FAF5E8] p-1.5 text-[#1C1F26] hover:bg-[#FF5A26] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 p-5">
          {/* Section 1: Direct URL Ingest */}
          <form onSubmit={handleIngest} className="space-y-3">
            <div>
              <label
                htmlFor="ingest-url"
                className="mb-1.5 block text-xs font-extrabold text-slate-100"
              >
                粘贴一手源头 URL（支持 arXiv、GitHub、微信公众号、X/Twitter 或实验室主页）
              </label>
              <input
                ref={urlInputRef}
                id="ingest-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://x.com/.../status/... 或 https://github.com/..."
                className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-3.5 py-2 font-mono text-xs font-bold text-slate-100 placeholder:text-slate-500 focus:border-[#007F83] focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-slate-400">
                <span>快速填入测试:</span>
                {SAMPLE_URLS.map((sample) => {
                  const stripped = sample.replace(/^https?:\/\//i, '');
                  const label =
                    stripped.length > 44 ? `${stripped.slice(0, 41)}...` : stripped;
                  return (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setUrl(sample)}
                      title={sample}
                      className="rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#007F83] transition hover:border-[#1C1F26] hover:bg-[#FFB800] hover:text-[#1C1F26]"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="ingest-note"
                className="mb-1 block text-xs font-extrabold text-slate-200"
              >
                补充推荐理由 / 实测亮点（可选）
              </label>
              <input
                id="ingest-note"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="例如：支持 MuJoCo MJX 4096 并行训练，附带宇树 G1 配置"
                className="w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-3.5 py-2 text-xs font-medium text-slate-100 placeholder:text-slate-500 focus:border-[#007F83] focus:outline-none"
              />
            </div>

            {error && (
              <div className="rounded-xl border-2 border-[#FF5A26] bg-[#FF5A26]/10 px-3 py-2 text-xs font-bold text-[#FF5A26]">
                {error}
              </div>
            )}

            {ingestedResult && (
              <div className="space-y-1.5 rounded-2xl border-2 border-slate-800 bg-slate-800 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-extrabold text-[#007F83]">
                    <Sparkles className="h-3.5 w-3.5" />
                    已收录，可通过全局搜索查找。
                  </span>
                  <span className="rounded-full border border-[#1C1F26] bg-[#FFB800] px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#1C1F26]">
                    {ingestedResult.pipelineMode}
                  </span>
                </div>
                <a
                  href={ingestedResult.item.direct_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-extrabold text-slate-100 hover:underline"
                >
                  {ingestedResult.item.title}
                </a>
                <div className="text-[11px] font-medium text-slate-300">
                  {ingestedResult.item.tldr_summary}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="te-keycap rounded-full border-2 border-slate-800 bg-slate-950 px-3.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
              >
                关闭
              </button>
              <button
                type="submit"
                disabled={loading || !url.trim()}
                className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FF5A26] px-4 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#FFB800] hover:text-[#1C1F26] disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Jina + AI 去水解析中...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>⚡ AI 去水并入库</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Section 2: Browser Bookmarklet */}
          <div className="rounded-2xl border-2 border-slate-800 bg-slate-950 p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#007F83]">
                <Bookmark className="h-3.5 w-3.5" />
                <span>浏览器「一秒入库」小书签 (Bookmarklet)</span>
              </div>
              <button
                type="button"
                onClick={handleCopyBookmarklet}
                className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-slate-800 bg-slate-900 px-2.5 py-0.5 font-mono text-[10px] font-bold text-slate-100 hover:bg-[#FFB800] hover:text-[#1C1F26]"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-[#007F83]" />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>复制脚本</span>
                  </>
                )}
              </button>
            </div>
            <p className="mb-3 text-[11px] font-medium leading-relaxed text-slate-300">
              将下方金黄色航天胶囊按钮直接<strong className="font-extrabold text-slate-100">拖拽到浏览器书签栏</strong>（已绑定当前门户地址 <code className="font-mono font-bold text-[#007F83]">{portalOrigin}</code>）。日常刷 GitHub / X / arXiv / 知乎时点击该书签，将在新标签页自动打开门户并预填当前网页 URL（不受第三方站点 CSP 或 Mixed Content 拦截）。
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a
                ref={bookmarkletAnchorRef}
                onClick={(e) => e.preventDefault()}
                draggable
                className="te-keycap inline-flex cursor-grab items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3.5 py-1.5 text-xs font-extrabold text-[#1C1F26] active:cursor-grabbing"
                title="拖拽我到浏览器书签栏！"
              >
                ⚡ 投递至具身自由
              </a>
              <span className="font-mono text-[10px] font-bold text-slate-400">
                ← 拖到浏览器书签栏即可安装
              </span>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
