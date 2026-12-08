'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  ExternalLink,
  Layers,
  Lightbulb,
  Sparkles,
  Table as TableIcon,
  Tag,
} from 'lucide-react';
import { ResourceGroup, ResourceSubTable } from '@/lib/types';
import { RESOURCE_RICH_TOKEN_RE } from './resource-math-tokens';

function renderRichText(
  text: string,
  mathHtmlByTex?: Record<string, string>,
  allowLinks = true
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  const re = new RegExp(RESOURCE_RICH_TOKEN_RE.source, 'g');
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(
        <React.Fragment key={`txt-${keyCounter++}`}>
          {text.slice(lastIndex, match.index)}
        </React.Fragment>
      );
    }

    const token = match[0];
    lastIndex = re.lastIndex;

    if (token === '\\$') {
      nodes.push(<React.Fragment key={`esc-${keyCounter++}`}>$</React.Fragment>);
      continue;
    }

    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      nodes.push(
        <strong
          key={`bold-${keyCounter++}`}
          className="font-extrabold text-slate-100"
        >
          {renderRichText(token.slice(2, -2), mathHtmlByTex, allowLinks)}
        </strong>
      );
      continue;
    }

    const linkMatch = token.match(
      /^\[((?:`[^`\n]+`|\$(?:\\\$|[^$\n])+\$|[^\]\n])+)\]\((https?:\/\/[^\s)]+)\)$/
    );
    if (linkMatch) {
      const [, label, href] = linkMatch;
      if (allowLinks) {
        nodes.push(
          <a
            key={`lnk-${keyCounter++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-extrabold text-[#007F83] underline decoration-current decoration-2 underline-offset-4 transition hover:text-[#FF5A26]"
          >
            <span>{renderRichText(label, mathHtmlByTex, false)}</span>
            <ArrowUpRight className="h-3 w-3 shrink-0" />
          </a>
        );
      } else {
        nodes.push(
          <React.Fragment key={`lnk-plain-${keyCounter++}`}>
            {renderRichText(label, mathHtmlByTex, false)}
          </React.Fragment>
        );
      }
      continue;
    }

    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      nodes.push(
        <code
          key={`code-${keyCounter++}`}
          className="rounded border border-slate-700 bg-slate-950 px-1 py-0.5 font-mono text-[11px] font-bold text-[#007F83]"
        >
          {token.slice(1, -1)}
        </code>
      );
      continue;
    }

    if (token.startsWith('$') && token.endsWith('$') && token.length > 2) {
      const tex = token.slice(1, -1);
      const html = mathHtmlByTex?.[tex];
      if (!html || html.includes('katex-error')) {
        nodes.push(
          <code
            key={`math-fallback-${keyCounter++}`}
            className="rounded border border-slate-700 bg-slate-950 px-1 font-mono text-[11px] text-slate-200"
          >
            {tex}
          </code>
        );
      } else {
        nodes.push(
          <span
            key={`math-${keyCounter++}`}
            title={`LaTeX: ${tex}`}
            className="note-math note-math-inline"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      continue;
    }

    if (/^https?:\/\//i.test(token)) {
      const cleanUrl = token.replace(/[.,;:!?]+$/, '');
      const trailing = token.slice(cleanUrl.length);
      if (allowLinks) {
        nodes.push(
          <a
            key={`url-${keyCounter++}`}
            href={cleanUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 break-all font-mono text-[11.5px] font-bold text-[#007F83] underline decoration-current underline-offset-2 transition hover:text-[#FF5A26]"
          >
            <span>{cleanUrl}</span>
            <ArrowUpRight className="h-3 w-3 shrink-0" />
          </a>
        );
      } else {
        nodes.push(
          <span key={`url-plain-${keyCounter++}`}>{cleanUrl}</span>
        );
      }
      if (trailing) {
        nodes.push(
          <React.Fragment key={`url-trail-${keyCounter++}`}>
            {trailing}
          </React.Fragment>
        );
      }
      continue;
    }

    nodes.push(
      <React.Fragment key={`raw-${keyCounter++}`}>{token}</React.Fragment>
    );
  }

  if (lastIndex < text.length) {
    nodes.push(
      <React.Fragment key={`tail-${keyCounter++}`}>
        {text.slice(lastIndex)}
      </React.Fragment>
    );
  }

  return nodes;
}

function CollapsibleTableCard({
  table,
  mathHtmlByTex,
}: {
  table: ResourceSubTable;
  mathHtmlByTex?: Record<string, string>;
}) {
  const [open, setOpen] = useState(table.defaultOpen ?? false);

  return (
    <div className="brutalist-shadow-sm overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-950">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 bg-slate-900 px-4 py-2.5 text-left transition hover:bg-slate-800"
      >
        <div className="flex items-center gap-2">
          <TableIcon className="h-4 w-4 shrink-0 text-[#FF5A26]" />
          <span className="font-mono text-xs font-black uppercase text-slate-100 sm:text-sm">
            {renderRichText(table.title, mathHtmlByTex, false)}
          </span>
          <span className="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-300">
            {table.rows.length} 条目
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#1C1F26]">
          <span>{open ? '收起' : '展开'}</span>
          {open ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {open && (
        <div className="overflow-x-auto border-t-2 border-slate-800">
          <table className="w-full border-collapse text-left text-xs sm:text-[13px]">
            <thead className="border-b-2 border-[#1C1F26] bg-[#007F83] font-mono text-[11px] uppercase text-white sm:text-xs">
              <tr>
                {table.columns.map((col, ci) => (
                  <th
                    key={ci}
                    className="border-r border-white/20 px-3.5 py-2 font-extrabold last:border-r-0"
                  >
                    {renderRichText(col, mathHtmlByTex, false)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 bg-slate-950">
              {table.rows.map((row, ri) => (
                <tr key={ri} className="transition hover:bg-slate-900">
                  {row.map((cell, ci) => (
                    <td
                      key={ci}
                      className="border-r border-slate-800/60 px-3.5 py-2.5 align-top font-medium leading-relaxed text-slate-200 last:border-r-0"
                    >
                      {renderRichText(cell, mathHtmlByTex)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export interface ResourceMatrixClientProps {
  nodeId: string;
  groups?: ResourceGroup[];
  mathHtmlByTex?: Record<string, string>;
}

export function ResourceMatrixClient({
  nodeId,
  groups,
  mathHtmlByTex,
}: ResourceMatrixClientProps) {
  const [panelOpen, setPanelOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<string>(
    groups && groups.length > 0 ? groups[0].id : '__all__'
  );

  useEffect(() => {
    if (groups && groups.length > 0) {
      setActiveTab(groups[0].id);
    }
  }, [nodeId, groups]);

  const totalItems = useMemo(() => {
    if (!groups) return 0;
    return groups.reduce(
      (sum, g) =>
        sum +
        g.items.length +
        (g.tables?.reduce((tSum, t) => tSum + t.rows.length, 0) ?? 0),
      0
    );
  }, [groups]);

  if (!groups || groups.length === 0) return null;

  const visibleGroups =
    activeTab === '__all__'
      ? groups
      : groups.filter((g) => g.id === activeTab);

  return (
    <div className="brutalist-shadow-sm mt-5 overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-950">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-800 bg-slate-900 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="-skew-x-6 rounded-md border-2 border-[#1C1F26] bg-[#FF5A26] px-2.5 py-0.5 font-mono text-[11px] font-black uppercase text-white">
            <span className="inline-block skew-x-6">✦ RESOURCE_MATRIX</span>
          </span>
          <span className="font-mono text-xs font-extrabold text-slate-100 sm:text-sm">
            配套课程 · 3D 实验台 · 硬件选型 · 实战清单
          </span>
          <span className="rounded-full border border-[#1C1F26] bg-[#1C1F26] px-2.5 py-0.5 font-mono text-[11px] font-black text-[#FFB800]">
            {groups.length} 类 / {totalItems} 项资源
          </span>
        </div>

        <button
          type="button"
          onClick={() => setPanelOpen((prev) => !prev)}
          className="te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] bg-[#FFB800] px-3 py-1 font-mono text-xs font-black text-[#1C1F26]"
        >
          <span>{panelOpen ? '收起资源面板' : '展开资源面板'}</span>
          {panelOpen ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {panelOpen && (
        <div className="space-y-4 p-4">
          <div className="flex flex-wrap items-center gap-2 border-b-2 border-slate-800 pb-3">
            {groups.map((group) => {
              const isActive = activeTab === group.id;
              const entryCount =
                group.items.length +
                (group.tables?.reduce((s, t) => s + t.rows.length, 0) ?? 0);
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => setActiveTab(group.id)}
                  className={`te-keycap inline-flex items-center gap-1.5 rounded-full border-2 border-[#1C1F26] px-3 py-1 font-mono text-xs font-extrabold transition ${
                    isActive
                      ? 'bg-[#007F83] text-white'
                      : 'bg-slate-900 text-slate-200 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                  }`}
                >
                  <Layers className="h-3 w-3 shrink-0" />
                  <span>{group.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                      isActive
                        ? 'bg-[#FFB800] text-[#1C1F26]'
                        : 'bg-slate-800 text-slate-200'
                    }`}
                  >
                    {entryCount}
                  </span>
                </button>
              );
            })}

            {groups.length > 1 && (
              <button
                type="button"
                onClick={() => setActiveTab('__all__')}
                className={`te-keycap inline-flex items-center gap-1 rounded-full border-2 border-[#1C1F26] px-3 py-1 font-mono text-xs font-extrabold transition ${
                  activeTab === '__all__'
                    ? 'bg-[#FF5A26] text-white'
                    : 'bg-slate-900 text-slate-200 hover:bg-[#FFB800] hover:text-[#1C1F26]'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                <span>全部展开 ({groups.length} 类)</span>
              </button>
            )}
          </div>

          <div className="space-y-5">
            {visibleGroups.map((group) => (
              <div key={group.id} className="space-y-3">
                {activeTab === '__all__' && (
                  <div className="flex items-center gap-2 border-l-4 border-[#007F83] pl-3">
                    <span className="font-mono text-sm font-black text-slate-100">
                      {group.label}
                    </span>
                    {group.badge && (
                      <span className="rounded-full border border-[#1C1F26] bg-[#1C1F26] px-2 py-0.5 font-mono text-[11px] font-bold text-[#FFB800]">
                        {group.badge}
                      </span>
                    )}
                  </div>
                )}

                {group.intro && (
                  <div className="rounded-xl border-2 border-slate-800 border-l-4 border-l-[#FFB800] bg-slate-900 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-slate-200 sm:text-[13px]">
                    {renderRichText(group.intro, mathHtmlByTex)}
                  </div>
                )}

                {group.items.length > 0 && (
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {group.items.map((item, idx) => (
                      <div
                        key={`${group.id}-${idx}`}
                        className={`flex flex-col justify-between rounded-2xl border-2 bg-slate-900 p-3.5 transition ${
                          item.recommended
                            ? 'border-[#007F83] shadow-[3px_3px_0px_#007F83]'
                            : 'border-slate-800'
                        }`}
                      >
                        <div>
                          <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              {item.recommended && (
                                <span className="mb-1.5 mr-1.5 inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2 py-0.5 font-mono text-[10px] font-black uppercase text-[#1C1F26]">
                                  <BookmarkCheck className="h-3 w-3" />
                                  必学推荐
                                </span>
                              )}
                              {item.url ? (
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-sm font-extrabold leading-snug text-slate-100 underline decoration-[#007F83] decoration-2 underline-offset-4 transition hover:text-[#FF5A26]"
                                >
                                  <span>
                                    {renderRichText(item.title, mathHtmlByTex, false)}
                                  </span>
                                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#007F83]" />
                                </a>
                              ) : (
                                <span className="text-sm font-extrabold leading-snug text-slate-100">
                                  {renderRichText(item.title, mathHtmlByTex)}
                                </span>
                              )}
                            </div>

                            {item.secondaryUrl && (
                              <a
                                href={item.secondaryUrl.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="te-keycap inline-flex shrink-0 items-center gap-1 rounded-full border border-[#1C1F26] bg-[#007F83] px-2.5 py-0.5 font-mono text-[11px] font-black text-white hover:bg-[#FFB800] hover:text-[#1C1F26]"
                              >
                                <span>{item.secondaryUrl.label}</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </a>
                            )}
                          </div>

                          {(item.price || item.duration || item.spec) && (
                            <div className="mb-2 flex flex-wrap gap-1.5">
                              {item.price && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2 py-0.5 font-mono text-[11px] font-black text-[#1C1F26]">
                                  <Tag className="h-2.5 w-2.5" />
                                  {item.price}
                                </span>
                              )}
                              {item.duration && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] font-bold text-[#007F83]">
                                  <Clock className="h-2.5 w-2.5" />
                                  {item.duration}
                                </span>
                              )}
                              {item.spec && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] font-bold text-[#FF5A26]">
                                  <Cpu className="h-2.5 w-2.5" />
                                  {item.spec}
                                </span>
                              )}
                            </div>
                          )}

                          <p className="text-xs font-medium leading-relaxed text-slate-300 sm:text-[13px]">
                            {renderRichText(item.summary, mathHtmlByTex)}
                          </p>
                        </div>

                        {item.tip && (
                          <div className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-[11px] font-semibold leading-relaxed text-slate-200 sm:text-xs">
                            <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF5A26]" />
                            <span>{renderRichText(item.tip, mathHtmlByTex)}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {group.tables && group.tables.length > 0 && (
                  <div className="space-y-3">
                    {group.tables.map((table, tIdx) => (
                      <CollapsibleTableCard
                        key={`${group.id}-table-${tIdx}`}
                        table={table}
                        mathHtmlByTex={mathHtmlByTex}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
