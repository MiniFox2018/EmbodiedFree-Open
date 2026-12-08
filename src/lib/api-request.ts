import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isActiveAdminSession } from './admin-session';
import {
  READER_SESSION_COOKIE,
  deriveReaderGateKeyMaterial,
} from './reader-session';

/** Reject malformed JSON, oversized payloads, and non-object request bodies without buffering unbounded streams. */
export async function readJsonObject(
  request: Request,
  maxBytes = 1024 * 1024
): Promise<Record<string, unknown> | null> {
  try {
    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader !== null) {
      const contentLength = Number(contentLengthHeader);
      if (!Number.isFinite(contentLength) || contentLength < 0 || contentLength > maxBytes) {
        await request.body?.cancel().catch(() => {});
        return null;
      }
    }

    let raw: string;
    if (request.body && typeof request.body.getReader === 'function') {
      const reader = request.body.getReader();
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            return null;
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
        }
      }
      raw = Buffer.concat(chunks, totalBytes).toString('utf8');
    } else {
      raw = await request.text();
      if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
        return null;
      }
    }

    const body: unknown = JSON.parse(raw);
    return body !== null && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export const ADMIN_SESSION_COOKIE = 'embodiedfree_admin_session';

function timingSafeTokenMatch(expected: string, candidate: string): boolean {
  if (!expected || !candidate) return false;
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const digestEqual = crypto.timingSafeEqual(expectedDigest, candidateDigest);
  return digestEqual && Buffer.byteLength(expected, 'utf8') === Buffer.byteLength(candidate, 'utf8');
}

export function verifyAdminTokenValue(configuredToken: string, candidate: string): boolean {
  return timingSafeTokenMatch(configuredToken.trim(), candidate.trim());
}

export function extractCookieValue(req: NextRequest | Request, cookieName: string): string {
  const rawCookie = req.headers.get('cookie');
  if (!rawCookie) return '';
  for (const part of rawCookie.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key !== cookieName) continue;
    const val = part.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(val);
    } catch {
      return val;
    }
  }
  return '';
}

export function isHttpsRequest(req: NextRequest | Request): boolean {
  return extractRequestProtocol(req) === 'https:';
}

export function extractRequestHost(req: NextRequest | Request): string {
  if (process.env.TRUST_PROXY === '1') {
    const forwarded = req.headers.get('x-forwarded-host');
    if (forwarded) {
      return forwarded.split(',')[0].trim().toLowerCase();
    }
  }
  const hostHeader = req.headers.get('host');
  if (hostHeader) {
    return hostHeader.trim().toLowerCase();
  }
  try {
    return new URL(req.url).host.toLowerCase();
  } catch {
    return '';
  }
}

export function extractClientIp(req: NextRequest | Request): string {
  if (process.env.TRUST_PROXY === '1') {
    const cfIp = req.headers.get('cf-connecting-ip')?.trim();
    if (cfIp && cfIp.length <= 64) return cfIp;
    const forwarded = req.headers.get('x-forwarded-for');
    if (forwarded) {
      const parts = forwarded
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const trusted = parts[parts.length - 1];
      if (trusted && trusted.length <= 64) return trusted;
    }
    const realIp = req.headers.get('x-real-ip')?.trim();
    if (realIp && realIp.length <= 64) return realIp;
  }
  const directIp = (req as { ip?: unknown }).ip;
  if (typeof directIp === 'string' && directIp.trim() && directIp.trim().length <= 64) {
    return directIp.trim();
  }
  return 'local';
}

function isApplicationJsonContentType(req: NextRequest | Request): boolean {
  const raw = (req.headers.get('content-type') || '').toLowerCase();
  const essence = raw.split(';')[0]?.trim() || '';
  return essence === 'application/json';
}

const LOOPBACK_BIND_ADDRESSES = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);
const NETWORK_AUTH_ERROR = '开放网络访问前必须设置 EMBODIED_ADMIN_TOKEN';

