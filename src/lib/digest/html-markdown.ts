import {
  cleanText,
  decodeEntities,
  parseHtmlTree,
  parseXmlTree,
  safeUrl,
  stripTags,
  type HtmlNode,
  type XmlElement,
} from './html-xml';

export const MAX_RSS_BODY_CHARS = 40_000;

export interface OpmlFeedEntry {
  title: string;
  xmlUrl: string;
  htmlUrl: string;
  category: string;
}

export interface ReadingMeta {
  charCount: number;
  imageCount: number;
  readingMinutes: number;
}

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u00AD]/g;
const WECHAT_IMAGE_HOST = /(?:^|\.)(?:qpic\.cn|qlogo\.cn|weixin\.qq\.com)$/i;

/**
 * Normalizes WeChat & general image URLs:
 * - Upgrades `http://mmbiz.qpic.cn` / `mmbiz.qlogo.cn` to HTTPS so mixed-content never breaks
 * - Rejects `data:` SVG placeholders and invalid schemes
 */
export function normalizeReadableImageUrl(raw: string | null | undefined, baseUrl?: string): string {
  const cleaned = decodeEntities(String(raw || '')).trim();
  if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('javascript:')) {
    return '';
  }
  const normalized = cleaned.startsWith('//') ? `https:${cleaned}` : cleaned;
  const safe = safeUrl(normalized, baseUrl);
  if (!safe) return '';
  try {
    let u = new URL(safe);
    if (/\/img-proxy\/?$/.test(u.pathname) && u.searchParams.has('k')) {
      // Wechat2RSS embeds its subscription key in the wrapper. Keep the original image.
      const direct = safeUrl(u.searchParams.get('u') || '');
      if (!direct) return '';
      u = new URL(direct);
      if (!WECHAT_IMAGE_HOST.test(u.hostname) || u.port || /\/img-proxy\/?$/.test(u.pathname)) return '';
    }
    if (
      u.protocol === 'http:' &&
      WECHAT_IMAGE_HOST.test(u.hostname)
    ) {
      u.protocol = 'https:';
      return u.toString();
    }
    return u.toString();
  } catch {
    return safe;
  }
}

