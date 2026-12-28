import React from 'react';
import { Mail, Phone } from 'lucide-react';
import { formatEmailHashBadge } from '../shared/emailHash';
import { t } from '../shared/i18n';
import { getCategoryMeta } from '../shared/trackerCatalog';
import type { GraphData, GraphIdNode, ObservationSource } from '../shared/types';

interface TableViewProps {
  data: GraphData;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

function getShortSourceLabel(source: ObservationSource): string {
  switch (source) {
    case 'network_query':
      return t('srcShortNetworkQuery');
    case 'network_cookie':
      return t('srcShortNetworkCookie');
    case 'network_body':
      return t('srcShortNetworkBody');
    case 'network_header':
      return t('srcShortNetworkHeader');
    case 'browser_cookie':
      return t('srcShortBrowserCookie');
    case 'local_storage':
      return t('srcShortLocalStorage');
    case 'session_storage':
      return t('srcShortSessionStorage');
    case 'document_cookie':
      return t('srcShortDocumentCookie');
  }
}

export const TableView: React.FC<TableViewProps> = ({
  data,
  selectedNodeId,
  onSelectNode,
}) => {
  const idNodes = data.nodes.filter(
    (n): n is GraphIdNode => n.kind === 'tracking_id' && !n.isGroupHeader
  );

  const sitesByNodeId = new Map<string, string[]>();
  for (const l of data.links) {
    if (l.isHierarchy || l.isTargetLink) continue;
    const arr = sitesByNodeId.get(l.targetNodeId) ?? [];
    if (!arr.includes(l.siteDomain)) arr.push(l.siteDomain);
    sitesByNodeId.set(l.targetNodeId, arr);
  }

  return (
    <div className="table-view">
      <table className="data-table">
        <thead>
          <tr>
            <th>{t('colTrackerType')}</th>
            <th>{t('colTrackingIdValue')}</th>
            <th>{t('colSharedSites')}</th>
            <th>{t('colKeySource')}</th>
            <th>{t('colTargetDomain')}</th>
          </tr>
        </thead>
        <tbody>
          {idNodes.map((node) => {
            const cat = getCategoryMeta(node.category);
            const sites = sitesByNodeId.get(node.id) ?? [];
            return (
              <tr
                key={node.id}
                className={selectedNodeId === node.id ? 'selected' : ''}
                onClick={() => onSelectNode(node.id)}
              >
                <td>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>
                    {node.label}
                    {node.memberCount > 1 && (
                      <span className="pill pill-muted" style={{ marginLeft: 6 }}>
                        {node.memberCount} IDs
                      </span>
                    )}
                  </div>
                  <span
                    className="pill"
                    style={{
                      color: cat.color,
                      background: cat.bg,
                      borderColor: `${cat.color}55`,
                    }}
                  >
                    {cat.shortLabel}
                  </span>
                </td>
                <td>
                  <code className="mono-code">{node.shortValue}</code>
                  {node.emailHashMatches && node.emailHashMatches.length > 0 && (
                    <div className="badge-list" style={{ marginTop: 5 }}>
                      {node.emailHashMatches.map((m) => (
                        <span
                          key={`${m.sourceEmail}:${m.algorithm}:${m.encoding}:${m.normalization}:${m.saltMode ?? ''}`}
                          className="pill pill-email-match"
                          title={`${m.sourceEmail} (${m.normalizedEmail})`}
                        >
                          {m.kind === 'phone' ? <Phone size={10} /> : <Mail size={10} />}
                          {(data.emailSearch?.queries.length ?? 0) > 1
                            ? `${m.sourceEmail} · ${formatEmailHashBadge(m)}`
                            : formatEmailHashBadge(m)}
                        </span>
                      ))}
                    </div>
                  )}
                </td>
                <td>
                  <div style={{ marginBottom: 4 }}>
                    <span className={node.isShared ? 'pill pill-shared' : 'pill pill-muted'}>
                      {t('sitesBadge', { count: node.siteCount })}
                    </span>
                  </div>
                  <div className="badge-list">
                    {sites.map((s) => (
                      <span key={s} className="pill pill-site">
                        {s}
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  <div className="badge-list" style={{ marginBottom: 4 }}>
                    {node.keyNames.slice(0, 4).map((k) => (
                      <code key={k} className="mono-code">
                        {k}
                      </code>
                    ))}
                  </div>
                  <div className="badge-list">
                    {node.sources.map((src) => (
                      <span key={src} className="pill pill-muted">
                        {getShortSourceLabel(src)}
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  {node.targetDomains.length > 0 ? (
                    <div className="badge-list">
                      {node.targetDomains.slice(0, 6).map((td) => (
                        <button
                          key={td}
                          className="pill pill-target"
                          style={{ cursor: 'pointer' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectNode(`target:${td.toLowerCase()}`);
                          }}
                        >
                          {td}
                        </button>
                      ))}
                      {node.targetDomains.length > 6 && (
                        <span
                          className="pill pill-muted"
                          title={node.targetDomains.slice(6).join(', ')}
                        >
                          +{node.targetDomains.length - 6}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span style={{ color: '#64748b' }}>-</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
