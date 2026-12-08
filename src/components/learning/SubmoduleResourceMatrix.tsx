'use client';

import React, { useMemo } from 'react';
import 'katex/dist/katex.min.css';
import { renderMathHtml } from '@/lib/render-math';
import type { ResourceGroup } from '@/lib/types';
import { extractResourceInlineMathTokens } from './resource-math-tokens';
import { ResourceMatrixClient } from './ResourceMatrixClient';

export interface SubmoduleResourceMatrixProps {
  nodeId: string;
  groups?: ResourceGroup[];
}

export function SubmoduleResourceMatrix({
  nodeId,
  groups,
}: SubmoduleResourceMatrixProps) {
  const mathHtmlByTex = useMemo(() => {
    const tokens = extractResourceInlineMathTokens(groups);
    const map: Record<string, string> = {};
    for (const tex of tokens) {
      map[tex] = renderMathHtml(tex, false);
    }
    return map;
  }, [groups]);

  return (
    <ResourceMatrixClient
      nodeId={nodeId}
      groups={groups}
      mathHtmlByTex={mathHtmlByTex}
    />
  );
}