function extractHostOnly(hostWithOptionalPort: string): string {
  const trimmed = hostWithOptionalPort.trim().toLowerCase();
  if (!trimmed || /[@/\s]/.test(trimmed)) return '';
  if (trimmed.startsWith('[')) {
    const endIdx = trimmed.indexOf(']');
    if (endIdx <= 1) return '';
    const rest = trimmed.slice(endIdx + 1);
    if (rest && !/^:\d{1,5}$/.test(rest)) return '';
    return trimmed.slice(0, endIdx + 1);
  }
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx === -1) return trimmed;
  const port = trimmed.slice(colonIdx + 1);
  if (!/^\d{1,5}$/.test(port)) return '';
  return trimmed.slice(0, colonIdx);
}

/**
 * Verifies that a request came directly from a loopback local-console client
 * (no external proxy forwarding headers, loopback Host, and no network bind / proxy trust).
 */
export function isLoopbackConsoleRequest(
  req: NextRequest | Request,
  options?: { allowSingleLoopbackForward?: boolean; requireNoAdminToken?: boolean }
): boolean {
  if (options?.requireNoAdminToken && (process.env.EMBODIED_ADMIN_TOKEN || '').trim()) {
    return false;
  }
  if (isNetworkBinding()) return false;
  if (req.headers.get('forwarded')) return false;

  const allowSingleLoopbackForward = options?.allowSingleLoopbackForward ?? true;
  const allowZeroHost = (h: string) =>
    LOOPBACK_BIND_ADDRESSES.has(h) || h === '0.0.0.0';

  let urlHostname = '';
  try {
    urlHostname = new URL(req.url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!allowZeroHost(urlHostname)) return false;

  const rawHost = (req.headers.get('host') || '').trim().toLowerCase();
  if (rawHost) {
    const hostOnly = extractHostOnly(rawHost);
    if (!hostOnly || !allowZeroHost(hostOnly)) return false;
  }

  const xff = (req.headers.get('x-forwarded-for') || '').trim();
  if (xff) {
    if (!allowSingleLoopbackForward) return false;
    const hops = xff.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (
      hops.length !== 1 ||
      (!LOOPBACK_BIND_ADDRESSES.has(hops[0]) && hops[0] !== '::ffff:127.0.0.1')
    ) {
      return false;
    }
  }

  const xRealIp = (req.headers.get('x-real-ip') || '').trim().toLowerCase();
  if (xRealIp) {
    if (!allowSingleLoopbackForward) return false;
    if (!LOOPBACK_BIND_ADDRESSES.has(xRealIp) && xRealIp !== '::ffff:127.0.0.1') {
      return false;
    }
  }

  const xfh = (req.headers.get('x-forwarded-host') || '').trim().toLowerCase();
  if (xfh) {
    if (!allowSingleLoopbackForward) return false;
    const xfhHost = extractHostOnly(xfh.split(',')[0] || '');
    if (!xfhHost || !allowZeroHost(xfhHost)) return false;
    if (rawHost && xfh !== rawHost) return false;
  }

  return true;
}

/**
 * Authorizes sensitive read-only admin endpoints (e.g. local Git history):
 * requires valid admin token / session cookie when `EMBODIED_ADMIN_TOKEN` is set,
 * or a clean loopback request in local-console mode.
 */
export function isAuthorizedAdminRead(req: NextRequest | Request): boolean {
  const configuredToken = (process.env.EMBODIED_ADMIN_TOKEN || '').trim();
  if (configuredToken) {
    const authHeader = (req.headers.get('authorization') || '').trim();
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const provided = (bearerMatch?.[1] || req.headers.get('x-admin-token') || '').trim();
    if (provided && verifyAdminTokenValue(configuredToken, provided)) {
      return true;
    }
    const cookie = extractCookieValue(req, ADMIN_SESSION_COOKIE);
    if (cookie && isActiveAdminSession(configuredToken, cookie)) {
      return true;
    }
    return false;
  }
  // Fail closed when EMBODIED_READER_TOKEN is configured without EMBODIED_ADMIN_TOKEN:
  // a reader-only deployment must never escalate read-only visitors into admin privileges.
  if ((process.env.EMBODIED_READER_TOKEN || '').trim()) {
    return false;
  }
  return isLoopbackConsoleRequest(req, { allowSingleLoopbackForward: true });
}

const READER_COOKIE_SYNC_RE = /^v1\.(reader|admin)\.(\d{13})\.([a-f0-9]{64})$/;

function verifyReaderCookieSync(
  cookieValue: string,
  readerToken: string,
  adminToken: string
): boolean {
  const match = READER_COOKIE_SYNC_RE.exec((cookieValue || '').trim());
  if (!match) return false;
  const expMs = Number(match[2]);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) return false;
  const payload = `v1.${match[1]}.${match[2]}`;
  const expectedHex = crypto
    .createHmac('sha256', deriveReaderGateKeyMaterial(readerToken, adminToken))
    .update(payload, 'utf8')
    .digest('hex');
  return timingSafeTokenMatch(expectedHex, match[3]);
}

