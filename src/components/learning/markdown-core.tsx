import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  GitBranch,
  Lightbulb,
} from 'lucide-react';
import { renderMathHtml } from '@/lib/render-math';
import { STUDY_TRACK_DIRS, type LearningNode } from '@/lib/types';

export type MarkdownNoteLinkTarget = Pick<
  LearningNode,
  'node_id' | 'title' | 'note_track' | 'note_file'
>;

import {
  allocateUniqueHeadingId,
  slugifyHeading,
} from '@/lib/markdown-utils';

export { slugifyHeading };

export type HeadingBlock = {
  type: 'h1' | 'h2' | 'h3' | 'h4';
  text: string;
  id: string;
};

export type ListItemChild =
  | { kind: 'sublist'; list: ListNode }
  | { kind: 'math'; formula: string }
  | { kind: 'continuation'; text: string };

export type ListItemNode = {
  text: string;
  children: ListItemChild[];
};

export type ListNode = {
  ordered: boolean;
  start: number;
  items: ListItemNode[];
};

export type Block =
  | HeadingBlock
  | { type: 'code'; lang: string; code: string }
  | { type: 'math'; formula: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | ({ type: 'list' } & ListNode)
  | { type: 'quote'; lines: string[] }
  | { type: 'hr' }
  | { type: 'paragraph'; text: string };

export const MathTex = React.memo(function MathTex({
  tex,
  display = false,
}: {
  tex: string;
  display?: boolean;
}) {
  const html = renderMathHtml(tex, display);
  if (html.includes('katex-error')) {
    return (
      <code className="rounded bg-slate-800 px-1 font-mono text-[0.92em] text-slate-100">
        {tex}
      </code>
    );
  }
  return (
    <span
      title={`LaTeX: ${tex}`}
      className={
        display ? 'note-math note-math-display' : 'note-math note-math-inline'
      }
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

function splitTableRow(rowLine: string): string[] {
  const s = rowLine.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  let inCode = false;
  let inMath = false;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      const next = s[i + 1];
      if (next === '|') {
        current += '|';
        i++;
        continue;
      }
      current += ch + next;
      i++;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      current += ch;
      continue;
    }
    if (ch === '$' && !inCode) {
      inMath = !inMath;
      current += ch;
      continue;
    }
    if (ch === '|' && !inCode && !inMath) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function getNodeContentPath(node: MarkdownNoteLinkTarget): string | null {
  if (!node.note_file) return null;
  const track = node.note_track || 'embodied-core';
  const dir = STUDY_TRACK_DIRS[track];
  return dir ? `${dir}/${node.note_file}` : node.note_file;
}

function normalizePosixPath(baseDir: string, relHref: string): string {
  const parts = (baseDir ? `${baseDir}/${relHref}` : relHref).split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

const LEGACY_EMBODIED_NOTE_FILE_MAP: Record<string, string> = {
  '01-Kinematics-and-Lie-Groups.md': '02-Spatial-Pose-and-Lie-Groups.md',
  '02-Realtime-Control-and-Cpp20.md':
    '09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md',
  '03-ROS2-DDS-and-Control.md':
    '09-ROS2-DDS-and-Cpp20-Realtime-Architecture.md',
  '04-URDF-MJCF-and-Dynamics.md': '04-Rigid-Body-Dynamics-and-URDF-MJCF.md',
  '05-MuJoCo-MJX-Contact-Simulation.md':
    '10-MuJoCo-Contact-Dynamics-and-MJX.md',
  '06-Isaac-Lab-Parallel-Simulation.md':
    '11-Isaac-Lab-Parallel-Sim-and-Randomization.md',
  '07-RL-Locomotion-PPO-AMP.md': '12-RL-Locomotion-PPO-RMA-and-AMP.md',
  '08-Teleop-and-Sim2Real-Deployment.md':
    '13-Whole-Body-Teleop-and-Sim2Real-Safety.md',
  '09-Imitation-Learning-ACT-Diffusion.md':
    '14-Visuomotor-Imitation-ACT-and-Diffusion.md',
  '10-VLA-Foundation-Models-Pi0-OpenVLA.md':
    '15-VLA-Foundation-Models-OpenVLA-Pi0-RTC.md',
};

interface NodeLookupIndex {
  byContentPath: Map<string, MarkdownNoteLinkTarget>;
  byNoteFile: Map<string, MarkdownNoteLinkTarget>;
  byTrackAndBase: Map<string, MarkdownNoteLinkTarget>;
  byBaseUnique: Map<string, MarkdownNoteLinkTarget | null>;
  byCoreNoteFile: Map<string, MarkdownNoteLinkTarget>;
}

const nodeLookupCache = new WeakMap<readonly MarkdownNoteLinkTarget[], NodeLookupIndex>();

function getNodeLookupIndex(nodes: readonly MarkdownNoteLinkTarget[]): NodeLookupIndex {
  let idx = nodeLookupCache.get(nodes);
  if (idx) return idx;
  const byContentPath = new Map<string, MarkdownNoteLinkTarget>();
  const byNoteFile = new Map<string, MarkdownNoteLinkTarget>();
  const byTrackAndBase = new Map<string, MarkdownNoteLinkTarget>();
  const byBaseUnique = new Map<string, MarkdownNoteLinkTarget | null>();
  const byCoreNoteFile = new Map<string, MarkdownNoteLinkTarget>();

  for (const n of nodes) {
    const full = getNodeContentPath(n);
    if (full && !byContentPath.has(full)) byContentPath.set(full, n);
    if (n.note_file) {
      if (!byNoteFile.has(n.note_file)) byNoteFile.set(n.note_file, n);
      if ((n.note_track === 'embodied-core' || !n.note_track) && !byCoreNoteFile.has(n.note_file)) {
        byCoreNoteFile.set(n.note_file, n);
      }
      const base = n.note_file.split('/').pop() || '';
      if (base) {
        if (n.note_track) {
          const tk = `${n.note_track}\0${base}`;
          if (!byTrackAndBase.has(tk)) byTrackAndBase.set(tk, n);
        }
        if (!byBaseUnique.has(base)) byBaseUnique.set(base, n);
        else byBaseUnique.set(base, null);
      }
    }
  }

  idx = { byContentPath, byNoteFile, byTrackAndBase, byBaseUnique, byCoreNoteFile };
  nodeLookupCache.set(nodes, idx);
  return idx;
}

function resolveTargetNode(
  href: string,
  nodes?: readonly MarkdownNoteLinkTarget[],
  currentNode?: MarkdownNoteLinkTarget | null
): MarkdownNoteLinkTarget | null {
  if (!nodes || nodes.length === 0) return null;
  let clean: string;
  try {
    clean = decodeURIComponent(href.split('#')[0].trim());
  } catch {
    clean = href.split('#')[0].trim();
  }
  if (!clean || !clean.endsWith('.md')) return null;

  const idx = getNodeLookupIndex(nodes);

  if (currentNode) {
    const curPath = getNodeContentPath(currentNode);
    if (curPath) {
      const curDir = curPath.includes('/')
        ? curPath.slice(0, curPath.lastIndexOf('/'))
        : '';
      const resolved = normalizePosixPath(curDir, clean);
      const exactRelMatch = idx.byContentPath.get(resolved);
      if (exactRelMatch) return exactRelMatch;
    }
  }

  const normalized = clean.replace(/^(\.\/|\.\.\/)+/, '');
  const base = normalized.split('/').pop() || '';

  const directFull = idx.byContentPath.get(normalized) || idx.byNoteFile.get(normalized);
  if (directFull) return directFull;

  const suffix = `/${normalized}`;
  for (const [full, n] of idx.byContentPath) {
    if (full.endsWith(suffix)) return n;
  }

  if (base) {
    if (currentNode?.note_track) {
      const sameTrack = idx.byTrackAndBase.get(`${currentNode.note_track}\0${base}`);
      if (sameTrack) return sameTrack;
    }
    const uniqueBase = idx.byBaseUnique.get(base);
    if (uniqueBase) return uniqueBase;

    if (
      Object.prototype.hasOwnProperty.call(LEGACY_EMBODIED_NOTE_FILE_MAP, base)
    ) {
      const migratedFile = LEGACY_EMBODIED_NOTE_FILE_MAP[base];
      const migratedMatch = idx.byCoreNoteFile.get(migratedFile);
      if (migratedMatch) return migratedMatch;
    }
  }
  return null;
}

const INLINE_TOKEN_REGEX =
  /(\\[\$*]|``[^`\n]+``|``|`[^`\n]+`|\*\*(?!\s)(?:``[^`\n]+``|`[^`\n]+`|\$[^$\n]+\$|\[(?:`[^`\n]+`|\$[^$\n]+\$|[^\]\n])+\]\((?:[^()\n]|\([^()\n]*\))+\)|\\.|[^*\\\n]|\*(?!\*))+?(?<!\\)\*\*|(?<!\\|\*)\*(?!\s)(?:`[^`\n]+`|\\.|[^*$`\\\n])+?(?<!\s|\\)\*(?!\*)|\$[^$\n]+\$|<https?:\/\/[^>\s]+>|\[(?:`[^`\n]+`|\$[^$\n]+\$|[^\]\n])+\]\((?:[^()\n]|\([^()\n]*\))+\))/g;

export function renderInline(
  text: string,
  nodes?: readonly MarkdownNoteLinkTarget[],
  onSelectNode?: (nodeId: string, headingAnchor?: string) => void,
  currentNode?: MarkdownNoteLinkTarget | null
): React.ReactNode[] {
  const parts = text.split(INLINE_TOKEN_REGEX);

  return parts.map((token, idx) => {
    if (!token || token === '``') return null;

    if (token === '\\$' || token === '\\*') {
      return <React.Fragment key={idx}>{token.slice(1)}</React.Fragment>;
    }

    if (
      token.startsWith('``') &&
      token.endsWith('``') &&
      token.length > 4
    ) {
      return (
        <code
          key={idx}
          className="rounded-lg border border-slate-800 bg-slate-800 px-1.5 py-0.5 font-mono text-[13px] font-bold text-[#007F83]"
        >
          {token.slice(2, -2).trim()}
        </code>
      );
    }
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded-lg border border-slate-800 bg-slate-800 px-1.5 py-0.5 font-mono text-[13px] font-bold text-[#007F83]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }

    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={idx} className="font-extrabold text-slate-100">
          {renderInline(token.slice(2, -2), nodes, onSelectNode, currentNode)}
        </strong>
      );
    }

    if (
      token.startsWith('*') &&
      token.endsWith('*') &&
      !token.startsWith('**') &&
      token.length > 2
    ) {
      return (
        <em key={idx} className="italic text-slate-300">
          {renderInline(token.slice(1, -1), nodes, onSelectNode, currentNode)}
        </em>
      );
    }

    if (token.startsWith('$') && token.endsWith('$') && token.length > 2) {
      return <MathTex key={idx} tex={token.slice(1, -1)} />;
    }

    if (/^<https?:\/\/[^>\s]+>$/i.test(token)) {
      const href = token.slice(1, -1);
      return (
        <a
          key={idx}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-0.5 break-all font-extrabold text-[#007F83] underline decoration-current decoration-2 underline-offset-4 transition hover:rounded-full hover:bg-[#FFB800] hover:px-1.5 hover:text-[#1C1F26] hover:no-underline"
        >
          <span>{href}</span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
        </a>
      );
    }

    const linkMatch = token.match(
      /^\[((?:`[^`\n]+`|\$[^$\n]+\$|[^\]\n])+)\]\(((?:[^()\n]|\([^()\n]*\))+)\)$/
    );
    if (linkMatch) {
      const [, label, rawHref] = linkMatch;
      const href = rawHref.trim();

      if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
        return (
          <a
            key={idx}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-extrabold text-[#007F83] underline decoration-current decoration-2 underline-offset-4 transition hover:rounded-full hover:bg-[#FFB800] hover:px-1.5 hover:text-[#1C1F26] hover:no-underline"
          >
            <span>{renderInline(label, nodes, onSelectNode, currentNode)}</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
          </a>
        );
      }

      const matchedNode = resolveTargetNode(href, nodes, currentNode);
      if (matchedNode) {
        const rawHash = href.includes('#')
          ? href.slice(href.indexOf('#') + 1).trim()
          : '';
        let decodedHash = rawHash;
        if (rawHash) {
          try {
            decodedHash = decodeURIComponent(rawHash);
          } catch {
            decodedHash = rawHash;
          }
        }
        const anchorSlug = decodedHash ? slugifyHeading(decodedHash) : undefined;
        const capsuleCls =
          'mx-0.5 inline-flex items-center gap-1 rounded-full border border-[#1C1F26] bg-[#FFB800] px-2.5 py-0.5 text-[13px] font-extrabold text-[#1C1F26] transition hover:bg-[#FF5A26] hover:text-white';
        const renderedLabel = renderInline(
          label,
          nodes,
          onSelectNode,
          currentNode
        );

        if (onSelectNode) {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onSelectNode(matchedNode.node_id, anchorSlug)}
              title={`跳转至讲义章节：${matchedNode.title}`}
              className={capsuleCls}
            >
              <BookOpen className="h-3 w-3 shrink-0" />
              <span>{renderedLabel}</span>
            </button>
          );
        }

        return (
          <Link
            key={idx}
            href={
              anchorSlug
                ? `/learn/${matchedNode.node_id}#${anchorSlug}`
                : `/learn/${matchedNode.node_id}`
            }
            title={`阅读独立讲义页：${matchedNode.title}`}
            className={capsuleCls}
          >
            <BookOpen className="h-3 w-3 shrink-0" />
            <span>{renderedLabel}</span>
          </Link>
        );
      }

      if (href.startsWith('#')) {
        const targetSlug = slugifyHeading(href.slice(1));
        return (
          <a
            key={idx}
            href={`#${targetSlug}`}
            className="mx-0.5 inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 text-[13px] font-bold text-[#007F83] underline decoration-current underline-offset-2 transition hover:bg-[#FFB800] hover:text-[#1C1F26] hover:no-underline"
          >
            {renderInline(label, nodes, onSelectNode, currentNode)}
          </a>
        );
      }

      return (
        <span
          key={idx}
          title={`参考条目: ${href}`}
          className="mx-0.5 inline-flex items-center rounded-full border border-slate-800 bg-slate-950 px-2.5 py-0.5 text-[13px] font-bold text-slate-200"
        >
          {renderInline(label, nodes, onSelectNode, currentNode)}
        </span>
      );
    }

    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

export function renderCellWithBreaks(
  cell: string,
  nodes?: readonly MarkdownNoteLinkTarget[],
  onSelectNode?: (nodeId: string, headingAnchor?: string) => void,
  currentNode?: MarkdownNoteLinkTarget | null
): React.ReactNode {
  if (!/<br\s*\/?>/i.test(cell)) {
    return renderInline(cell, nodes, onSelectNode, currentNode);
  }
  const segments = cell.split(/<br\s*\/?>/gi);
  return segments.map((seg, idx) => (
    <React.Fragment key={idx}>
      {idx > 0 && <br />}
      {renderInline(seg.trim(), nodes, onSelectNode, currentNode)}
    </React.Fragment>
  ));
}

function matchListStarter(rawLine: string): {
  indent: number;
  ordered: boolean;
  num: number;
  content: string;
} | null {
  const expanded = rawLine.replace(/\t/g, '    ');
  const trimmed = expanded.trim();
  if (!trimmed || /^([-*_])\1{2,}\s*$/.test(trimmed)) return null;

  const m = expanded.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
  if (!m) return null;

  const indent = m[1].length;
  const marker = m[2];
  const content = m[3].trim();
  const ordered = marker.endsWith('.');
  const num = ordered ? Number.parseInt(marker, 10) || 1 : 1;

  return { indent, ordered, num, content };
}

export function parseMarkdownBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  const usedHeadingIds = new Set<string>();
  const allocateHeadingId = (text: string) => allocateUniqueHeadingId(text, usedHeadingIds);

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const fenceChar = fence[0];
      const fenceMinLen = fence.length;
      const closeFenceRe = new RegExp(`^${fenceChar}{${fenceMinLen},}\\s*$`);
      const lang = fenceMatch[2].trim() || 'text';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !closeFenceRe.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({ type: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    if (trimmed.startsWith('$$')) {
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        blocks.push({
          type: 'math',
          formula: trimmed.slice(2, -2).trim(),
        });
        i++;
        continue;
      }
      const mathLines: string[] = [];
      const firstLineRest = trimmed.slice(2).trim();
      if (firstLineRest) mathLines.push(firstLineRest);
      i++;
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (cur.endsWith('$$')) {
          const beforeClose = cur.slice(0, -2).trim();
          if (beforeClose) mathLines.push(beforeClose);
          i++;
          break;
        }
        mathLines.push(cur);
        i++;
      }
      blocks.push({ type: 'math', formula: mathLines.join('\n') });
      continue;
    }

    if (/^([-*_])\1{2,}\s*$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2].trim();
      const id = allocateHeadingId(text);
      blocks.push({
        type:
          level === 1
            ? 'h1'
            : level === 2
              ? 'h2'
              : level === 3
                ? 'h3'
                : 'h4',
        text,
        id,
      });
      i++;
      continue;
    }

    if (
      trimmed.startsWith('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|/.test(lines[i + 1])
    ) {
      const headers = splitTableRow(lines[i]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (trimmed.startsWith('>')) {
      const paragraphs: string[] = [];
      let curPara: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        const qContent = lines[i].trim().replace(/^>\s?/, '').trim();
        if (!qContent) {
          if (curPara.length > 0) {
            paragraphs.push(curPara.join(' '));
            curPara = [];
          }
        } else {
          curPara.push(qContent);
        }
        i++;
      }
      if (curPara.length > 0) {
        paragraphs.push(curPara.join(' '));
      }
      blocks.push({ type: 'quote', lines: paragraphs });
      continue;
    }

    const firstListMatch = matchListStarter(line);
    if (firstListMatch) {
      const rootList: ListNode = {
        ordered: firstListMatch.ordered,
        start: firstListMatch.num,
        items: [{ text: firstListMatch.content, children: [] }],
      };
      const stack: Array<{ indent: number; list: ListNode }> = [
        { indent: firstListMatch.indent, list: rootList },
      ];
      i++;

      while (i < lines.length) {
        const rawLine = lines[i];
        const t = rawLine.trim();

        if (!t) {
          let peekIdx = i + 1;
          while (peekIdx < lines.length && !lines[peekIdx].trim()) {
            peekIdx++;
          }
          const nextNonEmpty = peekIdx < lines.length ? lines[peekIdx] : '';
          const nextTrimmed = nextNonEmpty.trim();
          const nextMatch = matchListStarter(nextNonEmpty);
          if (
            nextMatch &&
            (nextMatch.indent >= firstListMatch.indent + 2 ||
              (nextMatch.indent === firstListMatch.indent &&
                nextMatch.ordered === rootList.ordered))
          ) {
            i = peekIdx;
            continue;
          }
          const nextExpandedIndent =
            nextNonEmpty.replace(/\t/g, '    ').match(/^(\s*)/)?.[1].length ?? 0;
          if (
            nextTrimmed &&
            nextExpandedIndent >= firstListMatch.indent + 2 &&
            (nextTrimmed.startsWith('$$') ||
              !/^(```|~~~|#{1,4}\s|>|\|)/.test(nextTrimmed))
          ) {
            i = peekIdx;
            continue;
          }
          break;
        }

        const itemMatch = matchListStarter(rawLine);
        if (itemMatch) {
          while (
            stack.length > 1 &&
            itemMatch.indent < stack[stack.length - 1].indent - 1
          ) {
            stack.pop();
          }

          const top = stack[stack.length - 1];
          if (itemMatch.indent >= top.indent + 2) {
            const parentItem = top.list.items[top.list.items.length - 1];
            const childList: ListNode = {
              ordered: itemMatch.ordered,
              start: itemMatch.num,
              items: [{ text: itemMatch.content, children: [] }],
            };
            parentItem.children.push({ kind: 'sublist', list: childList });
            stack.push({ indent: itemMatch.indent, list: childList });
            i++;
            continue;
          }

          if (itemMatch.ordered === top.list.ordered) {
            top.list.items.push({ text: itemMatch.content, children: [] });
            i++;
            continue;
          }

          if (stack.length > 1) {
            stack.pop();
            const parentTop = stack[stack.length - 1];
            const parentItem =
              parentTop.list.items[parentTop.list.items.length - 1];
            const switchedList: ListNode = {
              ordered: itemMatch.ordered,
              start: itemMatch.num,
              items: [{ text: itemMatch.content, children: [] }],
            };
            parentItem.children.push({ kind: 'sublist', list: switchedList });
            stack.push({ indent: itemMatch.indent, list: switchedList });
            i++;
            continue;
          }

          break;
        }

        const expandedIndent =
          rawLine.replace(/\t/g, '    ').match(/^(\s*)/)?.[1].length ?? 0;

        if (expandedIndent >= firstListMatch.indent + 2 && t.startsWith('$$')) {
          const top = stack[stack.length - 1];
          const curItem = top.list.items[top.list.items.length - 1];
          if (t.endsWith('$$') && t.length > 4) {
            curItem.children.push({
              kind: 'math',
              formula: t.slice(2, -2).trim(),
            });
            i++;
            continue;
          }
          const mathLines: string[] = [];
          const firstLineRest = t.slice(2).trim();
          if (firstLineRest) mathLines.push(firstLineRest);
          i++;
          while (i < lines.length) {
            const cur = lines[i].trim();
            if (cur.endsWith('$$')) {
              const beforeClose = cur.slice(0, -2).trim();
              if (beforeClose) mathLines.push(beforeClose);
              i++;
              break;
            }
            mathLines.push(cur);
            i++;
          }
          curItem.children.push({
            kind: 'math',
            formula: mathLines.join('\n'),
          });
          continue;
        }

        if (
          expandedIndent >= firstListMatch.indent + 2 &&
          !/^(```|~~~|\$\$|#{1,4}\s|>|\|)/.test(t)
        ) {
          const top = stack[stack.length - 1];
          const curItem = top.list.items[top.list.items.length - 1];
          if (curItem.children.length === 0) {
            curItem.text += ' ' + t;
          } else {
            const lastChild = curItem.children[curItem.children.length - 1];
            if (lastChild.kind === 'continuation') {
              lastChild.text += ' ' + t;
            } else {
              curItem.children.push({ kind: 'continuation', text: t });
            }
          }
          i++;
          continue;
        }

        break;
      }

      blocks.push({ type: 'list', ...rootList });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const rawCur = lines[i];
      const t = rawCur.trim();
      if (
        !t ||
        /^(```|~~~)/.test(t) ||
        t.startsWith('$$') ||
        /^([-*_])\1{2,}\s*$/.test(t) ||
        /^#{1,4}\s+/.test(t) ||
        /^>\s?/.test(t) ||
        matchListStarter(rawCur) !== null ||
        t.startsWith('|')
      ) {
        break;
      }
      paraLines.push(t);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    } else {
      i++;
    }
  }

  return blocks;
}

function renderListItemChildren(
  children: ListItemChild[],
  depth: number,
  nodes?: readonly MarkdownNoteLinkTarget[],
  onSelectNode?: (nodeId: string, headingAnchor?: string) => void,
  currentNode?: MarkdownNoteLinkTarget | null
): React.ReactNode {
  if (children.length === 0) return null;
  return children.map((sub, subIdx) => {
    if (sub.kind === 'sublist') {
      return (
        <NestedListRenderer
          key={subIdx}
          list={sub.list}
          depth={depth + 1}
          nodes={nodes}
          onSelectNode={onSelectNode}
          currentNode={currentNode}
        />
      );
    }
    if (sub.kind === 'math') {
      return (
        <div
          key={subIdx}
          className="brutalist-shadow-sm my-2.5 overflow-x-auto rounded-2xl border-2 border-slate-800 border-l-8 border-l-[#007F83] bg-slate-800 px-4 py-2.5 text-slate-100"
        >
          <MathTex tex={sub.formula} display />
        </div>
      );
    }
    return (
      <div key={subIdx} className="mt-1.5 leading-7">
        {renderInline(sub.text, nodes, onSelectNode, currentNode)}
      </div>
    );
  });
}

export function NestedListRenderer({
  list,
  depth = 0,
  nodes,
  onSelectNode,
  currentNode,
}: {
  list: ListNode;
  depth?: number;
  nodes?: readonly MarkdownNoteLinkTarget[];
  onSelectNode?: (nodeId: string, headingAnchor?: string) => void;
  currentNode?: MarkdownNoteLinkTarget | null;
}) {
  const bulletCls = list.ordered
    ? 'list-decimal'
    : depth === 0
      ? 'list-disc'
      : depth === 1
        ? 'list-[circle]'
        : 'list-[square]';

  const spacingCls =
    depth === 0
      ? 'space-y-2.5 pl-6'
      : 'mt-2 space-y-1.5 border-l-2 border-slate-800/60 pl-5 ml-1 text-[14.5px] sm:text-[15px]';

  const children = list.items.map((item, itemIdx) => {
    const taskMatch = !list.ordered
      ? item.text.match(/^\[( |x|X)\]\s+(.*)$/)
      : null;

    if (taskMatch) {
      const checked = taskMatch[1].toLowerCase() === 'x';
      return (
        <li key={itemIdx} className="list-none -ml-5 leading-7">
          <div className="flex items-start gap-2">
            <span
              aria-label={checked ? '已完成' : '未完成'}
              className={`mt-1.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 border-[#1C1F26] font-mono text-[10px] font-black ${
                checked
                  ? 'bg-[#007F83] text-white'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {checked ? '✓' : ''}
            </span>
            <div className="min-w-0 flex-1">
              <span>
                {renderInline(taskMatch[2], nodes, onSelectNode, currentNode)}
              </span>
              {renderListItemChildren(
                item.children,
                depth,
                nodes,
                onSelectNode,
                currentNode
              )}
            </div>
          </div>
        </li>
      );
    }

    const answerMatch = !list.ordered
      ? item.text.match(
          /^\*\*((?:参考答案|参考解析|答案解析|参考思路|思考题参考)[^*]*)\*\*[：:]\s*([\s\S]+)$/
        )
      : null;

    if (answerMatch) {
      const [, answerHeading, answerBody] = answerMatch;
      return (
        <li key={itemIdx} className="list-none -ml-4 my-1.5">
          <details className="group rounded-xl border-2 border-slate-800 bg-slate-950/90 transition">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 font-mono text-xs font-extrabold text-[#007F83] select-none hover:bg-slate-800/70">
              <span className="inline-flex items-center gap-1.5">
                <Lightbulb className="h-3.5 w-3.5 shrink-0 text-[#B45309] dark:text-[#FFB800]" />
                <span>点击展开核对【{answerHeading}】（先独立心算/手推一步再看！）</span>
              </span>
              <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-black text-[#8F5300] group-open:bg-[#FFB800] group-open:text-[#1C1F26] dark:text-[#FFB800]">
                展开推导 ▾
              </span>
            </summary>
            <div className="border-t border-slate-800 px-3.5 py-2.5 text-[14.5px] leading-7 text-slate-200">
              <div>
                {renderInline(answerBody, nodes, onSelectNode, currentNode)}
              </div>
              {renderListItemChildren(
                item.children,
                depth,
                nodes,
                onSelectNode,
                currentNode
              )}
            </div>
          </details>
        </li>
      );
    }

    return (
      <li key={itemIdx} className="leading-7">
        <div>{renderInline(item.text, nodes, onSelectNode, currentNode)}</div>
        {renderListItemChildren(
          item.children,
          depth,
          nodes,
          onSelectNode,
          currentNode
        )}
      </li>
    );
  });

  if (list.ordered) {
    return (
      <ol
        start={list.start !== 1 ? list.start : undefined}
        className={`${spacingCls} ${bulletCls} text-slate-200 marker:font-black marker:text-[#FF5A26]`}
      >
        {children}
      </ol>
    );
  }

  return (
    <ul
      className={`${spacingCls} ${bulletCls} text-slate-200 marker:font-black ${
        depth === 0 ? 'marker:text-[#FF5A26]' : 'marker:text-[#007F83]'
      }`}
    >
      {children}
    </ul>
  );
}

const SLASH_COMMENT_LANGS = new Set([
  'c',
  'cc',
  'cpp',
  'cxx',
  'h',
  'hpp',
  'cuda',
  'cu',
  'js',
  'javascript',
  'jsx',
  'ts',
  'typescript',
  'tsx',
  'java',
  'go',
  'rust',
  'rs',
  'proto',
  'protobuf',
  'csharp',
  'cs',
  'swift',
  'kotlin',
  'glsl',
  'jsonc',
]);

const HASH_COMMENT_LANGS = new Set([
  'py',
  'python',
  'sh',
  'bash',
  'zsh',
  'shell',
  'yaml',
  'yml',
  'toml',
  'dockerfile',
  'cmake',
  'makefile',
  'mk',
  'conf',
  'ini',
  'r',
  'rb',
  'ruby',
  'ps1',
  'powershell',
]);

const C_PREPROC_LANGS = new Set([
  'c',
  'cc',
  'cpp',
  'cxx',
  'h',
  'hpp',
  'cuda',
  'cu',
  'glsl',
]);

const SYNTAX_REGEX_CACHE = new Map<string, RegExp>();

function getSyntaxTokenRegex(lang: string): RegExp {
  const cached = SYNTAX_REGEX_CACHE.get(lang);
  if (cached) return cached;

  const branches: string[] = [
    '"(?:\\\\.|[^"\\\\])*"',
    "(?<![0-9A-Za-z_])'(?:\\\\.|[^'\\\\])*'",
  ];
  if (C_PREPROC_LANGS.has(lang)) {
    branches.push(
      '^\\s*#\\s*(?:include|define|undef|pragma|ifdef|ifndef|if|elif|else|endif|error|warning)\\b'
    );
  }
  if (SLASH_COMMENT_LANGS.has(lang)) {
    branches.push('\\/\\/.*$');
  }
  if (HASH_COMMENT_LANGS.has(lang)) {
    branches.push('#.*$');
  }
  branches.push(
    '@[a-zA-Z_][a-zA-Z0-9_.]*',
    '\\b(?:def|class|return|import|from|as|if|elif|else|for|while|with|try|except|finally|raise|assert|yield|lambda|async|await|True|False|None|and|or|not|in|is|pass|break|continue|global|nonlocal|constexpr|template|typename|struct|namespace|using|auto|const|noexcept|override|virtual|public|private|protected|std|int|float|double|bool|void|size_t|uint8_t|uint32_t|int64_t)\\b',
    "\\b\\d+(?:'\\d+)*(?:\\.\\d+)?(?:e[+-]?\\d+)?[uUlLfF]*\\b"
  );

  const compiled = new RegExp(`(${branches.join('|')})`, 'gm');
  SYNTAX_REGEX_CACHE.set(lang, compiled);
  return compiled;
}

export function renderSyntaxHighlightedCode(
  code: string,
  lang: string
): React.ReactNode {
  const clean = lang.toLowerCase();
  if (
    !clean ||
    clean === 'text' ||
    clean === 'plaintext' ||
    clean === 'ascii'
  ) {
    return code;
  }

  const tokenRe = getSyntaxTokenRegex(clean);
  const allowSlashComment = SLASH_COMMENT_LANGS.has(clean);
  const allowHashComment = HASH_COMMENT_LANGS.has(clean);
  const allowCPreproc = C_PREPROC_LANGS.has(clean);

  const lines = code.split('\n');
  return lines.map((line, lineIdx) => {
    const parts = line.split(tokenRe);
    return (
      <React.Fragment key={lineIdx}>
        {lineIdx > 0 ? '\n' : null}
        {parts.map((tok, tIdx) => {
          if (!tok) return null;
          if (tIdx % 2 === 0) return tok;
          if (
            (allowSlashComment && tok.startsWith('//')) ||
            (allowHashComment && tok.startsWith('#'))
          ) {
            return (
              <span key={tIdx} className="italic text-[#8DA2C0]">
                {tok}
              </span>
            );
          }
          if (tok.startsWith('"') || tok.startsWith("'")) {
            return (
              <span key={tIdx} className="text-[#FFD166]">
                {tok}
              </span>
            );
          }
          if (
            tok.startsWith('@') ||
            (allowCPreproc && /^\s*#/.test(tok))
          ) {
            return (
              <span key={tIdx} className="font-bold text-[#FF8A65]">
                {tok}
              </span>
            );
          }
          if (/^\d/.test(tok)) {
            return (
              <span key={tIdx} className="text-[#F4A261]">
                {tok}
              </span>
            );
          }
          return (
            <span key={tIdx} className="font-bold text-[#5EEAD4]">
              {tok}
            </span>
          );
        })}
      </React.Fragment>
    );
  });
}

function parseMermaidFlow(code: string) {
  const lines = code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'));
  if (lines.length === 0 || !/^(?:flowchart|graph)\b/i.test(lines[0])) {
    return null;
  }

  const nodeLabels = new Map<string, string>();
  const edges: Array<{ from: string; to: string; label?: string }> = [];

  const registerNode = (rawSpec: string): string => {
    const s = rawSpec.trim();
    const m =
      s.match(/^([A-Za-z0-9_]+)\s*\[\s*"([^"]+)"\s*\]$/) ||
      s.match(/^([A-Za-z0-9_]+)\s*\[\s*([^\]]+)\s*\]$/) ||
      s.match(/^([A-Za-z0-9_]+)\s*\(\s*"?([^")]+)"?\s*\)$/);
    if (m) {
      nodeLabels.set(m[1], m[2].trim());
      return m[1];
    }
    if (!nodeLabels.has(s)) {
      nodeLabels.set(s, s);
    }
    return s;
  };

  for (const line of lines.slice(1)) {
    const edgeMatch = line.match(
      /^(.+?)\s*-->\s*(?:\|\s*"?([^"|]+)"?\s*\|\s*)?(.+)$/
    );
    if (edgeMatch) {
      const fromId = registerNode(edgeMatch[1]);
      const toId = registerNode(edgeMatch[3]);
      edges.push({
        from: fromId,
        to: toId,
        label: edgeMatch[2]?.trim(),
      });
    }
  }

  if (edges.length === 0) return null;
  return {
    nodes: Array.from(nodeLabels.entries()).map(([id, label]) => ({
      id,
      label,
    })),
    edges,
  };
}

export function MermaidFlowDiagram({ code }: { code: string }) {
  const parsed = parseMermaidFlow(code);
  if (!parsed) {
    return (
      <pre className="my-4 overflow-x-auto rounded-2xl border-2 border-[#1C1F26] bg-[#161B26] p-4 font-mono text-xs text-[#FAF5E8]">
        <code>{code}</code>
      </pre>
    );
  }

  return (
    <div className="brutalist-shadow my-5 overflow-hidden rounded-2xl border-2 border-[#1C1F26] bg-[#161B26] text-[#FAF5E8]">
      <div className="flex items-center gap-2 border-b-2 border-[#1C1F26] bg-[#21293A] px-4 py-2 font-mono text-xs font-black text-[#FFB800]">
        <GitBranch className="h-3.5 w-3.5 text-[#38B5B0]" />
        <span>✦ COMPUTATION_FLOW_GRAPH // 拓扑信号流图</span>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {parsed.nodes.map((n) => (
            <span
              key={n.id}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#38B5B0] bg-[#1D283A] px-3 py-1.5 font-mono text-xs font-extrabold text-[#FAF5E8]"
            >
              <span className="rounded bg-[#FFB800] px-1.5 py-0.5 text-[10px] font-black text-[#1C1F26]">
                {n.id}
              </span>
              <span>{n.label}</span>
            </span>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-2 border-t border-white/10 pt-3 sm:grid-cols-2">
          {parsed.edges.map((e, idx) => (
            <div
              key={idx}
              className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/15 bg-[#0F141F] px-3 py-2 font-mono text-xs"
            >
              <span className="font-bold text-[#5EEAD4]">
                {parsed.nodes.find((n) => n.id === e.from)?.label || e.from}
              </span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#FF5A26]" />
              {e.label && (
                <>
                  <span className="rounded-full border border-[#FFB800]/50 bg-[#FFB800]/15 px-2 py-0.5 text-[11px] font-bold text-[#FFB800]">
                    {e.label}
                  </span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#FF5A26]" />
                </>
              )}
              <span className="font-bold text-[#FAF5E8]">
                {parsed.nodes.find((n) => n.id === e.to)?.label || e.to}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
