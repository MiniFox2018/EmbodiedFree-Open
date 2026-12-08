import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getIntelDataRoot } from '@/lib/data-paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function checkDirAccess(targetDir: string, mode: number): Promise<boolean> {
  let probe = path.resolve(targetDir);
  for (let i = 0; i < 6; i++) {
    try {
      await fs.access(probe, mode);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        const parent = path.dirname(probe);
        if (parent === probe) return false;
        probe = parent;
        continue;
      }
      return false;
    }
  }
  return false;
}

export async function GET() {
  const [dataWritable, contentReadable] = await Promise.all([
    checkDirAccess(getIntelDataRoot(), fsConstants.R_OK | fsConstants.W_OK),
    checkDirAccess(path.join(process.cwd(), 'content'), fsConstants.R_OK),
  ]);

  const ok = dataWritable && contentReadable;
  return NextResponse.json(
    {
      ok,
      service: 'embodied-free-open',
      checks: {
        data: dataWritable ? 'ok' : 'unavailable',
        content: contentReadable ? 'ok' : 'unavailable',
      },
    },
    { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
