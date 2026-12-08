import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fetchUrlBuffer } from './net-fetch';

const execFileAsync = promisify(execFile);

let cachedCliToken: { token: string | null; at: number } | null = null;
let pendingCliTokenPromise: Promise<string | null> | null = null;

export async function resolveGitHubToken(required = false): Promise<string | null> {
  const envToken = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (envToken) return envToken;

  if (cachedCliToken) {
    const ttlMs = cachedCliToken.token ? 5 * 60 * 1000 : 60 * 1000;
    if (Date.now() - cachedCliToken.at < ttlMs) {
      if (!cachedCliToken.token && required) {
        throw new Error('请先运行 `gh auth login`，或设置环境变量 GITHUB_TOKEN / GH_TOKEN。');
      }
      return cachedCliToken.token;
    }
  }

  if (!pendingCliTokenPromise) {
    pendingCliTokenPromise = (async () => {
      try {
        const { stdout } = await execFileAsync(
          'gh',
          ['auth', 'token', '--hostname', 'github.com'],
          {
            timeout: 8000,
            env: {
              ...process.env,
              GH_PROMPT_DISABLED: '1',
              GH_NO_UPDATE_NOTIFIER: '1',
            },
          }
        );
        const token = stdout.trim() || null;
        cachedCliToken = { token, at: Date.now() };
        return token;
      } catch {
        cachedCliToken = { token: null, at: Date.now() };
        return null;
      } finally {
        pendingCliTokenPromise = null;
      }
    })();
  }

  const resolved = await pendingCliTokenPromise;
  if (!resolved && required) {
    throw new Error('请先运行 `gh auth login`，或设置环境变量 GITHUB_TOKEN / GH_TOKEN。');
  }
  return resolved;
}

export async function githubRestJson<T = unknown>(
  endpointOrUrl: string,
  options: { token?: string | null; method?: 'GET' | 'POST'; body?: unknown } = {}
): Promise<T> {
  if (endpointOrUrl.startsWith('//')) {
    throw new Error('非法的 GitHub API 地址');
  }
  const url = endpointOrUrl.startsWith('https://')
    ? endpointOrUrl
    : `https://api.github.com${endpointOrUrl.startsWith('/') ? '' : '/'}${endpointOrUrl}`;
  const parsed = new URL(url);
  if (parsed.hostname.toLowerCase() !== 'api.github.com') {
    throw new Error('非法的 GitHub API 地址');
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'EmbodiedFree-DigestHub/0.3',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetchUrlBuffer(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    timeoutMs: 20000,
    maxBytes: 8 * 1024 * 1024,
    trustProxyDns: true,
  });
  if (!res.ok) {
    if ([401, 403, 429].includes(res.status)) {
      throw new Error(`GitHub HTTP ${res.status}，请检查授权或 API 限流。`);
    }
    throw new Error(`GitHub HTTP ${res.status}`);
  }
  return JSON.parse(res.body.toString('utf-8')) as T;
}
