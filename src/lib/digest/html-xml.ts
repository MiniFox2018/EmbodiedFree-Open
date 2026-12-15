import { inferTechDomain, isEmbodiedMatch } from './embodied-match';
import {
  describeNetworkError,
  fetchUrlBuffer,
  isMockedGlobalFetch,
  isSafeExternalUrlSync,
} from './net-fetch';

export { inferTechDomain, isEmbodiedMatch };

/* ============================================================================
 * Beijing Time & Clock Utilities (Asia/Shanghai UTC+8)
 * ============================================================================ */

// China abolished DST permanently in September 1991; for all timestamps >= 1992-01-01T00:00:00Z,
// Asia/Shanghai is mathematically identical to fixed UTC+8 (+28_800_000 ms).
const BEIJING_FIXED_OFFSET_MS = 8 * 3600 * 1000;
const BEIJING_NO_DST_EPOCH_MS = 694_224_000_000; // 1992-01-01T00:00:00Z
const PAD2: readonly string[] = Array.from({ length: 100 }, (_, i) =>
  i < 10 ? `0${i}` : String(i)
);
const SCRATCH_BJ_DATE = new Date(0);

const BEIJING_FORMAT_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const BEIJING_FORMAT_HM = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const BEIJING_FORMAT_FULL = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function beijingDayFromMs(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  if (ms >= BEIJING_NO_DST_EPOCH_MS && ms < 8.6e15) {
    SCRATCH_BJ_DATE.setTime(ms + BEIJING_FIXED_OFFSET_MS);
    const y = SCRATCH_BJ_DATE.getUTCFullYear();
    const m = SCRATCH_BJ_DATE.getUTCMonth() + 1;
    const d = SCRATCH_BJ_DATE.getUTCDate();
    return `${y}-${PAD2[m]}-${PAD2[d]}`;
  }
  const dt = new Date(ms);
  return Number.isNaN(dt.getTime()) ? '' : BEIJING_FORMAT_DATE.format(dt);
}

export function beijingDay(date: Date = new Date()): string {
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return '';
  if (ms >= BEIJING_NO_DST_EPOCH_MS && ms < 8.6e15) {
    SCRATCH_BJ_DATE.setTime(ms + BEIJING_FIXED_OFFSET_MS);
    return `${SCRATCH_BJ_DATE.getUTCFullYear()}-${PAD2[SCRATCH_BJ_DATE.getUTCMonth() + 1]}-${PAD2[SCRATCH_BJ_DATE.getUTCDate()]}`;
  }
  return BEIJING_FORMAT_DATE.format(date);
}

export function shiftDay(day: string, offsetDays: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return dt.toISOString().slice(0, 10);
}

export function beijingClockHM(date: Date = new Date()): string {
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return '';
  if (ms >= BEIJING_NO_DST_EPOCH_MS && ms < 8.6e15) {
    SCRATCH_BJ_DATE.setTime(ms + BEIJING_FIXED_OFFSET_MS);
    return `${PAD2[SCRATCH_BJ_DATE.getUTCHours()]}:${PAD2[SCRATCH_BJ_DATE.getUTCMinutes()]}`;
  }
  return BEIJING_FORMAT_HM.format(date);
}

export function formatBeijingDateTime(value: string | number | Date): string {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'number'
        ? value
        : Date.parse(value);
  if (!Number.isFinite(ms)) return '';
  if (ms >= BEIJING_NO_DST_EPOCH_MS && ms < 8.6e15) {
    SCRATCH_BJ_DATE.setTime(ms + BEIJING_FIXED_OFFSET_MS);
    return `${SCRATCH_BJ_DATE.getUTCFullYear()}-${PAD2[SCRATCH_BJ_DATE.getUTCMonth() + 1]}-${PAD2[SCRATCH_BJ_DATE.getUTCDate()]} ${PAD2[SCRATCH_BJ_DATE.getUTCHours()]}:${PAD2[SCRATCH_BJ_DATE.getUTCMinutes()]}`;
  }
  const dt = new Date(ms);
  return Number.isNaN(dt.getTime()) ? '' : BEIJING_FORMAT_FULL.format(dt).replace(', ', ' ');
}

export function beijingWindowUtcMs(day: string): { startMs: number; endMs: number } {
  const [y, m, d] = day.split('-').map(Number);
  // 00:00:00 Asia/Shanghai is UTC-8h
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0) - 8 * 3600 * 1000;
  const endMs = startMs + 24 * 3600 * 1000;
  return { startMs, endMs };
}