export function unwrapArchivedImageLinks(value: string): string {
  if (!value?.includes('/img-proxy')) return value;
  return value.replace(/https?:\/\/[^\s<>"'()[\]]+/gi, url =>
    url.includes('/img-proxy') ? normalizeReadableImageUrl(url) : url
  );
}

function isTinyTrackingImage(node: HtmlNode, url: string): boolean {
  const width = Number.parseInt(node.attr('width'), 10);
  const height = Number.parseInt(node.attr('height'), 10);
  if ((Number.isFinite(width) && width > 0 && width <= 4) || (Number.isFinite(height) && height > 0 && height <= 4)) {
    return true;
  }
  if (/\/(?:pixel|beacon|spacer|1x1)\.(?:gif|png)/i.test(url)) return true;
  return false;
}

/**
 * Extracts the best real image URL from an HTML snippet, prioritizing WeChat's
 * lazy-loaded `data-src` / `data-original` attributes over placeholder `src` values.
 */
export function extractBestImageFromHtml(html: string, baseUrl?: string): string {
  if (!html || !html.includes('<img')) return '';
  const tree = parseHtmlTree(html);
  for (const img of tree.all('img')) {
    const candidate =
      normalizeReadableImageUrl(img.attr('data-src'), baseUrl) ||
      normalizeReadableImageUrl(img.attr('data-original'), baseUrl) ||
      normalizeReadableImageUrl(img.attr('data-actualsrc'), baseUrl) ||
      normalizeReadableImageUrl(img.attr('src'), baseUrl);
    if (candidate && !isTinyTrackingImage(img, candidate)) {
      return candidate;
    }
  }
  return '';
}

function escapeMdAlt(raw: string): string {
  return cleanText(raw, 80).replace(/[\[\]()\r\n]/g, ' ').trim();
}

function normalizeInlineSpace(raw: string): string {
  return decodeEntities(raw).replace(ZERO_WIDTH_RE, '').replace(/[\t\r\n]+/g, ' ');
}

function renderChildrenInline(
  node: HtmlNode,
  baseUrl?: string,
  seenImages?: Set<string>
): string {
  const parts: string[] = [];
  for (const ch of node.children) {
    if (typeof ch === 'string') {
      parts.push(normalizeInlineSpace(ch));
      continue;
    }
    const tag = ch.tag;
    if (tag === 'br') {
      parts.push('\n');
      continue;
    }
    if (tag === 'img') {
      const src =
        normalizeReadableImageUrl(ch.attr('data-src'), baseUrl) ||
        normalizeReadableImageUrl(ch.attr('data-original'), baseUrl) ||
        normalizeReadableImageUrl(ch.attr('data-actualsrc'), baseUrl) ||
        normalizeReadableImageUrl(ch.attr('src'), baseUrl);
      if (src && !isTinyTrackingImage(ch, src)) {
        if (!seenImages || !seenImages.has(src)) {
          seenImages?.add(src);
          const alt = escapeMdAlt(ch.attr('alt') || '配图');
          parts.push(`\n\n![${alt}](${src.replace(/\)/g, '%29')})\n\n`);
        }
      }
      continue;
    }
    if (tag === 'code') {
      const text = decodeEntities(ch.text(2000)).replace(ZERO_WIDTH_RE, '').trim();
      if (text) {
        const tick = text.includes('`') ? '``' : '`';
        parts.push(`${tick}${text}${tick}`);
      }
      continue;
    }
    if (tag === 'strong' || tag === 'b') {
      const inner = renderChildrenInline(ch, baseUrl, seenImages).trim();
      if (inner) {
        if (inner.includes('\n\n![')) {
          parts.push(inner);
        } else {
          parts.push(`**${inner.replace(/\*\*/g, '')}**`);
        }
      }
      continue;
    }
    if (tag === 'em' || tag === 'i') {
      const inner = renderChildrenInline(ch, baseUrl, seenImages).trim();
      if (inner) parts.push(`*${inner.replace(/\*/g, '')}*`);
      continue;
    }
    if (tag === 'a') {
      const inner = renderChildrenInline(ch, baseUrl, seenImages).trim();
      const href = safeUrl(ch.attr('href'), baseUrl);
      if (inner && href && !inner.startsWith('![')) {
        parts.push(`[${inner.replace(/[\[\]]/g, '')}](${href.replace(/\)/g, '%29')})`);
      } else if (inner) {
        parts.push(inner);
      }
      continue;
    }
    parts.push(renderChildrenInline(ch, baseUrl, seenImages));
  }
  return parts.join('');
}

const CONTAINER_TAGS = new Set([
  'root',
  'html',
  'body',
  'main',
  'article',
  'div',
  'section',
  'header',
  'footer',
  'figure',
  'figcaption',
  'center',
]);

function hasBlockChild(node: HtmlNode): boolean {
  for (const ch of node.children) {
    if (typeof ch === 'string') continue;
    if (
      CONTAINER_TAGS.has(ch.tag) ||
      ch.tag === 'p' ||
      ch.tag === 'blockquote' ||
      ch.tag === 'pre' ||
      ch.tag === 'ul' ||
      ch.tag === 'ol' ||
      ch.tag === 'table' ||
      ch.tag === 'hr' ||
      /^h[1-6]$/.test(ch.tag)
    ) {
      return true;
    }
  }
  return false;
}

function renderCodeBlock(node: HtmlNode): string {
  const collectRaw = (cur: HtmlNode | string): string => {
    if (typeof cur === 'string') return decodeEntities(cur);
    if (cur.tag === 'br') return '\n';
    const inner = cur.children.map(collectRaw).join('');
    if (cur.tag === 'p' || cur.tag === 'div' || cur.tag === 'li') return `${inner}\n`;
    return inner;
  };
  const codeNode = node.first('code');
  const cls = `${node.attr('class')} ${codeNode?.attr('class') || ''}`;
  const langMatch = cls.match(/(?:language-|lang-)([a-z0-9_+#-]+)/i);
  const lang = langMatch ? langMatch[1].toLowerCase() : '';
  const body = collectRaw(codeNode || node)
    .replace(ZERO_WIDTH_RE, '')
    .replace(/\r\n/g, '\n')
    .replace(/^\n+|\n+$/g, '');
  if (!body.trim()) return '';
  return `\`\`\`${lang}\n${body}\n\`\`\``;
}

function renderList(node: HtmlNode, ordered: boolean, baseUrl?: string, seenImages?: Set<string>): string {
  const lines: string[] = [];
  let idx = 1;
  for (const ch of node.children) {
    if (typeof ch === 'string' || ch.tag !== 'li') continue;
    const text = renderChildrenInline(ch, baseUrl, seenImages)
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
    if (!text) continue;
    const prefix = ordered ? `${idx++}. ` : '- ';
    lines.push(`${prefix}${text.replace(/\n/g, '\n  ')}`);
  }
  return lines.join('\n');
}

function renderTable(node: HtmlNode, baseUrl?: string): string {
  const rows: string[][] = [];
  for (const tr of node.all('tr')) {
    const cells: string[] = [];
    for (const ch of tr.children) {
      if (typeof ch === 'string') continue;
      if (ch.tag === 'th' || ch.tag === 'td') {
        const text = renderChildrenInline(ch, baseUrl)
          .replace(/\|/g, '\\|')
          .replace(/\s+/g, ' ')
          .trim();
        cells.push(text);
      }
    }
    if (cells.length > 0) rows.push(cells);
    if (rows.length >= 40) break;
  }
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount === 0) return '';
  const pad = (r: string[]) => Array.from({ length: colCount }, (_, i) => r[i] || '');
  const header = pad(rows[0]);
  const sep = header.map(() => '---');
  const out = [
    `| ${header.join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`),
  ];
  return out.join('\n');
}

function walkBlocks(
  node: HtmlNode,
  blocks: string[],
  baseUrl?: string,
  seenImages: Set<string> = new Set(),
  depth = 0
): void {
  if (depth > 80) return;

  // Skip obvious WeChat non-article chrome / hidden elements
  const style = node.attr('style').toLowerCase().replace(/\s+/g, '');
  if (style.includes('display:none') || style.includes('visibility:hidden')) {
    return;
  }

  const tag = node.tag;

  if (/^h[1-6]$/.test(tag)) {
    const level = Math.min(4, Math.max(2, Number(tag[1])));
    const text = renderChildrenInline(node, baseUrl, seenImages).replace(/\s+/g, ' ').trim();
    if (text) blocks.push(`${'#'.repeat(level)} ${text}`);
    return;
  }

  if (tag === 'pre') {
    const code = renderCodeBlock(node);
    if (code) blocks.push(code);
    return;
  }

  if (tag === 'blockquote') {
    const nested: string[] = [];
    if (hasBlockChild(node)) {
      for (const ch of node.children) {
        if (typeof ch === 'string') {
          const t = normalizeInlineSpace(ch).trim();
          if (t) nested.push(t);
        } else {
          walkBlocks(ch, nested, baseUrl, seenImages, depth + 1);
        }
      }
    } else {
      const t = renderChildrenInline(node, baseUrl, seenImages).trim();
      if (t) nested.push(t);
    }
    const quoteText = nested.join('\n\n').trim();
    if (quoteText) {
      blocks.push(
        quoteText
          .split('\n')
          .map((line) => (line.trim() ? `> ${line}` : '>'))
          .join('\n')
      );
    }
    return;
  }

  if (tag === 'ul' || tag === 'ol') {
    const list = renderList(node, tag === 'ol', baseUrl, seenImages);
    if (list) blocks.push(list);
    return;
  }

  if (tag === 'table') {
    const tbl = renderTable(node, baseUrl);
    if (tbl) blocks.push(tbl);
    return;
  }

  if (tag === 'hr') {
    blocks.push('---');
    return;
  }

  if (tag === 'img') {
    const src =
      normalizeReadableImageUrl(node.attr('data-src'), baseUrl) ||
      normalizeReadableImageUrl(node.attr('data-original'), baseUrl) ||
      normalizeReadableImageUrl(node.attr('data-actualsrc'), baseUrl) ||
      normalizeReadableImageUrl(node.attr('src'), baseUrl);
    if (src && !isTinyTrackingImage(node, src) && !seenImages.has(src)) {
      seenImages.add(src);
      blocks.push(`![${escapeMdAlt(node.attr('alt') || '配图')}](${src.replace(/\)/g, '%29')})`);
    }
    return;
  }

  if (tag === 'p' || (CONTAINER_TAGS.has(tag) && !hasBlockChild(node))) {
    const rendered = renderChildrenInline(node, baseUrl, seenImages)
      .split(/\n{2,}/)
      .map((seg) => seg.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim())
      .filter(Boolean);
    for (const seg of rendered) {
      blocks.push(seg);
    }
    return;
  }

  // Container with mixed inline text + block children (very common in WeChat <section>)
  let inlineBuf = '';
  const flushInline = () => {
    const cleaned = inlineBuf.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
    if (cleaned) blocks.push(cleaned);
    inlineBuf = '';
  };

  for (const ch of node.children) {
    if (typeof ch === 'string') {
      inlineBuf += normalizeInlineSpace(ch);
      continue;
    }
    if (
      CONTAINER_TAGS.has(ch.tag) ||
      ch.tag === 'p' ||
      ch.tag === 'blockquote' ||
      ch.tag === 'pre' ||
      ch.tag === 'ul' ||
      ch.tag === 'ol' ||
      ch.tag === 'table' ||
      ch.tag === 'hr' ||
      /^h[1-6]$/.test(ch.tag)
    ) {
      flushInline();
      walkBlocks(ch, blocks, baseUrl, seenImages, depth + 1);
    } else if (ch.tag === 'img') {
      flushInline();
      walkBlocks(ch, blocks, baseUrl, seenImages, depth + 1);
    } else if (ch.tag === 'br') {
      inlineBuf += '\n';
    } else {
      inlineBuf += renderChildrenInline(ch, baseUrl, seenImages);
    }
  }
  flushInline();
}

/**
 * Converts HTML (including WeChat Official Account `#js_content` / `<section>` / `data-src`
 * lazy-image HTML from WeWe-RSS, we-mp-rss, or browser clipboard paste) into clean,
 * structured Markdown safe for in-app rendering and 04 Knowledge Base capture.
 */
export function htmlToReadableMarkdown(
  rawInput: string,
  baseUrl?: string,
  maxChars = MAX_RSS_BODY_CHARS
): string {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return '';

  // Plain text / Markdown passthrough (no HTML tags)
  if (!/<[a-zA-Z][\s\S]*?>/.test(trimmed)) {
    return decodeEntities(trimmed)
      .replace(ZERO_WIDTH_RE, '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, maxChars);
  }

  const tree = parseHtmlTree(trimmed);
  // If a full WeChat article HTML page was pasted, focus directly on `#js_content`
  const target =
    tree.first('div', (n) => n.attr('id') === 'js_content') ||
    tree.first('article') ||
    tree.first('main') ||
    tree.first('body') ||
    tree;

  const blocks: string[] = [];
  walkBlocks(target, blocks, baseUrl, new Set());

  // Collapse duplicate consecutive blocks & drop pure punctuation/empty noise
  const deduped: string[] = [];
  for (const rawBlock of blocks) {
    const block = rawBlock.replace(ZERO_WIDTH_RE, '').trim();
    if (!block) continue;
    if (block === '·' || block === '•' || block === '&nbsp;') continue;
    if (deduped.length > 0 && deduped[deduped.length - 1] === block) continue;
    deduped.push(block);
  }

  const joined = deduped.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  if (joined.length <= maxChars) return joined;

  // Cut cleanly on a paragraph boundary near maxChars
  const slice = joined.slice(0, maxChars);
  const lastPara = slice.lastIndexOf('\n\n');
  if (lastPara >= maxChars * 0.75) {
    return `${slice.slice(0, lastPara).trim()}\n\n*（正文较长，已保留前 ${maxChars.toLocaleString()} 字，完整版可点击原文链接阅读）*`;
  }
  return `${slice.trim()}…`;
}

/**
 * Determines whether a feed entry's body represents real full-article content
 * rather than a short ~100-character preview teaser (e.g. Wechat-Scholar).
 */
export function isRichFullTextContent(markdownBody: string, plainText?: string): boolean {
  const md = (markdownBody || '').trim();
  if (!md) return false;
  const plain = (plainText !== undefined ? plainText : stripTags(md))
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/[#>*`_\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length >= 380) return true;
  const hasStructure =
    md.includes('\n\n') ||
    /^#{1,4}\s/m.test(md) ||
    /!\[[^\]]*\]\(https?:\/\//.test(md);
  return plain.length >= 240 && hasStructure;
}

export function extractFirstImageFromMarkdown(markdown: string): string {
  const m = (markdown || '').match(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/i);
  return m ? normalizeReadableImageUrl(m[1]) : '';
}

export function estimateReadingMeta(body: string): ReadingMeta {
  const raw = (body || '').trim();
  if (!raw) return { charCount: 0, imageCount: 0, readingMinutes: 0 };
  const imageMatches = raw.match(/!\[[^\]]*\]\(https?:\/\/[^)\s]+\)/gi);
  const imageCount = imageMatches ? imageMatches.length : 0;
  const stripped = raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/```[\s\S]*?```/g, (block) => block.slice(0, 400))
    .replace(/[#>*`_~|-]+/g, ' ')
    .trim();
  const cjk = (stripped.match(/[\u4e00-\u9fff]/g) || []).length;
  const latinWords = (stripped.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9]+/g) || []).length;
  const charCount = cjk + latinWords;
  const readingMinutes = charCount > 0 ? Math.max(1, Math.round(charCount / 360 + imageCount * 0.15)) : 0;
  return { charCount, imageCount, readingMinutes };
}

/**
 * Parses standard OPML 1.0 / 2.0 XML (as exported from Folo, WeWe-RSS, we-mp-rss, FreshRSS)
 * into a flat deduplicated list of RSS/Atom/JSON Feed subscriptions.
 */
export function parseOpmlSubscriptions(opmlXml: string): OpmlFeedEntry[] {
  const trimmed = (opmlXml || '').trim();
  if (!trimmed || !trimmed.includes('<')) return [];
  const doc = parseXmlTree(trimmed);
  const out: OpmlFeedEntry[] = [];
  const seenUrls = new Set<string>();

  const walk = (el: XmlElement, folderName: string) => {
    if (el.localTag === 'outline') {
      const rawXmlUrl =
        el.attrs.xmlurl || el.attrs.xmlUrl || el.attrs.url || '';
      const xmlUrl = safeUrl(rawXmlUrl);
      const label = cleanText(el.attrs.title || el.attrs.text || '', 120);
      if (xmlUrl) {
        if (!seenUrls.has(xmlUrl)) {
          seenUrls.add(xmlUrl);
          out.push({
            title: label || new URL(xmlUrl).hostname,
            xmlUrl,
            htmlUrl: safeUrl(el.attrs.htmlurl || el.attrs.htmlUrl || ''),
            category: folderName,
          });
        }
        return;
      }
      const nextFolder = label || folderName;
      for (const child of el.children) {
        walk(child, nextFolder);
      }
      return;
    }
    for (const child of el.children) {
      walk(child, folderName);
    }
  };

  walk(doc, '');
  return out;
}

/**
 * Normalizes a WeChat Official Account name for fuzzy matching between existing
 * EmbodiedFree catalog entries (e.g. `古月居微信公众号`) and bridge feeds (e.g. `古月居`).
 */
export function normalizeWechatAccountName(raw: string): string {
  return decodeEntities(String(raw || ''))
    .toLowerCase()
    .replace(/微信公众号|公众号|微信|官方订阅号|订阅号|wechat|rss/gi, '')
    .replace(/[\s·•—–\-_()（）【】\[\]]+/g, '')
    .trim();
}
