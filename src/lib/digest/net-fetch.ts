import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { getFrontierDataDir } from '@/lib/data-paths';

const execFileAsync = promisify(execFile);
const gunzipAsync = promisify(zlib.gunzip);
const brotliDecompressAsync = promisify(zlib.brotliDecompress);
const inflateAsync = promisify(zlib.inflate);
const inflateRawAsync = promisify(zlib.inflateRaw);
const zstdDecompressFn = (
  zlib as unknown as {
    zstdDecompress?: (
      buf: zlib.InputType,
      opts: zlib.ZlibOptions,
      cb: (err: Error | null, res: Buffer) => void
    ) => void;
  }
).zstdDecompress;
const zstdDecompressAsync =
  typeof zstdDecompressFn === 'function' ? promisify(zstdDecompressFn) : null;

const DEFAULT_TIMEOUT_MS = 16000;
const DEFAULT_MAX_BYTES = 6 * 1024 * 1024;
const MAX_REDIRECTS = 6;
const MAC_PROXY_CACHE_TTL_MS = 60_000;

export interface FetchBufferOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  bypassMockCheck?: boolean;
  /**
   * Built-in hardcoded catalog URLs routed via an HTTP proxy can opt in so the
   * proxy resolves the initial host remotely (avoiding local ISP DNS poisoning
   * like `2001::1` or proxy Fake-IP `198.18.0.0/15`). Synchronous hostname/IP
   * SSRF checks still apply; cross-host redirects and direct (non-proxy)
   * requests always enforce full local DNS resolution.
   */
  trustProxyDns?: boolean;
}

export interface FetchBufferResult {
  status: number;
  ok: boolean;
  finalUrl: string;
  contentType: string;
  retryAfter?: string;
  body: Buffer;
}

interface ProxyResolution {
  url: string;
  source: 'env' | 'macos';
}

interface MacProxyInfo {
  checkedAt: number;
  httpProxy: string;
  httpsProxy: string;
  exceptions: string[];
}

class ProxyConnectError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'ProxyConnectError';
  }
}

class ProxyHandshakeDisconnectError extends Error {
  constructor(cause: Error) {
    super(cause.message, { cause });
    this.name = 'ProxyHandshakeDisconnectError';
  }
}

export class ResponseTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`来源响应超过读取上限 (${Math.max(1, Math.round(maxBytes / 1024 / 1024))} MiB)`);
    this.name = 'ResponseTooLargeError';
  }
}

let cachedMacProxy: MacProxyInfo | null = null;
let macProxyPromise: Promise<MacProxyInfo> | null = null;

/* ============================================================================
 * SSRF & Private / Loopback / Cloud-Metadata Address Guard
 * ============================================================================ */

