import {
  allocateUniqueHeadingId,
  normalizeSearchIndexedText,
  normalizeSearchQueryText,
  slugifyHeading,
} from '@/lib/markdown-utils';
import { NgramIndex } from '@/lib/ngram-index';
import { SEED_LEARNING_NODES } from '@/lib/seed-data';
import { getStudyNoteContentServer } from '@/lib/study-notes';
import type { LearningNode } from '@/lib/types';

export interface StudySearchHit {
  node_id: string;
  title: string;
  track: string;
  stage_name: string;
  heading?: string;
  headingAnchor?: string;
  snippet: string;
}

interface IndexedSection {
  node_id: string;
  title: string;
  titleLower: string;
  track: string;
  isSpine: boolean;
  tier?: LearningNode['tier'];
  stage_name: string;
  toolsLower: string;
  heading?: string;
  headingLower: string;
  headingAnchor?: string;
  cleanText: string;
  cleanTextLower: string;
}

const normalizeQueryText = normalizeSearchQueryText;
const normalizeIndexedText = normalizeSearchIndexedText;
export const slugifyStudyHeading = slugifyHeading;

declare global {
  // eslint-disable-next-line no-var
  var __studySearchIndex: IndexedSection[] | undefined;
  // eslint-disable-next-line no-var
  var __studySearchNgramIndex: NgramIndex | undefined;
  // eslint-disable-next-line no-var
  var __studySearchQueryCache: Map<string, StudySearchHit[]> | undefined;
  // eslint-disable-next-line no-var
  var __studySearchIndexNodeCount: number | undefined;
  // eslint-disable-next-line no-var
  var __studySearchIndexPromise: Promise<IndexedSection[]> | undefined;
}

const MAX_STUDY_QUERY_CACHE = 256;

function cleanMathForSnippet(tex: string): string {
  return tex
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\(?:mathrm|mathbf|mathcal|mathbb|operatorname)\{([^}]*)\}/g, '$1')
    .replace(/\\pi_0/g, 'π0')
    .replace(/\\pi(?![a-zA-Z])/g, 'π')
    .replace(/\\theta(?![a-zA-Z])/g, 'θ')
    .replace(/\\alpha(?![a-zA-Z])/g, 'α')
    .replace(/\\beta(?![a-zA-Z])/g, 'β')
    .replace(/\\gamma(?![a-zA-Z])/g, 'γ')
    .replace(/\\lambda(?![a-zA-Z])/g, 'λ')
    .replace(/\\sigma(?![a-zA-Z])/g, 'σ')
    .replace(/\\tau(?![a-zA-Z])/g, 'τ')
    .replace(/\\rightarrow|\\to(?![a-zA-Z])/g, '→')
    .replace(/\\times(?![a-zA-Z])/g, '×')
    .replace(/\\cdot(?![a-zA-Z])/g, '·')
    .replace(/\\le(?:q)?(?![a-zA-Z])/g, '≤')
    .replace(/\\ge(?:q)?(?![a-zA-Z])/g, '≥')
    .replace(/\^\\top/g, '^T')
    .replace(/\\([a-zA-Z]+)/g, '$1')
    .replace(/[{}]/g, '')
    .trim();
}

