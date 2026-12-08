import { LEGACY_LEARNING_NODE_MAP } from '@/lib/learning-helpers';

export interface StudyProgressData {
  version: 1;
  updatedAt: string;
  /** Permanently stored completed learning node IDs (e.g. emb-01, py-03). */
  completedNodes: string[];
  /** Permanently stored node IDs whose interactive Pyodide lab succeeded. */
  verifiedLabs: string[];
}

export interface StudyProgressDelta {
  initialCompleted?: string[];
  initialVerifiedLabs?: string[];
  addCompleted?: string[];
  removeCompleted?: string[];
  setCompleted?: string[];
  addVerifiedLabs?: string[];
  removeVerifiedLabs?: string[];
  setVerifiedLabs?: string[];
}

const MAX_STUDY_NODE_IDS = 1000;

export function createDefaultStudyProgress(nowIso = new Date().toISOString()): StudyProgressData {
  return {
    version: 1,
    updatedAt: nowIso,
    completedNodes: [],
    verifiedLabs: [],
  };
}

export function sanitizeStudyNodeId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/[\r\n\0]/g, '');
  if (!cleaned || cleaned.length > 120) return '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(cleaned)) return '';
  return Object.prototype.hasOwnProperty.call(LEGACY_LEARNING_NODE_MAP, cleaned)
    ? LEGACY_LEARNING_NODE_MAP[cleaned]
    : cleaned;
}

export function sanitizeStudyNodeList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const id = sanitizeStudyNodeId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_STUDY_NODE_IDS) break;
  }
  return out;
}