function isBlockedIpv4Octets(a: number, b: number, c: number, _d: number): boolean {
  // 0.0.0.0/8 ("this" network)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 100.64.0.0/10 (Carrier-grade NAT / Tailscale / Alibaba Cloud metadata 100.100.100.200)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (Link-local & AWS/GCP/Azure metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments), 192.0.2.0/24 (TEST-NET-1), 192.88.99.0/24 (6to4 Relay Anycast)
  if (a === 192 && ((b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (Benchmarking) & 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 0 && c === 113) return true;
  // 224.0.0.0/4 (Multicast) & 240.0.0.0/4 (Reserved / Broadcast 255.255.255.255)
  if (a >= 224) return true;
  return false;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => Number.parseInt(p, 10));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [nums[0], nums[1], nums[2], nums[3]];
}

function expandIpv6Hextets(rawIpv6: string): number[] | null {
  let addr = rawIpv6.toLowerCase();
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);
  if (!net.isIPv6(addr)) return null;

  // Convert trailing dotted IPv4 (e.g. ::ffff:127.0.0.1) into two 16-bit hex groups
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4Octets(addr.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const parseSide = (s: string) =>
    s
      ? s.split(':').map((g) => Number.parseInt(g, 16))
      : [];

  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if ([...left, ...right].some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) {
    return null;
  }

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const cleaned = String(rawIp || '')
    .trim()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .trim()
    .toLowerCase();
  if (!cleaned) return true;

  const v4 = parseIpv4Octets(cleaned);
  if (v4) {
    return isBlockedIpv4Octets(v4[0], v4[1], v4[2], v4[3]);
  }

  const h = expandIpv6Hextets(cleaned);
  if (!h) return true;

  // ::/128 unspecified or ::1/128 loopback
  const firstSixZero = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  if (firstSixZero && h[6] === 0 && (h[7] === 0 || h[7] === 1)) {
    return true;
  }

  // Unconditional IPv6 reserved / private / local / multicast / doc / benchmarking / SRv6 prefixes
  // Checked BEFORE embedded-IPv4 mechanisms so crafted low-64-bit ISATAP/etc. suffixes can never mask them.
  // 2001:2::/48 Benchmarking (RFC 5180) & 5f00::/16 SRv6 SIDs
  if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0) return true;
  if (h[0] === 0x5f00) return true;
  // Discard-Only 100::/64
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
  // fc00::/7 Unique Local (fc00:: - fdff::)
  if ((h[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 Link-Local (fe80:: - febf::) & fec0::/10 Site-Local
  if ((h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 Multicast & 2001:db8::/32 Documentation
  if ((h[0] & 0xff00) === 0xff00) return true;
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true;

  // NAT64 64:ff9b::/32: block 64:ff9b:1::/48 local-use NAT64 and any non-/96 RFC 6052 prefix encoding
  const isNat64 = h[0] === 0x0064 && h[1] === 0xff9b;
  if (isNat64 && (h[2] !== 0 || h[3] !== 0 || h[4] !== 0 || h[5] !== 0)) {
    return true;
  }

  // Monotonic disjunction over all embedded-IPv4 transition encodings (never early-return false!)
  // IPv4-mapped ::ffff:0:0/96, IPv4-translated ::ffff:0:0:0/96, IPv4-compatible ::/96, NAT64 64:ff9b::/96,
  // and RFC 5214 ISATAP (any u/g bit combination in h[4]: 0000/0100/0200/0300:5efe)
  const isV4Mapped = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
  const isV4Translated = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0;
  const isIsatap = (h[4] & 0xfcff) === 0x0000 && h[5] === 0x5efe;
  if (isV4Mapped || isV4Translated || firstSixZero || isNat64 || isIsatap) {
    const a = (h[6] >> 8) & 0xff;
    const b = h[6] & 0xff;
    const c = (h[7] >> 8) & 0xff;
    const d = h[7] & 0xff;
    if (isBlockedIpv4Octets(a, b, c, d)) return true;
  }

  // 6to4 2002::/16 (embeds IPv4 in h[1..2])
  if (h[0] === 0x2002) {
    const a = (h[1] >> 8) & 0xff;
    const b = h[1] & 0xff;
    const c = (h[2] >> 8) & 0xff;
    const d = h[2] & 0xff;
    if (isBlockedIpv4Octets(a, b, c, d)) return true;
  }

  // Teredo 2001:0000::/32 (embeds XOR-obfuscated IPv4 in h[6..7])
  if (h[0] === 0x2001 && h[1] === 0x0000) {
    const a = ((~h[6]) >> 8) & 0xff;
    const b = (~h[6]) & 0xff;
    const c = ((~h[7]) >> 8) & 0xff;
    const d = (~h[7]) & 0xff;
    if (isBlockedIpv4Octets(a, b, c, d)) return true;
  }

  return false;
}

function isLocalFetchAllowed(): boolean {
  return process.env.ALLOW_LOCAL_FETCH === '1';
}

interface DiskBridgeOriginCacheEntry {
  origin: string;
  checkedAt: number;
  mtimeMs: number;
  size: number;
}

const DISK_BRIDGE_NEGATIVE_TTL_MS = 5_000;

const gNetFetch = globalThis as typeof globalThis & {
  __embodiedDynamicBridgeOrigins?: Map<string, string>;
  __embodiedDiskBridgeOriginCache?: Map<string, DiskBridgeOriginCacheEntry>;
  __embodiedScopedBridgeOrigins?: AsyncLocalStorage<Set<string>>;
};

function getScopedBridgeOriginsStore(): AsyncLocalStorage<Set<string>> {
  if (!gNetFetch.__embodiedScopedBridgeOrigins) {
    gNetFetch.__embodiedScopedBridgeOrigins = new AsyncLocalStorage<Set<string>>();
  }
  return gNetFetch.__embodiedScopedBridgeOrigins;
}

function isHardForbiddenIpv4Octets(a: number, b: number): boolean {
  // Always forbid 0.0.0.0/8, link-local / cloud metadata 169.254.0.0/16,
  // Alibaba Cloud metadata 100.100.100.200 (100.64.0.0/10), multicast/broadcast >=224
  return a === 0 || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

function isHardForbiddenBridgeHost(rawHost: string): boolean {
  const host = rawHost
    .trim()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
    .trim()
    .replace(/\.+$/, '')
    .toLowerCase();
  if (!host) return true;
  if (
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === 'instance-data'
  ) {
    return true;
  }
  const v4 = parseIpv4Octets(host);
  if (v4) {
    return isHardForbiddenIpv4Octets(v4[0], v4[1]);
  }
  if (net.isIPv6(host)) {
    const h = expandIpv6Hextets(host);
    if (!h) return true;
    // Allow ::1 loopback and fc00::/7 private LAN, forbid unspecified ::, link-local fe80::/10,
    // site-local fec0::/10, and multicast ff00::/8
    const firstSixZero =
      h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
    const isUnspecified = firstSixZero && h[6] === 0 && h[7] === 0;
    if (isUnspecified) return true;
    if ((h[0] & 0xffc0) === 0xfe80 || (h[0] & 0xffc0) === 0xfec0 || (h[0] & 0xff00) === 0xff00) {
      return true;
    }
    // NAT64 64:ff9b::/32: block non-/96 RFC 6052 prefix encoding
    const isNat64 = h[0] === 0x0064 && h[1] === 0xff9b;
    if (isNat64 && (h[2] !== 0 || h[3] !== 0 || h[4] !== 0 || h[5] !== 0)) {
      return true;
    }
    // Check embedded IPv4 across all transition encodings against hard-forbidden ranges
    const isLoopback = firstSixZero && h[6] === 0 && h[7] === 1;
    const isV4Compat = firstSixZero && !isLoopback;
    const isV4Mapped =
      h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff;
    const isV4Translated =
      h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0;
    const isIsatap = (h[4] & 0xfcff) === 0x0000 && h[5] === 0x5efe;
    if (isV4Mapped || isV4Translated || isV4Compat || isNat64 || isIsatap) {
      const a = (h[6] >> 8) & 0xff;
      const b = h[6] & 0xff;
      if (isHardForbiddenIpv4Octets(a, b)) {
        return true;
      }
    }
    // 6to4 2002::/16 (embeds IPv4 in h[1..2])
    if (h[0] === 0x2002) {
      const a = (h[1] >> 8) & 0xff;
      const b = h[1] & 0xff;
      if (isHardForbiddenIpv4Octets(a, b)) {
        return true;
      }
    }
    // Teredo 2001:0000::/32 (embeds XOR-obfuscated IPv4 in h[6..7])
    if (h[0] === 0x2001 && h[1] === 0x0000) {
      const a = ((~h[6]) >> 8) & 0xff;
      const b = (~h[6]) & 0xff;
      if (isHardForbiddenIpv4Octets(a, b)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Runs an async callback with a request-scoped temporary trusted bridge origin
 * (never mutating global process trust state for concurrent or subsequent requests).
 */
export function withScopedTrustedBridgeOrigin<T>(
  originOrUrl: string | null | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const normalized = normalizeTrustedBridgeOrigin(originOrUrl);
  if (!normalized) return fn();
  const als = getScopedBridgeOriginsStore();
  const next = new Set(als.getStore() || []);
  next.add(normalized);
  return als.run(next, fn);
}

/**
 * Normalizes a candidate trusted feed bridge origin (e.g. `http://127.0.0.1:4000`,
 * `http://wewe-rss:4000`, or `https://wewe.example.com`). Rejects credentials,
 * non-HTTP(S) schemes, and cloud metadata / link-local addresses.
 */
export function normalizeTrustedBridgeOrigin(rawUrl: string | null | undefined): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  if (parsed.username || parsed.password) return '';
  if (isHardForbiddenBridgeHost(parsed.hostname)) return '';
  return parsed.origin.toLowerCase();
}

export function setDynamicTrustedBridgeOrigin(originOrUrl: string | null | undefined): void {
  const dir = getFrontierDataDir();
  if (!gNetFetch.__embodiedDynamicBridgeOrigins) {
    gNetFetch.__embodiedDynamicBridgeOrigins = new Map();
  }
  const normalized = normalizeTrustedBridgeOrigin(originOrUrl);
  if (normalized) {
    gNetFetch.__embodiedDynamicBridgeOrigins.set(dir, normalized);
  } else {
    gNetFetch.__embodiedDynamicBridgeOrigins.delete(dir);
  }
  gNetFetch.__embodiedDiskBridgeOriginCache?.delete(dir);
}

function readDiskBridgeOriginSync(): string {
  const dir = getFrontierDataDir();
  const memOverride = gNetFetch.__embodiedDynamicBridgeOrigins;
  if (memOverride && memOverride.has(dir)) {
    return memOverride.get(dir) || '';
  }
  if (!gNetFetch.__embodiedDiskBridgeOriginCache) {
    gNetFetch.__embodiedDiskBridgeOriginCache = new Map();
  }
  const diskCache = gNetFetch.__embodiedDiskBridgeOriginCache;
  const cached = diskCache.get(dir);
  const now = Date.now();
  const filePath = path.join(dir, 'wechat-bridge.json');

  if (cached && cached.mtimeMs === -1 && now - cached.checkedAt < DISK_BRIDGE_NEGATIVE_TTL_MS) {
    return '';
  }

  try {
    const st = fs.statSync(filePath);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      cached.checkedAt = now;
      return cached.origin;
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as { baseUrl?: unknown } | null;
    const normalized = normalizeTrustedBridgeOrigin(
      typeof parsed?.baseUrl === 'string' ? parsed.baseUrl : ''
    );
    diskCache.set(dir, {
      origin: normalized,
      checkedAt: now,
      mtimeMs: st.mtimeMs,
      size: st.size,
    });
    return normalized;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      diskCache.set(dir, { origin: '', checkedAt: now, mtimeMs: -1, size: -1 });
    }
    return '';
  }
}

export function getTrustedFeedOrigins(): Set<string> {
  const origins = new Set<string>();
  const envBridge = normalizeTrustedBridgeOrigin(process.env.WECHAT_RSS_BRIDGE_URL);
  if (envBridge) origins.add(envBridge);

  const rawList = String(process.env.TRUSTED_FEED_ORIGINS || '');
  for (const part of rawList.split(',')) {
    const origin = normalizeTrustedBridgeOrigin(part);
    if (origin) origins.add(origin);
  }

  const diskOrigin = readDiskBridgeOriginSync();
  if (diskOrigin) origins.add(diskOrigin);

  const scoped = gNetFetch.__embodiedScopedBridgeOrigins?.getStore();
  if (scoped) {
    for (const origin of scoped) origins.add(origin);
  }
  return origins;
}

export function isTrustedFeedOriginUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (isHardForbiddenBridgeHost(parsed.hostname)) return false;
  return getTrustedFeedOrigins().has(parsed.origin.toLowerCase());
}

function isBlockedHostname(rawHostname: string): boolean {
  const host = rawHostname
    .trim()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .toLowerCase();
  if (!host) return true;

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion !== 0) {
    return isBlockedIpAddress(host);
  }

  // Reject single-label intranet hostnames (e.g. http://redis:6379/ or http://intranet/)
  if (!host.includes('.')) {
    return true;
  }

  return false;
}

/**
 * Synchronous protocol, credential, hostname & IP-literal SSRF check.
 * Safe to run before mocked `globalThis.fetch` without triggering network DNS.
 */
export function isSafeExternalUrlSync(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (isLocalFetchAllowed() || isTrustedFeedOriginUrl(parsed.toString())) {
    return true;
  }
  return !isBlockedHostname(parsed.hostname);
}

async function lookupWithTimeout(
  hostname: string,
  timeoutMs: number
): Promise<dns.LookupAddress[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`DNS 解析超时（${hostname}，超过 ${Math.max(1, Math.round(timeoutMs / 1000))}s）`));
    }, Math.max(500, timeoutMs));
    timer.unref?.();
  });
  try {
    return await Promise.race([
      dns.promises.lookup(hostname, { all: true, verbatim: true }),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Validate the URL and retain the resolved addresses for the connection.
 */
async function resolveExternalTarget(
  rawUrl: string,
  resolveDns: boolean,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<{ url: URL; addresses: dns.LookupAddress[] }> {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('无效的目标 URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('无效的目标 URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http 或 https 协议的目标 URL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('安全策略拦截：禁止请求包含用户名或密码凭据的 URL');
  }
  if (isLocalFetchAllowed()) {
    return { url: parsed, addresses: [] };
  }

  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  const isTrustedBridge = isTrustedFeedOriginUrl(parsed.toString());
  if (isTrustedBridge) {
    if (isHardForbiddenBridgeHost(cleanHost)) {
      throw new Error('安全策略拦截：禁止访问元数据或保留地址');
    }
    if (!resolveDns || net.isIP(cleanHost)) {
      return { url: parsed, addresses: [] };
    }
    const addresses = await lookupWithTimeout(cleanHost, timeoutMs);
    if (!addresses.length) {
      throw new Error(`DNS 解析失败（${cleanHost}）`);
    }
    if (addresses.some(({ address }) => isHardForbiddenBridgeHost(address))) {
      throw new Error('安全策略拦截：受信任桥接域名解析指向元数据或保留地址');
    }
    return { url: parsed, addresses };
  }

  if (isBlockedHostname(cleanHost)) {
    throw new Error('安全策略拦截：禁止访问内网、回环或保留地址');
  }

  if (!resolveDns || net.isIP(cleanHost)) {
    return { url: parsed, addresses: [] };
  }
  const addresses = await lookupWithTimeout(cleanHost, timeoutMs);
  if (!addresses.length) {
    throw new Error(`DNS 解析失败（${cleanHost}）`);
  }
  if (addresses.some(({ address }) => isBlockedIpAddress(address))) {
    throw new Error('安全策略拦截：目标域名解析指向内网、回环或保留 IP 地址');
  }
  return { url: parsed, addresses };
}

export async function assertSafeExternalUrl(
  rawUrl: string,
  options: { resolveDns?: boolean } = {}
): Promise<URL> {
  return (await resolveExternalTarget(rawUrl, options.resolveDns !== false)).url;
}

function stripCrossOriginSensitiveHeaders(
  headers: Record<string, string> | undefined,
  prevOrigin: string,
  nextOrigin: string
): Record<string, string> {
  if (!headers) return {};
  if (prevOrigin.toLowerCase() === nextOrigin.toLowerCase()) {
    return { ...headers };
  }
  const stripped: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase();
    if (lower === 'authorization' || lower === 'cookie' || lower === 'proxy-authorization') {
      continue;
    }
    stripped[k] = v;
  }
  return stripped;
}

/* ============================================================================
 * Network Error Formatting & System Proxy Discovery
 * ============================================================================ */

function collectErrorNodes(err: unknown): Array<{ name: string; code: string; message: string }> {
  const nodes: Array<{ name: string; code: string; message: string }> = [];
  const queue: unknown[] = [err];
  const visited = new Set<unknown>();

  while (queue.length > 0 && nodes.length < 10) {
    const cur = queue.shift();
    if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
    visited.add(cur);

    const rec = cur as Record<string, unknown>;
    nodes.push({
      name: typeof rec.name === 'string' ? rec.name : '',
      code: typeof rec.code === 'string' ? rec.code : '',
      message: typeof rec.message === 'string' ? rec.message : '',
    });

    if (rec.cause) queue.push(rec.cause);
    if (Array.isArray(rec.errors)) {
      for (const nested of rec.errors) queue.push(nested);
    }
  }
  return nodes;
}

/**
 * Unwrap nested undici / Node network causes into clear, actionable diagnostics
 * instead of opaque `"fetch failed"` strings.
 */
export function describeNetworkError(err: unknown, timeoutMs?: number): string {
  if (!err) return '网络请求失败';
  if (typeof err === 'string') return err;

  const nodes = collectErrorNodes(err);
  const topMsg = err instanceof Error ? err.message : String(err);
  if (nodes.length === 0) return topMsg || '网络请求失败';

  for (const n of nodes) {
    if (n.code === 'UND_ERR_CONNECT_TIMEOUT' || n.name === 'ConnectTimeoutError' || /connect timeout/i.test(n.message)) {
      const detail = n.message.replace(/^Connect Timeout Error\s*/i, '').trim();
      return detail ? `连接目标超时 ${detail}` : '连接目标超时';
    }
  }

  for (const n of nodes) {
    if (n.code === 'ETIMEDOUT' || n.code === 'UND_ERR_HEADERS_TIMEOUT' || n.code === 'UND_ERR_BODY_TIMEOUT') {
      return n.message ? `网络传输超时（${n.message}）` : '网络传输超时';
    }
  }

  for (const n of nodes) {
    if (
      n.name === 'AbortError' ||
      n.name === 'TimeoutError' ||
      /operation was aborted|请求超时/i.test(n.message)
    ) {
      if (/请求超时/.test(n.message)) return n.message;
      const secs = timeoutMs ? Math.max(1, Math.round(timeoutMs / 1000)) : 20;
      return `请求超时（超过 ${secs}s）`;
    }
  }

  for (const n of nodes) {
    if (n.code === 'ECONNREFUSED') return `连接被拒绝（${n.message || n.code}）`;
    if (n.code === 'ENOTFOUND' || n.code === 'EAI_AGAIN') return `DNS 解析失败（${n.message || n.code}）`;
    if (n.code === 'ECONNRESET' || n.code === 'UND_ERR_SOCKET' || /socket hang up/i.test(n.message)) {
      return `连接被远端中断（${n.message || n.code}）`;
    }
    if (/^CERT_|SELF_SIGNED|ERR_TLS_/i.test(n.code) || /certificate/i.test(n.message)) {
      return `TLS 证书校验失败（${n.message || n.code}）`;
    }
  }

  const deeper = nodes.slice(1).find((n) => n.message && n.message !== topMsg);
  if (topMsg === 'fetch failed' && deeper) {
    return `网络请求失败（${deeper.code ? `${deeper.code}: ` : ''}${deeper.message}）`;
  }
  return topMsg || deeper?.message || '网络请求失败';
}

function normalizeProxyString(raw: string | undefined): string {
  const val = (raw || '').trim();
  if (!val) return '';
  const withScheme = /^https?:\/\//i.test(val) ? val : /^\w+:\/\//.test(val) ? val : `http://${val}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function hostMatchesRule(hostname: string, rawRule: string): boolean {
  const cleanHost = hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  const trimmedRule = rawRule.trim().toLowerCase();
  if (!trimmedRule) return false;
  if (trimmedRule === '*') return true;
  if (trimmedRule === '<local>') return !cleanHost.includes('.');
  if (trimmedRule.includes('/')) {
    const [rawNet, rawPrefix] = trimmedRule.split('/');
    const netAddr = rawNet.replace(/^\[|\]$/g, '');
    const prefixLen = Number.parseInt(rawPrefix, 10);
    const hostFam = net.isIP(cleanHost);
    const netFam = net.isIP(netAddr);
    if (hostFam !== 0 && hostFam === netFam && Number.isInteger(prefixLen)) {
      const maxBits = netFam === 4 ? 32 : 128;
      if (prefixLen >= 0 && prefixLen <= maxBits) {
        try {
          const bl = new net.BlockList();
          bl.addSubnet(netAddr, prefixLen, netFam === 4 ? 'ipv4' : 'ipv6');
          return bl.check(cleanHost, netFam === 4 ? 'ipv4' : 'ipv6');
        } catch {
          return false;
        }
      }
    }
    return false;
  }
  const rule = trimmedRule.replace(/:\d+$/, '');
  const clean = rule.replace(/^\*\.?/, '').replace(/^\./, '').replace(/\.+$/, '');
  if (!clean) return false;
  return cleanHost === clean || cleanHost.endsWith(`.${clean}`);
}

function isBypassedHost(hostname: string, extraExceptions: string[] = []): boolean {
  const host = hostname.toLowerCase();
  if (
    isLocalFetchAllowed() &&
    (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]')
  ) {
    return true;
  }
  const envNoProxy = (process.env.NO_PROXY || process.env.no_proxy || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const rule of [...envNoProxy, ...extraExceptions]) {
    if (hostMatchesRule(host, rule)) return true;
  }
  return false;
}

async function getMacSystemProxy(): Promise<MacProxyInfo> {
  if (process.platform !== 'darwin') {
    return { checkedAt: Date.now(), httpProxy: '', httpsProxy: '', exceptions: [] };
  }
  if (cachedMacProxy && Date.now() - cachedMacProxy.checkedAt < MAC_PROXY_CACHE_TTL_MS) {
    return cachedMacProxy;
  }
  if (macProxyPromise) return macProxyPromise;

  macProxyPromise = (async () => {
    try {
      const { stdout } = await execFileAsync('scutil', ['--proxy'], { timeout: 1500 });
      const readField = (key: string) => {
        const m = stdout.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+)$`, 'm'));
        return m ? m[1].trim() : '';
      };
      const httpEnabled = readField('HTTPEnable') === '1';
      const httpsEnabled = readField('HTTPSEnable') === '1';
      const httpHost = readField('HTTPProxy');
      const httpPort = readField('HTTPPort');
      const httpsHost = readField('HTTPSProxy');
      const httpsPort = readField('HTTPSPort');

      const exceptions: string[] = [];
      const excBlock = stdout.match(/ExceptionsList\s*:\s*<array>\s*\{([\s\S]*?)\}/m);
      if (excBlock) {
        for (const line of excBlock[1].split('\n')) {
          const item = line.match(/^\s*\d+\s*:\s*(.+)$/);
          if (item) exceptions.push(item[1].trim());
        }
      }

      const info: MacProxyInfo = {
        checkedAt: Date.now(),
        httpProxy: httpEnabled && httpHost && httpPort ? normalizeProxyString(`http://${httpHost}:${httpPort}`) : '',
        httpsProxy: httpsEnabled && httpsHost && httpsPort ? normalizeProxyString(`http://${httpsHost}:${httpsPort}`) : '',
        exceptions,
      };
      cachedMacProxy = info;
      return info;
    } catch {
      const empty: MacProxyInfo = { checkedAt: Date.now(), httpProxy: '', httpsProxy: '', exceptions: [] };
      cachedMacProxy = empty;
      return empty;
    } finally {
      macProxyPromise = null;
    }
  })();

  return macProxyPromise;
}

export async function resolveProxyForUrl(targetUrl: string): Promise<ProxyResolution | null> {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return null;
  }

  const isHttps = parsed.protocol === 'https:';
  const envProxy = normalizeProxyString(
    isHttps
      ? process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy
      : process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy
  );

  if (envProxy) {
    if (isBypassedHost(parsed.hostname)) return null;
    return { url: envProxy, source: 'env' };
  }

  if (process.platform === 'darwin') {
    const mac = await getMacSystemProxy();
    const macProxy = isHttps ? mac.httpsProxy || mac.httpProxy : mac.httpProxy;
    if (macProxy && !isBypassedHost(parsed.hostname, mac.exceptions)) {
      return { url: macProxy, source: 'macos' };
    }
  }

  return null;
}

/* ============================================================================
 * Bounded Decompression & HTTP/Proxy Transport
 * ============================================================================ */

async function decompressBody(buf: Buffer, contentEncoding: string, maxBytes: number): Promise<Buffer> {
  if (buf.byteLength === 0 || !contentEncoding) return buf;
  const enc = contentEncoding.toLowerCase().trim();
  const maxOutputLength = maxBytes;

  const isDecompressLimitErr = (err: unknown): boolean => {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    return code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|Cannot create a Buffer larger than/i.test(String(err));
  };

  try {
    if (enc.includes('gzip')) {
      return await gunzipAsync(buf, { maxOutputLength });
    }
    if (enc.includes('br')) {
      return await brotliDecompressAsync(buf, { maxOutputLength });
    }
    if (enc.includes('deflate')) {
      try {
        return await inflateAsync(buf, { maxOutputLength });
      } catch (inflateErr) {
        if (isDecompressLimitErr(inflateErr)) throw inflateErr;
        return await inflateRawAsync(buf, { maxOutputLength });
      }
    }
    if (enc.includes('zstd') && zstdDecompressAsync) {
      return await zstdDecompressAsync(buf, { maxOutputLength });
    }
  } catch (err) {
    if (isDecompressLimitErr(err)) {
      throw new ResponseTooLargeError(maxBytes);
    }
    // Some servers mislabel plain payloads as gzip/deflate; return raw bytes if decode fails
  }
  return buf;
}

function buildProxyAuthHeader(proxyParsed: URL): string | undefined {
  if (!proxyParsed.username && !proxyParsed.password) return undefined;
  const creds = `${decodeURIComponent(proxyParsed.username)}:${decodeURIComponent(proxyParsed.password)}`;
  return `Basic ${Buffer.from(creds).toString('base64')}`;
}

function readNodeResponse(
  res: http.IncomingMessage,
  maxBytes: number,
  onCleanup?: () => void
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      onCleanup?.();
      reject(err);
    };

    res.on('data', (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        fail(new ResponseTooLargeError(maxBytes));
        res.destroy();
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => {
      if (settled) return;
      settled = true;
      decompressBody(
        Buffer.concat(chunks),
        String(res.headers['content-encoding'] || ''),
        maxBytes
      ).then(resolve, (err) => {
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
    res.on('error', (err) => fail(err));
    res.on('aborted', () => fail(new Error('响应流提前中断')));
  });
}

const REDIRECT_STATUSES = [301, 302, 303, 307, 308];

async function readFetchResponse(resp: http.IncomingMessage, maxBytes: number) {
  const status = resp.statusCode || 0;
  if (REDIRECT_STATUSES.includes(status) && resp.headers.location) {
    resp.destroy();
    return { status, headers: resp.headers, body: Buffer.alloc(0) };
  }
  const body = await readNodeResponse(resp, maxBytes);
  return { status, headers: resp.headers, body };
}

function pinnedLookup(addresses: dns.LookupAddress[]): net.LookupFunction | undefined {
  if (addresses.length === 0) return undefined;
  return (_hostname, options, callback) => {
    const family = options.family;
    const eligible = family ? addresses.filter((record) => record.family === family) : addresses;
    if (!eligible.length) {
      callback(Object.assign(new Error('目标没有已核验的地址族'), { code: 'ENOTFOUND' }), '', 0);
    } else if (options.all) {
      callback(null, eligible);
    } else {
      callback(null, eligible[0].address, eligible[0].family);
    }
  };
}

async function fetchViaDirectHttp(
  targetUrl: string,
  options: FetchBufferOptions & { maxRedirects?: number }
): Promise<FetchBufferResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const deadlineAt = Date.now() + timeoutMs;
  const signal = AbortSignal.timeout(timeoutMs);
  let currentUrl = targetUrl;
  let method = options.method || 'GET';
  let body = options.body;
  let headers = { ...options.headers };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remainingMs = Math.max(250, deadlineAt - Date.now());
    const { url, addresses } = await resolveExternalTarget(currentUrl, true, remainingMs);
    signal.throwIfAborted();
    const request = url.protocol === 'https:' ? https.request : http.request;
    const requestHeaders: Record<string, string> = { 'Accept-Encoding': 'gzip, deflate, br', ...headers };
    if (body !== undefined) requestHeaders['Content-Length'] = String(Buffer.byteLength(body));
    const result = await new Promise<Awaited<ReturnType<typeof readFetchResponse>>>((resolve, reject) => {
      const req = request(url, {
        method,
        headers: requestHeaders,
        lookup: pinnedLookup(addresses),
        agent: false,
        signal,
      }, (resp) => {
        readFetchResponse(resp, maxBytes).then(resolve, reject);
      });
      req.on('error', reject);
      req.end(body);
    });

    const location = result.headers.location;
    if (REDIRECT_STATUSES.includes(result.status) && location) {
      if (hop === maxRedirects) break;
      const nextUrl = new URL(location, url);
      headers = stripCrossOriginSensitiveHeaders(headers, url.origin, nextUrl.origin);
      if ([301, 302, 303].includes(result.status) && method !== 'GET') {
        method = 'GET';
        body = undefined;
        headers = Object.fromEntries(
          Object.entries(headers).filter(([key]) => {
            const k = key.toLowerCase();
            return k !== 'content-length' && k !== 'content-type';
          })
        );
      }
      currentUrl = nextUrl.toString();
      continue;
    }

    return {
      status: result.status,
      ok: result.status >= 200 && result.status < 300,
      finalUrl: url.toString(),
      contentType: String(result.headers['content-type'] || ''),
      retryAfter: result.headers['retry-after'],
      body: result.body,
    };
  }
  throw new Error('重定向次数过多');
}

function singleProxyHttpRequest(
  target: URL,
  proxy: URL,
  options: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    maxBytes: number;
    remainingMs: number;
    address?: dns.LookupAddress;
  }
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let activeSocket: net.Socket | tls.TLSSocket | null = null;
    let activeReq: http.ClientRequest | null = null;

    const timer = setTimeout(() => {
      finishError(new Error(`请求超时（超过 ${Math.max(1, Math.round(options.remainingMs / 1000))}s）`));
    }, Math.max(500, options.remainingMs));

    const finishOk = (val: { status: number; headers: http.IncomingHttpHeaders; body: Buffer }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        activeReq?.destroy();
        activeSocket?.destroy();
      } catch {
        // best-effort cleanup
      }
      reject(err);
    };

    const proxyPort = Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80));
    const proxyRequest = proxy.protocol === 'https:' ? https.request : http.request;
    const proxyHostname = proxy.hostname.replace(/^\[|\]$/g, '');
    const routedTarget = new URL(target);
    if (options.address) {
      const { address, family } = options.address;
      routedTarget.hostname = family === 6 ? `[${address}]` : address;
    }
    routedTarget.hash = '';
    const proxyAuth = buildProxyAuthHeader(proxy);
    const reqHeaders: Record<string, string> = {
      'Accept-Encoding': 'gzip, deflate, br',
      Connection: 'close',
      ...options.headers,
      Host: target.host,
    };
    if (proxyAuth) reqHeaders['Proxy-Authorization'] = proxyAuth;
    if (options.body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(options.body));
    }

    const secureTarget = target.protocol === 'https:';
    if (!secureTarget && !options.address) {
      const httpReq = proxyRequest(
        {
          host: proxyHostname,
          port: proxyPort,
          method: options.method,
          path: routedTarget.toString(),
          headers: reqHeaders,
          agent: false,
        },
        async (resp) => {
          try {
            finishOk(await readFetchResponse(resp, options.maxBytes));
          } catch (err) {
            finishError(err instanceof Error ? err : new Error(String(err)));
          }
        }
      );
      activeReq = httpReq;
      httpReq.on('error', (err) => finishError(new ProxyConnectError(describeNetworkError(err), err)));
      if (options.body !== undefined) httpReq.write(options.body);
      httpReq.end();
      return;
    }

    // Use origin-form inside the tunnel to retain the original virtual host.
    const targetPort = Number(target.port || (secureTarget ? 443 : 80));
    const authority = `${routedTarget.hostname}:${targetPort}`;
    const connectHeaders: Record<string, string> = { Host: authority };
    if (proxyAuth) connectHeaders['Proxy-Authorization'] = proxyAuth;

    const connectReq = proxyRequest({
      host: proxyHostname,
      port: proxyPort,
      method: 'CONNECT',
      path: authority,
      headers: connectHeaders,
      agent: false,
    });
    activeReq = connectReq;

    connectReq.on('connect', (connectRes, socket, head) => {
      if (settled) {
        socket.destroy();
        return;
      }
      activeSocket = socket;
      if (connectRes.statusCode !== 200) {
        socket.destroy();
        const statusMsg = `代理 CONNECT 返回 HTTP ${connectRes.statusCode}`;
        // Explicit HTTP 403/407 proxy policy rejection on POST must not replay POST bodies directly
        finishError(
          options.method === 'POST' && (connectRes.statusCode === 403 || connectRes.statusCode === 407)
            ? new Error(statusMsg)
            : new ProxyConnectError(statusMsg)
        );
        return;
      }
      if (head && head.byteLength > 0) {
        socket.unshift(head);
      }

      const tunnelHeaders = { ...reqHeaders };
      delete tunnelHeaders['Proxy-Authorization'];

      const targetHostname = target.hostname.replace(/^\[|\]$/g, '');
      const transport = secureTarget ? https : http;
      const tunnelAgent = new transport.Agent({ keepAlive: false });
      tunnelAgent.createConnection = () => {
        if (!secureTarget) return socket;
        const tlsSock = tls.connect({
          socket,
          host: targetHostname,
          servername: net.isIP(targetHostname) ? undefined : targetHostname,
          ALPNProtocols: ['http/1.1'],
        });
        activeSocket = tlsSock;
        let handshakeComplete = false;
        tlsSock.once('secureConnect', () => { handshakeComplete = true; });
        tlsSock.on('error', (err: NodeJS.ErrnoException) => {
          const interrupted = !handshakeComplete && (err.code === 'ECONNRESET' || err.code === 'EPIPE');
          finishError(interrupted ? new ProxyHandshakeDisconnectError(err) : err);
        });
        return tlsSock;
      };

      const innerReq = transport.request(
        {
          hostname: targetHostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method: options.method,
          headers: tunnelHeaders,
          agent: tunnelAgent,
        },
        async (resp) => {
          try {
            finishOk(await readFetchResponse(resp, options.maxBytes));
          } catch (err) {
            finishError(err instanceof Error ? err : new Error(String(err)));
          }
        }
      );
      activeReq = innerReq;
      innerReq.on('error', (err) => finishError(err));
      if (options.body !== undefined) innerReq.write(options.body);
      innerReq.end();
    });

    connectReq.on('error', (err) => {
      finishError(new ProxyConnectError(describeNetworkError(err), err));
    });
    connectReq.end();
  });
}

