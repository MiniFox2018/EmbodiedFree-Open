/* ============================================================================
 * Embodied AI & Robotics Bilingual Glossary, Metadata Parser & MT Rectifier
 * Pure TypeScript (Client + Server safe, zero Node built-ins)
 * ============================================================================ */

export interface ParsedAcademicSummary {
  venue?: string;
  institution?: string;
  authors?: string;
  acceptanceNote?: string;
  citations?: number;
  cleanAbstract: string;
}

const STRUCTURED_KEY_RE =
  /^(期刊\/会议|期刊|备注\/录用|备注|出处|机构|作者|被引|OA PDF|PDF|GitHub)[：:]\s*(.+)$/i;

/**
 * Strips raw Markdown formatting (ATX headings, inline code backticks, bold/italic
 * markers, link syntax, and leading list hyphens) for clean plain-text card rendering
 * without disturbing LaTeX `$...$` formulas or hashtags like `#embodied` / `(#123)`.
 */
export function stripMarkdownSyntax(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(^|\s)#{1,6}\s+/gm, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '· ')
    .replace(/\s+-\s+(?=[A-Z\u4e00-\u9fff])/g, ' · ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Splits structured collector metadata (`期刊/会议：... · 机构：... · 作者：...`)
 * from the readable abstract body so cards can render crisp metadata chips
 * and translate only the clean academic abstract.
 */
export function parseAcademicSummaryBlock(raw: string): ParsedAcademicSummary {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { cleanAbstract: '' };
  }

  let venue: string | undefined;
  let institution: string | undefined;
  let authors: string | undefined;
  let acceptanceNote: string | undefined;
  let citations: number | undefined;

  // Split on double newline if present; otherwise inspect leading ` · `-joined segment
  const paragraphs = trimmed.split(/\n{2,}/);
  let bodyParagraphs = paragraphs;

  const tryParseMetaLine = (line: string): { matchedCount: number; remainder: string } => {
    const tokens = line.split(/\s+·\s+/);
    let matchedCount = 0;
    const leftover: string[] = [];

    for (const tok of tokens) {
      const m = tok.trim().match(STRUCTURED_KEY_RE);
      if (!m) {
        leftover.push(tok);
        continue;
      }
      matchedCount++;
      const key = m[1].toLowerCase();
      const val = m[2].trim();
      if (key === '期刊/会议' || key === '期刊' || key === '出处') {
        venue = venue || val;
      } else if (key === '机构') {
        institution = institution || val;
      } else if (key === '作者') {
        authors = authors || val;
      } else if (key === '备注' || key === '备注/录用') {
        acceptanceNote = acceptanceNote || val;
      } else if (key === '被引') {
        const n = Number.parseInt(val, 10);
        if (Number.isFinite(n) && n > 0) citations = n;
      }
      // OA PDF / PDF / GitHub URLs are already rendered as footer action buttons
    }

    return { matchedCount, remainder: leftover.join(' · ').trim() };
  };

  if (paragraphs.length >= 2) {
    const firstCheck = tryParseMetaLine(paragraphs[0]);
    if (firstCheck.matchedCount >= 1) {
      bodyParagraphs = [
        ...(firstCheck.remainder ? [firstCheck.remainder] : []),
        ...paragraphs.slice(1),
      ];
    }
  } else {
    // smartCut(620) may collapse `\n\n` into single space; check if prefix starts with a structured key
    if (/^(?:期刊\/会议|期刊|备注\/录用|备注|出处|机构|作者)[：:]/.test(trimmed)) {
      const parts = trimmed.split(/\s+·\s+/);
      const nonMetaStart = parts.findIndex((seg, idx) => {
        if (idx === 0) return false;
        return !STRUCTURED_KEY_RE.test(seg.trim());
      });

      if (nonMetaStart === -1) {
        tryParseMetaLine(trimmed);
        bodyParagraphs = [];
      } else {
        // Last meta token might have the first sentence of the abstract glued after a URL or author list
        const metaTokens = parts.slice(0, nonMetaStart);
        const lastMeta = metaTokens[metaTokens.length - 1];
        const urlTailMatch = lastMeta.match(
          /^((?:OA PDF|PDF|GitHub)[：:]\s*https?:\/\/\S+)\s+([\s\S]+)$/i
        );
        if (urlTailMatch) {
          metaTokens[metaTokens.length - 1] = urlTailMatch[1];
          tryParseMetaLine(metaTokens.join(' · '));
          bodyParagraphs = [
            urlTailMatch[2],
            ...parts.slice(nonMetaStart),
          ];
        } else {
          const authorTailMatch = lastMeta.match(
            /^(作者[：:][^\n]{2,95}?(?:et al\.|[A-Z][a-z]+\s+[A-Z][a-z]+))\s+([A-Z][\s\S]{35,})$/
          );
          if (authorTailMatch) {
            metaTokens[metaTokens.length - 1] = authorTailMatch[1];
            tryParseMetaLine(metaTokens.join(' · '));
            bodyParagraphs = [
              authorTailMatch[2],
              ...parts.slice(nonMetaStart),
            ];
          } else {
            tryParseMetaLine(metaTokens.join(' · '));
            bodyParagraphs = [parts.slice(nonMetaStart).join(' · ')];
          }
        }
      }
    }
  }

  const cleanAbstract = stripMarkdownSyntax(
    bodyParagraphs
      .join(' ')
      .replace(/\b(?:OA PDF|PDF|GitHub)[：:]\s*https?:\/\/\S+/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
  );

  return {
    venue,
    institution,
    authors,
    acceptanceNote,
    citations,
    cleanAbstract: cleanAbstract || stripMarkdownSyntax(trimmed),
  };
}

/**
 * Trims long academic abstracts at a complete sentence boundary (`<= maxChars`)
 * so neither UI excerpts nor translation batches ever cut off mid-clause.
 */
export function trimToCompleteSentence(text: string, maxChars = 680): {
  excerpt: string;
  hasMore: boolean;
} {
  const clean = (text || '').trim();
  if (clean.length <= maxChars) {
    return { excerpt: clean, hasMore: false };
  }
  const windowStr = clean.slice(0, maxChars);
  // Find the last sentence-ending punctuation followed by space or end
  const lastPeriod = Math.max(
    windowStr.lastIndexOf('. '),
    windowStr.lastIndexOf('! '),
    windowStr.lastIndexOf('? '),
    windowStr.lastIndexOf('。'),
    windowStr.lastIndexOf('；')
  );
  if (lastPeriod >= Math.floor(maxChars * 0.45)) {
    return {
      excerpt: windowStr.slice(0, lastPeriod + 1).trim(),
      hasMore: true,
    };
  }
  const lastSpace = windowStr.lastIndexOf(' ');
  return {
    excerpt: (lastSpace > 200 ? windowStr.slice(0, lastSpace) : windowStr).trim() + '…',
    hasMore: true,
  };
}

/**
 * Returns true when text is primarily English academic prose/title needing Chinese translation.
 */
export function isPredominantlyEnglish(text: string): boolean {
  const s = (text || '').trim();
  if (s.length < 12) return false;
  const enWords = s.match(/[A-Za-z]{3,}/g) || [];
  if (enWords.length < 3) return false;
  const zhChars = s.match(/[\u4e00-\u9fff]/g) || [];
  return zhChars.length < s.length * 0.16;
}

export interface BilingualGlossaryChip {
  en: string;
  zh: string;
}

const ROBOTICS_GLOSSARY_RULES: Array<{
  re: RegExp;
  en: string;
  zh: string;
}> = [
  { re: /\b(?:vision-language-action|\bvla\b|openvla)\b/i, en: 'VLA', zh: '视觉-语言-动作' },
  { re: /\bdiffusion\s+polic(?:y|ies)\b/i, en: 'Diffusion Policy', zh: '扩散动作策略' },
  { re: /\bflow\s+matching\b/i, en: 'Flow Matching', zh: '连续流匹配' },
  { re: /\baction\s+chunk(?:ing)?\b/i, en: 'Action Chunking', zh: '动作分块预测' },
  { re: /\bsim-to-real|\bsim2real\b/i, en: 'Sim-to-Real', zh: '虚实迁移' },
  { re: /\bwhole-body\s+(?:control|loco-manipulation)|\bwbc\b/i, en: 'WBC', zh: '全身协同控制' },
  { re: /\bloco-manipulation\b/i, en: 'Loco-Manipulation', zh: '全身移动操作' },
  { re: /\bmodel\s+predictive\s+control|\bmpc\b/i, en: 'MPC', zh: '模型预测控制' },
  { re: /\bvisuotactile|gelsight|\bdigit\b/i, en: 'Visuotactile', zh: '视触觉融合' },
  { re: /\btactile\s+(?:sensing|sensor|representation|feedback)\b/i, en: 'Tactile', zh: '触觉感知表征' },
  { re: /\bdexterous\s+(?:hand|hands|manipulation|grasping)|in-hand\s+manipulation\b/i, en: 'Dexterous', zh: '多指灵巧操作' },
  { re: /\bteleoperation|\bteleop\b/i, en: 'Teleop', zh: '真机遥操作' },
  { re: /\bcross-embodiment\b/i, en: 'Cross-Embodiment', zh: '跨本体泛化' },
  { re: /\bprivileged\s+(?:teacher|distillation|learning)|teacher-student\b/i, en: 'Teacher-Student', zh: '特权师生蒸馏' },
  { re: /\b3d\s+scene\s+graphs?\b/i, en: '3D Scene Graph', zh: '三维语义场景图' },
  { re: /\bfactor\s+graphs?\b/i, en: 'Factor Graph', zh: '因子图优化' },
  { re: /\bgaussian\s+splatting|3dgs\b/i, en: '3DGS', zh: '三维高斯泼溅' },
  { re: /\bvisual-inertial|vio\b|\bslam\b/i, en: 'VIO / SLAM', zh: '视觉惯性建图定位' },
  { re: /\bcontact-implicit|contact-rich\b/i, en: 'Contact-Rich', zh: '富接触动力学' },
  { re: /\bpropriocept(?:ion|ive)\b/i, en: 'Proprioception', zh: '关节本体感受' },
  { re: /\bsoft\s+robot(?:s|ics)?|continuum\s+robot\b/i, en: 'Soft Robotics', zh: '软体与连续体机构' },
  { re: /\bimpedance\s+control|compliant\b/i, en: 'Impedance', zh: '柔顺阻抗控制' },
  { re: /\bworld\s+models?\b/i, en: 'World Model', zh: '物理世界模型' },
  { re: /\bbenchmark|dataset\b/i, en: 'Benchmark', zh: '数据集与评测基准' },
];

export function extractKeyRoboticsTerms(
  title: string,
  abstractText = '',
  maxChips = 4
): BilingualGlossaryChip[] {
  const hay = `${title} ${abstractText}`;
  const out: BilingualGlossaryChip[] = [];
  for (const rule of ROBOTICS_GLOSSARY_RULES) {
    if (rule.re.test(hay)) {
      out.push({ en: rule.en, zh: rule.zh });
      if (out.length >= maxChips) break;
    }
  }
  return out;
}

/**
 * Domain terminology post-processor that corrects common neural MT mistranslations
 * in robotics & Embodied AI titles/abstracts (e.g. "操纵" -> "操作", "地面实况" -> "真值").
 */
export function rectifyRoboticsTranslation(zhText: string, enSource = ''): string {
  if (!zhText) return zhText;
  let out = zhText.trim();

  out = out
    .replace(/地面实况|地面真相|地面真值/g, '真值')
    .replace(/本体感觉/g, '本体感受')
    .replace(/终端执行器|末端效应器/g, '末端执行器')
    .replace(/灵巧的机器人手|灵巧机器人手/g, '多指灵巧手')
    .replace(/(灵巧|机器人|双臂|单臂|移动|全身|物体|接触|柔顺|手内|桌面)操纵/g, '$1操作')
    .replace(/操纵(策略|任务|技能|基准|轨迹|数据集)/g, '操作$1')
    .replace(/从模拟到真实|从仿真到真实|模拟到现实|仿真到现实/g, 'Sim-to-Real 虚实迁移')
    .replace(/视觉\s*[-—–]?\s*语言\s*[-—–]?\s*(?:行动|行为)/g, '视觉-语言-动作')
    .replace(/动作分块化/g, '动作分块')
    .replace(/全身运动控制/g, '全身运动控制 (WBC)');

  if (/\brollouts?\b/i.test(enSource)) {
    out = out.replace(/推出(?=次数|轨迹|数据|采样)/g, '策略推演 (Rollout) ');
  }
  if (/\bvla\b|vision-language-action/i.test(enSource) && /视觉-语言-动作/.test(out) && !/\bVLA\b/.test(out)) {
    out = out.replace(/视觉-语言-动作/, '视觉-语言-动作 (VLA)');
  }

  return out;
}
