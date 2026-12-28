import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  ExternalLink,
  EyeOff,
  GitFork,
  Layers,
  Loader2,
  Mail,
  Pause,
  Phone,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildGraphData,
  createDemoState,
  createEmptyState,
  DEFAULT_DETECTION_CONFIG,
  DEFAULT_FILTER,
  DEFAULT_OPEN_COOKIE_DB_META,
} from '../shared/graphBuilder';
import {
  ALL_EMAIL_HASH_ALGORITHMS,
  ALL_EMAIL_HASH_ENCODINGS,
  ALL_EMAIL_NORMALIZATIONS,
  ALL_EMAIL_SALT_MODES,
  ALL_PHONE_NORMALIZATIONS,
  classifyIdentifierKind,
  DEFAULT_EMAIL_HASH_OPTIONS,
  formatEmailHashBadge,
  parseEmailQueries,
} from '../shared/emailHash';
import { t } from '../shared/i18n';
import {
  fetchLatestOpenCookieDb,
  OPEN_COOKIE_DB_STORAGE_KEY,
  setActiveOpenCookieDb,
  type CompiledOpenCookieDb,
} from '../shared/openCookieDb';
import { getCategoryMeta } from '../shared/trackerCatalog';
import type {
  DetectionConfig,
  EmailHashAlgorithm,
  EmailHashEncoding,
  EmailNormalization,
  EmailSaltMode,
  GraphFilter,
  IdentifierNormalization,
  LayoutMode,
  PhoneNormalization,
  RuntimeMessage,
  SourceGroup,
  StoreState,
  TrackerCategory,
} from '../shared/types';
import { GraphCanvas } from './GraphCanvas';
import { InspectorPanel } from './InspectorPanel';
import { TableView } from './TableView';

const ALL_CATEGORIES: TrackerCategory[] = [
  'common_id',
  'adtech',
  'analytics',
  'social',
  'auth_session',
  'unknown_shared',
];

const SOURCE_GROUP_META: Array<{ id: SourceGroup; label: string }> = [
  { id: 'network', label: 'Network' },
  { id: 'cookie', label: 'Cookie' },
  { id: 'storage', label: 'Storage' },
];

const isExtensionRuntime =
  typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function';

async function sendBgMessage<T = { state?: StoreState }>(msg: RuntimeMessage): Promise<T | null> {
  if (!isExtensionRuntime) return null;
  try {
    return (await chrome.runtime.sendMessage(msg)) as T;
  } catch {
    return null;
  }
}

function normalizeState(raw: StoreState): StoreState {
  return {
    ...raw,
    detectionConfig: raw.detectionConfig ?? { ...DEFAULT_DETECTION_CONFIG },
    openCookieDbMeta: raw.openCookieDbMeta ?? { ...DEFAULT_OPEN_COOKIE_DB_META },
  };
}

function getNormOptionLabel(norm: IdentifierNormalization): string {
  switch (norm) {
    case 'standard':
      return t('emailNormStandard');
    case 'uppercase':
      return t('emailNormUppercase');
    case 'raw':
      return t('emailNormRaw');
    case 'gmail_canonical':
      return t('emailNormGmail');
    case 'gmail_no_dots':
      return t('emailNormGmailNoDots');
    case 'strip_plus_alias':
      return t('emailNormStripPlus');
    case 'nfkc':
      return t('emailNormNfkc');
    case 'trailing_newline':
      return t('emailNormTrailingNewline');
    case 'e164':
      return t('phoneNormE164');
    case 'e164_digits':
      return t('phoneNormE164Digits');
    case 'domestic_digits':
      return t('phoneNormDomesticDigits');
    case 'domestic_hyphen':
      return t('phoneNormDomesticHyphen');
    case 'domestic_no_zero':
      return t('phoneNormDomesticNoZero');
    case 'e164_with_zero':
      return t('phoneNormE164WithZero');
    case 'phone_raw':
      return t('phoneNormRaw');
  }
}

function getEncodingOptionLabel(enc: EmailHashEncoding): string {
  switch (enc) {
    case 'hex_lower':
      return t('emailEncHexLower');
    case 'hex_upper':
      return t('emailEncHexUpper');
    case 'base64':
      return t('emailEncBase64');
    case 'base64_nopad':
      return t('emailEncBase64NoPad');
    case 'base64url':
      return t('emailEncBase64Url');
    case 'base64_of_hex':
      return t('emailEncBase64OfHex');
    case 'base32':
      return t('emailEncBase32');
    case 'uuid':
      return t('emailEncUuid');
  }
}

function getSaltModeLabel(mode: EmailSaltMode): string {
  switch (mode) {
    case 'prefix':
      return t('emailHashSaltPrefix');
    case 'suffix':
      return t('emailHashSaltSuffix');
    case 'hmac':
      return t('emailHashSaltHmac');
  }
}

