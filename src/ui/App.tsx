import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Database,
  Download,
  ExternalLink,
  EyeOff,
  GitFork,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import {
  buildGraphData,
  createDemoState,
  createEmptyState,
  DEFAULT_DETECTION_CONFIG,
  DEFAULT_FILTER,
  DEFAULT_OPEN_COOKIE_DB_META,
} from '../shared/graphBuilder';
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
  GraphFilter,
  LayoutMode,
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

export const App: React.FC = () => {
  const isSidePanel = document.body.dataset.view === 'sidepanel';
  const [state, setState] = useState<StoreState>(() =>
    isExtensionRuntime ? createEmptyState() : createDemoState()
  );
  const [dbVersion, setDbVersion] = useState(0);
  const [filter, setFilter] = useState<GraphFilter>(DEFAULT_FILTER);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('bipartite');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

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
                <GitFork size={26} />
              </div>
              {hasAnyData && filter.onlyShared ? (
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
