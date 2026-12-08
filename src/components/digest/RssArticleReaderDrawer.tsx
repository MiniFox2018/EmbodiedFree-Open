'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import 'katex/dist/katex.min.css';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  FileText,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Plug,
  Sparkles,
  Type,
  X,
} from 'lucide-react';
import type { RssEntryItem } from '@/lib/digest/types';
import { estimateReadingStats, isFullTextRssEntry } from '@/lib/digest/rss-entries';
export { estimateReadingStats, isFullTextRssEntry };
import { stripMarkdownSyntax } from '@/lib/robotics-glossary';
import {
  type ListNode,
  MathTex,
  parseMarkdownBlocks,
  renderCellWithBreaks,
  renderInline,
  renderSyntaxHighlightedCode,
} from '../learning/markdown-core';

export interface RssArticleReaderDrawerProps {
  entry: RssEntryItem | null;
  onClose: () => void;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  formatPublished: (raw: string) => string;
  onSaveFullText?: (payload: {
    day: string;
    entryId: number;
    content: string;
    format: 'html' | 'markdown' | 'plain';
  }) => Promise<RssEntryItem | void>;
  onOpenWechatBridge?: () => void;
}

function isWechatEntry(entry: RssEntryItem): boolean {
  return (
    /mp\.weixin\.qq\.com/i.test(entry.url || '') ||
    /微信|公众号|机器人大讲堂|具身元点|工业机器人|机器人robot|古月居|具身智能之心/i.test(
      entry.source || ''
    )
  );
}

function normalizeImageHref(raw: string): string {
  const cleaned = raw.trim();
  if (!/^https?:\/\//i.test(cleaned)) return '';
  return cleaned.replace(/^http:\/\/(mmbiz\.(?:qpic|qlogo)\.cn)/i, 'https://$1');
}

function renderInlineWithRemoteImages(
  text: string,
  onZoomImage: (src: string, alt: string) => void
): React.ReactNode {
  const imgRegex = /!\[([^\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))+)\)/g;
  if (!imgRegex.test(text)) {
    return renderInline(text, undefined, undefined, null);
  }
  imgRegex.lastIndex = 0;

  const out: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = imgRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      const before = text.slice(lastIdx, match.index);
      if (before.trim()) {
        out.push(
          <React.Fragment key={`t-${keyCounter++}`}>
            {renderInline(before, undefined, undefined, null)}
          </React.Fragment>
        );
      }
    }
    const alt = match[1] || '文章配图';
    const src = normalizeImageHref(match[2]);
    if (src) {
      out.push(
        <figure
          key={`img-${keyCounter++}`}
          className="my-4 overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-950 p-1.5"
        >
          <button
            type="button"
            onClick={() => onZoomImage(src, alt)}
            title="点击查看大图"
            className="block w-full cursor-zoom-in overflow-hidden rounded-xl text-left"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={alt}
              referrerPolicy="no-referrer"
              loading="lazy"
              className="mx-auto max-h-[560px] w-auto max-w-full rounded-xl object-contain"
            />
          </button>
          {alt && !/^(?:配图|文章配图|图片|插图|封面|封面图|image|img|photo|picture)$/i.test(alt.trim()) && (
            <figcaption className="mt-1.5 flex items-center justify-center gap-1 text-center font-mono text-[11px] text-slate-400">
              <ImageIcon className="h-3 w-3 shrink-0 text-[#007F83]" />
              <span>{alt}</span>
            </figcaption>
          )}
        </figure>
      );
    }
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < text.length) {
    const tail = text.slice(lastIdx);
    if (tail.trim()) {
      out.push(
        <React.Fragment key={`t-${keyCounter++}`}>
          {renderInline(tail, undefined, undefined, null)}
        </React.Fragment>
      );
    }
  }
  return out;
}