/**
 * Verifies a read-only visitor session (via signed `embodiedfree_reader_session` cookie
 * or `Authorization: Bearer` / `x-reader-token` header matching `EMBODIED_READER_TOKEN`).
 */
export function isAuthorizedReaderRead(req: NextRequest | Request): boolean {
  const readerToken = (process.env.EMBODIED_READER_TOKEN || '').trim();
  if (!readerToken) return false;
  const adminToken = (process.env.EMBODIED_ADMIN_TOKEN || '').trim();

  const authHeader = (req.headers.get('authorization') || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = (bearerMatch?.[1] || req.headers.get('x-reader-token') || '').trim();
  if (provided && verifyAdminTokenValue(readerToken, provided)) {
    return true;
  }

  const cookie = extractCookieValue(req, READER_SESSION_COOKIE);
  if (cookie && verifyReaderCookieSync(cookie, readerToken, adminToken)) {
    return true;
  }
  return false;
}

/**
 * Personal notes (04) and studio drafts (05) are private by default whenever the instance
 * uses an admin token or network binding.
 * - Authenticated admin sessions always pass.
 * - When `EMBODIED_READER_TOKEN` is configured alongside `EMBODIED_ADMIN_TOKEN`, authenticated
 *   read-only visitor sessions (`embodiedfree_reader_session` / `x-reader-token`) can read 04/05
 *   while all POST mutations remain 401-locked.
 * - When no reader password is set, `EMBODIED_PUBLIC_READONLY_WORKSPACES=1` (with admin token)
 *   explicitly opts into unauthenticated read-only 04/05 browsing.
 */
export type PrivateWorkspaceAudience = 'admin_only' | 'readers_with_token' | 'public_readonly';

/**
 * Reports who can currently read the 04 Personal Knowledge / 05 Studio workspaces
 * under the active runtime configuration, so admin UIs can warn before copying
 * admin-only material (e.g. Module 06 apply kits or personal fit summaries) there.
 */
export function getPrivateWorkspaceAudience(): PrivateWorkspaceAudience {
  const configuredAdmin = Boolean(process.env.EMBODIED_ADMIN_TOKEN?.trim());
  const configuredReader = Boolean(process.env.EMBODIED_READER_TOKEN?.trim());
  if (configuredAdmin && configuredReader) {
    return 'readers_with_token';
  }
  if (
    configuredAdmin &&
    !configuredReader &&
    process.env.EMBODIED_PUBLIC_READONLY_WORKSPACES === '1'
  ) {
    return 'public_readonly';
  }
  return 'admin_only';
}

export function verifyPrivateReadRequest(req: NextRequest | Request): NextResponse | null {
  const configuredAdmin = Boolean(process.env.EMBODIED_ADMIN_TOKEN?.trim());
  const configuredReader = Boolean(process.env.EMBODIED_READER_TOKEN?.trim());

  if (configuredAdmin && isAuthorizedAdminRead(req)) {
    return null;
  }
  if (configuredAdmin && configuredReader && isAuthorizedReaderRead(req)) {
    return null;
  }
  if (
    configuredAdmin &&
    !configuredReader &&
    process.env.EMBODIED_PUBLIC_READONLY_WORKSPACES === '1'
  ) {
    return null;
  }
  if (!configuredAdmin && !configuredReader && !isNetworkBinding() && isAllowedLocalHostHeader(req)) {
    return null;
  }
  return NextResponse.json(
    { ok: false, error: '请验证访问权限以读取个人工作区' },
    { status: configuredAdmin || configuredReader ? 401 : 403, headers: { 'Cache-Control': 'private, no-store' } }
  );
}

function isAllowedLocalHostHeader(req: NextRequest | Request): boolean {
  const reqHost = extractRequestHost(req);
  if (!reqHost) return true;
  const hostname = extractHostOnly(reqHost);
  if (!hostname) return false;
  if (LOOPBACK_BIND_ADDRESSES.has(hostname)) return true;
  if (
    hostname === '0.0.0.0' &&
    (process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT))
  ) {
    return true;
  }
  return false;
}