/**
 * Perform an HTTP/HTTPS request via an HTTP CONNECT / HTTP proxy without extra npm deps,
 * enforcing SSRF validation on target URL + every redirect hop, while allowing local proxy ports.
 */
export async function requestViaHttpProxy(
  targetUrl: string,
  proxyUrl: string,
  options: FetchBufferOptions = {}
): Promise<FetchBufferResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const deadlineAt = Date.now() + timeoutMs;

  let currentUrl = targetUrl;
  let method: 'GET' | 'POST' = options.method || 'GET';
  let bodyPayload = options.body;
  let currentHeaders: Record<string, string> = { ...(options.headers || {}) };

  const initialProxy = new URL(proxyUrl);
  if (initialProxy.protocol !== 'http:' && initialProxy.protocol !== 'https:') {
    throw new Error('无效的代理服务器地址');
  }
  const initialHostname = new URL(targetUrl).hostname.toLowerCase();
  const shouldResolveProxyDns = (hostname: string): boolean => {
    if (isMockedGlobalFetch() && !options.bypassMockCheck) return false;
    return !(options.trustProxyDns && hostname.toLowerCase() === initialHostname);
  };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs <= 0) {
      throw new Error(`请求超时（超过 ${Math.max(1, Math.round(timeoutMs / 1000))}s）`);
    }

    const currentHost = new URL(currentUrl).hostname;
    const { url: parsedTarget, addresses } = await resolveExternalTarget(
      currentUrl,
      shouldResolveProxyDns(currentHost),
      remainingMs
    );
    const parsedProxy = new URL(proxyUrl);

    const resp = await singleProxyHttpRequest(parsedTarget, parsedProxy, {
      method,
      headers: currentHeaders,
      body: bodyPayload,
      maxBytes,
      remainingMs,
      address: addresses[0],
    });

    const location = resp.headers.location;
    if ([301, 302, 303, 307, 308].includes(resp.status) && location) {
      if (hop === MAX_REDIRECTS) {
        throw new Error('重定向次数过多');
      }
      const nextUrl = new URL(location, currentUrl);
      await assertSafeExternalUrl(nextUrl.toString(), { resolveDns: false });
      currentHeaders = stripCrossOriginSensitiveHeaders(
        currentHeaders,
        parsedTarget.origin,
        nextUrl.origin
      );
      currentUrl = nextUrl.toString();
      if ([301, 302, 303].includes(resp.status) && method !== 'GET') {
        method = 'GET';
        bodyPayload = undefined;
        currentHeaders = Object.fromEntries(
          Object.entries(currentHeaders).filter(([key]) => {
            const k = key.toLowerCase();
            return k !== 'content-length' && k !== 'content-type';
          })
        );
      }
      const hopProxy = await resolveProxyForUrl(currentUrl);
      if (!hopProxy) {
        return fetchViaDirectHttp(currentUrl, {
          ...options,
          method,
          headers: currentHeaders,
          body: bodyPayload,
          timeoutMs: Math.max(1, deadlineAt - Date.now()),
          maxRedirects: MAX_REDIRECTS - hop - 1,
        });
      }
      proxyUrl = hopProxy.url;
      continue;
    }

    const contentType = String(resp.headers['content-type'] || '');
    return {
      status: resp.status,
      ok: resp.status >= 200 && resp.status < 300,
      finalUrl: currentUrl,
      contentType,
      retryAfter: resp.headers['retry-after'],
      body: resp.body,
    };
  }

  throw new Error('重定向次数过多');
}