function renderArticleList(
  list: ListNode,
  depth: number,
  onZoomImage: (src: string, alt: string) => void
): React.ReactNode {
  const Tag = list.ordered ? 'ol' : 'ul';
  return (
    <Tag
      start={list.ordered && list.start !== 1 ? list.start : undefined}
      className={`my-3 space-y-2 ${
        list.ordered ? 'list-decimal' : 'list-disc'
      } ${depth > 0 ? 'ml-5' : 'pl-5'}`}
    >
      {list.items.map((item, idx) => (
        <li key={idx} className="leading-relaxed">
          <div>{renderInlineWithRemoteImages(item.text, onZoomImage)}</div>
          {item.children.map((ch, cIdx) => {
            if (ch.kind === 'sublist') {
              return (
                <React.Fragment key={cIdx}>
                  {renderArticleList(ch.list, depth + 1, onZoomImage)}
                </React.Fragment>
              );
            }
            if (ch.kind === 'math') {
              return (
                <div key={cIdx} className="my-2 overflow-x-auto">
                  <MathTex tex={ch.formula} display />
                </div>
              );
            }
            return (
              <p key={cIdx} className="mt-1 leading-relaxed">
                {renderInlineWithRemoteImages(ch.text, onZoomImage)}
              </p>
            );
          })}
        </li>
      ))}
    </Tag>
  );
}

const FONT_SIZE_CLASSES = [
  'text-[14px] leading-[1.85]',
  'text-[15.5px] leading-[1.9]',
  'text-[17px] leading-[1.95]',
] as const;

