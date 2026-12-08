import followingSeedJson from './data/following-seed.json';
import type { TwitterAccountConfig } from './types';

export interface DefaultTwitterSeedAccount {
  handle: string;
  displayName: string;
  note?: string;
  category: string;
}

export const TWITTER_CATEGORIES = [
  '具身与机器人',
  '前沿AI实验室',
  '学术与开源',
  '自定义关注',
] as const;

export const DEFAULT_TWITTER_ACCOUNTS: DefaultTwitterSeedAccount[] =
  followingSeedJson as DefaultTwitterSeedAccount[];

export const TWITTER_HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

export function normalizeTwitterKey(raw: string): string {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase();
}

export function isValidTwitterHandle(raw: string): boolean {
  const clean = String(raw || '').trim().replace(/^@+/, '');
  return TWITTER_HANDLE_RE.test(clean);
}

export interface ParsedAccountInput {
  handle: string;
  key: string;
  displayName?: string;
}

const RESERVED_X_PATHS = new Set([
  'home',
  'explore',
  'notifications',
  'messages',
  'search',
  'settings',
  'i',
  'intent',
  'compose',
  'login',
  'signup',
  'tos',
  'privacy',
  'hashtag',
  'lists',
]);

/**
 * Parses single or batch Twitter/X account input.
 * Supports:
 * - `@DrJimFan` or `DrJimFan`
 * - `https://x.com/DrJimFan` or `https://twitter.com/DrJimFan/status/123`
 * - Markdown tables such as `| Jim Fan | [@DrJimFan](https://x.com/DrJimFan) |`
 * - Numbered / formatted lines such as `1. Jim Fan — @DrJimFan`
 * - Comma / newline / semicolon separated lists
 */
export function parseTwitterAccountsInput(rawInput: string): ParsedAccountInput[] {
  const text = String(rawInput || '').trim();
  if (!text) return [];

  const results: ParsedAccountInput[] = [];
  const seen = new Set<string>();

  const pushCandidate = (handle: string, displayName?: string) => {
    const clean = handle.trim().replace(/^@+/, '');
    const key = clean.toLowerCase();
    if (!TWITTER_HANDLE_RE.test(clean) || RESERVED_X_PATHS.has(key) || seen.has(key)) {
      return;
    }
    seen.add(key);
    const trimmedName = displayName
      ?.replace(/^\|+/, '')
      .replace(/\|+$/, '')
      .replace(/^\d+[\.\)、\s]+/, '')
      .replace(/[-—–|:：\[\s]+$/, '')
      .trim();
    results.push({
      handle: clean,
      key,
      displayName: trimmedName && trimmedName.length <= 60 ? trimmedName : undefined,
    });
  };

  // Line-by-line pass first so Markdown tables and "Name — @handle" preserve display names cleanly
  const lines = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  for (const rawLine of lines) {
    // Markdown table row: | Name | [@handle](https://x.com/handle) |
    const mdTableMatch = rawLine.match(
      /^\|\s*([^|]+?)\s*\|\s*\[?@?([A-Za-z0-9_]{1,15})\]?(?:\(https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/[A-Za-z0-9_]{1,15}[^)]*\))?\s*\|?$/i
    );
    if (mdTableMatch) {
      const colName = mdTableMatch[1].trim();
      const colHandle = mdTableMatch[2].trim();
      if (!/^[-:\s]+$/.test(colName) && colName !== '名称') {
        pushCandidate(colHandle, colName);
      }
      continue;
    }

    const parts = rawLine.split(/[,;，；]+/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      const urlMatch = part.match(
        /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})(?:\/|\?|#|\)|$)/i
      );
      if (urlMatch) {
        const before = part
          .slice(0, urlMatch.index)
          .replace(/\[@?[A-Za-z0-9_]{1,15}\]\($/, '')
          .trim();
        pushCandidate(urlMatch[1], before || undefined);
        continue;
      }

      const lineAtMatches = [...part.matchAll(/@([A-Za-z0-9_]{1,15})\b/g)];
      if (lineAtMatches.length === 1) {
        const m = lineAtMatches[0];
        const before = part.slice(0, m.index).trim();
        pushCandidate(m[1], before || undefined);
        continue;
      }

      if (lineAtMatches.length > 1) {
        for (const m of lineAtMatches) {
          pushCandidate(m[1]);
        }
        continue;
      }

      const bare = part.replace(/^@+/, '').trim();
      if (TWITTER_HANDLE_RE.test(bare)) {
        pushCandidate(bare);
      }
    }
  }

  // Fallback sweep if user pasted a single paragraph containing multiple @handles or URLs
  const explicitUrlMatches = [
    ...text.matchAll(/https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})(?:\/|\?|#|\)|$)/gi),
  ];
  const explicitAtMatches = [...text.matchAll(/(?:^|[\s,，;；|(\[（【—–-])@([A-Za-z0-9_]{1,15})\b/g)];
  for (const m of explicitUrlMatches) {
    pushCandidate(m[1]);
  }
  for (const m of explicitAtMatches) {
    pushCandidate(m[1]);
  }

  return results;
}

export function buildDefaultTwitterAccountConfigs(nowIso = new Date().toISOString()): TwitterAccountConfig[] {
  return DEFAULT_TWITTER_ACCOUNTS.map((seed) => ({
    key: normalizeTwitterKey(seed.handle),
    handle: seed.handle,
    displayName: seed.displayName,
    note: seed.note,
    category: seed.category,
    enabled: true,
    addedAt: nowIso,
    lastSyncStatus: 'idle',
  }));
}