export function formatOnBeijingDay(value: string | null | undefined, targetDay: string): string {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed === targetDay ? `${targetDay} · 来源标注日期` : '';
  }
  const parsed = parseLooseDate(trimmed);
  if (!parsed) return '';
  if (beijingDay(parsed) !== targetDay) return '';
  return `${BEIJING_FORMAT_FULL.format(parsed).replace(', ', ' ')} · 北京时间`;
}

export function parseLooseDate(raw: string | number | null | undefined): Date | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    const ms = raw >= 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const s = String(raw).trim();
  if (!s) return null;
  const normalized = s
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)$/, '$1T$2+08:00');
  const d = new Date(normalized);
  if (!Number.isNaN(d.getTime())) return d;
  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

/* ============================================================================
 * Entity Decoding, URL Sanitization, String Utilities
 * ============================================================================ */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  hellip: '…',
  bull: '•',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  plusmn: '±',
  deg: '°',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  laquo: '«',
  raquo: '»',
};

function isValidUnicodeCodePoint(cp: number): boolean {
  return (
    Number.isInteger(cp) &&
    cp >= 0 &&
    cp <= 0x10ffff &&
    !(cp >= 0xd800 && cp <= 0xdfff)
  );
}

export function decodeEntities(input: string): string {
  if (!input) return '';
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (full, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const cp = Number.parseInt(body.slice(2), 16);
      if (!isValidUnicodeCodePoint(cp)) return full;
      return cp === 0 ? '' : String.fromCodePoint(cp);
    }
    if (body.startsWith('#')) {
      const cp = Number.parseInt(body.slice(1), 10);
      if (!isValidUnicodeCodePoint(cp)) return full;
      return cp === 0 ? '' : String.fromCodePoint(cp);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? full;
  });
}

export function safeUrl(raw: string | null | undefined, base?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = decodeEntities(raw).trim();
  if (!cleaned || cleaned.startsWith('javascript:') || cleaned.startsWith('data:')) {
    return '';
  }
  try {
    const resolved = base ? new URL(cleaned, base) : new URL(cleaned);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return '';
    }
    if (resolved.username || resolved.password) {
      return '';
    }
    return resolved.toString();
  } catch {
    return '';
  }
}

export function urlKey(raw: string): string {
  const safe = safeUrl(raw);
  if (!safe) return raw.trim().toLowerCase();
  try {
    const u = new URL(safe);
    const cleanParams = new URLSearchParams();
    u.searchParams.forEach((v, k) => {
      if (!/^utm_/i.test(k) && !['spm', 'from', 'source', 'ref', 'fbclid', 'gclid'].includes(k.toLowerCase())) {
        cleanParams.append(k, v);
      }
    });
    cleanParams.sort();
    const qs = cleanParams.toString();
    return `${u.hostname.replace(/^(?:www\.)+/, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}${qs ? '?' + qs : ''}`;
  } catch {
    return safe.toLowerCase();
  }
}