export const App: React.FC = () => {
  const isSidePanel = document.body.dataset.view === 'sidepanel';
  const [state, setState] = useState<StoreState>(() =>
    isExtensionRuntime ? createEmptyState() : createDemoState()
  );
  const [dbVersion, setDbVersion] = useState(0);
  const [filter, setFilter] = useState<GraphFilter>(DEFAULT_FILTER);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('bipartite');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showEmailPanel, setShowEmailPanel] = useState(false);
  const [showEmailOptions, setShowEmailOptions] = useState(false);
  const [showDigests, setShowDigests] = useState(false);
  const [showAllDigests, setShowAllDigests] = useState(false);
  const [copiedDigest, setCopiedDigest] = useState<string | null>(null);
  const [emailChips, setEmailChips] = useState<string[]>([]);
  const [emailDraft, setEmailDraft] = useState('');

  const syncEmailQuery = useCallback((chips: string[], draft: string) => {
    const combined = [...chips, draft.trim()].filter(Boolean).join('\n');
    setFilter((prev) => ({ ...prev, emailQuery: combined }));
  }, []);

  const commitEmailDraft = useCallback(
    (rawText: string) => {
      const parsed = parseEmailQueries(rawText);
      if (parsed.length === 0) return false;
      setEmailChips((prev) => {
        const next = [...prev];
        for (const em of parsed) {
          if (!next.includes(em)) next.push(em);
        }
        syncEmailQuery(next, '');
        return next;
      });
      setEmailDraft('');
      return true;
    },
    [syncEmailQuery]
  );

  const removeEmailChip = useCallback(
    (target: string) => {
      setEmailChips((prev) => {
        const next = prev.filter((e) => e !== target);
        syncEmailQuery(next, emailDraft);
        return next;
      });
    },
    [emailDraft, syncEmailQuery]
  );

  const clearAllEmails = useCallback(() => {
    setEmailChips([]);
    setEmailDraft('');
    setFilter((prev) => ({ ...prev, emailQuery: '' }));
  }, []);

  const loadCachedOpenCookieDb = useCallback(async () => {
    if (!isExtensionRuntime || !chrome.storage?.local) return;
    try {
      const stored = await chrome.storage.local.get(OPEN_COOKIE_DB_STORAGE_KEY);
      if (stored && stored[OPEN_COOKIE_DB_STORAGE_KEY]) {
        setActiveOpenCookieDb(stored[OPEN_COOKIE_DB_STORAGE_KEY] as CompiledOpenCookieDb);
        setDbVersion((v) => v + 1);
      }
    } catch {
      // Ignore storage read failure
    }
  }, []);

  const refreshState = useCallback(async () => {
    const res = await sendBgMessage<{ state?: StoreState }>({ type: 'GET_STATE' });
    if (res?.state) {
      setState(normalizeState(res.state));
    }
  }, []);

  useEffect(() => {
    if (!isExtensionRuntime) return;
    loadCachedOpenCookieDb();
    refreshState();

    const onMessage = (message: RuntimeMessage) => {
      if (message?.type === 'STATE_UPDATED') {
        refreshState();
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);

    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[OPEN_COOKIE_DB_STORAGE_KEY]?.newValue) {
        setActiveOpenCookieDb(
          changes[OPEN_COOKIE_DB_STORAGE_KEY].newValue as CompiledOpenCookieDb
        );
        setDbVersion((v) => v + 1);
      }
      if (changes.shared_id_graph_state_v1?.newValue) {
        setState(normalizeState(changes.shared_id_graph_state_v1.newValue as StoreState));
      }
    };
    chrome.storage?.onChanged?.addListener(onStorageChange);

    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.storage?.onChanged?.removeListener(onStorageChange);
    };
  }, [loadCachedOpenCookieDb, refreshState]);

  const graphData = useMemo(
    () => buildGraphData(state, filter),
    [state, filter, dbVersion]
  );

  const handleSelectNode = useCallback((nodeId: string | null) => {
    setSelectedNodeId(nodeId);
  }, []);

  const handleToggleGroup = useCallback((groupKey: string) => {
    setFilter((prev) => {
      const exists = prev.expandedGroups.includes(groupKey);
      return {
        ...prev,
        expandedGroups: exists ? [] : [groupKey],
      };
    });
  }, []);

  const updateDetectionConfig = async (nextConfig: DetectionConfig) => {
    const safeConfig: DetectionConfig =
      !nextConfig.useRuleBased && !nextConfig.useOpenCookieDb
        ? { useRuleBased: true, useOpenCookieDb: false }
        : nextConfig;

    setSelectedNodeId(null);
    setFilter((prev) => ({ ...prev, expandedGroups: [] }));

    if (!isExtensionRuntime) {
      const turningOnOcd = safeConfig.useOpenCookieDb && !state.detectionConfig.useOpenCookieDb;
      setState((prev) => ({ ...prev, detectionConfig: safeConfig }));
      if (turningOnOcd) {
        setState((prev) => ({
          ...prev,
          openCookieDbMeta: { ...prev.openCookieDbMeta, status: 'downloading', error: undefined },
        }));
        try {
          const compiled = await fetchLatestOpenCookieDb();
          setActiveOpenCookieDb(compiled);
          setDbVersion((v) => v + 1);
          setState((prev) => ({ ...prev, openCookieDbMeta: compiled.meta }));
        } catch (err) {
          setState((prev) => ({
            ...prev,
            openCookieDbMeta: {
              ...prev.openCookieDbMeta,
              status: 'error',
              error: err instanceof Error ? err.message : String(err),
            },
          }));
        }
      }
      return;
    }

    const res = await sendBgMessage<{ state?: StoreState }>({
      type: 'SET_DETECTION_CONFIG',
      config: safeConfig,
    });
    if (res?.state) {
      setState(normalizeState(res.state));
      await loadCachedOpenCookieDb();
    }
  };

  const handleDownloadOpenCookieDb = async () => {
    if (!isExtensionRuntime) {
      setState((prev) => ({
        ...prev,
        openCookieDbMeta: { ...prev.openCookieDbMeta, status: 'downloading', error: undefined },
      }));
      try {
        const compiled = await fetchLatestOpenCookieDb();
        setActiveOpenCookieDb(compiled);
        setDbVersion((v) => v + 1);
        setState((prev) => ({ ...prev, openCookieDbMeta: compiled.meta }));
      } catch (err) {
        setState((prev) => ({
          ...prev,
          openCookieDbMeta: {
            ...prev.openCookieDbMeta,
            status: 'error',
            error: err instanceof Error ? err.message : String(err),
          },
        }));
      }
      return;
    }

    const res = await sendBgMessage<{ state?: StoreState }>({ type: 'DOWNLOAD_OPEN_COOKIE_DB' });
    if (res?.state) {
      setState(normalizeState(res.state));
      await loadCachedOpenCookieDb();
    }
  };

  const handleToggleRecording = async () => {
    if (!isExtensionRuntime) {
      setState((prev) => ({ ...prev, recording: !prev.recording }));
      return;
    }
    const res = await sendBgMessage<{ state?: StoreState }>({ type: 'TOGGLE_RECORDING' });
    if (res?.state) setState(normalizeState(res.state));
  };

  const handleClear = async () => {
    setSelectedNodeId(null);
    if (!isExtensionRuntime) {
      setState((prev) => ({
        ...createEmptyState(),
        recording: prev.recording,
        detectionConfig: prev.detectionConfig,
        openCookieDbMeta: prev.openCookieDbMeta,
      }));
      return;
    }
    const res = await sendBgMessage<{ state?: StoreState }>({ type: 'CLEAR_DATA' });
    if (res?.state) setState(normalizeState(res.state));
  };

  const handleLoadDemo = async () => {
    setSelectedNodeId(null);
    if (!isExtensionRuntime) {
      setState((prev) => ({
        ...createDemoState(),
        recording: prev.recording,
        detectionConfig: prev.detectionConfig,
        openCookieDbMeta: prev.openCookieDbMeta,
      }));
      return;
    }
    const res = await sendBgMessage<{ state?: StoreState }>({ type: 'LOAD_DEMO_DATA' });
    if (res?.state) setState(normalizeState(res.state));
  };

  const handleOpenDashboard = () => {
    if (isExtensionRuntime && chrome.tabs?.create) {
      chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
    }
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      detectionConfig: state.detectionConfig,
      openCookieDbMeta: state.openCookieDbMeta,
      metrics: graphData.metrics,
      sites: state.sites,
      trackingIds: state.trackingIds,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tracking-id-graph-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleCategory = (cat: TrackerCategory) => {
    setFilter((prev) => {
      if (cat === 'auth_session' && prev.hideAuthSession) {
        return {
          ...prev,
          hideAuthSession: false,
          categories: prev.categories.includes('auth_session')
            ? prev.categories
            : [...prev.categories, 'auth_session'],
        };
      }
      const exists = prev.categories.includes(cat);
      const next = exists
        ? prev.categories.filter((c) => c !== cat)
        : [...prev.categories, cat];
      return { ...prev, categories: next.length > 0 ? next : ALL_CATEGORIES };
    });
  };

  const toggleSourceGroup = (group: SourceGroup) => {
    setFilter((prev) => {
      const exists = prev.sourceGroups.includes(group);
      const next = exists
        ? prev.sourceGroups.filter((g) => g !== group)
        : [...prev.sourceGroups, group];
      return { ...prev, sourceGroups: next.length > 0 ? next : ['network', 'cookie', 'storage'] };
    });
  };

  const hasVisibleGraph = graphData.nodes.length > 0;
  const hasAnyData = graphData.metrics.totalIds > 0 || graphData.metrics.totalSites > 0;
  const { detectionConfig, openCookieDbMeta } = state;
  const ocdTotalRules = (openCookieDbMeta.exactCount ?? 0) + (openCookieDbMeta.prefixCount ?? 0);
  const emailSearch = graphData.emailSearch;
  const hasDemoEmailSample = Boolean(state.sites['shop-mall.example.com']);

  const matchedDigestSet = useMemo(() => {
    const set = new Set<string>();
    if (!emailSearch) return set;
    for (const matches of Object.values(emailSearch.matchedById)) {
      for (const m of matches) {
        set.add(`${m.sourceEmail}:${m.algorithm}:${m.encoding}:${m.digest}`);
      }
    }
    return set;
  }, [emailSearch]);

  const perEmailStatMap = useMemo(() => {
    const map = new Map<
      string,
      { matchedTotalIds: number; matchedSharedIds: number; matchedSingleSiteIds: number }
    >();
    if (!emailSearch) return map;
    for (const item of emailSearch.perEmail) {
      map.set(item.email, item);
    }
    return map;
  }, [emailSearch]);

  const sortedDigests = useMemo(() => {
    if (!emailSearch) return [];
    const matched: typeof emailSearch.digests = [];
    const primary: typeof emailSearch.digests = [];
    const rest: typeof emailSearch.digests = [];

    for (const d of emailSearch.digests) {
      const key = `${d.sourceEmail}:${d.algorithm}:${d.encoding}:${d.digest}`;
      if (matchedDigestSet.has(key)) {
        matched.push(d);
      } else if (
        (d.normalization === 'standard' ||
          d.normalization === 'e164' ||
          d.normalization === 'e164_digits') &&
        !d.saltMode &&
        (d.encoding === 'hex_lower' || (d.algorithm === 'SHA-256' && d.encoding === 'base64'))
      ) {
        primary.push(d);
      } else {
        rest.push(d);
      }
    }
    return [...matched, ...primary, ...rest];
  }, [emailSearch, matchedDigestSet]);

  const visibleDigests = useMemo(
    () => (showAllDigests ? sortedDigests : sortedDigests.slice(0, 8)),
    [sortedDigests, showAllDigests]
  );

  const toggleEmailNorm = (norm: EmailNormalization) => {
    setFilter((prev) => {
      const curr = prev.emailHashOptions.normalizations;
      const next = curr.includes(norm) ? curr.filter((x) => x !== norm) : [...curr, norm];
      return {
        ...prev,
        emailHashOptions: {
          ...prev.emailHashOptions,
          normalizations: next.length > 0 ? next : ['standard'],
        },
      };
    });
  };

  const toggleEmailAlg = (alg: EmailHashAlgorithm) => {
    setFilter((prev) => {
      const curr = prev.emailHashOptions.algorithms;
      const next = curr.includes(alg) ? curr.filter((x) => x !== alg) : [...curr, alg];
      return {
        ...prev,
        emailHashOptions: {
          ...prev.emailHashOptions,
          algorithms: next.length > 0 ? next : ['SHA-256'],
        },
      };
    });
  };

  const toggleEmailEnc = (enc: EmailHashEncoding) => {
    setFilter((prev) => {
      const curr = prev.emailHashOptions.encodings;
      const next = curr.includes(enc) ? curr.filter((x) => x !== enc) : [...curr, enc];
      return {
        ...prev,
        emailHashOptions: {
          ...prev.emailHashOptions,
          encodings: next.length > 0 ? next : ['hex_lower'],
        },
      };
    });
  };

  const toggleEmailSaltMode = (mode: EmailSaltMode) => {
    setFilter((prev) => {
      const curr = prev.emailHashOptions.saltModes;
      const next = curr.includes(mode) ? curr.filter((x) => x !== mode) : [...curr, mode];
      return {
        ...prev,
        emailHashOptions: {
          ...prev.emailHashOptions,
          saltModes: next.length > 0 ? next : ['hmac'],
        },
      };
    });
  };

  const togglePhoneNorm = (norm: PhoneNormalization) => {
    setFilter((prev) => {
      const curr = prev.emailHashOptions.phoneNormalizations ?? DEFAULT_EMAIL_HASH_OPTIONS.phoneNormalizations ?? [];
      const next = curr.includes(norm) ? curr.filter((x) => x !== norm) : [...curr, norm];
      return {
        ...prev,
        emailHashOptions: {
          ...prev.emailHashOptions,
          phoneNormalizations: next.length > 0 ? next : ['e164'],
        },
      };
    });
  };

  const resetEmailHashOptions = () => {
    setFilter((prev) => ({
      ...prev,
      emailHashOptions: {
        normalizations: [...DEFAULT_EMAIL_HASH_OPTIONS.normalizations],
        phoneNormalizations: [...(DEFAULT_EMAIL_HASH_OPTIONS.phoneNormalizations ?? [])],
        defaultCountryCode: DEFAULT_EMAIL_HASH_OPTIONS.defaultCountryCode ?? '81',
        algorithms: [...DEFAULT_EMAIL_HASH_OPTIONS.algorithms],
        encodings: [...DEFAULT_EMAIL_HASH_OPTIONS.encodings],
        salt: '',
        saltModes: [...DEFAULT_EMAIL_HASH_OPTIONS.saltModes],
      },
    }));
  };

  const gmailCanonicalVariant = useMemo(() => {
    if (!emailSearch) return null;
    const hit = emailSearch.digests.find((d) => d.normalization === 'gmail_canonical');
    return hit ? hit.normalizedEmail : null;
  }, [emailSearch]);

  const handleCopyDigest = (digest: string) => {
    navigator.clipboard?.writeText(digest).then(() => {
      setCopiedDigest(digest);
      setTimeout(() => setCopiedDigest(null), 1500);
    });
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand-icon">
            <Share2 size={16} />
          </div>
          <div>
            <div className="brand-title">Tracking ID Graph</div>
            <div className="brand-sub">{t('appSubtitle')}</div>
          </div>
        </div>

        <div className="header-actions">
          <button
            className={`btn ${state.recording ? 'btn-recording' : 'btn-paused'}`}
            onClick={handleToggleRecording}
            title={state.recording ? t('pauseRecordingTitle') : t('resumeRecordingTitle')}
          >
            {state.recording ? (
              <>
                <span className="pulse-dot" />
                {t('recording')}
                <Pause size={12} />
              </>
            ) : (
              <>
                <Play size={12} />
                {t('paused')}
              </>
            )}
          </button>

          <button className="btn" onClick={handleLoadDemo} title={t('demoTitle')}>
            <Sparkles size={13} />
            {t('demo')}
          </button>

          <button
            className="btn btn-icon-only"
            onClick={handleExportJson}
            title={t('exportJsonTitle')}
            disabled={!hasAnyData}
          >
            <Download size={14} />
          </button>

          <button
            className="btn btn-icon-only btn-danger"
            onClick={handleClear}
            title={t('clearDataTitle')}
          >
            <Trash2 size={14} />
          </button>

          {isSidePanel && isExtensionRuntime && (
            <button
              className="btn btn-primary"
              onClick={handleOpenDashboard}
              title={t('fullscreenTitle')}
            >
              <ExternalLink size={13} />
              {t('fullscreen')}
            </button>
          )}
        </div>
      </header>

      <section className="metrics-strip">
        <div className="metric-card">
          <span className="metric-label">{t('metricSites')}</span>
          <span className="metric-value">{graphData.metrics.totalSites}</span>
        </div>
        <div className="metric-card highlight">
          <span className="metric-label">{t('metricSharedIds')}</span>
          <span className="metric-value">{graphData.metrics.sharedIds}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">{t('metricTotalIds')}</span>
          <span className="metric-value">{graphData.metrics.totalIds}</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">{t('metricSitePairs')}</span>
          <span className="metric-value">{graphData.metrics.crossSitePairs}</span>
        </div>
      </section>

      <section className="filter-bar">
        <div className="filter-row">
          <div className="search-box">
            <Search size={13} />
            <input
              className="search-input"
              placeholder={t('searchPlaceholder')}
              value={filter.searchQuery}
              onChange={(e) => setFilter((prev) => ({ ...prev, searchQuery: e.target.value }))}
            />
          </div>

          <button
            className={`toggle-chip ${
              showEmailPanel || Boolean(emailSearch) ? 'email-active' : ''
            }`}
            onClick={() => setShowEmailPanel((prev) => !prev)}
            title={t('emailHashSearchTitle')}
          >
            <Mail size={12} />
            {t('emailHashSearchButton')}
            {emailSearch && (
              <span className="email-count-badge">{emailSearch.matchedTotalIds}</span>
            )}
          </button>

          <button
            className={`toggle-chip ${filter.onlyShared ? 'shared-active' : ''}`}
            onClick={() => setFilter((prev) => ({ ...prev, onlyShared: !prev.onlyShared }))}
            title={t('onlySharedTitle')}
          >
            {t('onlyShared', { count: graphData.metrics.sharedIds })}
          </button>

          <button
            className={`toggle-chip ${filter.groupByTracker ? 'active' : ''}`}
            onClick={() => {
              setSelectedNodeId(null);
              setFilter((prev) => ({
                ...prev,
                groupByTracker: !prev.groupByTracker,
                expandedGroups: [],
              }));
            }}
            title={t('groupToggleTitle')}
          >
            <Layers size={12} />
            {filter.groupByTracker ? t('groupedMode') : t('ungroupedMode')}
          </button>

          <button
            className={`toggle-chip ${filter.showTargetDomains ? 'active' : ''}`}
            onClick={() => {
              setSelectedNodeId((prev) => (prev?.startsWith('target:') ? null : prev));
              setFilter((prev) => ({
                ...prev,
                showTargetDomains: !prev.showTargetDomains,
              }));
            }}
            title={t('showTargetDomainsTitle')}
          >
            <Send size={11} />
            {t('showTargetDomains')}
          </button>

          {filter.groupByTracker && filter.expandedGroups.length > 0 && (
            <button
              className="toggle-chip"
              onClick={() => setFilter((prev) => ({ ...prev, expandedGroups: [] }))}
              title={t('collapseExpandedTitle')}
            >
              {t('collapseExpanded')}
            </button>
          )}

          <button
            className={`toggle-chip ${filter.hideAuthSession ? 'active' : ''}`}
            onClick={() => {
              setSelectedNodeId(null);
              setFilter((prev) => ({ ...prev, hideAuthSession: !prev.hideAuthSession }));
            }}
            title={t('hideAuthSessionTitle')}
          >
            <EyeOff size={12} />
            {t('hideAuthSession')}
          </button>

          <div className="segmented" role="tablist" aria-label={t('viewModeLabel')}>
            <button
              className={layoutMode === 'bipartite' ? 'active' : ''}
              onClick={() => setLayoutMode('bipartite')}
              title={t('viewBipartiteTitle')}
            >
              <GitFork size={13} />
              {t('viewBipartite')}
            </button>
            <button
              className={layoutMode === 'table' ? 'active' : ''}
              onClick={() => setLayoutMode('table')}
              title={t('viewTableTitle')}
            >
              <Table2 size={13} />
              {t('viewTable')}
            </button>
          </div>
        </div>

        {/* Dedicated Email Hash Search Panel (or inline banner when email search is active) */}
        {(showEmailPanel || Boolean(emailSearch)) && (
          <div className="email-hash-panel">
            {showEmailPanel && (
              <>
                <div className="email-hash-row">
                  <div className="search-box email-input-wrap">
                    <Mail size={13} />
                    <input
                      type="text"
                      className="search-input email-input"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t('emailHashInputPlaceholder')}
                      value={emailDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEmailDraft(val);
                        syncEmailQuery(emailChips, val);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',' || e.key === ';') {
                          if (commitEmailDraft(emailDraft)) {
                            e.preventDefault();
                          }
                        } else if (
                          e.key === 'Backspace' &&
                          !emailDraft &&
                          emailChips.length > 0
                        ) {
                          const next = emailChips.slice(0, -1);
                          setEmailChips(next);
                          syncEmailQuery(next, '');
                        }
                      }}
                      onPaste={(e) => {
                        const pasted = e.clipboardData.getData('text');
                        const parsed = parseEmailQueries(pasted);
                        if (parsed.length >= 2 || /[\r\n,;]/.test(pasted.trim())) {
                          if (parsed.length > 0) {
                            e.preventDefault();
                            commitEmailDraft(`${emailDraft}\n${pasted}`);
                          }
                        }
                      }}
                    />
                    {emailDraft && (
                      <button
                        className="input-clear-btn"
                        title={t('emailHashClear')}
                        onClick={() => {
                          setEmailDraft('');
                          syncEmailQuery(emailChips, '');
                        }}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>

                  {parseEmailQueries(emailDraft).length > 0 && (
                    <button
                      className="toggle-chip email-active"
                      onClick={() => commitEmailDraft(emailDraft)}
                    >
                      <Plus size={11} />
                      {t('emailHashAddButton')}
                    </button>
                  )}

                  {emailChips.length === 0 && !emailDraft && hasDemoEmailSample && (
                    <button
                      className="toggle-chip"
                      onClick={() => {
                        const demoList = ['demo@example.com', 'alice.demo@gmail.com', '090-1234-5678'];
                        setEmailChips(demoList);
                        setEmailDraft('');
                        syncEmailQuery(demoList, '');
                      }}
                    >
                      <Sparkles size={11} />
                      {t('emailHashTryDemo')}
                    </button>
                  )}

                  {(emailChips.length > 0 || emailDraft) && (
                    <button className="toggle-chip" onClick={clearAllEmails}>
                      <X size={11} />
                      {t('emailHashClearAll')}
                    </button>
                  )}

                  <button
                    className={`toggle-chip ${showEmailOptions ? 'active' : ''}`}
                    onClick={() => setShowEmailOptions((prev) => !prev)}
                    title={t('emailHashOptionsTitle')}
                  >
                    <SlidersHorizontal size={11} />
                    {t('emailHashOptionsButton')}
                  </button>

                  <span className="email-local-note">
                    <ShieldCheck size={12} />
                    {t('emailHashLocalNote')}
                  </span>
                </div>

                {emailChips.length > 0 && (
                  <div className="email-chip-list">
                    {emailChips.map((em) => {
                      const stat = perEmailStatMap.get(em);
                      const count = stat?.matchedTotalIds ?? 0;
                      const isPhone = classifyIdentifierKind(em) === 'phone';
                      return (
                        <span
                          key={em}
                          className={`email-address-chip ${count > 0 ? 'matched' : ''}`}
                          title={
                            stat
                              ? t('emailHashChipTooltip', {
                                  total: stat.matchedTotalIds,
                                  shared: stat.matchedSharedIds,
                                  single: stat.matchedSingleSiteIds,
                                })
                              : undefined
                          }
                        >
                          {isPhone ? <Phone size={10} /> : <Mail size={10} />}
                          <span>{em}</span>
                          <span className="email-chip-count">{count}</span>
                          <button
                            className="email-chip-remove"
                            title={t('emailHashClear')}
                            onClick={() => removeEmailChip(em)}
                          >
                            <X size={10} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {showEmailPanel && showEmailOptions && (
              <div className="email-options-box">
                <div className="email-option-group">
                  <div className="email-option-head">
                    <span className="filter-label">{t('emailHashGroupNorm')}</span>
                    <button
                      className="mini-link-btn"
                      onClick={() =>
                        setFilter((prev) => ({
                          ...prev,
                          emailHashOptions: {
                            ...prev.emailHashOptions,
                            normalizations: [...ALL_EMAIL_NORMALIZATIONS],
                          },
                        }))
                      }
                    >
                      {t('emailHashSelectAll')}
                    </button>
                  </div>
                  <div className="email-option-chips">
                    {ALL_EMAIL_NORMALIZATIONS.map((norm) => {
                      const active = filter.emailHashOptions.normalizations.includes(norm);
                      return (
                        <button
                          key={norm}
                          className={`toggle-chip compact-chip ${active ? 'email-active' : ''}`}
                          onClick={() => toggleEmailNorm(norm)}
                        >
                          {getNormOptionLabel(norm)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="email-option-group">
                  <div className="email-option-head">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="filter-label">{t('emailHashGroupPhoneNorm')}</span>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: '#94a3b8' }}>
                        {t('emailHashCountryCodeLabel')}
                        <input
                          type="text"
                          className="search-input"
                          style={{ width: 46, padding: '2px 6px', fontSize: 11 }}
                          value={filter.emailHashOptions.defaultCountryCode ?? '81'}
                          onChange={(e) =>
                            setFilter((prev) => ({
                              ...prev,
                              emailHashOptions: {
                                ...prev.emailHashOptions,
                                defaultCountryCode: e.target.value.replace(/[^\d+]/g, '').slice(0, 4),
                              },
                            }))
                          }
                        />
                      </label>
                    </div>
                    <button
                      className="mini-link-btn"
                      onClick={() =>
                        setFilter((prev) => ({
                          ...prev,
                          emailHashOptions: {
                            ...prev.emailHashOptions,
                            phoneNormalizations: [...ALL_PHONE_NORMALIZATIONS],
                          },
                        }))
                      }
                    >
                      {t('emailHashSelectAll')}
                    </button>
                  </div>
                  <div className="email-option-chips">
                    {ALL_PHONE_NORMALIZATIONS.map((norm) => {
                      const active = (
                        filter.emailHashOptions.phoneNormalizations ??
                        DEFAULT_EMAIL_HASH_OPTIONS.phoneNormalizations ??
                        []
                      ).includes(norm);
                      return (
                        <button
                          key={norm}
                          className={`toggle-chip compact-chip ${active ? 'email-active' : ''}`}
                          onClick={() => togglePhoneNorm(norm)}
                        >
                          {getNormOptionLabel(norm)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="email-option-group">
                  <div className="email-option-head">
                    <span className="filter-label">{t('emailHashGroupAlg')}</span>
                    <button
                      className="mini-link-btn"
                      onClick={() =>
                        setFilter((prev) => ({
                          ...prev,
                          emailHashOptions: {
                            ...prev.emailHashOptions,
                            algorithms: [...ALL_EMAIL_HASH_ALGORITHMS],
                          },
                        }))
                      }
                    >
                      {t('emailHashSelectAll')}
                    </button>
                  </div>
                  <div className="email-option-chips">
                    {ALL_EMAIL_HASH_ALGORITHMS.map((alg) => {
                      const active = filter.emailHashOptions.algorithms.includes(alg);
                      return (
                        <button
                          key={alg}
                          className={`toggle-chip compact-chip ${active ? 'email-active' : ''}`}
                          onClick={() => toggleEmailAlg(alg)}
                        >
                          {alg}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="email-option-group">
                  <div className="email-option-head">
                    <span className="filter-label">{t('emailHashGroupEnc')}</span>
                    <button
                      className="mini-link-btn"
                      onClick={() =>
                        setFilter((prev) => ({
                          ...prev,
                          emailHashOptions: {
                            ...prev.emailHashOptions,
                            encodings: [...ALL_EMAIL_HASH_ENCODINGS],
                          },
                        }))
                      }
                    >
                      {t('emailHashSelectAll')}
                    </button>
                  </div>
                  <div className="email-option-chips">
                    {ALL_EMAIL_HASH_ENCODINGS.map((enc) => {
                      const active = filter.emailHashOptions.encodings.includes(enc);
                      return (
                        <button
                          key={enc}
                          className={`toggle-chip compact-chip ${active ? 'email-active' : ''}`}
                          onClick={() => toggleEmailEnc(enc)}
                        >
                          {getEncodingOptionLabel(enc)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="email-option-group">
                  <div className="email-option-head">
                    <span className="filter-label">{t('emailHashGroupSalt')}</span>
                    <button className="mini-link-btn" onClick={resetEmailHashOptions}>
                      {t('emailHashResetOptions')}
                    </button>
                  </div>
                  <div className="email-hash-row">
                    <input
                      type="text"
                      className="search-input salt-input"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={t('emailHashSaltPlaceholder')}
                      value={filter.emailHashOptions.salt}
                      onChange={(e) =>
                        setFilter((prev) => ({
                          ...prev,
                          emailHashOptions: {
                            ...prev.emailHashOptions,
                            salt: e.target.value,
                          },
                        }))
                      }
                    />
                    <div className="email-option-chips">
                      {ALL_EMAIL_SALT_MODES.map((mode) => {
                        const active = filter.emailHashOptions.saltModes.includes(mode);
                        return (
                          <button
                            key={mode}
                            className={`toggle-chip compact-chip ${active ? 'email-active' : ''}`}
                            onClick={() => toggleEmailSaltMode(mode)}
                          >
                            {getSaltModeLabel(mode)}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {showEmailPanel &&
              emailDraft.trim() &&
              parseEmailQueries(emailDraft).length === 0 &&
              emailChips.length === 0 && (
                <div className="email-hash-status-row">
                  <span className="email-hint-text">{t('emailHashWaiting')}</span>
                </div>
              )}

            {emailSearch && (
              <div className="email-hash-status-row">
                <span
                  className={`pill ${
                    emailSearch.matchedTotalIds > 0 ? 'pill-email-match' : 'pill-muted'
                  }`}
                >
                  <Mail size={11} />
                  {emailSearch.matchedTotalIds > 0
                    ? t('emailHashMatchedSummary', {
                        emails: emailSearch.queries.length,
                        total: emailSearch.matchedTotalIds,
                        shared: emailSearch.matchedSharedIds,
                        single: emailSearch.matchedSingleSiteIds,
                      })
                    : t('emailHashNoMatch')}
                </span>

                {filter.onlyShared && emailSearch.matchedSingleSiteIds > 0 && (
                  <button
                    className="toggle-chip email-active"
                    onClick={() => setFilter((prev) => ({ ...prev, onlyShared: false }))}
                  >
                    {t('emailHashShowSingleSite', { count: emailSearch.matchedSingleSiteIds })}
                  </button>
                )}

                {gmailCanonicalVariant && (
                  <span className="email-hint-text">
                    {t('emailHashGmailNote', { email: gmailCanonicalVariant })}
                  </span>
                )}

                <button
                  className="toggle-chip"
                  onClick={() => setShowDigests((prev) => !prev)}
                >
                  {showDigests ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                  {showDigests
                    ? t('emailHashHideDigests')
                    : t('emailHashShowDigests', { count: emailSearch.digests.length })}
                </button>

                {!showEmailPanel && (
                  <button
                    className={`toggle-chip ${showEmailOptions ? 'active' : ''}`}
                    onClick={() => {
                      setShowEmailPanel(true);
                      setShowEmailOptions(true);
                    }}
                  >
                    <SlidersHorizontal size={11} />
                    {t('emailHashOptionsButton')}
                  </button>
                )}

                {!showEmailPanel && emailSearch.source === 'email_input' && (
                  <button className="toggle-chip" onClick={clearAllEmails}>
                    <X size={11} />
                    {t('emailHashClear')}
                  </button>
                )}
              </div>
            )}

            {showDigests && emailSearch && visibleDigests.length > 0 && (
              <>
                <div className="email-digest-grid">
                  {visibleDigests.map((d) => {
                    const key = `${d.sourceEmail}:${d.algorithm}:${d.encoding}:${d.normalization}:${d.saltMode ?? ''}:${d.digest}`;
                    const matchKey = `${d.sourceEmail}:${d.algorithm}:${d.encoding}:${d.digest}`;
                    const isMatched = matchedDigestSet.has(matchKey);
                    return (
                      <div
                        key={key}
                        className={`email-digest-item ${isMatched ? 'matched' : ''}`}
                      >
                        <span
                          className="email-digest-label"
                          title={`${d.sourceEmail} · ${getNormOptionLabel(d.normalization)} (${d.normalizedEmail})`}
                        >
                          {emailSearch.queries.length > 1
                            ? `${d.sourceEmail.split('@')[0]} · ${formatEmailHashBadge(d)}`
                            : formatEmailHashBadge(d)}
                        </span>
                        <code className="email-digest-value" title={d.digest}>
                          {d.digest}
                        </code>
                        <button
                          className="btn btn-icon-only"
                          style={{ padding: 3 }}
                          title={t('copy')}
                          onClick={() => handleCopyDigest(d.digest)}
                        >
                          {copiedDigest === d.digest ? (
                            <Check size={11} color="#10b981" />
                          ) : (
                            <Copy size={11} />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
                {sortedDigests.length > 8 && (
                  <div className="email-hash-status-row">
                    <button
                      className="mini-link-btn"
                      onClick={() => setShowAllDigests((prev) => !prev)}
                    >
                      {showAllDigests
                        ? t('emailHashShowLessDigests')
                        : t('emailHashShowAllDigests', { count: sortedDigests.length })}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Detection Engine Switcher: Rule-based / Open Cookie Database / Both */}
        <div className="filter-row">
          <span className="filter-label">{t('detectionEngine')}</span>
          <button
            className={`toggle-chip ${detectionConfig.useRuleBased ? 'active' : ''}`}
            onClick={() =>
              updateDetectionConfig({
                useRuleBased: !detectionConfig.useRuleBased,
                useOpenCookieDb: detectionConfig.useRuleBased
                  ? true
                  : detectionConfig.useOpenCookieDb,
              })
            }
            title={t('ruleBasedTitle')}
          >
            <SlidersHorizontal size={11} />
            {t('ruleBased')}
          </button>

          <button
            className={`toggle-chip ${detectionConfig.useOpenCookieDb ? 'active' : ''}`}
            onClick={() =>
              updateDetectionConfig({
                useRuleBased: detectionConfig.useOpenCookieDb
                  ? true
                  : detectionConfig.useRuleBased,
                useOpenCookieDb: !detectionConfig.useOpenCookieDb,
              })
            }
            title={t('openCookieDbTitle')}
          >
            {openCookieDbMeta.status === 'downloading' ? (
              <Loader2 size={11} className="spin" />
            ) : (
              <Database size={11} />
            )}
            {t('openCookieDb')}
            {openCookieDbMeta.status === 'downloading'
              ? t('downloadingSuffix')
              : openCookieDbMeta.status === 'ready' && ocdTotalRules > 0
                ? t('ruleCountSuffix', { count: ocdTotalRules.toLocaleString() })
                : ''}
          </button>

          {detectionConfig.useOpenCookieDb && (
            <button
              className="toggle-chip"
              onClick={handleDownloadOpenCookieDb}
              disabled={openCookieDbMeta.status === 'downloading'}
              title={t('refreshDbTitle')}
            >
              <RefreshCw
                size={11}
                className={openCookieDbMeta.status === 'downloading' ? 'spin' : ''}
              />
              {t('refreshDb')}
            </button>
          )}

          {openCookieDbMeta.status === 'error' && detectionConfig.useOpenCookieDb && (
            <span className="db-error-text" title={openCookieDbMeta.error}>
              {t('dbFetchError')}
            </span>
          )}
        </div>

        <div className="filter-row">
          {ALL_CATEGORIES.map((cat) => {
            const meta = getCategoryMeta(cat);
            const active =
              filter.categories.includes(cat) &&
              !(cat === 'auth_session' && filter.hideAuthSession);
            return (
              <button
                key={cat}
                className={`toggle-chip ${active ? 'active' : ''}`}
                onClick={() => toggleCategory(cat)}
              >
                <span className="chip-dot" style={{ background: meta.color }} />
                {meta.shortLabel}
              </button>
            );
          })}

          <span style={{ color: '#33486b', margin: '0 2px' }}>|</span>

          {SOURCE_GROUP_META.map((src) => {
            const active = filter.sourceGroups.includes(src.id);
            return (
              <button
                key={src.id}
                className={`toggle-chip ${active ? 'active' : ''}`}
                onClick={() => toggleSourceGroup(src.id)}
              >
                {src.label}
              </button>
            );
          })}
        </div>
      </section>

      <main className="workspace">
        <div className="stage-pane">
          {hasVisibleGraph ? (
            layoutMode === 'table' ? (
              <TableView
                data={graphData}
                selectedNodeId={selectedNodeId}
                onSelectNode={(id) => setSelectedNodeId(id)}
              />
            ) : (
              <GraphCanvas
                data={graphData}
                selectedNodeId={selectedNodeId}
                onSelectNode={handleSelectNode}
                onToggleGroup={handleToggleGroup}
              />
            )
          ) : (
            <div className="empty-state">
              <div className="empty-icon">
                {emailSearch ? <Mail size={26} /> : <GitFork size={26} />}
              </div>
              {emailSearch ? (
                emailSearch.matchedTotalIds > 0 && filter.onlyShared ? (
                  <>
                    <h2>
                      {t('emailHashEmptyHiddenTitle', {
                        count: emailSearch.matchedTotalIds,
                      })}
                    </h2>
                    <p>{t('emailHashEmptyHiddenBody')}</p>
                    <div className="empty-actions">
                      <button
                        className="btn btn-primary"
                        onClick={() => setFilter((prev) => ({ ...prev, onlyShared: false }))}
                      >
                        {t('showSingleSiteIds')}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <h2>{t('emailHashEmptyNoneTitle')}</h2>
                    <p>
                      {t('emailHashEmptyNoneBody', {
                        email: emailSearch.query,
                        count: emailSearch.digests.length,
                      })}
                    </p>
                    <div className="empty-actions">
                      <button
                        className="btn"
                        onClick={() => {
                          setEmailChips([]);
                          setEmailDraft('');
                          setFilter((prev) => ({
                            ...prev,
                            emailQuery: '',
                            searchQuery:
                              emailSearch.source === 'search_box' ? '' : prev.searchQuery,
                          }));
                        }}
                      >
                        {t('clearEmailSearch')}
                      </button>
                    </div>
                  </>
                )
              ) : hasAnyData && filter.onlyShared ? (
                <>
                  <h2>{t('emptySharedTitle')}</h2>
                  <p>
                    {t('emptySharedBody', {
                      sites: graphData.metrics.totalSites,
                      ids: graphData.metrics.totalIds,
                    })}
                  </p>
                  <div className="empty-actions">
                    <button
                      className="btn btn-primary"
                      onClick={() => setFilter((prev) => ({ ...prev, onlyShared: false }))}
                    >
                      {t('showSingleSiteIds')}
                    </button>
                    <button className="btn" onClick={handleLoadDemo}>
                      <Sparkles size={13} />
                      {t('tryDemo')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h2>{t('emptyInitialTitle')}</h2>
                  <p>{t('emptyInitialBody')}</p>
                  <div className="empty-actions">
                    <button className="btn btn-primary" onClick={handleLoadDemo}>
                      <Sparkles size={13} />
                      {t('loadDemoButton')}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {selectedNodeId && (
          <InspectorPanel
            state={state}
            graphData={graphData}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
          />
        )}
      </main>
    </div>
  );
};
