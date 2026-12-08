export function normalizeCuratedUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) {
      if (/^utm_/i.test(k) || ['spm', 'from', 'fbclid', 'gclid'].includes(k.toLowerCase())) {
        u.searchParams.delete(k);
      }
    }
    u.searchParams.sort();
    const isHttp = u.protocol === 'http:' || u.protocol === 'https:';
    const proto = isHttp ? 'https:' : u.protocol.toLowerCase();
    // Normalize http -> https BEFORE reading host/port so :443 is stripped on first pass (idempotence).
    if (isHttp && u.protocol === 'http:') {
      u.protocol = 'https:';
    }
    let hostname = u.hostname.toLowerCase().replace(/^(?:www\.)+/, '');
    if (hostname === 'twitter.com' || hostname === 'mobile.twitter.com' || hostname === 'mobile.x.com') {
      hostname = 'x.com';
    }
    const port = u.port && !(proto === 'https:' && u.port === '443') ? `:${u.port}` : '';
    const host = `${hostname}${port}`;
    let cleanPath = u.pathname.replace(/\/+$/, '') || '/';
    if (hostname === 'arxiv.org') {
      const arxivMatch = cleanPath.match(/^\/(?:abs|pdf)\/([0-9]{4}\.[0-9]{4,5}|[a-z-]+\/[0-9]{7})(?:v\d+)?(?:\.pdf)?$/i);
      if (arxivMatch) {
        cleanPath = `/abs/${arxivMatch[1]}`;
      }
    }
    const qs = u.searchParams.toString();
    return `${proto}//${host}${cleanPath}${qs ? `?${qs}` : ''}`;
  } catch {
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
}
