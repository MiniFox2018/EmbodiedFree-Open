'use client';

const LEGACY_ADMIN_TOKEN_STORAGE_KEY = 'embodiedfree_admin_token_v1';

let memoryFallbackToken = '';
let legacyStoragePurged = false;
let pendingUnlockPromise: Promise<'cookie' | string | null> | null = null;

function purgeLegacyPlaintextToken(): void {
  if (legacyStoragePurged || typeof window === 'undefined') return;
  legacyStoragePurged = true;
  try {
    window.localStorage.removeItem(LEGACY_ADMIN_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function getStoredAdminToken(): string {
  purgeLegacyPlaintextToken();
  return memoryFallbackToken;
}

export function setStoredAdminToken(token: string): void {
  purgeLegacyPlaintextToken();
  memoryFallbackToken = token.trim();
}

/**
 * Opens a masked native `<dialog>` password prompt that exchanges the entered
 * `EMBODIED_ADMIN_TOKEN` via `POST /api/auth/admin` for an `HttpOnly; SameSite=Strict`
 * server-validated session cookie (never persisting plaintext secrets in `localStorage`).
 */
function requestAdminSessionViaDialog(): Promise<'cookie' | string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (pendingUnlockPromise) {
    return pendingUnlockPromise;
  }

  pendingUnlockPromise = new Promise<'cookie' | string | null>((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', '管理员身份验证');
    dialog.style.cssText =
      'margin:auto;width:min(92vw,420px);padding:0;border:none;background:transparent;overflow:visible;';

    const card = document.createElement('div');
    card.className =
      'brutalist-shadow-lg rounded-3xl border-2 border-[#1C1F26] bg-slate-900 p-5 text-slate-100';

    const title = document.createElement('h2');
    title.className = 'font-mono text-sm font-extrabold text-slate-100';
    title.textContent = '🔒 管理员身份验证';

    const desc = document.createElement('p');
    desc.className = 'mt-1.5 text-xs leading-relaxed text-slate-300';
    desc.textContent =
      '当前实例已启用 EMBODIED_ADMIN_TOKEN。验证通过后将签发 HttpOnly 安全会话 Cookie，无需在本地明文存储令牌。';

    const form = document.createElement('form');
    form.className = 'mt-4 space-y-3';

    const input = document.createElement('input');
    input.type = 'password';
    input.required = true;
    input.autocomplete = 'current-password';
    input.placeholder = '请输入管理员令牌 (EMBODIED_ADMIN_TOKEN)...';
    input.className =
      'w-full rounded-xl border-2 border-slate-800 bg-slate-950 px-3.5 py-2 font-mono text-xs font-bold text-slate-100 placeholder:text-slate-500 focus:border-[#007F83] focus:outline-none';

    const errorBox = document.createElement('div');
    errorBox.className =
      'hidden rounded-xl border-2 border-[#FF5A26] bg-[#FF5A26]/10 px-3 py-2 text-xs font-bold text-[#FF5A26]';

    const actions = document.createElement('div');
    actions.className = 'flex justify-end gap-2 pt-1';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className =
      'rounded-full border-2 border-slate-800 bg-slate-950 px-4 py-1.5 font-mono text-xs font-bold text-slate-200 hover:bg-slate-800';
    cancelBtn.textContent = '取消';

    const submitBtn = document.createElement('button');
    submitBtn.type = 'submit';
    submitBtn.className =
      'te-keycap rounded-full border-2 border-[#1C1F26] bg-[#007F83] px-4 py-1.5 font-mono text-xs font-extrabold text-white hover:bg-[#FFB800] hover:text-[#1C1F26]';
    submitBtn.textContent = '验证并解锁';

    actions.append(cancelBtn, submitBtn);
    form.append(input, errorBox, actions);
    card.append(title, desc, form);
    dialog.appendChild(card);
    document.body.appendChild(dialog);

    let settled = false;
    const finish = (result: 'cookie' | string | null) => {
      if (settled) return;
      settled = true;
      pendingUnlockPromise = null;
      try {
        if (dialog.open) dialog.close();
      } catch {
        // ignore
      }
      dialog.remove();
      resolve(result);
    };

    cancelBtn.addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      finish(null);
    });
    dialog.addEventListener('click', (ev) => {
      if (ev.target === dialog) finish(null);
    });

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const entered = input.value.trim();
      if (!entered) return;
      submitBtn.disabled = true;
      submitBtn.textContent = '校验中...';
      errorBox.classList.add('hidden');

      try {
        const authRes = await fetch('/api/auth/admin', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: entered }),
        });
        if (authRes.ok) {
          // Keep ephemeral in-memory fallback only if browser cookies are blocked
          if (typeof navigator !== 'undefined' && navigator.cookieEnabled === false) {
            memoryFallbackToken = entered;
            finish(entered);
          } else {
            memoryFallbackToken = '';
            finish('cookie');
          }
          return;
        }
        const errData = (await authRes.json().catch(() => null)) as {
          error?: string;
        } | null;
        errorBox.textContent = errData?.error || '管理员令牌校验失败';
        errorBox.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.textContent = '验证并解锁';
        input.select();
      } catch {
        // Network error talking to /api/auth/admin: allow single in-memory retry
        memoryFallbackToken = entered;
        finish(entered);
      }
    });

    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
      window.setTimeout(() => input.focus(), 10);
    } else {
      finish(null);
    }
  });

  return pendingUnlockPromise;
}

async function fetchWithAdminSession(
  url: string,
  init: RequestInit,
  promptOnUnauthorized: boolean
): Promise<Response> {
  purgeLegacyPlaintextToken();
  const send = (token: string) => {
    const headers = new Headers(init.headers);
    if (token) headers.set('x-admin-token', token);
    return fetch(url, { ...init, credentials: 'same-origin', headers });
  };
  const first = await send(memoryFallbackToken);
  if (first.status !== 401 || !promptOnUnauthorized || typeof window === 'undefined' || init.signal?.aborted) {
    return first;
  }

  memoryFallbackToken = '';
  const unlocked = await requestAdminSessionViaDialog();
  if (!unlocked || init.signal?.aborted) return first;
  const retry = await send(unlocked === 'cookie' ? '' : unlocked);
  if (retry.status === 401) memoryFallbackToken = '';
  return retry;
}

export function fetchAdminRead(url: string, init: RequestInit = {}, promptOnUnauthorized = true): Promise<Response> {
  return fetchWithAdminSession(url, { ...init, method: 'GET', cache: 'no-store' }, promptOnUnauthorized);
}

export function fetchAdminJson(
  url: string,
  payload: unknown,
  init?: Omit<RequestInit, 'method' | 'body'>
): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetchWithAdminSession(url, { ...init, headers, method: 'POST', body: JSON.stringify(payload) }, true);
}