export function titleKey(value: string): string {
  return decodeEntities(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim();
}

const KNOWN_HTML_TAGS = new Set([
  'a', 'abbr', 'address', 'area', 'article', 'aside', 'audio',
  'b', 'base', 'bdi', 'bdo', 'big', 'blockquote', 'body', 'br', 'button',
  'canvas', 'caption', 'center', 'cite', 'code', 'col', 'colgroup',
  'data', 'datalist', 'dd', 'del', 'details', 'dfn', 'dialog', 'div', 'dl', 'dt',
  'em', 'embed', 'fieldset', 'figcaption', 'figure', 'font', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr', 'html',
  'i', 'iframe', 'img', 'input', 'ins', 'kbd', 'label', 'legend', 'li', 'link',
  'main', 'map', 'mark', 'menu', 'meta', 'meter', 'nav', 'nobr', 'noscript',
  'object', 'ol', 'optgroup', 'option', 'output', 'p', 'param', 'picture', 'pre', 'progress',
  'q', 'rp', 'rt', 'ruby', 's', 'samp', 'script', 'search', 'section', 'select', 'slot',
  'small', 'source', 'span', 'strike', 'strong', 'style', 'sub', 'summary', 'sup', 'svg',
  'table', 'tbody', 'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'time', 'title',
  'tr', 'track', 'tt', 'u', 'ul', 'var', 'video', 'wbr',
]);

function isLikelyHtmlTagToken(
  slash: string,
  rawTagName: string,
  attrTail: string
): boolean {
  const tag = rawTagName.toLowerCase();
  if (slash === '/') return true;
  if (KNOWN_HTML_TAGS.has(tag)) return true;
  // Custom elements (my-widget) or XML namespaced elements (dc:creator, content:encoded)
  if (tag.includes('-') || tag.includes(':')) return true;
  const tail = attrTail.trim();
  if (!tail) return false;
  if (tail.endsWith('/')) return true;
  // Attribute assignment like `<foo class="bar">` vs C++ `<int, 4>` or `<float>`
  return /^[a-zA-Z_:][-a-zA-Z0-9_.:]*(?:\s*=\s*|\s*$)/.test(tail) && tail.includes('=');
}

const HAS_BLOCKED_TAG_RE = /<(?:script|style|noscript|template|svg)\b/i;
const BLOCKED_TAG_PAIRS: ReadonlyArray<[RegExp, RegExp]> = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
].map((tag) => [
  new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'),
  new RegExp(`<${tag}\\b[^>]*>`, 'i'),
]);

/**
 * Strip real HTML/XML markup FIRST and decode entities (`&lt;int&gt;` -> `<int>`) AFTER,
 * while preserving C++ / generic type brackets like `<int>`, `<float>`, `<uint8_t>`.
 */
export function stripTags(html: string): string {
  if (!html) return '';
  // Fast path: plain text with zero tags
  if (!html.includes('<')) {
    const decoded = html.includes('&') ? decodeEntities(html) : html;
    return decoded.replace(/\s+/g, ' ').trim();
  }

  let withoutMarkup = html;
  if (withoutMarkup.includes('<!') || withoutMarkup.includes('<?')) {
    withoutMarkup = withoutMarkup
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<!DOCTYPE[^>]*>/gi, ' ')
      .replace(/<\?[\s\S]*?\?>/g, ' ');
  }

  if (HAS_BLOCKED_TAG_RE.test(withoutMarkup)) {
    for (const [closedRe, openRe] of BLOCKED_TAG_PAIRS) {
      closedRe.lastIndex = 0;
      withoutMarkup = withoutMarkup.replace(closedRe, ' ');
      const unclosedIdx = withoutMarkup.search(openRe);
      if (unclosedIdx !== -1) {
        withoutMarkup = withoutMarkup.slice(0, unclosedIdx);
      }
    }
  }

  withoutMarkup = withoutMarkup.replace(
    /<(\/?)([a-zA-Z][a-zA-Z0-9:_-]*)([^<>]*)>/g,
    (full, slash: string, tagName: string, rest: string) => {
      return isLikelyHtmlTagToken(slash, tagName, rest) ? ' ' : full;
    }
  );

  const decoded = withoutMarkup.includes('&') ? decodeEntities(withoutMarkup) : withoutMarkup;
  return decoded.replace(/\s+/g, ' ').trim();
}

export function cleanText(value: string | null | undefined, cap = 600): string {
  if (!value || typeof value !== 'string') return '';
  // Strip real HTML tags first, then decode XML/HTML entities (`&lt;int&gt;` -> `<int>`)
  const plain = stripTags(value);
  return smartCut(plain, cap);
}

export function smartCut(text: string, cap: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!cap || clean.length <= cap) return clean;
  const slice = clean.slice(0, cap);
  let best = -1;
  for (const mark of ['。', '！', '？', '；', '. ', '! ', '? ']) {
    const idx = slice.lastIndexOf(mark);
    if (idx > best) best = idx + (mark.endsWith(' ') ? 1 : mark.length);
  }
  if (best >= cap * 0.55) {
    return slice.slice(0, best).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= cap * 0.72 && /[A-Za-z0-9]$/.test(slice)) {
    return slice.slice(0, lastSpace).trimEnd() + '…';
  }
  return slice.replace(/[，,：:\s]+$/, '') + '…';
}

