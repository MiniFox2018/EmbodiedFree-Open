import { NextRequest } from 'next/server';
import { readStudyNote } from '@/lib/study-notes';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const track = req.nextUrl.searchParams.get('track');
  const file = req.nextUrl.searchParams.get('file');
  return readStudyNote(track, file);
}