export function RssArticleReaderDrawer({
  entry,
  onClose,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  formatPublished,
  onSaveFullText,
  onOpenWechatBridge,
}: RssArticleReaderDrawerProps) {
  const [fontIdx, setFontIdx] = useState<0 | 1 | 2>(1);
  const [wide, setWide] = useState(false);
  const [copied, setCopied] = useState(false);
  const [zoomImg, setZoomImg] = useState<{ src: string; alt: string } | null>(null);
  const scrollPaneRef = useRef<HTMLDivElement | null>(null);

  // Manual full-text paste/import state
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importHtmlPayload, setImportHtmlPayload] = useState('');
  const [savingImport, setSavingImport] = useState(false);
  const [importError, setImportError] = useState('');
  const [importSuccess, setImportSuccess] = useState('');

  useEffect(() => {
    setImportOpen(false);
    setImportText('');
    setImportHtmlPayload('');
    setImportError('');
    setImportSuccess('');
    setCopied(false);
    setZoomImg(null);
    if (scrollPaneRef.current) {
      scrollPaneRef.current.scrollTop = 0;
    }
  }, [entry?.id]);

  // Keyboard shortcuts: Escape closes lightbox or drawer; ArrowLeft / ArrowRight step between entries
  useEffect(() => {
    if (!entry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inInput = tag === 'TEXTAREA' || tag === 'INPUT' || (e.target as HTMLElement | null)?.isContentEditable;
      if (e.key === 'Escape') {
        if (zoomImg) {
          setZoomImg(null);
          return;
        }
        onClose();
        return;
      }
      if (inInput) return;
      if (e.key === 'ArrowLeft' && hasPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === 'ArrowRight' && hasNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entry, zoomImg, onClose, hasPrev, hasNext, onPrev, onNext]);

  const hasFullText = entry ? isFullTextRssEntry(entry) : false;
  const articleBody = useMemo(() => {
    if (!entry) return '';
    return (entry.body || entry.summary || '').trim();
  }, [entry]);

  const blocks = useMemo(() => {
    if (!articleBody) return [];
    return parseMarkdownBlocks(articleBody);
  }, [articleBody]);

  const stats = useMemo(() => estimateReadingStats(articleBody), [articleBody]);

  if (!entry) return null;

  const isWechat = isWechatEntry(entry);
  const safeHref = /^https?:\/\//i.test(entry.url || '') ? entry.url : '';
  const safeCover = normalizeImageHref(entry.image || '');
  const coverAlreadyInBody = Boolean(
    safeCover &&
      (articleBody.includes(safeCover) || (isWechat && hasFullText && stats.images > 0))
  );

  const handleCopyMarkdown = async () => {
    const md = [
      `# ${entry.title}`,
      '',
      `- 来源：${entry.source}${entry.published ? ` · ${formatPublished(entry.published)}` : ''}`,
      ...(safeHref ? [`- 原文：${safeHref}`] : []),
      '',
      articleBody,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSavePaste = async () => {
    if (!onSaveFullText) return;
    setImportError('');
    setImportSuccess('');
    const useHtml = Boolean(importHtmlPayload.trim());
    const payloadContent = useHtml ? importHtmlPayload : importText.trim();
    if (payloadContent.length < 20) {
      setImportError('请粘贴至少 20 字的完整文章内容（支持在微信/浏览器中直接全选复制富文本）');
      return;
    }
    setSavingImport(true);
    try {
      await onSaveFullText({
        day: entry.day,
        entryId: entry.id,
        content: payloadContent,
        format: useHtml ? 'html' : 'markdown',
      });
      setImportText('');
      setImportHtmlPayload('');
      setImportOpen(false);
      setImportSuccess('已成功转换并保存全文到本站归档（刷新跨浏览器永久可读）');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '保存全文失败');
    } finally {
      setSavingImport(false);
    }
  };

  return (
    <div
      className="no-translate fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`站内全文阅读：${entry.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`flex h-full w-full flex-col border-l-2 border-[#1C1F26] bg-slate-900 shadow-2xl transition-all duration-200 ${
          wide ? 'max-w-5xl' : 'max-w-3xl'
        }`}
      >
        {/* Sticky Reader Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 bg-slate-950 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#007F83] px-2.5 py-0.5 text-[11px] font-black text-white">
              <BookOpen className="h-3 w-3" />
              {entry.source}
            </span>
            {hasFullText ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83] bg-[#007F83]/15 px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#007F83]">
                <Sparkles className="h-3 w-3" />
                {isWechat ? '公众号全文' : '站内全文'}
              </span>
            ) : (
              <span className="rounded-full border border-[#FFB800] bg-[#FFB800]/20 px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#1C1F26] dark:text-[#FFD147]">
                仅摘要（{stats.chars} 字）
              </span>
            )}
            {hasFullText && stats.chars > 0 && (
              <span className="font-mono text-[11px] font-bold text-slate-400">
                约 {stats.minutes} 分钟 · {stats.chars.toLocaleString()} 字
                {stats.images > 0 ? ` · ${stats.images} 图` : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {/* Prev / Next */}
            <div className="inline-flex items-center overflow-hidden rounded-full border border-slate-800 bg-slate-900">
              <button
                type="button"
                disabled={!hasPrev}
                onClick={onPrev}
                title="上一篇 (←)"
                className="px-2 py-1 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!hasNext}
                onClick={onNext}
                title="下一篇 (→)"
                className="border-l border-slate-800 px-2 py-1 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Font size cycle */}
            <button
              type="button"
              onClick={() => setFontIdx((prev) => ((prev + 1) % 3) as 0 | 1 | 2)}
              title="切换正文字号（小 / 中 / 大）"
              className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 font-mono text-[11px] font-bold text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83]"
            >
              <Type className="h-3.5 w-3.5" />
              {fontIdx === 0 ? '小' : fontIdx === 1 ? '中' : '大'}
            </button>

            <button
              type="button"
              onClick={() => setWide((v) => !v)}
              title={wide ? '恢复标准阅读栏宽' : '宽屏阅读'}
              className="hidden rounded-full border border-slate-800 bg-slate-900 p-1.5 text-slate-300 transition hover:border-[#007F83] hover:text-[#007F83] sm:inline-flex"
            >
              {wide ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => void handleCopyMarkdown()}
              title="复制全文 Markdown"
              className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-200 transition hover:border-[#007F83] hover:text-[#007F83]"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#007F83]" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{copied ? '已复制' : '复制'}</span>
            </button>

            {safeHref && (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-200 transition hover:border-[#FF5A26] hover:text-[#FF5A26]"
              >
                <span>原文</span>
                <ArrowUpRight className="h-3 w-3" />
              </a>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭阅读抽屉"
              className="rounded-full border border-slate-800 bg-slate-900 p-1.5 text-slate-300 transition hover:border-[#FF5A26] hover:text-[#FF5A26]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Article Canvas */}
        <div ref={scrollPaneRef} className="flex-1 overflow-y-auto px-5 py-6 sm:px-8">
          <div className="mx-auto max-w-3xl space-y-5">
            {/* Article Header */}
            <header className="space-y-2.5 border-b border-slate-800 pb-4">
              <h1 className="text-xl leading-snug font-black text-slate-100 sm:text-2xl">
                {entry.title}
              </h1>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                <span className="font-bold text-[#007F83]">{entry.source}</span>
                <span>·</span>
                <span>{entry.category}</span>
                {entry.published && (
                  <>
                    <span>·</span>
                    <span>{formatPublished(entry.published)}</span>
                  </>
                )}
                <span>·</span>
                <span>期次 {entry.day}</span>
              </div>
            </header>

            {importSuccess && (
              <div className="rounded-xl border-2 border-[#007F83] bg-[#007F83]/15 px-3.5 py-2.5 text-xs font-bold text-[#007F83]">
                {importSuccess}
              </div>
            )}

            {/* Cover Image (skip duplicate if already embedded in body) */}
            {safeCover && !coverAlreadyInBody && (
              <figure className="overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-950 p-1.5">
                <button
                  type="button"
                  onClick={() => setZoomImg({ src: safeCover, alt: entry.title })}
                  className="block w-full cursor-zoom-in overflow-hidden rounded-xl"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={safeCover}
                    alt={entry.title}
                    referrerPolicy="no-referrer"
                    className="mx-auto max-h-[380px] w-full rounded-xl object-cover"
                  />
                </button>
              </figure>
            )}

            {/* Rendered Structured Article Content */}
            <article className={`space-y-4 text-slate-200 ${FONT_SIZE_CLASSES[fontIdx]}`}>
              {blocks.map((block, idx) => {
                if (block.type === 'h1' || block.type === 'h2') {
                  return (
                    <h2
                      key={idx}
                      className="mt-6 border-l-4 border-[#007F83] pl-3 text-lg font-black text-slate-100"
                    >
                      {renderInline(block.text, undefined, undefined, null)}
                    </h2>
                  );
                }
                if (block.type === 'h3') {
                  return (
                    <h3 key={idx} className="mt-5 text-base font-extrabold text-slate-100">
                      {renderInline(block.text, undefined, undefined, null)}
                    </h3>
                  );
                }
                if (block.type === 'h4') {
                  return (
                    <h4 key={idx} className="mt-4 text-sm font-extrabold text-slate-200">
                      {renderInline(block.text, undefined, undefined, null)}
                    </h4>
                  );
                }
                if (block.type === 'code') {
                  return (
                    <div
                      key={idx}
                      className="my-4 overflow-hidden rounded-xl border-2 border-slate-800 bg-slate-950"
                    >
                      {block.lang && (
                        <div className="border-b border-slate-800 px-3 py-1 font-mono text-[10px] font-bold uppercase text-[#007F83]">
                          {block.lang}
                        </div>
                      )}
                      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-slate-200">
                        <code>{renderSyntaxHighlightedCode(block.code, block.lang)}</code>
                      </pre>
                    </div>
                  );
                }
                if (block.type === 'math') {
                  return (
                    <div key={idx} className="my-3 overflow-x-auto py-1">
                      <MathTex tex={block.formula} display />
                    </div>
                  );
                }
                if (block.type === 'quote') {
                  return (
                    <blockquote
                      key={idx}
                      className="my-3 rounded-r-xl border-l-4 border-[#FFB800] bg-slate-950/75 px-4 py-3 text-slate-300"
                    >
                      {block.lines.map((line, li) => (
                        <p key={li} className="leading-relaxed">
                          {renderInlineWithRemoteImages(line, (src, alt) => setZoomImg({ src, alt }))}
                        </p>
                      ))}
                    </blockquote>
                  );
                }
                if (block.type === 'list') {
                  return (
                    <React.Fragment key={idx}>
                      {renderArticleList(block, 0, (src, alt) => setZoomImg({ src, alt }))}
                    </React.Fragment>
                  );
                }
                if (block.type === 'table') {
                  return (
                    <div key={idx} className="my-4 overflow-x-auto rounded-xl border-2 border-slate-800">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="bg-slate-950 font-extrabold text-slate-100">
                          <tr>
                            {block.headers.map((h, hi) => (
                              <th key={hi} className="border-b border-slate-800 px-3 py-2">
                                {renderCellWithBreaks(h, undefined, undefined, null)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800">
                          {block.rows.map((row, ri) => (
                            <tr key={ri}>
                              {row.map((cell, ci) => (
                                <td key={ci} className="px-3 py-2 text-slate-300">
                                  {renderCellWithBreaks(cell, undefined, undefined, null)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                }
                if (block.type === 'hr') {
                  return <hr key={idx} className="my-5 border-slate-800" />;
                }
                const hasInlineImage = /!\[[^\]\n]*\]\(https?:\/\//i.test(block.text);
                if (hasInlineImage) {
                  return (
                    <div key={idx} className="whitespace-pre-line">
                      {renderInlineWithRemoteImages(block.text, (src, alt) => setZoomImg({ src, alt }))}
                    </div>
                  );
                }
                return (
                  <p key={idx} className="whitespace-pre-line">
                    {renderInlineWithRemoteImages(block.text, (src, alt) => setZoomImg({ src, alt }))}
                  </p>
                );
              })}
            </article>

            {/* Full-Text Upgrade / Paste Import Panel (only when editable in local mode) */}
            {onSaveFullText && (!hasFullText || importOpen) && (
              <section className="space-y-3 rounded-2xl border-2 border-dashed border-[#FFB800] bg-slate-950 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <h3 className="flex items-center gap-1.5 text-xs font-black text-slate-100">
                      <FileText className="h-4 w-4 text-[#FFB800]" />
                      {hasFullText
                        ? '更新 / 重新导入本文全文'
                        : isWechat
                          ? '当前条目仅含摘要镜像（微信原文受平台验证保护）'
                          : '当前条目仅含摘要'}
                    </h3>
                    <p className="text-[11px] leading-relaxed text-slate-400">
                      {isWechat
                        ? '① 推荐（0 封号风险 · 0 扫码）：安装项目内置 Chrome 扩展后，点右上角「原文」打开即自动将完整图文同步回本卡片；② 也可直接在原文页复制全文，点右侧「粘贴导入本文全文」立即永久存盘。'
                        : '可将完整文章内容粘贴到下方，自动保留段落、标题与配图并永久保存至本站。'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {isWechat && onOpenWechatBridge && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenWechatBridge();
                        }}
                        className="te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 text-[11px] font-extrabold text-white transition hover:bg-[#FF5A26]"
                      >
                        <Plug className="h-3.5 w-3.5" />
                        Chrome 扩展 / 全文配置
                      </button>
                    )}
                    {!importOpen && (
                      <button
                        type="button"
                        onClick={() => setImportOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1 text-[11px] font-extrabold text-[#1C1F26] transition hover:bg-[#FF5A26] hover:text-white"
                      >
                        <ClipboardPaste className="h-3.5 w-3.5" />
                        粘贴导入本文全文
                      </button>
                    )}
                  </div>
                </div>

                {importOpen && (
                  <div className="space-y-2.5 border-t border-slate-800 pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                      <span>
                        在微信或浏览器中 <kbd className="rounded border border-slate-700 px-1 font-mono">⌘C</kbd> 复制正文后直接粘贴，自动保留标题、段落、代码块与微信配图：
                      </span>
                      {importHtmlPayload && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#007F83] bg-[#007F83]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#007F83]">
                          已捕获富文本 HTML（含图文）
                        </span>
                      )}
                    </div>
                    <textarea
                      rows={8}
                      value={importText}
                      onPaste={(e) => {
                        const html = e.clipboardData?.getData('text/html') || '';
                        if (html && /<(?:p|section|div|img|h[1-6]|article)/i.test(html)) {
                          setImportHtmlPayload(html);
                        }
                      }}
                      onChange={(e) => {
                        setImportText(e.target.value);
                        if (!e.target.value.trim()) setImportHtmlPayload('');
                      }}
                      placeholder="在此粘贴文章正文（支持从微信/浏览器直接粘贴富文本 HTML，或粘贴 Markdown / 纯文本）..."
                      className="w-full rounded-xl border-2 border-slate-800 bg-slate-900 p-3 text-xs leading-relaxed text-slate-100 outline-none focus:border-[#007F83]"
                    />
                    {importError && (
                      <p className="text-xs font-bold text-[#FF5A26]">{importError}</p>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setImportOpen(false);
                          setImportText('');
                          setImportHtmlPayload('');
                          setImportError('');
                        }}
                        className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-bold text-slate-300"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={savingImport}
                        onClick={() => void handleSavePaste()}
                        className="te-keycap inline-flex items-center gap-1.5 rounded-xl border-2 border-[#1C1F26] bg-[#007F83] px-4 py-1.5 text-xs font-extrabold text-white transition hover:bg-[#FF5A26] disabled:opacity-50"
                      >
                        {savingImport ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Check className="h-3.5 w-3.5" />
                        )}
                        {savingImport ? '转换并保存中...' : '保存全文到本站'}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* Read-only notice when summary-only in static showcase mode */}
            {!onSaveFullText && !hasFullText && safeHref && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 text-xs text-slate-300">
                <span>当前条目展示源站摘要，点击右侧按钮可前往原站阅读完整论文或图文。</span>
                <a
                  href={safeHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-3 py-1 font-bold text-white transition hover:bg-[#FF5A26]"
                >
                  打开原文
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>
            )}

            {/* Footer Utilities */}
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-4 text-[11px] text-slate-400">
              <span>{entry.body_note || (hasFullText ? '已完整收录正文，支持站内检索与 Markdown 复制。' : '')}</span>
              {onSaveFullText && hasFullText && !importOpen && (
                <button
                  type="button"
                  onClick={() => setImportOpen(true)}
                  className="font-bold text-[#007F83] hover:underline"
                >
                  更新/重导全文
                </button>
              )}
            </footer>
          </div>
        </div>
      </div>

      {/* Click-to-Zoom Lightbox for Embedded Illustrations */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4"
          onClick={() => setZoomImg(null)}
        >
          <button
            type="button"
            onClick={() => setZoomImg(null)}
            aria-label="关闭大图预览"
            className="absolute top-4 right-4 rounded-full border-2 border-white/30 bg-black/60 p-2 text-white hover:border-[#FF5A26]"
          >
            <X className="h-5 w-5" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={zoomImg.src}
            alt={zoomImg.alt}
            referrerPolicy="no-referrer"
            className="max-h-[90vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}

export function getRssSummaryPreview(entry: RssEntryItem): string {
  return stripMarkdownSyntax(entry.summary || entry.body || '');
}
