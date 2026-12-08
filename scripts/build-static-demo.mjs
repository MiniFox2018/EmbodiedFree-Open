import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const STATIC_API_DIR = path.join(ROOT, 'public', 'static-api');
const STASH_DIR = path.join(ROOT, '.static-stash');
const OUT_DIR = path.join(ROOT, 'out');
const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? '/EmbodiedFree-Open').replace(/\/+$/, '');
const DUMP_PORT = Number(process.env.STATIC_DUMP_PORT || 3019);
const ORIGIN = `http://127.0.0.1:${DUMP_PORT}`;

const TRACK_LABELS = {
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

const STATIC_HOME_PAGE = `import React, { Suspense } from 'react';
import { ConsoleClient } from '@/components/ConsoleClient';
import { buildAllUnifiedSources } from '@/lib/digest/data/sources-catalog';

const DEFAULT_UNIFIED_SOURCES_COUNT = buildAllUnifiedSources().length;

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-950 font-mono text-xs font-extrabold text-[#007F83]">
          ✦ LAUNCHING EMBODIEDFREE ATOMIC PORTAL...
        </div>
      }
    >
      <ConsoleClient initialSourcesCount={DEFAULT_UNIFIED_SOURCES_COUNT} />
    </Suspense>
  );
}
`;

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJsonFile(relPath, data) {
  const full = path.join(STATIC_API_DIR, relPath);
  ensureDir(path.dirname(full));
  fs.writeFileSync(full, JSON.stringify(data), 'utf8');
}

function runCmd(cmd, args, env = {}) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

async function fetchJson(endpoint) {
  const res = await fetch(`${ORIGIN}${endpoint}`);
  if (!res.ok) {
    throw new Error(`GET ${endpoint} failed: HTTP ${res.status}`);
  }
  return res.json();
}

async function waitForServer(timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${ORIGIN}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for temporary Next.js server on ${ORIGIN}`);
}

function copyMarkdownFiles(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return 0;
  let count = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      count += copyMarkdownFiles(srcPath, destPath);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      ensureDir(path.dirname(destPath));
      fs.copyFileSync(srcPath, destPath);
      count++;
    }
  }
  return count;
}

function buildStaticTwitterStore() {
  const twDir = path.join(ROOT, 'data', 'twitter');
  const manifest = JSON.parse(fs.readFileSync(path.join(twDir, 'twitter-stream.json'), 'utf8'));
  const tweetsByKey = {};
  let maxDay = '2026-12-08';

  for (const name of fs.readdirSync(twDir).sort()) {
    if (!/^tweets-\d{4}-\d{2}\.json$/.test(name)) continue;
    const shard = JSON.parse(fs.readFileSync(path.join(twDir, name), 'utf8'));
    for (const [k, tweet] of Object.entries(shard.tweetsByKey || {})) {
      tweetsByKey[k] = tweet;
      const ts = tweet.createdTimestamp || Date.parse(tweet.createdAt || '');
      if (Number.isFinite(ts) && ts > 0) {
        const d = new Date(ts + 8 * 3600 * 1000);
        const bjDay = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        if (bjDay > maxDay) maxDay = bjDay;
      }
    }
  }

  writeJsonFile('twitter/store.json', {
    ...manifest,
    tweetsByKey,
    snapshotDay: maxDay,
  });
  console.log(`[static-demo] twitter/store.json: ${manifest.accounts.length} accounts, ${Object.keys(tweetsByKey).length} tweets (snapshotDay=${maxDay})`);
}

async function dumpDynamicApiSnapshots() {
  // 1. Ensure normal full-stack build exists so we can boot temporary server to dump exact JSON
  if (process.env.SKIP_SERVER_BUILD !== '1' || !fs.existsSync(path.join(ROOT, '.next', 'BUILD_ID'))) {
    console.log('[static-demo] Step 1/4: Building full-stack server to dump exact API snapshots...');
    runCmd('npx', ['next', 'build'], { STATIC_DEMO: '0', NEXT_PUBLIC_STATIC_DEMO: '0' });
  }

  console.log(`[static-demo] Step 2/4: Starting temporary Next.js server on ${ORIGIN}...`);
  const nextBin = path.join(ROOT, 'node_modules', '.bin', 'next');
  const srv = spawn(nextBin, ['start', '--hostname', '127.0.0.1', '--port', String(DUMP_PORT)], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ALLOW_STATIC_DUMP: '1',
      EMBODIED_ADMIN_TOKEN: '',
    },
  });

  let srvStderr = '';
  srv.stderr.on('data', (chunk) => {
    srvStderr += chunk.toString();
  });

  try {
    await waitForServer();

    fs.rmSync(STATIC_API_DIR, { recursive: true, force: true });
    ensureDir(STATIC_API_DIR);

    const [hub, sources, curated, studyIndex] = await Promise.all([
      fetchJson('/api/digest/hub'),
      fetchJson('/api/digest/sources'),
      fetchJson('/api/curated'),
      fetchJson('/api/study/search?dump=1'),
    ]);

    // Sanitize dataDir in static hub snapshot so no build host absolute path ever leaks
    if (hub && typeof hub === 'object') {
      hub.dataDir = 'data/ (GitHub Pages Read-Only Snapshot)';
    }
    // Keep client Cmd+K search index compact (~3 MB instead of 11+ MB) while preserving full titles/headings/tools
    const compactStudyIndex = Array.isArray(studyIndex)
      ? studyIndex.map((sec) => ({
          ...sec,
          cleanText:
            typeof sec.cleanText === 'string' && sec.cleanText.length > 480
              ? sec.cleanText.slice(0, 480)
              : sec.cleanText,
        }))
      : [];
    writeJsonFile('digest/hub.json', hub);
    writeJsonFile('digest/sources.json', sources);
    writeJsonFile('curated.json', curated);
    writeJsonFile('study/search-index.json', compactStudyIndex);
    console.log(
      `[static-demo] Dumped hub (${hub.bots?.length} bots), sources (${sources.sources?.length}), curated (${curated.items?.length}), studyIndex (${compactStudyIndex.length} sections)`
    );

    for (const ch of ['rss', 'news', 'ghtrend', 'stars']) {
      const latest = await fetchJson(`/api/digest/channel/${ch}`);
      writeJsonFile(`digest/channel/${ch}/latest.json`, latest);

      if (ch === 'rss') {
        const recent = await fetchJson('/api/digest/channel/rss?view=recent');
        writeJsonFile('digest/channel/rss/recent.json', recent);
      }

      if (ch !== 'stars' && Array.isArray(latest.dates)) {
        for (const d of latest.dates) {
          if (!d?.day) continue;
          const query =
            ch === 'rss'
              ? `?day=${encodeURIComponent(d.day)}&view=day`
              : `?day=${encodeURIComponent(d.day)}`;
          const byDay = await fetchJson(`/api/digest/channel/${ch}${query}`);
          writeJsonFile(`digest/channel/${ch}/day-${d.day}.json`, byDay);
        }
        console.log(`[static-demo] Dumped channel/${ch}: latest + ${latest.dates.length} daily snapshots`);
      } else {
        console.log(`[static-demo] Dumped channel/${ch}: latest`);
      }
    }

    buildStaticTwitterStore();

    let mdCount = 0;
    for (const [track, relDir] of Object.entries(TRACK_LABELS)) {
      const srcDir = path.join(ROOT, ...relDir.split('/'));
      const destDir = path.join(STATIC_API_DIR, 'study', 'notes', track);
      mdCount += copyMarkdownFiles(srcDir, destDir);
    }
    console.log(`[static-demo] Copied ${mdCount} lecture Markdown files to public/static-api/study/notes/`);
  } catch (err) {
    if (srvStderr) console.error(srvStderr);
    throw err;
  } finally {
    srv.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    try {
      srv.kill('SIGKILL');
    } catch {
      // already exited
    }
  }
}

function buildStaticExport() {
  console.log(`[static-demo] Step 3/4: Exporting Next.js static site (basePath="${BASE_PATH}")...`);
  const toStash = [
    'src/app/api',
    'src/middleware.ts',
    'src/app/robots.ts',
    'src/app/sitemap.ts',
    'src/app/page.tsx',
  ];

  fs.rmSync(STASH_DIR, { recursive: true, force: true });
  ensureDir(STASH_DIR);

  const stashed = [];
  try {
    for (const rel of toStash) {
      const src = path.join(ROOT, rel);
      if (!fs.existsSync(src)) continue;
      const dst = path.join(STASH_DIR, rel);
      ensureDir(path.dirname(dst));
      fs.renameSync(src, dst);
      stashed.push({ src, dst });
    }

    // Write static-export compatible home page
    fs.writeFileSync(path.join(ROOT, 'src/app/page.tsx'), STATIC_HOME_PAGE, 'utf8');

    // Clear stale .next cache before export
    fs.rmSync(path.join(ROOT, '.next'), { recursive: true, force: true });
    fs.rmSync(OUT_DIR, { recursive: true, force: true });

    runCmd('npx', ['next', 'build'], {
      STATIC_DEMO: '1',
      NEXT_PUBLIC_STATIC_DEMO: '1',
      NEXT_PUBLIC_BASE_PATH: BASE_PATH,
    });

    // GitHub Pages requires .nojekyll so _next/ assets are served
    fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '', 'utf8');
    console.log(`[static-demo] Step 4/4: Static export complete at ${OUT_DIR}`);
  } finally {
    // Always restore original full-stack files
    if (fs.existsSync(path.join(ROOT, 'src/app/page.tsx'))) {
      fs.rmSync(path.join(ROOT, 'src/app/page.tsx'), { force: true });
    }
    for (const { src, dst } of stashed.reverse()) {
      ensureDir(path.dirname(src));
      fs.renameSync(dst, src);
    }
    fs.rmSync(STASH_DIR, { recursive: true, force: true });
  }
}

async function main() {
  await dumpDynamicApiSnapshots();
  buildStaticExport();
}

main().catch((err) => {
  console.error('[static-demo] FAILED:', err);
  process.exit(1);
});