export function mdEscapeText(value: string | null | undefined): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\[\]`*_\\<>])/g, '\\$1');
}

export function mdSafeLink(label: string, url: string): string {
  const safe = safeUrl(url);
  if (!safe) return mdEscapeText(label);
  return `[${mdEscapeText(label)}](${safe.replace(/\)/g, '%29')})`;
}

/* ============================================================================
 * Deterministic PRNG for MiscDigestBot (FNV-1a + Mulberry32)
 * ============================================================================ */

export function fnv1a(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function dayHash(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (Math.imul(h, 31) + key.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function shelfShuffle<T>(items: T[], seedKey: string): T[] {
  const copy = items.slice();
  const rng = mulberry32(fnv1a(seedKey));
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/* ============================================================================
 * Lightweight Zero-Dep HTML DOM Tree Parser
 * ============================================================================ */

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline',
]);
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg']);

export class HtmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: (HtmlNode | string)[] = [];

  constructor(tag: string, attrs: Record<string, string> = {}) {
    this.tag = tag;
    this.attrs = attrs;
  }

  attr(name: string): string {
    const key = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : '';
  }

  text(limit = 25000): string {
    const out: string[] = [];
    const BLOCK_SPACE_OPEN = new Set(['p', 'br', 'li', 'div', 'h1', 'h2', 'h3', 'h4', 'tr']);
    const BLOCK_SPACE_CLOSE = new Set(['p', 'li', 'div', 'h1', 'h2', 'h3', 'h4', 'tr']);
    // Iterative DFS prevents call-stack overflow on deeply nested malformed HTML
    const stack: Array<HtmlNode | string> = [this];
    let charEstimate = 0;
    const stopEstimate = limit > 0 ? limit * 4 + 512 : Number.MAX_SAFE_INTEGER;
    while (stack.length > 0 && charEstimate < stopEstimate) {
      const item = stack.pop()!;
      if (typeof item === 'string') {
        out.push(item);
        const nonWsLen = item.trim().length;
        if (nonWsLen > 0) charEstimate += nonWsLen;
        continue;
      }
      if (BLOCK_SPACE_CLOSE.has(item.tag)) {
        stack.push(' ');
      }
      for (let i = item.children.length - 1; i >= 0; i--) {
        stack.push(item.children[i]);
      }
      if (BLOCK_SPACE_OPEN.has(item.tag)) {
        out.push(' ');
      }
    }
    return decodeEntities(out.join('')).replace(/\s+/g, ' ').trim().slice(0, limit);
  }

  *all(
    tag?: string,
    pred?: (node: HtmlNode) => boolean
  ): Generator<HtmlNode> {
    const targetTag = tag ? tag.toLowerCase() : null;
    const stack: HtmlNode[] = [];
    for (let i = this.children.length - 1; i >= 0; i--) {
      const ch = this.children[i];
      if (typeof ch !== 'string') stack.push(ch);
    }
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if ((!targetTag || cur.tag === targetTag) && (!pred || pred(cur))) {
        yield cur;
      }
      for (let i = cur.children.length - 1; i >= 0; i--) {
        const ch = cur.children[i];
        if (typeof ch !== 'string') stack.push(ch);
      }
    }
  }

  first(tag?: string, pred?: (node: HtmlNode) => boolean): HtmlNode | null {
    for (const found of this.all(tag, pred)) {
      return found;
    }
    return null;
  }

  hasClass(cls: string): boolean {
    const val = this.attr('class');
    return val ? val.split(/\s+/).includes(cls) : false;
  }
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = Object.create(null);
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    const name = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[name] = decodeEntities(val);
  }
  return attrs;
}

export function parseHtmlTree(html: string): HtmlNode {
  const root = new HtmlNode('root');
  const stack: HtmlNode[] = [root];
  let skipping: string | null = null;
  // Strip comments first
  const source = html.replace(/<!--[\s\S]*?-->/g, '');
  const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:_-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(source)) !== null) {
    if (match[4] !== undefined) {
      if (!skipping) {
        stack[stack.length - 1].children.push(match[4]);
      }
      continue;
    }
    const isClose = match[1] === '/';
    const tag = match[2].toLowerCase();
    const attrRaw = match[3] || '';
    const selfClosing = attrRaw.trimEnd().endsWith('/') || VOID_TAGS.has(tag);

    if (skipping) {
      if (isClose && tag === skipping) skipping = null;
      continue;
    }

    if (!isClose) {
      if (SKIP_TAGS.has(tag) && !selfClosing) {
        skipping = tag;
        continue;
      }
      const node = new HtmlNode(tag, parseAttributes(attrRaw));
      stack[stack.length - 1].children.push(node);
      if (!selfClosing && stack.length < 256) {
        stack.push(node);
      }
    } else {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      }
    }
  }
  return root;
}

/* ============================================================================
 * Zero-Dep XML / RSS 2.0 / Atom / RDF / JSON Feed Parser
 * ============================================================================ */

export interface XmlElement {
  tag: string;
  localTag: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  textContent: string;
}

export function parseXmlTree(xml: string): XmlElement {
  const root: XmlElement = { tag: 'root', localTag: 'root', attrs: {}, children: [], textContent: '' };
  const stack: XmlElement[] = [root];
  // Extract CDATA blocks cleanly into tokens
  const tokenRe = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<(\/?)([a-zA-Z_:][a-zA-Z0-9_.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) {
      top.textContent += m[1];
      continue;
    }
    if (m[5] !== undefined) {
      top.textContent += decodeEntities(m[5]);
      continue;
    }
    if (!m[3]) continue; // comment, PI, DOCTYPE
    const isClose = m[2] === '/';
    const tag = m[3].toLowerCase();
    const localTag = tag.includes(':') ? tag.split(':')[1] : tag;
    const attrRaw = m[4] || '';
    const selfClose = attrRaw.trimEnd().endsWith('/');
    if (!isClose) {
      const el: XmlElement = {
        tag,
        localTag,
        attrs: parseAttributes(attrRaw),
        children: [],
        textContent: '',
      };
      top.children.push(el);
      if (!selfClose && stack.length < 256) stack.push(el);
    } else {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag || stack[i].localTag === localTag) {
          stack.length = i;
          break;
        }
      }
    }
  }
  return root;
}

export function xmlFind(el: XmlElement | null | undefined, ...names: string[]): XmlElement | undefined {
  if (!el) return undefined;
  const targets = names.map((n) => n.toLowerCase());
  for (const child of el.children) {
    if (targets.includes(child.tag) || targets.includes(child.localTag)) return child;
  }
  return undefined;
}

export function xmlFindAll(el: XmlElement | null | undefined, ...names: string[]): XmlElement[] {
  if (!el) return [];
  const targets = names.map((n) => n.toLowerCase());
  return el.children.filter((c) => targets.includes(c.tag) || targets.includes(c.localTag));
}

function extractXmlFullText(node: XmlElement): string {
  if (node.children.length === 0) return node.textContent;
  const parts: string[] = [];
  const stack: XmlElement[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur.textContent) parts.push(cur.textContent);
    for (let i = cur.children.length - 1; i >= 0; i--) {
      stack.push(cur.children[i]);
    }
  }
  return parts.join(' ');
}

export function xmlText(el: XmlElement | null | undefined, ...names: string[]): string {
  if (!el) return '';
  if (names.length === 0) {
    return extractXmlFullText(el).trim();
  }
  for (const n of names) {
    const found = xmlFind(el, n);
    if (found) {
      const txt = extractXmlFullText(found).trim();
      if (txt) return txt;
    }
  }
  return '';
}

export interface ParsedFeedItem {
  guid: string;
  title: string;
  url: string;
  summaryRaw: string;
  contentHtml: string;
  publishedRaw: string;
  registeredRaw?: string;
  categories: string[];
  image: string;
}

export interface ParsedFeed {
  format: 'rss' | 'atom' | 'json' | 'unknown';
  title: string;
  items: ParsedFeedItem[];
}

export function parseFeedDocument(rawText: string, baseUrl?: string): ParsedFeed {
  const trimmed = rawText.trim();
  // 1. JSON Feed
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed) as {
        title?: string;
        items?: Array<{
          id?: string;
          url?: string;
          external_url?: string;
          title?: string;
          content_html?: string;
          content_text?: string;
          summary?: string;
          date_published?: string;
          date_modified?: string;
          image?: string;
          banner_image?: string;
          tags?: string[];
        }>;
      };
      if (Array.isArray(data.items)) {
        return {
          format: 'json',
          title: cleanText(data.title || '', 120),
          items: data.items.map((row) => ({
            guid: String(row.id || row.url || row.title || ''),
            title: cleanText(row.title || '无标题', 240),
            url: safeUrl(row.url || row.external_url || '', baseUrl),
            summaryRaw: row.summary || row.content_text || row.content_html || '',
            contentHtml: row.content_html || row.content_text || row.summary || '',
            publishedRaw: row.date_published || row.date_modified || '',
            categories: Array.isArray(row.tags) ? row.tags.map(String) : [],
            image: safeUrl(row.image || row.banner_image || '', baseUrl),
          })),
        };
      }
    } catch {
      // fall through to XML
    }
  }

  const doc = parseXmlTree(trimmed);
  const top = doc.children.find((c) => c.tag !== 'root') || doc;

  // 2. RSS 2.0 or RDF 1.0
  if (top.localTag === 'rss' || top.localTag === 'rdf') {
    const channel = xmlFind(top, 'channel');
    const itemParents = channel ? [channel, top] : [top];
    const itemsXml = itemParents.flatMap((p) => xmlFindAll(p, 'item'));
    const seen = new Set<XmlElement>();
    const items: ParsedFeedItem[] = [];
    for (const row of itemsXml) {
      if (seen.has(row)) continue;
      seen.add(row);
      const linkEl = xmlFind(row, 'link');
      const link = safeUrl(linkEl?.textContent || linkEl?.attrs.href || xmlText(row, 'guid'), baseUrl);
      const encoded = xmlText(row, 'content:encoded', 'encoded', 'content');
      const desc = xmlText(row, 'description', 'summary');
      const enclosure = xmlFind(row, 'enclosure', 'media:content', 'media:thumbnail', 'itunes:image');
      let img = safeUrl(
        enclosure?.attrs.type?.startsWith('audio') ? '' : enclosure?.attrs.url || enclosure?.attrs.href || '',
        baseUrl
      );
      if (!img) {
        const htmlSnippet = encoded || desc;
        const imgMatch =
          htmlSnippet.match(/<img[^>]+data-(?:src|original|actualsrc)=["']([^"']+)["']/i) ||
          htmlSnippet.match(/<img[^>]+src=["'](?!data:)([^"']+)["']/i);
        if (imgMatch) {
          img = safeUrl(imgMatch[1].replace(/^http:\/\/(mmbiz\.(?:qpic|qlogo)\.cn)/i, 'https://$1'), baseUrl);
        }
      }
      items.push({
        guid: xmlText(row, 'guid') || link || xmlText(row, 'title'),
        title: cleanText(xmlText(row, 'title') || '无标题', 240),
        url: link,
        summaryRaw: desc || encoded,
        contentHtml: encoded || desc,
        publishedRaw: xmlText(row, 'pubdate', 'dc:date', 'published', 'updated', 'date'),
        categories: xmlFindAll(row, 'category').map((c) => c.textContent.trim()).filter(Boolean),
        image: img,
      });
    }
    return {
      format: 'rss',
      title: cleanText(xmlText(channel, 'title') || '', 120),
      items,
    };
  }

  // 3. Atom
  if (top.localTag === 'feed') {
    const entries = xmlFindAll(top, 'entry');
    const items: ParsedFeedItem[] = entries.map((entry) => {
      const links = xmlFindAll(entry, 'link');
      const altLink =
        links.find((l) => !l.attrs.rel || l.attrs.rel === 'alternate') ||
        links.find((l) => Boolean(l.attrs.href)) ||
        links[0];
      const href = safeUrl(altLink?.attrs.href || altLink?.textContent || '', baseUrl);
      const content = xmlText(entry, 'content', 'summary', 'description');
      const media = xmlFind(entry, 'media:thumbnail', 'media:content');
      let img = safeUrl(media?.attrs.url || '', baseUrl);
      if (!img) {
        const imgMatch =
          content.match(/<img[^>]+data-(?:src|original|actualsrc)=["']([^"']+)["']/i) ||
          content.match(/<img[^>]+src=["'](?!data:)([^"']+)["']/i);
        if (imgMatch) {
          img = safeUrl(imgMatch[1].replace(/^http:\/\/(mmbiz\.(?:qpic|qlogo)\.cn)/i, 'https://$1'), baseUrl);
        }
      }
      return {
        guid: xmlText(entry, 'id') || href || xmlText(entry, 'title'),
        title: cleanText(xmlText(entry, 'title') || '无标题', 240),
        url: href,
        summaryRaw: xmlText(entry, 'summary', 'description') || content,
        contentHtml: content,
        publishedRaw: xmlText(entry, 'published', 'updated', 'created'),
        categories: xmlFindAll(entry, 'category')
          .map((c) => c.attrs.term || c.attrs.label || c.textContent.trim())
          .filter(Boolean),
        image: img,
      };
    });
    return {
      format: 'atom',
      title: cleanText(xmlText(top, 'title') || '', 120),
      items,
    };
  }

  return { format: 'unknown', title: '', items: [] };
}

/* ============================================================================
 * Next.js Flight Stream Extractor (self.__next_f.push)
 * ============================================================================ */

export function decodeNextFlightStream(html: string): string {
  const chunks: string[] = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1]);
      if (typeof parsed === 'string') chunks.push(parsed);
    } catch {
      // skip malformed chunk
    }
  }
  return chunks.join('');
}

export function extractJsonValueAt(source: string, startIndex: number): unknown {
  const open = source[startIndex];
  if (open !== '{' && open !== '[') return null;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === open) {
      depth++;
    } else if (ch === close) {
      depth--;
      if (depth === 0) {
        return JSON.parse(source.slice(startIndex, i + 1));
      }
    }
  }
  return null;
}

/* ============================================================================
 * Network Helpers with Safe Limits, SSRF Guard, Auto Proxy & Charset Sniffing
 * ============================================================================ */

class DeterministicFetchError extends Error {}

function normalizeCharsetLabel(raw: string): string {
  const cleaned = raw.trim().replace(/^['"]+|['"]+$/g, '').toLowerCase();
  if (!cleaned) return 'utf-8';
  if (
    cleaned === 'gb2312' ||
    cleaned === 'gbk' ||
    cleaned === 'x-gbk' ||
    cleaned === 'gb_2312' ||
    cleaned === 'gb_2312-80'
  ) {
    return 'gb18030';
  }
  return cleaned;
}

export function detectResponseCharset(contentType: string, body: Buffer): string {
  const headerMatch = (contentType || '').match(/charset\s*=\s*['"]?([^\s;'"]+)/i);
  if (headerMatch?.[1]) {
    return normalizeCharsetLabel(headerMatch[1]);
  }

  // Check BOM
  if (body.length >= 3 && body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) {
    return 'utf-8';
  }
  if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) {
    return 'utf-16le';
  }
  if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) {
    return 'utf-16be';
  }

  // Sniff first 2KB for XML declaration encoding or HTML <meta charset="...">
  const head = body.subarray(0, 2048).toString('latin1');
  const xmlEncMatch = head.match(/<\?xml\b[^>]*?\bencoding\s*=\s*['"]([^'"]+)['"]/i);
  if (xmlEncMatch?.[1]) {
    return normalizeCharsetLabel(xmlEncMatch[1]);
  }

  const metaCharsetMatch =
    head.match(/<meta\b[^>]*?\bcharset\s*=\s*['"]?([^\s'"/;>]+)/i) ||
    head.match(/<meta\b[^>]*?content\s*=\s*['"][^'"]*?\bcharset\s*=\s*([^\s'";>]+)/i);
  if (metaCharsetMatch?.[1]) {
    return normalizeCharsetLabel(metaCharsetMatch[1]);
  }

  return 'utf-8';
}

interface AcademicApiPolicy {
  intervalMs: number;
  backoffMs: number;
}

const ACADEMIC_API_POLICIES = new Map<string, AcademicApiPolicy>([
  ['export.arxiv.org', { intervalMs: 3100, backoffMs: 60_000 }],
  ['oaipmh.arxiv.org', { intervalMs: 3100, backoffMs: 60_000 }],
  ['api.openalex.org', { intervalMs: 0, backoffMs: 15 * 60_000 }],
  ['api.crossref.org', { intervalMs: 1100, backoffMs: 60_000 }],
]);

interface AcademicApiGate {
  tail: Promise<void>;
  nextRequestAt: number;
  blockedUntil: number;
}

const academicApiGlobal = globalThis as typeof globalThis & {
  __digestAcademicApiGates?: Map<string, AcademicApiGate>;
};

class RateLimitedFetchError extends Error {
  constructor(readonly retryAt?: number, deferred = false) {
    super(deferred ? '来源仍在限流（HTTP 429），本轮暂缓检查' : '来源限制自动访问（HTTP 429）');
    this.name = 'RateLimitedFetchError';
  }
}

function retryDeadline(retryAfter: string | undefined): number | undefined {
  const value = retryAfter?.trim();
  if (!value) return undefined;
  const now = Date.now();
  const deadline = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  return Number.isFinite(deadline) && deadline > now ? deadline : undefined;
}

async function runWithAcademicApiGate<T>(
  host: string,
  policy: AcademicApiPolicy,
  request: () => Promise<T>
): Promise<T> {
  const gates = academicApiGlobal.__digestAcademicApiGates ??= new Map();
  let gate = gates.get(host);
  if (!gate) {
    gate = { tail: Promise.resolve(), nextRequestAt: 0, blockedUntil: 0 };
    gates.set(host, gate);
  }

  const prev = gate.tail;
  let release!: () => void;
  gate.tail = new Promise<void>((resolve) => { release = resolve; });
  await prev;
  try {
    if (gate.blockedUntil > Date.now()) throw new RateLimitedFetchError(gate.blockedUntil, true);
    const waitMs = gate.nextRequestAt - Date.now();
    if (!isMockedGlobalFetch() && waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    try {
      return await request();
    } catch (err) {
      if (err instanceof RateLimitedFetchError) {
        gate.blockedUntil = err.retryAt ?? Date.now() + policy.backoffMs;
      }
      throw err;
    } finally {
      gate.nextRequestAt = Date.now() + policy.intervalMs;
    }
  } finally {
    release();
  }
}

export async function safeFetchText(
  url: string,
  options: {
    userAgent?: string;
    accept?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    retries?: number;
    trustProxyDns?: boolean;
  } = {}
): Promise<string> {
  const safe = safeUrl(url);
  if (!safe) throw new Error('无效的目标 URL');
  if (!isSafeExternalUrlSync(safe)) {
    throw new Error('安全策略拦截：禁止访问内网、回环或保留地址');
  }

  const {
    userAgent = 'EmbodiedFree-DigestHub/0.3 (personal daily public-source reader)',
    accept = 'application/json, application/xml, text/html;q=0.9, */*;q=0.7',
    headers = {},
    timeoutMs = 16000,
    maxBytes = 6 * 1024 * 1024,
    retries = 1,
    trustProxyDns = false,
  } = options;

  const host = new URL(safe).hostname;
  const apiPolicy = ACADEMIC_API_POLICIES.get(host);

  const performAttempt = async (): Promise<string> => {
    const res = await fetchUrlBuffer(safe, {
      headers: {
        'User-Agent': userAgent,
        Accept: accept,
        ...headers,
      },
      timeoutMs,
      maxBytes,
      trustProxyDns,
    });

    if (res.finalUrl && /\/verification\b/i.test(res.finalUrl)) {
      throw new DeterministicFetchError('来源要求浏览器验证');
    }
    if (!res.ok) {
      if ([401, 403, 404, 410, 412, 451].includes(res.status)) {
        const msg = [401, 403, 412].includes(res.status)
          ? `来源限制自动访问（HTTP ${res.status}）`
          : `来源返回 HTTP ${res.status}`;
        throw new DeterministicFetchError(msg);
      }
      if (res.status === 429) {
        throw new RateLimitedFetchError(retryDeadline(res.retryAfter));
      }
      throw new Error(`来源返回 HTTP ${res.status}`);
    }

    const charset = detectResponseCharset(res.contentType || '', res.body);
    try {
      return new TextDecoder(charset).decode(res.body);
    } catch {
      return new TextDecoder('utf-8').decode(res.body);
    }
  };

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return apiPolicy
        ? await runWithAcademicApiGate(host, apiPolicy, performAttempt)
        : await performAttempt();
    } catch (err) {
      lastError = err;
      if (err instanceof RateLimitedFetchError) throw err;
      if (err instanceof DeterministicFetchError) {
        throw new Error(err.message, { cause: err });
      }
      if (err instanceof Error && err.message.startsWith('安全策略拦截')) {
        throw err;
      }
      if (attempt < retries && !isMockedGlobalFetch()) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
  }
  throw new Error(describeNetworkError(lastError, timeoutMs), { cause: lastError });
}

export async function safeFetchJson<T = unknown>(
  url: string,
  options: Parameters<typeof safeFetchText>[1] = {}
): Promise<T> {
  const raw = await safeFetchText(url, options);
  return JSON.parse(raw) as T;
}
