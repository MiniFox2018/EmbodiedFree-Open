import type { ResourceGroup } from '@/lib/types';

export const RESOURCE_RICH_TOKEN_RE =
  /(\\\$|\*\*(?:`[^`\n]+`|\$(?:\\\$|[^$\n])+\$|\[(?:`[^`\n]+`|\$(?:\\\$|[^$\n])+\$|[^\]\n])+\]\(https?:\/\/[^\s)]+\)|[^*\n])+?\*\*|\[(?:`[^`\n]+`|\$(?:\\\$|[^$\n])+\$|[^\]\n])+\]\(https?:\/\/[^\s)]+\)|`[^`\n]+`|\$(?:\\\$|[^$\n])+\$|https?:\/\/[^)\s，。；：！？）】》”’"'>\]]+)/g;

export function extractResourceInlineMathTokens(
  groups?: ResourceGroup[]
): string[] {
  if (!groups || groups.length === 0) return [];
  const found = new Set<string>();
  const scan = (text?: string) => {
    if (!text || !text.includes('$')) return;
    const re = new RegExp(RESOURCE_RICH_TOKEN_RE.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const tok = m[0];
      if (tok.startsWith('$') && tok.endsWith('$') && tok.length > 2) {
        found.add(tok.slice(1, -1));
      } else if (tok.startsWith('**') && tok.endsWith('**') && tokenHasMath(tok)) {
        scan(tok.slice(2, -2));
      } else if (tok.startsWith('[')) {
        const lm = tok.match(
          /^\[((?:`[^`\n]+`|\$(?:\\\$|[^$\n])+\$|[^\]\n])+)\]\(https?:\/\/[^\s)]+\)$/
        );
        if (lm) scan(lm[1]);
      }
    }
  };

  for (const g of groups) {
    scan(g.intro);
    for (const it of g.items) {
      scan(it.title);
      scan(it.summary);
      scan(it.tip);
    }
    for (const tbl of g.tables || []) {
      scan(tbl.title);
      for (const col of tbl.columns) scan(col);
      for (const row of tbl.rows) {
        for (const cell of row) scan(cell);
      }
    }
  }
  return Array.from(found);
}

function tokenHasMath(tok: string): boolean {
  return tok.includes('$');
}
