export const READER_SESSION_COOKIE = 'embodiedfree_reader_session';
export const READER_SESSION_SECONDS = 30 * 24 * 60 * 60;

export type ReaderSessionRole = 'reader' | 'admin';

const COOKIE_VALUE_RE = /^v1\.(reader|admin)\.(\d{13})\.([a-f0-9]{64})$/;

const encoder = new TextEncoder();

export function deriveReaderGateKeyMaterial(readerToken: string, adminToken: string): string {
  return `embodiedfree-reader-gate-v1:${readerToken.trim()}:${adminToken.trim()}`;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[a-f0-9]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * Signs a tamper-proof 30-day session cookie (`v1.<role>.<expMs>.<hmacHex>`) using Web Crypto,
 * compatible with both Next.js Edge Middleware and Node.js route handlers.
 */
export async function signReaderSessionCookie(
  role: ReaderSessionRole,
  readerToken: string,
  adminToken: string,
  nowMs = Date.now()
): Promise<string> {
  const expMs = Math.floor(nowMs + READER_SESSION_SECONDS * 1000);
  const payload = `v1.${role}.${expMs}`;
  const key = await importHmacKey(deriveReaderGateKeyMaterial(readerToken, adminToken));
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return `${payload}.${bytesToHex(new Uint8Array(sigBuf))}`;
}

/**
 * Verifies a signed reader gate cookie in constant time via Web Crypto HMAC verification.
 * Returns `'reader' | 'admin'` when valid and unexpired, or `null` otherwise.
 */
export async function verifyReaderSessionCookie(
  cookieValue: string,
  readerToken: string,
  adminToken: string,
  nowMs = Date.now()
): Promise<ReaderSessionRole | null> {
  const trimmed = (cookieValue || '').trim();
  const match = COOKIE_VALUE_RE.exec(trimmed);
  if (!match) return null;
  const role = match[1] as ReaderSessionRole;
  const expMs = Number(match[2]);
  if (!Number.isFinite(expMs) || expMs <= nowMs) return null;

  const sigBytes = hexToBytes(match[3]);
  if (!sigBytes) return null;

  const payload = `v1.${role}.${match[2]}`;
  const key = await importHmacKey(deriveReaderGateKeyMaterial(readerToken, adminToken));
  const valid = await globalThis.crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes as BufferSource,
    encoder.encode(payload)
  );
  return valid ? role : null;
}

/**
 * Constant-time string token comparison using SHA-256 digests + bitwise XOR accumulator,
 * safe in Next.js Edge Runtime where `node:crypto` is unavailable.
 */
export async function verifyTokenConstantTimeWeb(
  expected: string,
  candidate: string
): Promise<boolean> {
  const a = expected.trim();
  const b = candidate.trim();
  if (!a || !b) return false;
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const [da, db] = await Promise.all([
    globalThis.crypto.subtle.digest('SHA-256', aBytes),
    globalThis.crypto.subtle.digest('SHA-256', bBytes),
  ]);
  const ua = new Uint8Array(da);
  const ub = new Uint8Array(db);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < ua.length; i += 1) {
    diff |= ua[i] ^ ub[i];
  }
  return diff === 0;
}

/**
 * Restricts post-login redirect targets to safe same-origin relative paths (blocks open redirects).
 */
export function sanitizeRedirectNext(raw: string | null | undefined): string {
  const value = (raw || '').trim().replace(/[\r\n\0]/g, '');
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return '/';
  }
  if (value === '/login' || value.startsWith('/login?')) {
    return '/';
  }
  return value;
}

export function buildReaderCookieHeader(
  value: string,
  maxAge: number,
  secure: boolean
): string {
  const attrs = [
    `${READER_SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}
