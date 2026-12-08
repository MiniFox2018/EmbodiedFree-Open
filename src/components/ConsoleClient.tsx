'use client';

import { normalizeCuratedUrl } from '@/lib/url-normalize';
import { isRetiredXRssCopy } from '@/lib/digest/rss-x-retirement';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import {
  LEGACY_LEARNING_NODE_MAP,
  resolveValidLearningNodeId,
  sanitizeCompletedNodeIds,
} from '@/lib/learning-helpers';
import { useStudyProgress } from '@/lib/study-progress/client';
import {
  CuratedItem,
  getNodeTrackFilter,
  LearningNode,
  LearningTrackFilter,
  matchesLearningTrackFilter,
  MatrixLayer,
  NavMode,
  SourcePlatform,
} from '@/lib/types';
import { TopNavBar } from './layout/TopNavBar';
import { LeftFilterSidebar } from './layout/LeftFilterSidebar';
import {
  CHANNELS_META,
  FRONTIER_CHANNEL_ORDER,
} from '@/lib/digest/channels-meta';
import type { DigestChannelId, FeedSubView, UnifiedSourceItem } from '@/lib/digest/types';
import { WorkspaceErrorBoundary } from './ui/WorkspaceErrorBoundary';

let seedModulePromise: Promise<typeof import('@/lib/seed-data')> | null = null;
function loadSeedModule() {
  if (!seedModulePromise) {
    seedModulePromise = import('@/lib/seed-data').catch((err) => {
      seedModulePromise = null;
      throw err;
    });
  }
  return seedModulePromise;
}

type CatalogBundle = {
  buildAllUnifiedSources: typeof import('@/lib/digest/data/sources-catalog').buildAllUnifiedSources;
  findDigestSource: typeof import('@/lib/academic-taxonomy').findDigestSource;
};

let catalogBundlePromise: Promise<CatalogBundle> | null = null;
function loadCatalogBundle() {
  if (!catalogBundlePromise) {
    catalogBundlePromise = Promise.all([
      import('@/lib/digest/data/sources-catalog'),
      import('@/lib/academic-taxonomy'),
    ])
      .then(([cat, tax]) => ({
        buildAllUnifiedSources: cat.buildAllUnifiedSources,
        findDigestSource: tax.findDigestSource,
      }))
      .catch((err) => {
        catalogBundlePromise = null;
        throw err;
      });
  }
  return catalogBundlePromise;
}

function WorkspaceSkeleton({ label }: { label: string }) {
  return (
    <div className="brutalist-shadow rounded-2xl border-2 border-slate-800 bg-slate-900 p-10 text-center">
      <Loader2 className="mx-auto mb-2.5 h-6 w-6 animate-spin text-[#007F83]" />
      <p className="font-mono text-xs font-extrabold text-slate-300">{label}</p>
    </div>
  );
}

type TechTreeCanvasBaseProps = React.ComponentProps<
  typeof import('./learning/TechTreeCanvas').TechTreeCanvas
>;
type TechTreeCanvasCompatProps = TechTreeCanvasBaseProps & {
  scrollToHeading?: string | null;
  onSetCompletedNodeIds?: (ids: string[]) => void;
};

const TodayHubView = dynamic(
  () => import('./digest/views/TodayHubView').then((m) => m.TodayHubView),
  { loading: () => <WorkspaceSkeleton label="✦ 正在装配 4 路具身前沿情报总控台..." /> }
);

const DigestWorkspace = dynamic(
  () => import('./digest/views/DigestWorkspace').then((m) => m.DigestWorkspace),
  { loading: () => <WorkspaceSkeleton label="✦ 正在打开 Digest 频道工作台..." /> }
);

const DigestSourcesPanel = dynamic(
  () => import('./sources/DigestSourcesPanel').then((m) => m.DigestSourcesPanel),
  { loading: () => <WorkspaceSkeleton label="✦ 正在加载融合信源矩阵（顶刊 / 顶会 / 综述 / 开源）..." /> }
);

const TechTreeCanvas = dynamic<TechTreeCanvasCompatProps>(
  () =>
    import('./learning/TechTreeCanvas').then(
      (m) => m.TechTreeCanvas as React.ComponentType<TechTreeCanvasCompatProps>
    ),
  { loading: () => <WorkspaceSkeleton label="✦ 正在展开具身知识科技树与讲义阅读器..." /> }
);

const TwitterStreamView = dynamic(
  () => import('./twitter/TwitterStreamView').then((m) => m.TwitterStreamView),
  { loading: () => <WorkspaceSkeleton label="✦ 正在连接推特实时信息流工作台..." /> }
);

const SubmitSourceModal = dynamic(
  () => import('./modals/SubmitSourceModal').then((m) => m.SubmitSourceModal),
  { ssr: false }
);

const CommandSearchModal = dynamic(
  () => import('./modals/CommandSearchModal').then((m) => m.CommandSearchModal),
  { ssr: false }
);

const STORAGE_KEYS = {
  ITEMS: 'embodiedfree_custom_items_v1',
  UPVOTED_ITEMS: 'embodiedfree_upvoted_items_v1',
};

