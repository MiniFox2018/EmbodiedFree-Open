import React from 'react';
import 'katex/dist/katex.min.css';
import { renderMathHtml } from '@/lib/render-math';
import type { ResourceGroup } from '@/lib/types';
import { extractResourceInlineMathTokens } from './resource-math-tokens';
import { ResourceMatrixClient } from './ResourceMatrixClient';

export function ServerSubmoduleResourceMatrix({
  nodeId,
  groups,
}: {
  nodeId: string;
  groups?: ResourceGroup[];
}) {
  if (!groups || groups.length === 0) return null;
  const mathTokens = extractResourceInlineMathTokens(groups);
  const mathHtmlByTex: Record<string, string> = {};
  for (const tex of mathTokens) {
    mathHtmlByTex[tex] = renderMathHtml(tex, false);
  }
  return (
    <ResourceMatrixClient
      nodeId={nodeId}
      groups={groups}
      mathHtmlByTex={mathHtmlByTex}
    />
  );
}
