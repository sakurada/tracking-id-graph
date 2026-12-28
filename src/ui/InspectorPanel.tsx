import React, { useState } from 'react';
import { Check, Copy, Globe, KeyRound, Layers, Mail, Phone, Send, X } from 'lucide-react';
import { formatEmailHashBadge } from '../shared/emailHash';
import { resolveEffectiveClassification, shortenId } from '../shared/graphBuilder';
import { extractSiteDomain } from '../shared/idExtractor';
import { isJapanese, t } from '../shared/i18n';
import { getCategoryMeta } from '../shared/trackerCatalog';
import type {
  GraphData,
  GraphIdNode,
  IdentifierNormalization,
  ObservationSource,
  StoreState,
} from '../shared/types';

function getNormalizationLabel(norm: IdentifierNormalization): string {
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

  // Destination (Target) domain inspector
  if (selectedNodeId.startsWith('target:')) {
    const targetDomain = selectedNodeId.slice(7).toLowerCase();
    const matchedEntries: Array<{
      rec: StoreState['trackingIds'][string];
      sites: string[];
      sources: ObservationSource[];
      keys: string[];
      count: number;
    }> = [];
    const senderSiteCounts = new Map<string, number>();
    let isThirdParty = false;

    for (const rec of Object.values(state.trackingIds)) {
      const obsForTarget = rec.observations.filter(
        (o) => o.targetDomain.toLowerCase() === targetDomain
      );
      const siteSummaries = Object.values(rec.sites).filter((s) =>
        s.targetDomains.some((d) => d.toLowerCase() === targetDomain)
      );
      if (obsForTarget.length === 0 && siteSummaries.length === 0) continue;

      const sitesSet = new Set<string>();
      const sourcesSet = new Set<ObservationSource>();
      const keysSet = new Set<string>();
      let count = 0;

      if (obsForTarget.length > 0) {
        for (const o of obsForTarget) {
          sitesSet.add(o.siteDomain);
          sourcesSet.add(o.source);
          if (o.keyName) keysSet.add(o.keyName);
          count += o.count;
          if (extractSiteDomain(targetDomain) !== o.siteDomain) {
            isThirdParty = true;
          }
        }
      } else {
        for (const s of siteSummaries) {
          sitesSet.add(s.siteDomain);
          for (const src of s.sources) sourcesSet.add(src);
          for (const k of s.keyNames) keysSet.add(k);
          count += s.count;
          if (extractSiteDomain(targetDomain) !== s.siteDomain) {
            isThirdParty = true;
          }
        }
      }

      const siteArr = Array.from(sitesSet).sort();
      for (const sd of siteArr) {
        senderSiteCounts.set(sd, (senderSiteCounts.get(sd) ?? 0) + 1);
      }

      matchedEntries.push({
        rec,
        sites: siteArr,
        sources: Array.from(sourcesSet),
        keys: Array.from(keysSet),
        count,
      });
    }

    matchedEntries.sort((a, b) => b.sites.length - a.sites.length || b.count - a.count);
    const senderSites = Array.from(senderSiteCounts.entries()).sort((a, b) => b[1] - a[1]);

    return (
      <aside className="inspector">
        <div className="inspector-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <Send size={14} color={isThirdParty ? '#f59e0b' : '#94a3b8'} />
              <strong style={{ fontSize: 13.5, wordBreak: 'break-all' }}>{targetDomain}</strong>
            </div>
            <div className="badge-list">
              <span className={`pill ${isThirdParty ? 'pill-target' : 'pill-target-1p'}`}>
                {isThirdParty ? t('targetExternalLabel') : t('targetFirstPartyLabel')}
              </span>
              <span className="pill pill-muted">
                {t('groupBadge', { sites: senderSites.length, ids: matchedEntries.length })}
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
          <div className="inspector-section">
            <h4>{t('sectionSenderSites', { count: senderSites.length })}</h4>
            <div className="badge-list">
              {senderSites.map(([domain, idCount]) => (
                <button
                  key={domain}
                  className="pill pill-site"
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectNode(`site:${domain}`)}
                >
                  {domain} ({idCount})
                </button>
              ))}
            </div>
          </div>

          <div className="inspector-section">
            <h4>{t('sectionReceivedIds', { count: matchedEntries.length })}</h4>
            {matchedEntries.map(({ rec, sites, sources, keys, count }) => {
              const { tracker } = resolveEffectiveClassification(rec, state.detectionConfig);
              const emailMatches = graphData.emailSearch?.matchedById[rec.id];
              return (
                <div key={rec.id} className="obs-card">
                  <div className="obs-card-head">
                    <button
                      className="clickable-link"
                      style={{ color: tracker?.color ?? '#e2e8f0' }}
                      onClick={() => onSelectNode(`id:${rec.id}`)}
                    >
                      {tracker ? tracker.name : keys[0] || 'Tracking ID'}
                    </button>
                    <span className="pill pill-muted">{t('obsCount', { count })}</span>
                  </div>
                  <code className="mono-code">{shortenId(rec.displayValue, 32)}</code>
                  {emailMatches && emailMatches.length > 0 && (
                    <div className="badge-list">
                      {emailMatches.map((m) => (
                        <span
                          key={`${m.sourceEmail}:${m.algorithm}:${m.encoding}:${m.normalization}:${m.saltMode ?? ''}`}
                          className="pill pill-email-match"
                        >
                          {m.kind === 'phone' ? <Phone size={10} /> : <Mail size={10} />}
                          {(graphData.emailSearch?.queries.length ?? 0) > 1
                            ? `${m.sourceEmail} · ${formatEmailHashBadge(m)}`
                            : formatEmailHashBadge(m)}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="badge-list">
                    {sites.map((s) => (
                      <button
                        key={s}
                        className="pill pill-site"
                        style={{ cursor: 'pointer' }}
                        onClick={() => onSelectNode(`site:${s}`)}
                      >
                        {s}
                      </button>
                    ))}
                    {keys.slice(0, 3).map((k) => (
                      <code key={k} className="mono-code">
                        {k}
                      </code>
                    ))}
                    {sources.map((src) => (
                      <span key={src} className="pill pill-muted">
                        {getSourceLabel(src)}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    );
  }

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

    const groupTargets = Array.from(
      new Set(
        memberRecords.flatMap((rec) =>
          Object.values(rec.sites).flatMap((s) => s.targetDomains.map((d) => d.toLowerCase()))
        )
      )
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
          {groupNode.emailHashMatches && groupNode.emailHashMatches.length > 0 && graphData.emailSearch && (
            <div className="inspector-section">
              <h4>{t('sectionEmailHashMatch')}</h4>
              <div className="email-match-callout">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
                  <Mail size={13} color="#34d399" />
                  <strong style={{ fontSize: 12, color: '#a7f3d0', wordBreak: 'break-all' }}>
                    {Array.from(new Set(groupNode.emailHashMatches.map((m) => m.sourceEmail))).join(', ')}
                  </strong>
                </div>
                <div className="badge-list">
                  {groupNode.emailHashMatches.map((m) => (
                    <span
                      key={`${m.sourceEmail}:${m.algorithm}:${m.encoding}:${m.normalization}:${m.saltMode ?? ''}`}
                      className="pill pill-email-match"
                    >
                      {(graphData.emailSearch?.queries.length ?? 0) > 1 ? `${m.sourceEmail} · ` : ''}
                      {formatEmailHashBadge(m)} · {getNormalizationLabel(m.normalization)}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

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

          {groupTargets.length > 0 && (
            <div className="inspector-section">
              <h4>{t('sectionTargetDomains', { count: groupTargets.length })}</h4>
              <div className="badge-list">
                {groupTargets.map((td) => (
                  <button
                    key={td}
                    className="pill pill-target"
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelectNode(`target:${td}`)}
                  >
                    <Send size={9} />
                    {td}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="inspector-section">
            <h4>{t('sectionGroupIds', { count: memberRecords.length })}</h4>
            {memberRecords.map((rec) => {
              const sites = Object.values(rec.sites);
              const keys = Array.from(new Set(sites.flatMap((s) => s.keyNames)));
              const targets = Array.from(
                new Set(sites.flatMap((s) => s.targetDomains.map((d) => d.toLowerCase())))
              );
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
                  {targets.length > 0 && (
                    <div className="badge-list">
                      {targets.slice(0, 3).map((td) => (
                        <button
                          key={td}
                          className="pill pill-target"
                          style={{ cursor: 'pointer' }}
                          onClick={() => onSelectNode(`target:${td}`)}
                        >
                          → {td}
                        </button>
                      ))}
                    </div>
                  )}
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
    const idEmailMatches = graphData.emailSearch?.matchedById[rec.id];
    const idTargetList = Array.from(
      new Set(siteList.flatMap((s) => s.targetDomains.map((d) => d.toLowerCase())))
    ).sort();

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
          {idEmailMatches && idEmailMatches.length > 0 && graphData.emailSearch && (
            <div className="inspector-section">
              <h4>{t('sectionEmailHashMatch')}</h4>
              <div className="email-match-callout">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, flexWrap: 'wrap' }}>
                  <Mail size={13} color="#34d399" />
                  <strong style={{ fontSize: 12, color: '#a7f3d0', wordBreak: 'break-all' }}>
                    {Array.from(new Set(idEmailMatches.map((m) => m.sourceEmail))).join(', ')}
                  </strong>
                </div>
                <div className="badge-list" style={{ marginBottom: 6 }}>
                  {idEmailMatches.map((m) => (
                    <span
                      key={`${m.sourceEmail}:${m.algorithm}:${m.encoding}:${m.normalization}:${m.saltMode ?? ''}`}
                      className="pill pill-email-match"
                    >
                      {(graphData.emailSearch?.queries.length ?? 0) > 1 ? `${m.sourceEmail} · ` : ''}
                      {formatEmailHashBadge(m)} · {getNormalizationLabel(m.normalization)}
                    </span>
                  ))}
                </div>
                <code className="mono-code" style={{ display: 'block', fontSize: 10.5 }}>
                  {idEmailMatches[0].digest}
                </code>
              </div>
            </div>
          )}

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

          {idTargetList.length > 0 && (
            <div className="inspector-section">
              <h4>{t('sectionTargetDomains', { count: idTargetList.length })}</h4>
              <div className="badge-list">
                {idTargetList.map((td) => {
                  const is3p = siteList.some((s) => extractSiteDomain(td) !== s.siteDomain);
                  return (
                    <button
                      key={td}
                      className={`pill ${is3p ? 'pill-target' : 'pill-target-1p'}`}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onSelectNode(`target:${td}`)}
                    >
                      <Send size={9} />
                      {td}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="inspector-section">
            <h4>{t('sectionObservedSites', { count: siteList.length })}</h4>
            {siteList.map((s) => {
              const siteObs = rec.observations
                .filter((o) => o.siteDomain === s.siteDomain)
                .sort((a, b) => b.count - a.count);
              return (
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
                  {siteObs.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {siteObs.map((o, idx) => {
                        const lower = o.targetDomain.toLowerCase();
                        const is3p = Boolean(lower) && extractSiteDomain(lower) !== s.siteDomain;
                        return (
                          <div
                            key={`${lower}:${o.keyName}:${o.source}:${idx}`}
                            className="badge-list"
                            style={{ alignItems: 'center' }}
                          >
                            {o.targetDomain && (
                              <button
                                className={`pill ${is3p ? 'pill-target' : 'pill-target-1p'}`}
                                style={{ cursor: 'pointer' }}
                                onClick={() => onSelectNode(`target:${lower}`)}
                              >
                                → {o.targetDomain}
                              </button>
                            )}
                            {o.keyName && <code className="mono-code">{o.keyName}</code>}
                            <span className="pill pill-muted">{getSourceLabel(o.source)}</span>
                            {siteObs.length > 1 && (
                              <span style={{ fontSize: 10.5, color: '#64748b' }}>
                                {t('obsCount', { count: o.count })}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <>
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
                        <div className="badge-list" style={{ marginTop: 2 }}>
                          {s.targetDomains.map((td) => {
                            const lower = td.toLowerCase();
                            const is3p = extractSiteDomain(lower) !== s.siteDomain;
                            return (
                              <button
                                key={lower}
                                className={`pill ${is3p ? 'pill-target' : 'pill-target-1p'}`}
                                style={{ cursor: 'pointer' }}
                                onClick={() => onSelectNode(`target:${lower}`)}
                              >
                                → {td}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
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
    const siteTargetMap = new Map<string, { count: number; isThirdParty: boolean }>();
    for (const r of siteIds) {
      const peers = Object.keys(r.sites).filter((d) => d !== domain);
      for (const p of peers) {
        peerMap.set(p, (peerMap.get(p) ?? 0) + 1);
      }
      const summary = r.sites[domain];
      for (const td of summary.targetDomains) {
        const lower = td.toLowerCase();
        const prev = siteTargetMap.get(lower);
        const is3p = extractSiteDomain(lower) !== domain;
        if (prev) {
          prev.count += 1;
          prev.isThirdParty = prev.isThirdParty || is3p;
        } else {
          siteTargetMap.set(lower, { count: 1, isThirdParty: is3p });
        }
      }
    }
    const peerSites = Array.from(peerMap.entries()).sort((a, b) => b[1] - a[1]);
    const siteTargets = Array.from(siteTargetMap.entries()).sort((a, b) => {
      const tpDiff = Number(b[1].isThirdParty) - Number(a[1].isThirdParty);
      if (tpDiff !== 0) return tpDiff;
      return b[1].count - a[1].count;
    });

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
            <h4>{t('sectionTargetDomains', { count: siteTargets.length })}</h4>
            {siteTargets.length === 0 ? (
              <p className="description-text">{t('noTargetDomains')}</p>
            ) : (
              <div className="badge-list">
                {siteTargets.map(([td, info]) => (
                  <button
                    key={td}
                    className={`pill ${info.isThirdParty ? 'pill-target' : 'pill-target-1p'}`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelectNode(`target:${td}`)}
                  >
                    <Send size={9} />
                    {td} ({info.count})
                  </button>
                ))}
              </div>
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
                    {summary.targetDomains.slice(0, 3).map((td) => {
                      const lower = td.toLowerCase();
                      const is3p = extractSiteDomain(lower) !== domain;
                      return (
                        <button
                          key={lower}
                          className={`pill ${is3p ? 'pill-target' : 'pill-target-1p'}`}
                          style={{ cursor: 'pointer' }}
                          onClick={() => onSelectNode(`target:${lower}`)}
                        >
                          → {td}
                        </button>
                      );
                    })}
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