const VALID_MODES: NavMode[] = ['feed', 'twitter', 'learning'];
const VALID_SUBVIEWS: FeedSubView[] = ['today', ...FRONTIER_CHANNEL_ORDER, 'sources'];
const SOURCE_FILTER_CHANNELS = new Set<FeedSubView>([
  'rss',
  'news',
  'ghtrend',
]);
const VALID_PLATFORMS = new Set<SourcePlatform>([
  'GitHub',
  'arXiv',
  'WeChat_MP',
  'Zhihu',
  'Official_Site',
  'Video_Channel',
  'Community',
]);
const VALID_LAYERS: MatrixLayer[] = [
  'academic_open',
  'social_geek',
  'industry_oem',
];
const VALID_TRACKS: LearningTrackFilter[] = [
  'spine',
  'embodied',
  'python',
  'cpp',
  'cs',
  'ds',
  'ai',
  'llm-base',
  'llm-eng',
  'agent',
  'all',
];

type DigestSourceFilter = { key: string; name?: string };

function openHttpUrl(url?: string): boolean {
  const target = url?.trim();
  if (!target || !/^https?:\/\//i.test(target)) return false;
  window.open(target, '_blank', 'noopener,noreferrer');
  return true;
}

function parseQueryParams(
  params: { get: (k: string) => string | null },
  learningNodes: ReadonlyArray<LearningNode>
) {
  const rawModeParam = params.get('mode');
  const channelParam = params.get('channel') as FeedSubView | null;
  const dayParam = params.get('day');
  const source = params.get('source');
  const layerParam = params.get('layer') as MatrixLayer | null;
  const platformParam = params.get('platform');
  const nodeParam = params.get('node');
  const trackParam = params.get('track') as LearningTrackFilter | null;
  const twitterAccountParam = params.get('account');
  const twitterAccount =
    twitterAccountParam && /^[A-Za-z0-9_]{1,15}$/.test(twitterAccountParam.trim())
      ? twitterAccountParam.trim().toLowerCase()
      : null;

  const isLegacySourcesMode = rawModeParam === 'sources';
  const mode: NavMode =
    rawModeParam && VALID_MODES.includes(rawModeParam as NavMode)
      ? (rawModeParam as NavMode)
      : 'feed';
  const twitterDay =
    mode === 'twitter' && dayParam && (dayParam === 'all' || /^\d{4}-\d{2}(-\d{2})?$/.test(dayParam))
      ? dayParam
      : null;
  const subView: FeedSubView = isLegacySourcesMode
    ? 'sources'
    : channelParam && VALID_SUBVIEWS.includes(channelParam)
    ? channelParam
    : 'today';
  const day = subView === 'today' || subView === 'sources' ? null : dayParam || null;
  const sourceFilter = mode === 'feed' && SOURCE_FILTER_CHANNELS.has(subView) &&
    source && /^[\w-]{1,100}$/.test(source) ? { key: source } : null;
  const layer: MatrixLayer | 'all' =
    layerParam && VALID_LAYERS.includes(layerParam) ? layerParam : 'all';
  const platforms: SourcePlatform[] = platformParam
    ? (platformParam
        .split(',')
        .map((p) => p.trim())
        .filter((platform) => VALID_PLATFORMS.has(platform as SourcePlatform)) as SourcePlatform[])
    : [];

  let track: LearningTrackFilter = 'spine';
  if (trackParam && VALID_TRACKS.includes(trackParam)) {
    track = trackParam;
  } else if (nodeParam && learningNodes.length > 0) {
    const resolvedFromParam = resolveValidLearningNodeId(nodeParam, learningNodes);
    const target = learningNodes.find((n) => n.node_id === resolvedFromParam);
    if (target) {
      track =
        typeof target.spine_order === 'number'
          ? 'spine'
          : getNodeTrackFilter(target);
    }
  }

  let nodeId =
    learningNodes.length > 0
      ? resolveValidLearningNodeId(nodeParam, learningNodes)
      : nodeParam
      ? LEGACY_LEARNING_NODE_MAP[nodeParam] || nodeParam
      : 'emb-01';
  if (!nodeParam && track !== 'spine' && track !== 'all' && learningNodes.length > 0) {
    const firstInTrack = learningNodes.find((n) =>
      matchesLearningTrackFilter(n, track)
    );
    if (firstInTrack) {
      nodeId = firstInTrack.node_id;
    }
  }

  return {
    mode,
    subView,
    day,
    sourceFilter,
    layer,
    platforms,
    nodeId,
    track,
    twitterAccount,
    twitterDay,
  };
}

export interface ConsoleClientProps {
  initialCurated?: {
    items: CuratedItem[];
  };
  initialUnifiedSources?: UnifiedSourceItem[];
  initialLearningNodes?: LearningNode[];
  initialSourcesCount?: number;
}

export function ConsoleClient({
  initialCurated,
  initialUnifiedSources,
  initialLearningNodes,
  initialSourcesCount = 118,
}: ConsoleClientProps = {}) {
  const searchParams = useSearchParams();
  const [learningNodes, setLearningNodes] = useState<LearningNode[]>(
    () => initialLearningNodes ?? []
  );
  const learningNodesRef = useRef<LearningNode[]>(learningNodes);
  learningNodesRef.current = learningNodes;

  const initialParsed = useMemo(
    () => parseQueryParams(searchParams, initialLearningNodes ?? []),
    // Only parse initial snapshot once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [activeMode, setActiveMode] = useState<NavMode>(initialParsed.mode);
  const [feedSubView, setFeedSubView] = useState<FeedSubView>(
    initialParsed.subView
  );
  const [digestDay, setDigestDay] = useState<string | null>(initialParsed.day);
  const [digestSourceFilter, setDigestSourceFilter] = useState<DigestSourceFilter | null>(initialParsed.sourceFilter);
  const [selectedLayer, setSelectedLayer] = useState<MatrixLayer | 'all'>(
    initialParsed.layer
  );
  const [selectedPlatforms, setSelectedPlatforms] = useState<SourcePlatform[]>(
    initialParsed.platforms
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialParsed.nodeId
  );
  const [trackFilter, setTrackFilter] = useState<LearningTrackFilter>(
    initialParsed.track
  );
  const [twitterAccount, setTwitterAccount] = useState<string | null>(
    initialParsed.twitterAccount
  );
  const [twitterDay, setTwitterDay] = useState<string | null>(
    initialParsed.twitterDay
  );
  const [highlightedTweetId, setHighlightedTweetId] = useState<string | null>(
    null
  );
  const [scrollToHeading, setScrollToHeading] = useState<string | null>(null);
  // Core data states (Baseline counts kept separate from local upvote sets to prevent < baseline drift on refresh)
  const [baseItems, setBaseItems] = useState<CuratedItem[]>(
    () => initialCurated?.items ?? []
  );
  const [unifiedSources, setUnifiedSources] = useState<UnifiedSourceItem[]>(
    () => initialUnifiedSources ?? []
  );
  const [upvotedItemIds, setUpvotedItemIds] = useState<string[]>([]);
  const {
    completedNodes: completedNodeIds,
    toggleCompletedNode: toggleSyncedNodeComplete,
    setCompletedNodes: setSyncedCompletedNodes,
  } = useStudyProgress();

  // Lazy-loaded module refs
  const customLocalItemsRef = useRef<CuratedItem[]>([]);
  const seedCuratedRef = useRef<CuratedItem[]>(initialCurated?.items ?? []);
  const hasFetchedCuratedRef = useRef<boolean>(Boolean(initialCurated?.items?.length));
  const findDigestSourceRef = useRef<CatalogBundle['findDigestSource'] | null>(null);

  // Modals
  const [spineDetourFromId, setSpineDetourFromId] = useState<string | null>(
    null
  );
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitInitialUrl, setSubmitInitialUrl] = useState<string | null>(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);

  // History synchronization refs
  const hasMountedUrlSyncRef = useRef(false);
  const isPopStateSyncRef = useRef(false);
  const prevCoreNavRef = useRef<{
    activeMode: NavMode;
    feedSubView: FeedSubView;
    selectedNodeId: string | null;
    twitterAccount: string | null;
    twitterDay: string | null;
    sourceKey: string | null;
  }>({
    activeMode: initialParsed.mode,
    feedSubView: initialParsed.subView,
    selectedNodeId: initialParsed.nodeId,
    twitterAccount: initialParsed.twitterAccount,
    twitterDay: initialParsed.mode === 'twitter' ? initialParsed.twitterDay : null,
    sourceKey: initialParsed.sourceFilter?.key ?? null,
  });

  // Derive items with deterministic +1 offset for locally upvoted IDs
  const upvotedItemSet = useMemo(
    () => new Set(upvotedItemIds),
    [upvotedItemIds]
  );

  const items = useMemo(
    () =>
      baseItems.map((it) =>
        upvotedItemSet.has(it.item_id)
          ? { ...it, upvote_count: it.upvote_count + 1 }
          : it
      ),
    [baseItems, upvotedItemSet]
  );

  // Hydrate persisted local data and ?ingest=<url> bookmarklet trigger without eagerly bundling seed-data
  useEffect(() => {
    try {
      const currentParams = new URLSearchParams(window.location.search);
      const ingestParam = currentParams.get('ingest');
      let stripParams = false;
      if (ingestParam && ingestParam.trim()) {
        setSubmitInitialUrl(ingestParam.trim());
        setSubmitModalOpen(true);
        currentParams.delete('ingest');
        stripParams = true;
      }
      if (stripParams) {
        const qs = currentParams.toString();
        window.history.replaceState(
          null,
          '',
          qs ? `${window.location.pathname}?${qs}` : window.location.pathname
        );
      }

      const rawHash = window.location.hash.replace(/^#/, '');
      if (rawHash) {
        setScrollToHeading(decodeURIComponent(rawHash));
      }
    } catch {
      // Ignore URL parse error
    }

    try {
      const savedCustomItems = localStorage.getItem(STORAGE_KEYS.ITEMS);
      if (savedCustomItems) {
        const parsed = JSON.parse(savedCustomItems) as CuratedItem[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          const retained = parsed.filter(
            (item) =>
              item &&
              typeof item.direct_url === 'string' &&
              Array.isArray(item.node_ids) &&
              !isRetiredXRssCopy(item?.source_id, item?.item_id)
          );
          if (retained.length !== parsed.length) {
            localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(retained));
          }
          if (retained.length > 0) {
            customLocalItemsRef.current = retained;
            const seenLocal = new Set(
              retained.map((c) => normalizeCuratedUrl(c.direct_url))
            );
            setBaseItems((prev) => [
              ...retained,
              ...prev.filter(
                (it) => !seenLocal.has(normalizeCuratedUrl(it.direct_url))
              ),
            ]);
            void import('@/lib/curated-identity')
              .then(({ findCuratedSeed }) => {
                const nonSeed = retained.filter((it) => !findCuratedSeed(it.direct_url));
                customLocalItemsRef.current = nonSeed;
              })
              .catch(() => {});
          }
        }
      }
    } catch {
      // Ignore malformed custom items storage
    }

    try {
      const savedUpvotedItems = localStorage.getItem(STORAGE_KEYS.UPVOTED_ITEMS);
      if (savedUpvotedItems) {
        const parsed = JSON.parse(savedUpvotedItems);
        if (Array.isArray(parsed)) {
          setUpvotedItemIds(
            Array.from(new Set(parsed.filter((x): x is string => typeof x === 'string')))
          );
        }
      }
    } catch {
      // Ignore malformed upvoted items storage
    }
  }, []);

  // Load seed curriculum + curated items on demand (Learning workspace, Cmd+K search, or Submit modal)
  const needsSeedData =
    activeMode === 'learning' ||
    searchModalOpen ||
    submitModalOpen;
  useEffect(() => {
    if (!needsSeedData) return;
    let cancelled = false;

    if (learningNodesRef.current.length === 0 || seedCuratedRef.current.length === 0) {
      void loadSeedModule()
        .then((mod) => {
          if (cancelled) return;
          seedCuratedRef.current = mod.SEED_CURATED_ITEMS;
          setLearningNodes((prev) =>
            prev.length > 0 ? prev : mod.SEED_LEARNING_NODES
          );
          if (!hasFetchedCuratedRef.current) {
            const local = customLocalItemsRef.current;
            const seenLocal = new Set(
              local.map((c) => normalizeCuratedUrl(c.direct_url))
            );
            setBaseItems((prev) =>
              prev.length > local.length
                ? prev
                : [
                    ...local,
                    ...mod.SEED_CURATED_ITEMS.filter(
                      (it) => !seenLocal.has(normalizeCuratedUrl(it.direct_url))
                    ),
                  ]
            );
          }
        })
        .catch(() => {});
    }

    if (!hasFetchedCuratedRef.current) {
      hasFetchedCuratedRef.current = true;
      fetch('/api/curated', { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { items?: CuratedItem[] } | null) => {
          if (cancelled) {
            hasFetchedCuratedRef.current = false;
            return;
          }
          if (!json?.items?.length) return;
          const local = customLocalItemsRef.current;
          const seenUrls = new Set(
            local.map((c) => normalizeCuratedUrl(c.direct_url))
          );
          setBaseItems([
            ...local,
            ...json.items.filter(
              (it) => !seenUrls.has(normalizeCuratedUrl(it.direct_url))
            ),
          ]);
        })
        .catch(() => {
          hasFetchedCuratedRef.current = false;
        });
    }

    return () => {
      cancelled = true;
    };
  }, [needsSeedData]);

  // Load unified sources catalog + academic source matcher on demand
  const needsSourcesCatalog =
    feedSubView === 'sources' || activeMode === 'learning' || searchModalOpen;
  useEffect(() => {
    if (!needsSourcesCatalog) return;
    let cancelled = false;
    void loadCatalogBundle()
      .then((bundle) => {
        if (cancelled) return;
        findDigestSourceRef.current = bundle.findDigestSource;
        setUnifiedSources((prev) =>
          prev.length > 0 ? prev : bundle.buildAllUnifiedSources()
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [needsSourcesCatalog]);

  // Reconcile completedNodeIds and initial track/node selection once learningNodes resolves
  useEffect(() => {
    if (learningNodes.length === 0) return;
    if (completedNodeIds.length > 0) {
      const sanitized = sanitizeCompletedNodeIds(completedNodeIds, learningNodes);
      const changed =
        sanitized.length !== completedNodeIds.length ||
        sanitized.some((id, idx) => completedNodeIds[idx] !== id);
      if (changed) {
        setSyncedCompletedNodes(sanitized);
      }
    }

    setSelectedNodeId((prevNodeId) => {
      const resolved = resolveValidLearningNodeId(prevNodeId, learningNodes);
      if (
        (!prevNodeId || prevNodeId === 'emb-01') &&
        trackFilter !== 'spine' &&
        trackFilter !== 'all'
      ) {
        const currentNode = learningNodes.find((n) => n.node_id === resolved);
        if (!currentNode || !matchesLearningTrackFilter(currentNode, trackFilter)) {
          const firstInTrack = learningNodes.find((n) =>
            matchesLearningTrackFilter(n, trackFilter)
          );
          if (firstInTrack) return firstInTrack.node_id;
        }
      }
      return resolved;
    });
  }, [learningNodes, trackFilter, completedNodeIds, setSyncedCompletedNodes]);

  // Listen to browser Back / Forward (popstate) and sync state cleanly
  useEffect(() => {
    function onPopState(event: PopStateEvent) {
      const next = parseQueryParams(
        new URLSearchParams(window.location.search),
        learningNodesRef.current
      );
      isPopStateSyncRef.current = true;
      const restoredSource = event.state?.digestSourceFilter as DigestSourceFilter | null;
      const effectiveSource =
        next.sourceFilter ||
        (next.mode === 'feed' &&
        SOURCE_FILTER_CHANNELS.has(next.subView) &&
        typeof restoredSource?.key === 'string'
          ? restoredSource
          : null);
      prevCoreNavRef.current = {
        activeMode: next.mode,
        feedSubView: next.subView,
        selectedNodeId: next.nodeId,
        twitterAccount: next.mode === 'twitter' ? next.twitterAccount : null,
        twitterDay: next.mode === 'twitter' ? next.twitterDay : null,
        sourceKey: next.mode === 'feed' ? effectiveSource?.key ?? null : null,
      };
      setSpineDetourFromId(null);
      setActiveMode(next.mode);
      setFeedSubView(next.subView);
      setDigestDay(next.day);
      setDigestSourceFilter(effectiveSource);
      setSelectedLayer(next.layer);
      setSelectedPlatforms(next.platforms);
      setSelectedNodeId(next.nodeId);
      setTrackFilter(next.track);
      setTwitterAccount(next.twitterAccount);
      setTwitterDay(next.twitterDay);
      const rawHash = window.location.hash.replace(/^#/, '');
      try {
        setScrollToHeading(rawHash ? decodeURIComponent(rawHash) : null);
      } catch {
        setScrollToHeading(rawHash || null);
      }
    }

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Synchronize filter & mode state to URL Query Parameters (clean URL + pushState on core nav, replaceState on filters)
  useEffect(() => {
    const params = new URLSearchParams();
    if (activeMode !== 'feed') {
      params.set('mode', activeMode);
    }
    if (activeMode === 'feed' && feedSubView !== 'today') {
      params.set('mode', 'feed');
      params.set('channel', feedSubView);
      if (feedSubView === 'sources') {
        if (selectedLayer !== 'all') {
          params.set('layer', selectedLayer);
        }
        if (selectedPlatforms.length > 0) {
          params.set('platform', selectedPlatforms.join(','));
        }
      } else {
        if (digestDay) params.set('day', digestDay);
        if (digestSourceFilter?.key) params.set('source', digestSourceFilter.key);
      }
    }
    if (activeMode === 'learning') {
      if (trackFilter !== 'spine') {
        params.set('track', trackFilter);
      } else if (selectedNodeId && learningNodes.length > 0) {
        const curNode = learningNodes.find(
          (n) => n.node_id === selectedNodeId
        );
        if (curNode && typeof curNode.spine_order !== 'number') {
          params.set('track', 'spine');
        }
      }
      if (selectedNodeId) {
        params.set('node', selectedNodeId);
      }
    }
    if (activeMode === 'twitter') {
      if (twitterDay) params.set('day', twitterDay);
      if (twitterAccount) params.set('account', twitterAccount);
    }

    const qs = params.toString();
    const hashPart =
      activeMode === 'learning' && scrollToHeading
        ? `#${encodeURIComponent(scrollToHeading)}`
        : '';
    const newUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${hashPart}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const sourceFilter = activeMode === 'feed' ? digestSourceFilter : null;
    const historyState = {
      digestSourceFilter: sourceFilter,
    };

    const nextCoreSnapshot = {
      activeMode,
      feedSubView,
      selectedNodeId,
      twitterAccount: activeMode === 'twitter' ? twitterAccount : null,
      twitterDay: activeMode === 'twitter' ? twitterDay : null,
      sourceKey: activeMode === 'feed' ? digestSourceFilter?.key ?? null : null,
    };

    if (isPopStateSyncRef.current) {
      isPopStateSyncRef.current = false;
      prevCoreNavRef.current = nextCoreSnapshot;
      return;
    }

    if (!hasMountedUrlSyncRef.current) {
      hasMountedUrlSyncRef.current = true;
      prevCoreNavRef.current = nextCoreSnapshot;
      const preservedHashUrl =
        !hashPart && window.location.hash
          ? `${newUrl}${window.location.hash}`
          : newUrl;
      if (
        !new URLSearchParams(window.location.search).has('ingest') &&
        preservedHashUrl !== currentUrl
      ) {
        window.history.replaceState(historyState, '', preservedHashUrl);
      }
      return;
    }

    const prevCore = prevCoreNavRef.current;
    const coreNavChanged =
      prevCore.activeMode !== activeMode ||
      prevCore.feedSubView !== feedSubView ||
      (activeMode === 'learning' && prevCore.selectedNodeId !== selectedNodeId) ||
      (activeMode === 'twitter' &&
        (prevCore.twitterAccount !== nextCoreSnapshot.twitterAccount ||
          prevCore.twitterDay !== nextCoreSnapshot.twitterDay)) ||
      (activeMode === 'feed' && prevCore.sourceKey !== nextCoreSnapshot.sourceKey);
    prevCoreNavRef.current = nextCoreSnapshot;

    if (
      newUrl !== currentUrl ||
      window.history.state?.digestSourceFilter?.key !== sourceFilter?.key
    ) {
      if (coreNavChanged) {
        window.history.pushState(historyState, '', newUrl);
      } else {
        window.history.replaceState(historyState, '', newUrl);
      }
    }
  }, [
    activeMode,
    feedSubView,
    digestDay,
    digestSourceFilter,
    selectedLayer,
    selectedPlatforms,
    trackFilter,
    selectedNodeId,
    learningNodes,
    twitterAccount,
    twitterDay,
    scrollToHeading,
  ]);

  const handleTogglePlatform = useCallback((platform: SourcePlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(platform)
        ? prev.filter((p) => p !== platform)
        : [...prev, platform]
    );
  }, []);

  const handleResetSourceFilters = useCallback(() => {
    setSelectedLayer('all');
    setSelectedPlatforms([]);
  }, []);

  const openFeedView = useCallback((
    view: FeedSubView,
    day?: string | null,
    source?: DigestSourceFilter
  ) => {
    setActiveMode('feed');
    setFeedSubView(view);
    setDigestDay(day ?? null);
    setDigestSourceFilter(source ?? null);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleOpenSourceChannel = useCallback((channel: DigestChannelId, source?: UnifiedSourceItem) => {
    const key = channel === 'rss'
      ? source?.rssKey ?? source?.source_id
      : SOURCE_FILTER_CHANNELS.has(channel)
        ? source?.sourceKey
        : undefined;
    openFeedView(channel, null, key ? { key, name: source?.name } : undefined);
  }, [openFeedView]);

  const handleInspectSource = useCallback((
    sourceId: string,
    selected?: UnifiedSourceItem,
    articleUrl?: string
  ) => {
    const linked =
      selected?.channel
        ? selected
        : findDigestSourceRef.current?.(unifiedSources, sourceId);
    if (linked?.channel) {
      handleOpenSourceChannel(linked.channel, linked);
      return;
    }
    if (sourceId.startsWith('dh-rss-')) {
      openFeedView('rss', null, { key: sourceId });
      return;
    }

    const source = selected ?? unifiedSources.find((item) => item.source_id === sourceId);
    if (!openHttpUrl(source?.url) && !openHttpUrl(articleUrl)) openFeedView('sources');
  }, [handleOpenSourceChannel, openFeedView, unifiedSources]);

  const handleSelectLearningNode = useCallback(
    (nodeId: string | null, headingAnchor?: string) => {
      setScrollToHeading(headingAnchor || null);
      if (!nodeId) {
        setSelectedNodeId(null);
        return;
      }
      const nodes = learningNodesRef.current;
      const resolvedId =
        nodes.length > 0
          ? resolveValidLearningNodeId(nodeId, nodes)
          : LEGACY_LEARNING_NODE_MAP[nodeId] || nodeId;
      const targetNode = nodes.find((n) => n.node_id === resolvedId);
      if (!targetNode) {
        setSelectedNodeId(resolvedId);
        return;
      }

      if (typeof targetNode.spine_order === 'number') {
        setSpineDetourFromId(null);
        setSelectedNodeId(resolvedId);
        if (!matchesLearningTrackFilter(targetNode, trackFilter)) {
          setTrackFilter('spine');
        }
      } else if (trackFilter === 'spine') {
        setSpineDetourFromId((prevDetour) => {
          if (prevDetour) return prevDetour;
          const prevNode = selectedNodeId
            ? nodes.find((n) => n.node_id === selectedNodeId)
            : null;
          return prevNode && typeof prevNode.spine_order === 'number'
            ? prevNode.node_id
            : 'emb-01';
        });
        setSelectedNodeId(resolvedId);
      } else {
        setSelectedNodeId(resolvedId);
        if (!matchesLearningTrackFilter(targetNode, trackFilter)) {
          setTrackFilter(getNodeTrackFilter(targetNode));
        }
      }

      if (typeof window !== 'undefined' && headingAnchor) {
        setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('embodied:scroll-heading', {
              detail: { nodeId: resolvedId, headingAnchor },
            })
          );
        }, 180);
      }
    },
    [trackFilter, selectedNodeId]
  );

  const handleReturnToSpine = useCallback(() => {
    const target = spineDetourFromId || 'emb-01';
    setSpineDetourFromId(null);
    setTrackFilter('spine');
    setScrollToHeading(null);
    setSelectedNodeId(target);
  }, [spineDetourFromId]);

  const handleSelectTrackFilter = useCallback(
    (nextTrack: LearningTrackFilter) => {
      setSpineDetourFromId(null);
      setTrackFilter(nextTrack);
      if (nextTrack === 'all') return;
      const nodes = learningNodesRef.current;
      const currentNode = selectedNodeId
        ? nodes.find((n) => n.node_id === selectedNodeId)
        : null;
      if (!currentNode || !matchesLearningTrackFilter(currentNode, nextTrack)) {
        if (nextTrack === 'spine' || nodes.length === 0) {
          setSelectedNodeId('emb-01');
          return;
        }
        const firstInTrack = nodes.find((n) =>
          matchesLearningTrackFilter(n, nextTrack)
        );
        setSelectedNodeId(firstInTrack ? firstInTrack.node_id : null);
      }
    },
    [selectedNodeId]
  );

  const handleJumpToNode = useCallback(
    (nodeId: string, heading?: string, headingAnchor?: string) => {
      setSpineDetourFromId(null);
      const nodes = learningNodesRef.current;
      const resolvedId =
        nodes.length > 0
          ? resolveValidLearningNodeId(nodeId, nodes)
          : LEGACY_LEARNING_NODE_MAP[nodeId] || nodeId;
      const targetNode = nodes.find((n) => n.node_id === resolvedId);
      if (targetNode && !matchesLearningTrackFilter(targetNode, trackFilter)) {
        setTrackFilter(
          typeof targetNode.spine_order === 'number'
            ? 'spine'
            : getNodeTrackFilter(targetNode)
        );
      }
      const targetHeading = headingAnchor || heading || null;
      setSelectedNodeId(resolvedId);
      setScrollToHeading(targetHeading);
      setActiveMode('learning');

      if (typeof window !== 'undefined' && targetHeading) {
        setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('embodied:scroll-heading', {
              detail: { nodeId: resolvedId, heading, headingAnchor },
            })
          );
        }, 180);
      }
    },
    [trackFilter]
  );

  const handleToggleItemUpvote = useCallback((itemId: string) => {
    setUpvotedItemIds((prev) => {
      const already = prev.includes(itemId);
      const nextIds = already
        ? prev.filter((id) => id !== itemId)
        : [...prev, itemId];
      try {
        localStorage.setItem(
          STORAGE_KEYS.UPVOTED_ITEMS,
          JSON.stringify(nextIds)
        );
      } catch {
        // Ignore storage error
      }
      return nextIds;
    });
  }, []);

  const handleToggleNodeComplete = useCallback(
    (nodeId: string) => {
      toggleSyncedNodeComplete(nodeId);
    },
    [toggleSyncedNodeComplete]
  );

  const handleSetCompletedNodeIds = useCallback(
    (ids: string[]) => {
      const nodes = learningNodesRef.current;
      const sanitized =
        nodes.length > 0 ? sanitizeCompletedNodeIds(ids, nodes) : ids;
      setSyncedCompletedNodes(sanitized);
    },
    [setSyncedCompletedNodes]
  );

  const handleItemIngested = useCallback((newItem: CuratedItem) => {
    const seedIds = new Set(seedCuratedRef.current.map((s) => s.item_id));
    const seedUrlSet = new Set(
      seedCuratedRef.current.map((s) => normalizeCuratedUrl(s.direct_url))
    );
    setBaseItems((prev) => {
      const normNew = normalizeCuratedUrl(newItem.direct_url);
      const filteredPrev = prev.filter(
        (i) => normalizeCuratedUrl(i.direct_url) !== normNew
      );
      const updated = [newItem, ...filteredPrev];
      const customOnly = updated.filter(
        (i) =>
          !seedIds.has(i.item_id) &&
          !seedUrlSet.has(normalizeCuratedUrl(i.direct_url)) &&
          (i.item_id === newItem.item_id ||
            i.source_id.startsWith('src-custom-') ||
            i.item_id.startsWith('ingested-'))
      );
      customLocalItemsRef.current = customOnly;
      try {
        localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(customOnly));
      } catch {
        // Ignore storage error
      }
      return updated;
    });
  }, []);

  // Global keyboard shortcuts and lecture navigation
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        if (searchModalOpen || submitModalOpen) {
          setSearchModalOpen(false);
          setSubmitModalOpen(false);
          setSubmitInitialUrl(null);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
          target.isContentEditable);
      const hasOpenModal = Boolean(
        document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')
      );
      if (isTyping || searchModalOpen || submitModalOpen || hasOpenModal) {
        return;
      }

      // Never hijack Cmd+V, Cmd+1..4, Cmd+J, Ctrl+*, or Alt+* shortcuts!
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        setSearchModalOpen(true);
      } else if (e.key === '1') {
        setActiveMode('feed');
      } else if (e.key === '2') {
        setActiveMode('twitter');
      } else if (e.key === '3') {
        setActiveMode('learning');
      } else if (
        (e.key === '[' || e.key === ']') &&
        activeMode === 'learning' &&
        selectedNodeId &&
        learningNodesRef.current.length > 0
      ) {
        const nodes = learningNodesRef.current;
        const inTrackList = nodes.filter((n) =>
          matchesLearningTrackFilter(n, trackFilter)
        );
        if (trackFilter === 'spine') {
          inTrackList.sort(
            (a, b) => (a.spine_order ?? 999) - (b.spine_order ?? 999)
          );
        }
        const navList = inTrackList.some((n) => n.node_id === selectedNodeId)
          ? inTrackList
          : nodes;
        const idx = navList.findIndex((n) => n.node_id === selectedNodeId);
        if (idx !== -1) {
          const nextIdx = e.key === '[' ? idx - 1 : idx + 1;
          if (nextIdx >= 0 && nextIdx < navList.length) {
            handleSelectLearningNode(navList[nextIdx].node_id);
          }
        }
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeMode,
    searchModalOpen,
    submitModalOpen,
    selectedNodeId,
    trackFilter,
    handleSelectLearningNode,
  ]);

  return (
    <div className="bg-tactical-grid min-h-screen bg-slate-950 text-slate-200">
      <TopNavBar
        activeMode={activeMode}
        onModeChange={(nextMode) => {
          setActiveMode(nextMode);
          if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'auto' });
          }
        }}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenSubmit={() => {
          setSubmitInitialUrl(null);
          setSubmitModalOpen(true);
        }}
      />

      {/* Main workspace layout */}
      <WorkspaceErrorBoundary resetKey={`${activeMode}:${feedSubView}`}>
      {activeMode === 'twitter' ? (
        <main className="mx-auto max-w-[1600px] px-4 py-5 lg:px-6">
          <TwitterStreamView
            initialAccount={twitterAccount}
            onAccountChange={(acc) => {
              setTwitterAccount(acc);
              setHighlightedTweetId(null);
            }}
            initialDay={twitterDay}
            onDayChange={(day) => {
              setTwitterDay(day);
              setHighlightedTweetId(null);
            }}
            initialTweetId={highlightedTweetId}
          />
        </main>
      ) : (
        <main
          className={`mx-auto grid max-w-[1600px] grid-cols-1 gap-5 px-4 py-5 lg:px-6 ${
            activeMode === 'learning'
              ? 'lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[310px_minmax(0,1fr)]'
              : 'lg:grid-cols-[260px_minmax(0,1fr)]'
          }`}
        >
        {/* Left Column: Intelligence Channels & Source Filters or Learning Tree Nav */}
        <div
          className={`${
            activeMode === 'feed' && feedSubView !== 'sources' ? 'hidden lg:block' : ''
          } lg:sticky lg:top-32 xl:top-24 lg:max-h-[calc(100vh-7rem)] lg:self-start lg:overflow-y-auto lg:pr-1`}
        >
          <LeftFilterSidebar
            activeMode={activeMode}
            selectedLayer={selectedLayer}
            onSelectLayer={setSelectedLayer}
            selectedPlatforms={selectedPlatforms}
            onTogglePlatform={handleTogglePlatform}
            onResetFilters={handleResetSourceFilters}
            sources={unifiedSources}
            sourcesCount={initialSourcesCount}
            learningNodes={learningNodes}
            selectedNodeId={selectedNodeId}
            onSelectNode={handleSelectLearningNode}
            onJumpToNodeSection={handleJumpToNode}
            completedNodeIds={completedNodeIds}
            trackFilter={trackFilter}
            onSelectTrackFilter={handleSelectTrackFilter}
            feedSubView={feedSubView}
            onSelectFeedSubView={(sub) => {
              if (sub !== feedSubView) openFeedView(sub);
            }}
          />
        </div>

        {/* Middle Column: Main Interactive Workspace */}
        <div className="min-w-0 space-y-4">
          {activeMode === 'feed' && (
            <>
              {/* Googie Intelligence Channel Sub-Deck */}
              <div className="brutalist-shadow flex flex-wrap items-center gap-1.5 rounded-2xl border-2 border-slate-800 bg-slate-900 p-2.5 lg:hidden">
                <button
                  type="button"
                  onClick={() => openFeedView('today')}
                  aria-current={feedSubView === 'today' ? 'page' : undefined}
                  className={`te-keycap rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                    feedSubView === 'today'
                      ? 'border-[#1C1F26] bg-[#FFB800] text-[#1C1F26]'
                      : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-[#007F83]'
                  }`}
                >
                  🧭 今日总览
                </button>
                {FRONTIER_CHANNEL_ORDER.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => openFeedView(ch)}
                    aria-current={feedSubView === ch ? 'page' : undefined}
                    className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                      feedSubView === ch
                        ? 'border-[#1C1F26] bg-[#007F83] text-white'
                        : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                    }`}
                  >
                    {CHANNELS_META[ch].shortName}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => openFeedView('sources')}
                  aria-current={feedSubView === 'sources' ? 'page' : undefined}
                  className={`rounded-full border-2 px-3 py-1 text-xs font-extrabold transition ${
                    feedSubView === 'sources'
                      ? 'border-[#1C1F26] bg-[#007F83] text-white'
                      : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-[#007F83]'
                  }`}
                >
                  🛰️ 信源矩阵
                </button>
              </div>

              {feedSubView === 'today' && (
                <TodayHubView
                  onOpenChannel={openFeedView}
                />
              )}

              {feedSubView === 'sources' && (
                <DigestSourcesPanel
                  selectedLayer={selectedLayer}
                  selectedPlatforms={selectedPlatforms}
                  onSourcesLoaded={setUnifiedSources}
                  onOpenDigestChannel={handleOpenSourceChannel}
                />
              )}

              {feedSubView !== 'today' && feedSubView !== 'sources' && (
                <DigestWorkspace
                  key={feedSubView}
                  channel={feedSubView}
                  initialDay={digestDay}
                  onDayChange={(d) => setDigestDay(d || null)}
                  initialSourceFilter={digestSourceFilter}
                  onSourceFilterChange={setDigestSourceFilter}
                />
              )}
            </>
          )}

          {activeMode === 'learning' &&
            (learningNodes.length === 0 ? (
              <WorkspaceSkeleton label="✦ 正在展开具身知识科技树与讲义阅读器..." />
            ) : (
              <TechTreeCanvas
                nodes={learningNodes}
                selectedNodeId={selectedNodeId}
                onSelectNode={handleSelectLearningNode}
                spineDetourFromNodeId={spineDetourFromId}
                onReturnToSpine={handleReturnToSpine}
                trackFilter={trackFilter}
                onSelectTrackFilter={handleSelectTrackFilter}
                completedNodeIds={completedNodeIds}
                onToggleComplete={handleToggleNodeComplete}
                onSetCompletedNodeIds={handleSetCompletedNodeIds}
                scrollToHeading={scrollToHeading}
                allItems={items}
                upvotedItemIds={upvotedItemIds}
                onToggleUpvote={handleToggleItemUpvote}
                onSelectSource={(item) => handleInspectSource(item.source_id, undefined, item.direct_url)}
              />
            ))}
        </div>

        </main>
      )}
      </WorkspaceErrorBoundary>

      {/* Submit Source & Bookmarklet Modal (loaded on demand) */}
      {submitModalOpen && (
        <SubmitSourceModal
          open={submitModalOpen}
          initialUrl={submitInitialUrl}
          onClose={() => {
            setSubmitModalOpen(false);
            setSubmitInitialUrl(null);
          }}
          onItemIngested={handleItemIngested}
        />
      )}

      {/* Global Cmd+K Search Modal (loaded on demand) */}
      {searchModalOpen && (
        <CommandSearchModal
          open={searchModalOpen}
          onClose={() => setSearchModalOpen(false)}
          items={items}
          sources={unifiedSources}
          learningNodes={learningNodes}
          onSelectItem={(item) => { openHttpUrl(item.direct_url); }}
          onSelectSource={(source) => handleInspectSource(source.source_id, source)}
          onSelectNode={handleJumpToNode}
          onSelectTwitterTweet={({ accountHandle, day, tweetId }) => {
            setTwitterAccount(accountHandle);
            setTwitterDay(day);
            setHighlightedTweetId(tweetId);
            setActiveMode('twitter');
          }}
        />
      )}
    </div>
  );
}
