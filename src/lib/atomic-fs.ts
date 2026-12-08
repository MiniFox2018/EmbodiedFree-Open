import crypto from 'node:crypto';
import fsPromises from 'node:fs/promises';
import path from 'node:path';

/**
 * Writes UTF-8 text or binary content atomically via a unique temp file in the target directory
 * followed by `rename()`, cleaning up the temp file on any error.
 */
export async function writeFileAtomic(
  targetPath: string,
  content: string | Uint8Array
): Promise<void> {
  await fsPromises.mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomUUID().slice(0, 8)}.tmp`;
  try {
    if (typeof content === 'string') {
      await fsPromises.writeFile(tmpPath, content, 'utf-8');
    } else {
      await fsPromises.writeFile(tmpPath, content);
    }
    await fsPromises.rename(tmpPath, targetPath);
  } catch (err) {
    await fsPromises.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export function isReadOnlyFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EROFS' || code === 'EACCES' || code === 'EPERM';
}