function stripMarkdownForSnippet(raw: string): string {
  return raw
    .replace(/^(```|~~~)[^\n]*$/gm, ' ')
    .replace(/`([^`\n]+)`/g, (_, code) => code.replace(/\$/g, '＄'))
    .replace(/\$\$(?:(?!\$\$)[\s\S]){1,1200}?\$\$/g, (m) => ` ${cleanMathForSnippet(m.slice(2, -2))} `)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\$([^$\n]+)\$/g, (_, tex) => cleanMathForSnippet(tex))
    .replace(/\\\$/g, '$')
    .replace(/＄/g, '$')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/gm, ' ')
    .replace(/\|/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseNoteIntoSections(
  node: (typeof SEED_LEARNING_NODES)[number],
  markdown: string
): IndexedSection[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const usedHeadingIds = new Set<string>();
  const track = node.note_track || 'embodied-core';
  const isSpine = typeof node.spine_order === 'number';
  const tier = node.tier;
  const titleLower = normalizeIndexedText(node.title);
  const toolsLower = normalizeIndexedText(node.key_tools.join(' '));
  const allocateHeadingId = (text: string) => allocateUniqueHeadingId(text, usedHeadingIds);

  const rawSections: Array<{
    heading?: string;
    headingAnchor?: string;
    lines: string[];
  }> = [];

  let current: {
    heading?: string;
    headingAnchor?: string;
    lines: string[];
  } = { lines: [] };

  let fenceChar: string | null = null;
  let fenceLen = 0;
  let inDisplayMath = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!inDisplayMath) {
      const fenceMatch = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        if (!fenceChar) {
          fenceChar = marker[0];
          fenceLen = marker.length;
        } else if (
          marker[0] === fenceChar &&
          marker.length >= fenceLen &&
          !fenceMatch[2].trim()
        ) {
          fenceChar = null;
          fenceLen = 0;
        }
        current.lines.push(rawLine);
        continue;
      }
    }

    if (!fenceChar) {
      if (!inDisplayMath && trimmed.startsWith('$$')) {
        if (!(trimmed.endsWith('$$') && trimmed.length >= 4 && trimmed !== '$$')) {
          inDisplayMath = true;
        }
        current.lines.push(rawLine);
        continue;
      }
      if (inDisplayMath) {
        if (trimmed.endsWith('$$')) {
          inDisplayMath = false;
        }
        current.lines.push(rawLine);
        continue;
      }
    }

    if (!fenceChar && !inDisplayMath) {
      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        const level = hMatch[1].length;
        const headingText = hMatch[2].trim();
        const anchorId = allocateHeadingId(headingText);

        if (level === 2 || level === 3) {
          if (current.lines.length > 0 || current.heading) {
            rawSections.push(current);
          }
          current = {
            heading: headingText.replace(/`/g, ''),
            headingAnchor: anchorId,
            lines: [],
          };
          continue;
        }

        // h1 / h4 keep heading ID counter aligned with MarkdownNoteViewer
        current.lines.push(headingText);
        continue;
      }
    }

    current.lines.push(rawLine);
  }

  if (current.lines.length > 0 || current.heading) {
    rawSections.push(current);
  }

  const indexed: IndexedSection[] = [];
  for (const sec of rawSections) {
    const cleanText = stripMarkdownForSnippet(sec.lines.join('\n'));
    if (!cleanText && !sec.heading) continue;
    const headingClean = sec.heading ? stripMarkdownForSnippet(sec.heading) : undefined;
    const bodyText = cleanText || node.summary;
    indexed.push({
      node_id: node.node_id,
      title: node.title,
      titleLower,
      track,
      isSpine,
      tier,
      stage_name: node.stage_name,
      toolsLower,
      heading: headingClean,
      headingLower: headingClean ? normalizeIndexedText(headingClean) : '',
      headingAnchor: sec.headingAnchor,
      cleanText: bodyText,
      cleanTextLower: normalizeIndexedText(bodyText),
    });
  }

  if (indexed.length === 0) {
    indexed.push({
      node_id: node.node_id,
      title: node.title,
      titleLower,
      track,
      isSpine,
      tier,
      stage_name: node.stage_name,
      toolsLower,
      headingLower: '',
      cleanText: node.summary,
      cleanTextLower: normalizeIndexedText(node.summary),
    });
  }

  return indexed;
}

async function buildStudySearchIndex(): Promise<{
  sections: IndexedSection[];
  complete: boolean;
}> {
  const BATCH_SIZE = 24;
  const sectionsByNode: IndexedSection[][] = [];
  let complete = true;

  for (let i = 0; i < SEED_LEARNING_NODES.length; i += BATCH_SIZE) {
    const batch = SEED_LEARNING_NODES.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (node) => {
        const track = node.note_track || 'embodied-core';
        const isSpine = typeof node.spine_order === 'number';
        const tier = node.tier;
        if (!node.note_file) {
          return [
            {
              node_id: node.node_id,
              title: node.title,
              titleLower: normalizeIndexedText(node.title),
              track,
              isSpine,
              tier,
              stage_name: node.stage_name,
              toolsLower: normalizeIndexedText(node.key_tools.join(' ')),
              headingLower: '',
              cleanText: node.summary,
              cleanTextLower: normalizeIndexedText(node.summary),
            } satisfies IndexedSection,
          ];
        }

        const res = await getStudyNoteContentServer(track, node.note_file);
        if (!res.ok) {
          complete = false;
          return [
            {
              node_id: node.node_id,
              title: node.title,
              titleLower: normalizeIndexedText(node.title),
              track,
              isSpine,
              tier,
              stage_name: node.stage_name,
              toolsLower: normalizeIndexedText(node.key_tools.join(' ')),
              headingLower: '',
              cleanText: node.summary,
              cleanTextLower: normalizeIndexedText(node.summary),
            } satisfies IndexedSection,
          ];
        }

        return parseNoteIntoSections(node, res.content);
      })
    );
    sectionsByNode.push(...batchResults);
  }

  return { sections: sectionsByNode.flat(), complete };
}

function buildStudyNgramIndex(sections: IndexedSection[]): NgramIndex {
  const ngram = new NgramIndex(sections.length);
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    ngram.addDocument(i, `${sec.titleLower} ${sec.headingLower} ${sec.toolsLower} ${sec.cleanTextLower}`);
  }
  return ngram;
}

export async function getStudySearchIndex(): Promise<IndexedSection[]> {
  if (
    globalThis.__studySearchIndex &&
    globalThis.__studySearchIndexNodeCount === SEED_LEARNING_NODES.length
  ) {
    if (!globalThis.__studySearchNgramIndex) {
      globalThis.__studySearchNgramIndex = buildStudyNgramIndex(globalThis.__studySearchIndex);
    }
    return globalThis.__studySearchIndex;
  }
  if (!globalThis.__studySearchIndexPromise) {
    globalThis.__studySearchIndexPromise = buildStudySearchIndex()
      .then(({ sections, complete }) => {
        if (complete) {
          globalThis.__studySearchIndex = sections;
          globalThis.__studySearchNgramIndex = buildStudyNgramIndex(sections);
          globalThis.__studySearchQueryCache = new Map();
          globalThis.__studySearchIndexNodeCount = SEED_LEARNING_NODES.length;
        }
        return sections;
      })
      .finally(() => {
        globalThis.__studySearchIndexPromise = undefined;
      });
  }
  return globalThis.__studySearchIndexPromise;
}

function buildSnippet(
  cleanText: string,
  cleanTextLower: string,
  qLower: string,
  terms: string[]
): string {
  const maxLen = 136;
  if (cleanText.length <= maxLen) return cleanText;

  // Reuse already-normalized cleanTextLower (skipping expensive Unicode NFKC on every hit)
  const visibleNorm = cleanTextLower;
  const candidates = [qLower, ...terms];
  if (qLower === 'pi0') candidates.push('π0');
  else if (qLower === 'π0') candidates.push('pi0');
  else if (qLower === 'sim2real') candidates.push('sim-to-real');
  else if (qLower === 'sim-to-real') candidates.push('sim2real');
  else if (qLower === 'so101') candidates.push('so-101');

  let hitIdx = -1;
  let hitLen = qLower.length;
  for (const cand of candidates) {
    if (!cand) continue;
    const idx = visibleNorm.indexOf(cand);
    if (idx !== -1 && idx < cleanText.length) {
      hitIdx = idx;
      hitLen = cand.length;
      break;
    }
  }

  if (hitIdx === -1) {
    return `${cleanText.slice(0, maxLen).trim()}…`;
  }

  const before = 44;
  const start = Math.max(0, hitIdx - before);
  const end = Math.min(
    cleanText.length,
    Math.max(start + maxLen, hitIdx + hitLen + 60)
  );
  const prefix = start > 0 ? '…' : '';
  const suffix = end < cleanText.length ? '…' : '';
  return `${prefix}${cleanText.slice(start, end).trim()}${suffix}`;
}

export async function searchStudyNotes(
  rawQuery: string,
  rawLimit = 20
): Promise<StudySearchHit[]> {
  const q = rawQuery.trim().slice(0, 200);
  if (!q) return [];

  const limit = Math.min(50, Math.max(1, Math.floor(rawLimit) || 20));
  const qLower = normalizeQueryText(q);
  const terms = Array.from(new Set(qLower.split(/\s+/).filter(Boolean))).slice(
    0,
    10
  );

  const index = await getStudySearchIndex();
  const queryCache = globalThis.__studySearchQueryCache;
  const cacheKey = `${qLower}\0${limit}`;
  if (queryCache) {
    const cached = queryCache.get(cacheKey);
    if (cached) return cached;
  }

  const ngram = globalThis.__studySearchNgramIndex;
  // Candidate set via inverted n-gram index is a provable superset of all exact & multi-term matches
  const candidateIds =
    ngram && ngram.size === index.length
      ? ngram.candidatesForAllTerms(terms.length > 0 ? terms : [qLower])
      : null;

  const scored: Array<{ score: number; sec: IndexedSection }> = [];
  const totalIter = candidateIds ? candidateIds.length : index.length;

  for (let ci = 0; ci < totalIter; ci++) {
    const sec = index[candidateIds ? candidateIds[ci] : ci];
    let score = 0;

    const inTitle = sec.titleLower.includes(qLower);
    const inHeading = sec.headingLower.includes(qLower);
    const inTools = sec.toolsLower.includes(qLower);
    const inBody = sec.cleanTextLower.includes(qLower);

    if (inTitle || inHeading || inTools || inBody) {
      if (inTitle) score += 60;
      if (inHeading) score += 50;
      if (inTools) score += 35;
      if (inBody) {
        score += 25;
        // Count up to 4 occurrences for density bonus
        let pos = 0;
        let occ = 0;
        while (occ < 4) {
          const found = sec.cleanTextLower.indexOf(qLower, pos);
          if (found === -1) break;
          occ++;
          pos = found + qLower.length;
        }
        score += occ * 3;
      }
    } else if (terms.length > 1) {
      if (
        terms.every(
          (t) =>
            sec.cleanTextLower.includes(t) ||
            sec.headingLower.includes(t) ||
            sec.titleLower.includes(t) ||
            sec.toolsLower.includes(t)
        )
      ) {
        score += 18;
        for (const t of terms) {
          if (sec.headingLower.includes(t)) score += 8;
          if (sec.titleLower.includes(t)) score += 6;
        }
      }
    }

    if (score > 0) {
      if (sec.track === 'embodied-core') {
        score += inTitle ? 24 : inHeading ? 14 : 8;
      } else if (sec.isSpine) {
        score += 5;
      }
      if (sec.tier === 'elective') {
        score = Math.max(1, score - 12);
      }
      scored.push({ score, sec });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  // Cap primary pass at 2 sections per node_id so diverse chapters surface first
  const primary: StudySearchHit[] = [];
  const overflow: StudySearchHit[] = [];
  const perNodeCount = new Map<string, number>();

  for (const { sec } of scored) {
    const count = perNodeCount.get(sec.node_id) || 0;
    const hit: StudySearchHit = {
      node_id: sec.node_id,
      title: sec.title,
      track: sec.track,
      stage_name: sec.stage_name,
      ...(sec.heading ? { heading: sec.heading } : {}),
      ...(sec.headingAnchor ? { headingAnchor: sec.headingAnchor } : {}),
      snippet: buildSnippet(sec.cleanText, sec.cleanTextLower, qLower, terms),
    };

    if (count < 2) {
      perNodeCount.set(sec.node_id, count + 1);
      primary.push(hit);
      if (primary.length >= limit) break;
    } else if (overflow.length < limit) {
      overflow.push(hit);
    }
  }

  const results =
    primary.length >= limit
      ? primary.slice(0, limit)
      : [...primary, ...overflow].slice(0, limit);

  if (queryCache) {
    if (queryCache.size >= MAX_STUDY_QUERY_CACHE) {
      const oldest = queryCache.keys().next().value;
      if (oldest !== undefined) queryCache.delete(oldest);
    }
    queryCache.set(cacheKey, results);
  }
  return results;
}