async function fetchViaMock(
  targetUrl: string,
  options: FetchBufferOptions
): Promise<FetchBufferResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`请求超时（超过 ${Math.max(1, Math.round(timeoutMs / 1000))}s）`)),
    timeoutMs
  );

  let currentUrl = targetUrl;
  let method: 'GET' | 'POST' = options.method || 'GET';
  let bodyPayload = options.body;
  let currentHeaders: Record<string, string> | undefined = options.headers
    ? { ...options.headers }
    : undefined;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const parsedCurrent = await assertSafeExternalUrl(currentUrl, { resolveDns: false });

      const res = await fetch(currentUrl, {
        method,
        headers: currentHeaders,
        body: bodyPayload,
        redirect: 'manual',
        signal: controller.signal,
      });

      const location = res.headers.get('location');
      if ([301, 302, 303, 307, 308].includes(res.status) && location) {
        await res.body?.cancel().catch(() => {});
        if (hop === MAX_REDIRECTS) {
          throw new Error('重定向次数过多');
        }
        const nextUrl = new URL(location, currentUrl);
        await assertSafeExternalUrl(nextUrl.toString(), { resolveDns: false });
        currentHeaders = stripCrossOriginSensitiveHeaders(
          currentHeaders,
          parsedCurrent.origin,
          nextUrl.origin
        );
        if ([301, 302, 303].includes(res.status) && method !== 'GET') {
          method = 'GET';
          bodyPayload = undefined;
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      if (res.url && res.url !== currentUrl) {
        await assertSafeExternalUrl(res.url, { resolveDns: false });
      }

      const contentLength = Number(res.headers.get('content-length') || '0');
      if (contentLength > maxBytes) {
        await res.body?.cancel().catch(() => {});
        throw new ResponseTooLargeError(maxBytes);
      }

      let buf: Buffer;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: Buffer[] = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel().catch(() => {});
              throw new ResponseTooLargeError(maxBytes);
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
          }
        }
        buf = Buffer.concat(chunks, total);
      } else {
        buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > maxBytes) {
          throw new ResponseTooLargeError(maxBytes);
        }
      }
      return {
        status: res.status,
        ok: res.ok,
        finalUrl: res.url || currentUrl,
        contentType: res.headers.get('content-type') || '',
        retryAfter: res.headers.get('retry-after') ?? undefined,
        body: buf,
      };
    }

    throw new Error('重定向次数过多');
  } finally {
    clearTimeout(timer);
  }
}

