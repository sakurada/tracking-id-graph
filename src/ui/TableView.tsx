import React from 'react';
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
    if (l.isHierarchy) continue;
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
                <td style={{ color: '#94a3b8' }}>
                  {node.targetDomains.slice(0, 3).join(', ') || '-'}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
