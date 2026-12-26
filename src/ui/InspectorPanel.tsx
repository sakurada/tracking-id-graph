import React, { useState } from 'react';
import { Check, Copy, Globe, KeyRound, Layers, X } from 'lucide-react';
import { resolveEffectiveClassification, shortenId } from '../shared/graphBuilder';
import { isJapanese, t } from '../shared/i18n';
import { getCategoryMeta } from '../shared/trackerCatalog';
import type { GraphData, GraphIdNode, ObservationSource, StoreState } from '../shared/types';

interface InspectorPanelProps {
  state: StoreState;
  graphData: GraphData;
  selectedNodeId: string;
  onSelectNode: (nodeId: string | null) => void;
}

function getSourceLabel(source: ObservationSource): string {
  switch (source) {
    case 'network_query':
      return t('srcNetworkQuery');
    case 'network_cookie':
      return t('srcNetworkCookie');
    case 'network_body':
      return t('srcNetworkBody');
    case 'network_header':
      return t('srcNetworkHeader');
    case 'browser_cookie':
      return t('srcBrowserCookie');
    case 'local_storage':
      return t('srcLocalStorage');
    case 'session_storage':
      return t('srcSessionStorage');
    case 'document_cookie':
      return t('srcDocumentCookie');
  }
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(isJapanese() ? 'ja-JP' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  state,
  graphData,
  selectedNodeId,
  onSelectNode,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = (text: string, key = 'main') => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 1500);
    });
  };

  // Grouped tracker node inspector
  if (selectedNodeId.startsWith('group:')) {
    const groupNode = graphData.nodes.find(
      (n): n is GraphIdNode => n.kind === 'tracking_id' && n.id === selectedNodeId
    );
    if (!groupNode) return null;

    const cat = getCategoryMeta(groupNode.category);
    const memberRecords = groupNode.memberTrackingIds
      .map((id) => state.trackingIds[id])
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .sort((a, b) => Object.keys(b.sites).length - Object.keys(a.sites).length);

    const connectedSites = Array.from(
      new Set(memberRecords.flatMap((rec) => Object.keys(rec.sites)))
    ).sort();

    return (
      <aside className="inspector">
        <div className="inspector-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <Layers size={15} color={groupNode.color} />
              <strong style={{ fontSize: 13.5 }}>{groupNode.label}</strong>
            </div>
            <div className="badge-list">
              <span
                className="pill"
                style={{ color: cat.color, background: cat.bg, borderColor: `${cat.color}55` }}
              >
                {cat.shortLabel}
              </span>
              <span className="pill pill-shared">
                {t('groupBadge', { sites: groupNode.siteCount, ids: memberRecords.length })}
              </span>
            </div>
          </div>
          <button
            className="btn btn-icon-only"
            title={t('close')}
            onClick={() => onSelectNode(null)}
          >
            <X size={14} />
          </button>
        </div>

        <div className="inspector-body">
          {groupNode.tracker?.description && (
            <div className="inspector-section">
              <h4>{t('sectionDescription')}</h4>
              <p className="description-text">{groupNode.tracker.description}</p>
            </div>
          )}

          <div className="inspector-section">
            <h4>{t('sectionSharedSites', { count: connectedSites.length })}</h4>
            <div className="badge-list">
              {connectedSites.map((domain) => (
                <button
                  key={domain}
                  className="pill pill-site"
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectNode(`site:${domain}`)}
                >
                  {domain}
                </button>
              ))}
            </div>
          </div>

          <div className="inspector-section">
            <h4>{t('sectionGroupIds', { count: memberRecords.length })}</h4>
            {memberRecords.map((rec) => {
              const sites = Object.values(rec.sites);
              const keys = Array.from(new Set(sites.flatMap((s) => s.keyNames)));
              return (
                <div key={rec.id} className="obs-card">
                  <div className="obs-card-head">
                    <button
                      className="clickable-link"
                      style={{ color: groupNode.color }}
                      onClick={() => onSelectNode(`id:${rec.id}`)}
                    >
                      {keys.slice(0, 2).join(', ') || 'ID'}
                    </button>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span className={sites.length >= 2 ? 'pill pill-shared' : 'pill pill-muted'}>
                        {t('sitesShort', { count: sites.length })}
                      </span>
                      <button
                        className="btn btn-icon-only"
                        style={{ padding: 3 }}
                        title={t('copyValue')}
                        onClick={() => handleCopy(rec.displayValue, rec.id)}
                      >
                        {copiedId === rec.id ? (
                          <Check size={11} color="#10b981" />
                        ) : (
                          <Copy size={11} />
                        )}
                      </button>
                    </div>
                  </div>
                  <code className="mono-code">{shortenId(rec.displayValue, 32)}</code>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    );
  }

  // Single tracking ID inspector
  if (selectedNodeId.startsWith('id:')) {
    const idKey = selectedNodeId.slice(3);
    const rec = state.trackingIds[idKey];
    if (!rec) return null;

    const { tracker, category } = resolveEffectiveClassification(rec, state.detectionConfig);
    const cat = getCategoryMeta(category);
    const siteList = Object.values(rec.sites).sort((a, b) => b.count - a.count);

    return (
      <aside className="inspector">
        <div className="inspector-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <KeyRound size={15} color={tracker?.color ?? cat.color} />
              <strong style={{ fontSize: 13.5 }}>
                {tracker ? tracker.name : t('autoDetectedId')}
              </strong>
            </div>
            <div className="badge-list">
              <span
                className="pill"
                style={{ color: cat.color, background: cat.bg, borderColor: `${cat.color}55` }}
              >
                {cat.shortLabel}
              </span>
              <span className={siteList.length >= 2 ? 'pill pill-shared' : 'pill pill-muted'}>
                {t('sharedAcrossSites', { count: siteList.length })}
              </span>
            </div>
          </div>
          <button
            className="btn btn-icon-only"
            title={t('close')}
            onClick={() => onSelectNode(null)}
          >
            <X size={14} />
          </button>
        </div>

        <div className="inspector-body">
          {tracker?.description && (
            <div className="inspector-section">
              <h4>{t('sectionDescription')}</h4>
              <p className="description-text">{tracker.description}</p>
            </div>
          )}

          <div className="inspector-section">
            <h4>{t('sectionIdValue')}</h4>
            <div className="value-box">
              <span>{rec.displayValue}</span>
              <button
                className="btn btn-icon-only"
                title={t('copy')}
                onClick={() => handleCopy(rec.displayValue)}
              >
                {copiedId === 'main' ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
              </button>
            </div>
            <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
              {t('firstLastSeen', {
                first: formatTime(rec.firstSeen),
                last: formatTime(rec.lastSeen),
              })}
            </div>
          </div>

          <div className="inspector-section">
            <h4>{t('sectionObservedSites', { count: siteList.length })}</h4>
            {siteList.map((s) => (
              <div key={s.siteDomain} className="obs-card">
                <div className="obs-card-head">
                  <button
                    className="clickable-link"
                    onClick={() => onSelectNode(`site:${s.siteDomain}`)}
                  >
                    {s.siteDomain}
                  </button>
                  <span className="pill pill-muted">{t('obsCount', { count: s.count })}</span>
                </div>
                <div className="badge-list">
                  {s.sources.map((src) => (
                    <span key={src} className="pill pill-muted">
                      {getSourceLabel(src)}
                    </span>
                  ))}
                  {s.keyNames.map((k) => (
                    <code key={k} className="mono-code">
                      {k}
                    </code>
                  ))}
                </div>
                {s.targetDomains.length > 0 && (
                  <div style={{ fontSize: 11, color: '#94a3b8' }}>
                    {t('targetDomainLine', { targets: s.targetDomains.join(', ') })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </aside>
    );
  }

  // Site inspector
  if (selectedNodeId.startsWith('site:')) {
    const domain = selectedNodeId.slice(5);
    const site = state.sites[domain];
    if (!site) return null;

    const siteIds = Object.values(state.trackingIds)
      .filter((r) => Boolean(r.sites[domain]))
      .sort((a, b) => Object.keys(b.sites).length - Object.keys(a.sites).length);

    const peerMap = new Map<string, number>();
    for (const r of siteIds) {
      const peers = Object.keys(r.sites).filter((d) => d !== domain);
      for (const p of peers) {
        peerMap.set(p, (peerMap.get(p) ?? 0) + 1);
      }
    }
    const peerSites = Array.from(peerMap.entries()).sort((a, b) => b[1] - a[1]);

    return (
      <aside className="inspector">
        <div className="inspector-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <Globe size={15} color="#38bdf8" />
              <strong style={{ fontSize: 13.5 }}>{site.domain}</strong>
            </div>
            <div style={{ fontSize: 11.5, color: '#94a3b8' }}>{site.title}</div>
          </div>
          <button
            className="btn btn-icon-only"
            title={t('close')}
            onClick={() => onSelectNode(null)}
          >
            <X size={14} />
          </button>
        </div>

        <div className="inspector-body">
          <div className="inspector-section">
            <h4>{t('sectionConnectedPeers', { count: peerSites.length })}</h4>
            {peerSites.length === 0 ? (
              <p className="description-text">{t('noPeerSites')}</p>
            ) : (
              peerSites.map(([peer, count]) => (
                <div key={peer} className="obs-card">
                  <div className="obs-card-head">
                    <button
                      className="clickable-link"
                      onClick={() => onSelectNode(`site:${peer}`)}
                    >
                      {peer}
                    </button>
                    <span className="pill pill-shared">{t('sharedPeerCount', { count })}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="inspector-section">
            <h4>{t('sectionSiteIds', { count: siteIds.length })}</h4>
            {siteIds.map((r) => {
              const { tracker } = resolveEffectiveClassification(r, state.detectionConfig);
              const count = Object.keys(r.sites).length;
              const summary = r.sites[domain];
              return (
                <div key={r.id} className="obs-card">
                  <div className="obs-card-head">
                    <button
                      className="clickable-link"
                      style={{ color: tracker?.color ?? '#e2e8f0' }}
                      onClick={() => onSelectNode(`id:${r.id}`)}
                    >
                      {tracker ? tracker.name : summary.keyNames[0] || 'Tracking ID'}
                    </button>
                    <span className={count >= 2 ? 'pill pill-shared' : 'pill pill-muted'}>
                      {t('sitesShort', { count })}
                    </span>
                  </div>
                  <code className="mono-code">{shortenId(r.displayValue, 28)}</code>
                  <div className="badge-list">
                    {summary.sources.map((s) => (
                      <span key={s} className="pill pill-muted">
                        {getSourceLabel(s)}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="inspector-section">
            <h4>{t('sectionVisitedPages', { count: site.pages.length })}</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {site.pages.slice(-8).map((url) => (
                <div
                  key={url}
                  style={{
                    fontSize: 11,
                    color: '#94a3b8',
                    wordBreak: 'break-all',
                    padding: '4px 6px',
                    background: '#090e1a',
                    borderRadius: 5,
                  }}
                >
                  {url}
                </div>
              ))}
            </div>
          </div>
        </div>
      </aside>
    );
  }

  return null;
};
