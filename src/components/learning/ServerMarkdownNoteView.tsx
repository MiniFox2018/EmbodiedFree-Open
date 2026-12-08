import React from 'react';
import 'katex/dist/katex.min.css';
import {
  type HeadingBlock,
  type MarkdownNoteLinkTarget,
  parseMarkdownBlocks,
  renderInline,
} from './markdown-core';
import { LectureTocIsland } from './LectureClientIslands';
import { LectureMarkdownBlocks } from './LectureMarkdownBlocks';

export interface ServerMarkdownNoteViewProps {
  markdown: string;
  nodes?: readonly MarkdownNoteLinkTarget[];
  currentNode?: MarkdownNoteLinkTarget | null;
  hideLeadingH1?: boolean;
}

/**
 * Pure React Server Component (RSC) lecture renderer for `/learn/[nodeId]`.
 */
export function ServerMarkdownNoteView({
  markdown,
  nodes,
  currentNode,
  hideLeadingH1,
}: ServerMarkdownNoteViewProps) {
  const blocks = parseMarkdownBlocks(markdown);
  const h2Headings = blocks.filter((b): b is HeadingBlock => b.type === 'h2');
  const allHeadings = blocks
    .filter(
      (b): b is HeadingBlock =>
        b.type === 'h1' || b.type === 'h2' || b.type === 'h3' || b.type === 'h4'
    )
    .map(({ id, text }) => ({ id, text }));

  return (
    <div className="space-y-5">
      {h2Headings.length > 0 && (
        <LectureTocIsland
          items={h2Headings.map((h) => ({
            id: h.id,
            label: renderInline(h.text, undefined, undefined, currentNode),
          }))}
          allHeadings={allHeadings}
        />
      )}

      <LectureMarkdownBlocks
        blocks={blocks}
        nodes={nodes}
        currentNode={currentNode}
        hideLeadingH1={hideLeadingH1}
      />
    </div>
  );
}
