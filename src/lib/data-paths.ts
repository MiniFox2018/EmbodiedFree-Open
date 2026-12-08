import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Unified root directory for all locally persisted intelligence data.
 *
 * Dynamically resolves from `process.cwd()` (`<project>/data`) at runtime so moving
 * the project folder to another path or machine never breaks storage.
 * Override via `EMBODIED_DATA_DIR` to store data at any custom path.
 */
export function getIntelDataRoot(): string {
  const configured = (process.env.EMBODIED_DATA_DIR || '').trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(process.cwd(), 'data');
}

/** 01 前沿情报 storage directory (`data/frontier/`) */
export function getFrontierDataDir(): string {
  return path.join(getIntelDataRoot(), 'frontier');
}

/** 02 推特信息流 storage directory (`data/twitter/`) */
export function getTwitterDataDir(): string {
  return path.join(getIntelDataRoot(), 'twitter');
}

/**
 * Path exposed to the web UI for copy/open convenience.
 * In local console mode (no EMBODIED_ADMIN_TOKEN), returns the live dynamic absolute path;
 * on public deployments with admin token protection, returns a relative label without leaking server paths.
 */
export function getExposedDataDir(): string {
  if ((process.env.EMBODIED_ADMIN_TOKEN || '').trim()) {
    return 'data/';
  }
  return getIntelDataRoot();
}

/**
 * Opens the local `data/` directory in the OS file manager (Finder / Explorer / xdg-open).
 * Never accepts caller-supplied paths — always opens the server-resolved `getIntelDataRoot()`.
 */
export async function openIntelDataDirInOs(): Promise<{ dir: string }> {
  const dir = getIntelDataRoot();
  await fs.mkdir(dir, { recursive: true });
  if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) {
    return { dir };
  }
  const cmd =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'explorer'
        : 'xdg-open';
  try {
    await execFileAsync(cmd, [dir], { timeout: 10_000 });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      throw new Error(`当前运行在无桌面环境或容器内（未安装 ${cmd}），数据目录路径：${dir}`);
    }
    // Windows explorer.exe frequently exits with status code 1 even after opening the folder window
    if (process.platform === 'win32' && Number(code) === 1) {
      return { dir };
    }
    throw err;
  }
  return { dir };
}
