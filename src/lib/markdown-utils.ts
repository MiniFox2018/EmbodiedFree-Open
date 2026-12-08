/**
 * Shared Markdown heading slugifier, collision-free heading ID allocator,
 * and robotics/bilingual NFKC search text normalizer.
 */

export function slugifyHeading(raw: string): string {
  const clean = raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*$\\]/g, '')
    .trim()
    .toLowerCase();
  const slug = clean
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^sec-/, '');
  return slug ? `sec-${slug}` : 'sec-heading';
}

/**
 * Allocates a heading anchor ID guaranteed to be unique within `usedIds`.
 * Preserves `sec-foo`, `sec-foo-2`, ... numbering while preventing collisions
 * when a document contains both `# Foo`, `# Foo 2`, and a second `# Foo`.
 */
export function allocateUniqueHeadingId(raw: string, usedIds: Set<string>): string {
  const base = slugifyHeading(raw);
  if (!usedIds.has(base)) {
    usedIds.add(base);
    return base;
  }
  let suffix = 2;
  while (usedIds.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  const id = `${base}-${suffix}`;
  usedIds.add(id);
  return id;
}

export function normalizeSearchQueryText(raw: string): string {
  return (raw || '').normalize('NFKC').toLowerCase().trim();
}

/**
 * Normalizes indexed text via Unicode NFKC + lowercase and appends canonical
 * robotics synonym forms (`π0`/`pi0`, `sim2real`/`sim-to-real`, `so101`/`so-101`,
 * `ros2`/`ros 2`) so bilingual & technical queries match bidirectionally.
 */
export function normalizeSearchIndexedText(raw: string): string {
  const base = (raw || '').normalize('NFKC').toLowerCase();
  const extras: string[] = [];
  if (/sim[-_\s]*to[-_\s]*real/.test(base)) extras.push('sim2real');
  if (/\bsim2real\b/.test(base)) extras.push('sim-to-real');
  if (/π_?0(?![0-9a-z])/.test(base)) extras.push('pi0', 'pi_0');
  if (/\bpi_?0\b/.test(base)) extras.push('π0', 'pi0');
  if (/\bso-101\b/.test(base)) extras.push('so101');
  if (/\bso101\b/.test(base)) extras.push('so-101');
  if (/\bros\s+2\b/.test(base)) extras.push('ros2');
  if (/\bros2\b/.test(base)) extras.push('ros 2');
  return extras.length > 0 ? `${base} ${extras.join(' ')}` : base;
}
