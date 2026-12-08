import katex from 'katex';

const MAX_MATH_CACHE_ENTRIES = 25000;
const mathHtmlCache = new Map<string, string>();

/** Render a LaTeX formula to KaTeX HTML with bounded LRU memoization. Invalid input stays visible as an error span. */
export function renderMathHtml(tex: string, displayMode: boolean): string {
  const trimmed = tex.trim();
  const cacheKey = `${displayMode ? 'D' : 'I'}:${trimmed}`;
  const cached = mathHtmlCache.get(cacheKey);
  if (cached !== undefined) {
    mathHtmlCache.delete(cacheKey);
    mathHtmlCache.set(cacheKey, cached);
    return cached;
  }

  const rendered = katex.renderToString(trimmed, {
    displayMode,
    throwOnError: false,
    strict: 'ignore',
    trust: false,
    output: 'htmlAndMathml',
  });

  if (mathHtmlCache.size >= MAX_MATH_CACHE_ENTRIES) {
    const oldest = mathHtmlCache.keys().next().value;
    if (oldest !== undefined) mathHtmlCache.delete(oldest);
  }
  mathHtmlCache.set(cacheKey, rendered);
  return rendered;
}
