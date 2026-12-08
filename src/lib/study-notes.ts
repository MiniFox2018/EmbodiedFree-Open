import { NextResponse } from 'next/server';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { SEED_LEARNING_NODES } from '@/lib/seed-data';
import { StudyTrack } from '@/lib/types';

export interface StudyTrackConfigItem {
  readonly dir: string;
  readonly label: string;
  readonly allowedFiles: ReadonlySet<string>;
}

const TRACK_LABELS: Record<StudyTrack, string> = {
  'python-core': 'content/python-core',
  'cpp-core': 'content/cpp/core',
  'cpp-modern': 'content/cpp/modern',
  'cs-core': 'content/cs-foundations',
  'cs-docker': 'content/cs-foundations/07-容器化与Docker',
  'cs-linux': 'content/cs-foundations/08-Linux系统与运维',
  'cs-literacy': 'content/cs-foundations/09-计算机使用与数字素养',
  'cs-reverse': 'content/cs-foundations/10-程序分析与逆向工程',
  'data-science': 'content/data-science',
  'ai-core': 'content/ai-foundations',
  'ai-math': 'content/ai-foundations/数学与数值计算专题',
  'ai-ml': 'content/ai-foundations/机器学习专题',
  'ai-dl': 'content/ai-foundations/深度学习专题',
  'ai-perception': 'content/ai-foundations/感知与多模态专题',
  'ai-nlp': 'content/ai-foundations/语言与文本专题',
  'llm-foundations': 'content/llm-foundations',
  'llm-engineering': 'content/llm-engineering',
  'agentic-patterns': 'content/agentic-patterns',
  'embodied-core': 'content/embodied-core',
};

const TRACK_CONFIG: Record<
  StudyTrack,
  { dir: string; label: string; allowedFiles: Set<string> }
> = (() => {
  const out = {} as Record<
    StudyTrack,
    { dir: string; label: string; allowedFiles: Set<string> }
  >;
  for (const [track, label] of Object.entries(TRACK_LABELS) as Array<[StudyTrack, string]>) {
    out[track] = {
      dir: path.join(process.cwd(), ...label.split('/')),
      label,
      allowedFiles: new Set<string>(),
    };
  }
  for (const node of SEED_LEARNING_NODES) {
    if (
      node.note_track &&
      node.note_file &&
      Object.prototype.hasOwnProperty.call(out, node.note_track)
    ) {
      out[node.note_track].allowedFiles.add(node.note_file);
    }
  }
  return out;
})();

export const STUDY_TRACK_CONFIG: Readonly<
  Record<StudyTrack, StudyTrackConfigItem>
> = TRACK_CONFIG;

const NOTE_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
};

const noteContentCache = new Map<string, string>();

/**
 * Server-side direct reader for validated project-local Markdown lecture notes.
 * Safe for SSG (`generateStaticParams` / `/learn/[nodeId]`), search indexing, and API routes.
 */
export async function getStudyNoteContentServer(
  track: string,
  file: string
): Promise<
  | { ok: true; content: string; source: string }
  | { ok: false; error: string }
> {
  if (!track || !Object.prototype.hasOwnProperty.call(TRACK_CONFIG, track)) {
    return { ok: false, error: '无效的课程赛道参数' };
  }

  const config = TRACK_CONFIG[track as StudyTrack];
  const cleanFile = file?.trim();

  if (!cleanFile || !config.allowedFiles.has(cleanFile)) {
    return { ok: false, error: '无效的章节文件名' };
  }

  const cacheKey = `${track}:${cleanFile}`;
  const cached = noteContentCache.get(cacheKey);
  if (cached !== undefined) {
    return { ok: true, content: cached, source: config.label };
  }

  try {
    const targetPath = path.join(config.dir, cleanFile);
    const content = await fs.readFile(targetPath, 'utf-8');
    noteContentCache.set(cacheKey, content);
    return {
      ok: true,
      content,
      source: config.label,
    };
  } catch {
    return {
      ok: false,
      error: `未找到内置讲义文件：${config.label}/${cleanFile}`,
    };
  }
}

/** Read a validated project-local Markdown lecture note for the requested study track. */
export async function readStudyNote(track: string | null, file: string | null) {
  if (!track || !Object.prototype.hasOwnProperty.call(TRACK_CONFIG, track)) {
    return NextResponse.json(
      { ok: false, error: '无效的课程赛道参数' },
      { status: 400 }
    );
  }

  const config = TRACK_CONFIG[track as StudyTrack];
  const cleanFile = file?.trim();

  if (!cleanFile || !config.allowedFiles.has(cleanFile)) {
    return NextResponse.json(
      { ok: false, error: '无效的章节文件名' },
      { status: 400 }
    );
  }

  const res = await getStudyNoteContentServer(track, cleanFile);
  if (!res.ok) {
    return NextResponse.json(
      { ok: false, error: res.error },
      { status: 404 }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      track,
      file: cleanFile,
      content: res.content,
      source: res.source,
    },
    { headers: NOTE_CACHE_HEADERS }
  );
}