function extractRequestProtocol(req: NextRequest | Request): string {
  if (process.env.TRUST_PROXY === '1') {
    const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    if (proto === 'https' || proto === 'http') return `${proto}:`;
  }
  try {
    const parsed = new URL(req.url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.protocol;
    }
  } catch {
    // ignore
  }
  return '';
}

function isNetworkBinding(): boolean {
  if (process.env.TRUST_PROXY === '1') return true;
  const address = (process.env.EMBODIED_BIND_ADDRESS || '').trim().toLowerCase();
  return Boolean(address) && !LOOPBACK_BIND_ADDRESSES.has(address);
}

/**
 * Bounded O(1)-amortized sliding-window rate limiter shared across public/semi-public endpoints.
 * Guarantees `buckets.size <= max(1, maxBuckets)` after every call.
 * Returns `0` when allowed, or positive `retryAfterSeconds` when rate-limited.
 */
export function consumeSlidingWindowRateLimit(
  buckets: Map<string, number[]>,
  key: string,
  maxHits: number,
  windowMs = 60_000,
  maxBuckets = 2000
): number {
  const now = Date.now();
  const cutoff = now - windowMs;
  const cap = Number.isFinite(maxBuckets) && maxBuckets >= 1 ? Math.floor(maxBuckets) : 1;

  const existing = buckets.get(key);
  let recent: number[];
  if (existing && existing.length > 0) {
    if (existing[0] > cutoff) {
      // Fast path: all entries are fresh (zero scans/allocations)
      recent = existing;
    } else {
      // Drop expired prefix in O(k_expired); fall back to full filter only if out-of-order
      let start = 0;
      const len = existing.length;
      while (start < len && existing[start] <= cutoff) start += 1;
      recent = start === len ? [] : existing.slice(start);
      // Defensive check if caller injected unsorted timestamps
      for (let i = 0; i < recent.length; i++) {
        if (recent[i] <= cutoff) {
          recent = recent.filter((t) => t > cutoff);
          break;
        }
      }
    }
  } else {
    recent = [];
  }

  // Enforce strict LRU memory bound in O(1) amortized (evict oldest entries first)
  if (!existing) {
    while (buckets.size >= cap) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  } else {
    while (buckets.size > cap) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined || oldestKey === key) break;
      buckets.delete(oldestKey);
    }
  }

  if (recent.length >= maxHits) {
    buckets.delete(key);
    buckets.set(key, recent);
    const oldestHit = recent.length > 0 ? recent[0] : now;
    return Math.max(1, Math.ceil((oldestHit + windowMs - now) / 1000));
  }

  recent.push(now);
  buckets.delete(key);
  buckets.set(key, recent);
  return 0;
}

/**
 * Reader-safe JSON & same-origin CSRF guard (used by non-admin POST endpoints
 * such as `/api/digest/translate` and `/api/digest/export/[channel]` so they remain
 * usable by all same-origin readers even when `EMBODIED_ADMIN_TOKEN` is configured).
 */
