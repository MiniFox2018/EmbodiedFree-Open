import React from 'react';
import {
  detectNativePythonDeps,
  formatNativeDepsBadge,
} from '@/lib/python-sandbox-deps';
import {
  type Block,
  type MarkdownNoteLinkTarget,
  MathTex,
  MermaidFlowDiagram,
  NestedListRenderer,
  renderCellWithBreaks,
  renderInline,
  renderSyntaxHighlightedCode,
} from './markdown-core';
import { LectureCodeBlockIsland } from './LectureClientIslands';

export interface LectureMarkdownBlocksProps {
  blocks: Block[];
  nodes?: readonly MarkdownNoteLinkTarget[];
  currentNode?: MarkdownNoteLinkTarget | null;
  hideLeadingH1?: boolean;
  onSelectNode?: (nodeId: string, headingAnchor?: string) => void;
  onLabVerified?: () => void;
  highlightedId?: string | null;
}

/**
 * Shared RSC-compatible Markdown block renderer used by both `ServerMarkdownNoteView`
 * (SSG `/learn/[nodeId]`) and client `MarkdownNoteViewer` (`TechTreeCanvas`).
 */
export function LectureMarkdownBlocks({
  blocks,
  nodes,
  currentNode,
  hideLeadingH1,
  onSelectNode,
  onLabVerified,
  highlightedId,
}: LectureMarkdownBlocksProps) {
  return (
    <div className="space-y-4 text-[15px] leading-7 text-slate-200 sm:text-base sm:leading-8">
      {blocks.map((block, idx) => {
        if (block.type === 'h1') {
          if (hideLeadingH1 && idx === 0) {
            return <div key={idx} id={block.id} className="sr-only" aria-hidden="true" />;
          }
          return (
            <h1
              key={idx}
              id={block.id}
              className="scroll-mt-24 border-b-2 border-slate-800 pb-3 text-2xl font-extrabold tracking-tight text-slate-100 sm:text-3xl"
            >
              {renderInline(block.text, nodes, onSelectNode, currentNode)}
            </h1>
          );
        }
        if (block.type === 'h2') {
          const isHi = highlightedId === block.id;
          return (
            <div
              key={idx}
              id={block.id}
              className={`scroll-mt-24 pt-5 transition-all duration-300 data-[lecture-highlight=true]:rounded-2xl data-[lecture-highlight=true]:bg-[#FFB800]/20 data-[lecture-highlight=true]:p-2 data-[lecture-highlight=true]:ring-2 data-[lecture-highlight=true]:ring-[#FFB800] ${
                isHi ? 'rounded-2xl bg-[#FFB800]/20 p-2 ring-2 ring-[#FFB800]' : ''
              }`}
            >
              <h2 className="brutalist-shadow-sm inline-flex items-center gap-2 rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-4 py-1.5 text-base font-extrabold tracking-tight text-white sm:text-lg">
                <span className="text-[#FFB800]">✦</span>
                <span>{renderInline(block.text, nodes, onSelectNode, currentNode)}</span>
              </h2>
            </div>
          );
        }
        if (block.type === 'h3') {
          const isHi = highlightedId === block.id;
          return (
            <h3
              key={idx}
              id={block.id}
              className={`scroll-mt-24 border-l-4 border-[#FF5A26] pl-3 pt-3 text-base font-extrabold text-slate-100 transition-all duration-300 sm:text-lg data-[lecture-highlight=true]:rounded-r-xl data-[lecture-highlight=true]:bg-[#FFB800]/20 data-[lecture-highlight=true]:py-1.5 data-[lecture-highlight=true]:pr-3 data-[lecture-highlight=true]:ring-2 data-[lecture-highlight=true]:ring-[#FFB800] ${
                isHi ? 'rounded-r-xl bg-[#FFB800]/20 py-1.5 pr-3 ring-2 ring-[#FFB800]' : ''
              }`}
            >
              {renderInline(block.text, nodes, onSelectNode, currentNode)}
            </h3>
          );
        }
        if (block.type === 'h4') {
          return (
            <h4 key={idx} id={block.id} className="scroll-mt-24 pt-2 text-[15px] font-extrabold text-[#007F83]">
              {renderInline(block.text, nodes, onSelectNode, currentNode)}
            </h4>
          );
        }
        if (block.type === 'hr') {
          return <hr key={idx} className="my-6 border-t-2 border-dashed border-slate-800" />;
        }
        if (block.type === 'code') {
          const cleanLang = block.lang.split(/\s+/)[0].toLowerCase();
          if (cleanLang === 'mermaid') {
            return <MermaidFlowDiagram key={idx} code={block.code} />;
          }
          const isPython = cleanLang === 'python' || cleanLang === 'py';
          const nativeDeps = isPython ? detectNativePythonDeps(block.code) : [];
          const nativeBadge = nativeDeps.length > 0 ? formatNativeDepsBadge(nativeDeps) : null;
          return (
            <LectureCodeBlockIsland
              key={`${currentNode?.node_id ?? 'note'}-code-${idx}`}
              lang={block.lang}
              code={block.code}
              highlightedCode={renderSyntaxHighlightedCode(block.code, cleanLang)}
              isPython={isPython}
              canRunInBrowser={isPython && nativeDeps.length === 0}
              nativeBadge={nativeBadge}
              labNodeId={currentNode?.node_id}
              onLabVerified={onLabVerified}
            />
          );
        }
        if (block.type === 'math') {
          return (
            <div
              key={idx}
              className="brutalist-shadow-sm my-4 overflow-x-auto rounded-2xl border-2 border-slate-800 border-l-8 border-l-[#007F83] bg-slate-800 px-4 py-3 text-slate-100"
            >
              <MathTex tex={block.formula} display />
            </div>
          );
        }
        if (block.type === 'quote') {
          return (
            <blockquote
              key={idx}
              className="brutalist-shadow-sm space-y-2 rounded-2xl border-2 border-slate-800 border-l-8 border-l-[#FF5A26] bg-slate-950 px-4 py-3 text-sm font-medium leading-relaxed text-slate-100 sm:text-[15px]"
            >
              {block.lines.map((qLine, qi) => (
                <p key={qi}>{renderInline(qLine, nodes, onSelectNode, currentNode)}</p>
              ))}
            </blockquote>
          );
        }
        if (block.type === 'list') {
          return (
            <NestedListRenderer
              key={idx}
              list={block}
              depth={0}
              nodes={nodes}
              onSelectNode={onSelectNode}
              currentNode={currentNode}
            />
          );
        }
        if (block.type === 'table') {
          return (
            <div key={idx} className="brutalist-shadow my-5 overflow-x-auto rounded-2xl border-2 border-slate-800">
              <table className="w-full border-collapse text-left text-[13px] sm:text-sm">
                <thead className="border-b-2 border-[#1C1F26] bg-[#007F83] font-mono text-xs uppercase text-[#FAF5E8] sm:text-sm">
                  <tr>
                    {block.headers.map((h, hi) => (
                      <th key={hi} className="border-r border-white/25 px-4 py-2.5 font-extrabold last:border-r-0">
                        {renderCellWithBreaks(h, nodes, onSelectNode, currentNode)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y-2 divide-slate-800 bg-slate-900">
                  {block.rows.map((row, ri) => (
                    <tr key={ri} className="transition hover:bg-slate-800">
                      {row.map((cell, ci) => (
                        <td key={ci} className="border-r border-slate-800/40 px-4 py-2.5 font-medium leading-relaxed text-slate-200 last:border-r-0">
                          {renderCellWithBreaks(cell, nodes, onSelectNode, currentNode)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return (
          <p key={idx} className="leading-8">
            {renderInline(block.text, nodes, onSelectNode, currentNode)}
          </p>
        );
      })}
    </div>
  );
}