export function isMockedGlobalFetch(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
}

/**
 * Unified server fetch returning buffered bytes:
 * - Enforces SSRF protocol/host/IP & DNS-rebinding guards across all redirects.
 * - Respects unit-test `globalThis.fetch` mocks automatically without offline DNS flakiness.
 * - Routes through env or macOS HTTP(S) proxy automatically when Node's native fetch skips it.
 * - Falls back to direct fetch if a local proxy port refuses connections.
 */
export async function fetchUrlBuffer(
  targetUrl: string,
  options: FetchBufferOptions = {}
): Promise<FetchBufferResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Immediate synchronous SSRF check on targetUrl before touching proxy or fetch
  await assertSafeExternalUrl(targetUrl, { resolveDns: false });

  if (!options.bypassMockCheck && isMockedGlobalFetch()) {
    try {
      return await fetchViaMock(targetUrl, options);
    } catch (err) {
      throw err instanceof ResponseTooLargeError ? err : new Error(describeNetworkError(err, timeoutMs), { cause: err });
    }
  }

  const bypassProxyForLocalBridge =
    isTrustedFeedOriginUrl(targetUrl) &&
    (() => {
      try {
        return isBlockedHostname(new URL(targetUrl).hostname);
      } catch {
        return false;
      }
    })();

  const proxy = bypassProxyForLocalBridge ? null : await resolveProxyForUrl(targetUrl);
  if (proxy) {
    const startedAt = Date.now();
    try {
      return await requestViaHttpProxy(targetUrl, proxy.url, options);
    } catch (err) {
      // An automatically discovered proxy may drop a public read before TLS is established.
      // The direct path still validates and pins DNS, and verifies the target certificate.
      const autoProxyReadInterrupted = err instanceof ProxyHandshakeDisconnectError &&
        proxy.source === 'macos' && options.method !== 'POST';
      const remainingMs = timeoutMs - (Date.now() - startedAt);
      if (err instanceof ProxyConnectError || (autoProxyReadInterrupted && remainingMs > 0)) {
        try {
          return await fetchViaDirectHttp(targetUrl, autoProxyReadInterrupted
            ? { ...options, timeoutMs: remainingMs }
            : options);
        } catch (directErr) {
          throw directErr instanceof ResponseTooLargeError
            ? directErr
            : new Error(describeNetworkError(directErr, timeoutMs), { cause: directErr });
        }
      }
      throw err instanceof ResponseTooLargeError ? err : new Error(describeNetworkError(err, timeoutMs), { cause: err });
    }
  }

  try {
    return await fetchViaDirectHttp(targetUrl, options);
  } catch (err) {
    throw err instanceof ResponseTooLargeError ? err : new Error(describeNetworkError(err, timeoutMs), { cause: err });
  }
}

export function clearProxyCacheForTest(): void {
  cachedMacProxy = null;
  macProxyPromise = null;
}