export function verifySameOriginJsonRequest(
  req: NextRequest | Request,
  options?: { allowedOrigins?: Iterable<string> }
): NextResponse | null {
  if (!isApplicationJsonContentType(req)) {
    return NextResponse.json(
      { error: '接口仅接受 Content-Type: application/json 请求' },
      { status: 415 }
    );
  }

  const allowedSet = new Set<string>();
  if (options?.allowedOrigins) {
    for (const item of options.allowedOrigins) {
      if (item) allowedSet.add(item.trim().toLowerCase());
    }
  }

  const configuredToken = (process.env.EMBODIED_ADMIN_TOKEN || '').trim();
  if (!configuredToken && !isNetworkBinding() && !isAllowedLocalHostHeader(req)) {
    return NextResponse.json(
      { error: '安全策略拦截：本地免令牌模式仅允许回环 Host 访问（防止 DNS Rebinding）' },
      { status: 403 }
    );
  }

  const rawOrigin = (req.headers.get('origin') || '').trim();
  if (rawOrigin) {
    let originUrl: URL;
    try {
      originUrl = new URL(rawOrigin);
    } catch {
      return NextResponse.json(
        { error: '拒绝非法 Origin 来源的跨站请求' },
        { status: 403 }
      );
    }
    if (allowedSet.has(originUrl.origin.toLowerCase())) {
      return null;
    }
    const reqHost = extractRequestHost(req);
    const reqProto = extractRequestProtocol(req);
    if (
      !reqHost ||
      originUrl.host.toLowerCase() !== reqHost ||
      (reqProto === 'https:' && originUrl.protocol !== 'https:')
    ) {
      return NextResponse.json(
        { error: '安全策略拦截：拒绝跨站请求 (Origin 与 Host/协议 不一致)' },
        { status: 403 }
      );
    }
  }

  const secFetchSite = (req.headers.get('sec-fetch-site') || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return NextResponse.json(
      { error: '安全策略拦截：拒绝跨站请求 (Sec-Fetch-Site: cross-site)' },
      { status: 403 }
    );
  }

  return null;
}

export function assertNetworkWriteAuthConfigured(): void {
  const hasAdmin = Boolean((process.env.EMBODIED_ADMIN_TOKEN || '').trim());
  if (isNetworkBinding() && !hasAdmin) {
    throw new Error(NETWORK_AUTH_ERROR);
  }
  if ((process.env.EMBODIED_READER_TOKEN || '').trim() && !hasAdmin) {
    throw new Error('启用 EMBODIED_READER_TOKEN 时必须同时设置 EMBODIED_ADMIN_TOKEN');
  }
}

/**
 * Dual-mode smooth write-endpoint protection:
 * 1. Enforces `Content-Type: application/json` (blocks HTML `<form>` & `no-cors` simple requests).
 * 2. When `EMBODIED_ADMIN_TOKEN` is configured, verifies `Authorization: Bearer <token>` or `x-admin-token` via `crypto.timingSafeEqual`.
 * 3. When unconfigured (local console mode), enforces same-origin (`Sec-Fetch-Site` & `Origin` vs `Host`) unless explicitly allowlisted.
 */
export function verifyWriteRequest(
  req: NextRequest | Request,
  options?: { allowedOrigins?: Iterable<string> }
): NextResponse | null {
  if (!isApplicationJsonContentType(req)) {
    return NextResponse.json(
      { error: '写接口仅接受 Content-Type: application/json 请求' },
      { status: 415 }
    );
  }

  const configuredToken = (process.env.EMBODIED_ADMIN_TOKEN || '').trim();
  if (configuredToken) {
    const authHeader = (req.headers.get('authorization') || '').trim();
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const provided = (
      bearerMatch?.[1] ||
      req.headers.get('x-admin-token') ||
      ''
    ).trim();

    if (provided) {
      if (!timingSafeTokenMatch(configuredToken, provided)) {
        return NextResponse.json(
          { error: '未授权操作：请提供有效的管理员令牌' },
          { status: 401 }
        );
      }
      return null;
    }

    const sessionCookie = extractCookieValue(req, ADMIN_SESSION_COOKIE);
    if (sessionCookie && isActiveAdminSession(configuredToken, sessionCookie)) {
      const csrfDenied = verifySameOriginJsonRequest(req, options);
      if (csrfDenied) return csrfDenied;
      return null;
    }

    return NextResponse.json(
      { error: '未授权操作：请提供有效的管理员令牌' },
      { status: 401 }
    );
  }

  if ((process.env.EMBODIED_READER_TOKEN || '').trim()) {
    return NextResponse.json(
      { error: '启用 EMBODIED_READER_TOKEN 时必须同时设置 EMBODIED_ADMIN_TOKEN 才能执行写操作' },
      { status: 503 }
    );
  }

  if (isNetworkBinding()) {
    return NextResponse.json({ error: NETWORK_AUTH_ERROR }, { status: 503 });
  }

  return verifySameOriginJsonRequest(req, options);
}
