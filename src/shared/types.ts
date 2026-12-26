export type ObservationSource =
  | 'network_query'
  | 'network_cookie'
  | 'network_body'
  | 'network_header'
  | 'browser_cookie'
  | 'local_storage'
  | 'session_storage'
  | 'document_cookie';

export type SourceGroup = 'network' | 'cookie' | 'storage';

export type TrackerCategory =
  | 'common_id'
  | 'analytics'
  | 'adtech'
  | 'social'
  | 'auth_session'
  | 'unknown_shared';

export interface TrackerInfo {
  id: string;
  name: string;
  vendor: string;
  category: TrackerCategory;
  description: string;
  color: string;
}

export interface Observation {
  siteDomain: string;
  pageUrl: string;
  source: ObservationSource;
  keyName: string;
  targetDomain: string;
  rawValue: string;
  timestamp: number;
  count: number;
}

export interface SiteObservationSummary {
  siteDomain: string;
  firstSeen: number;
  lastSeen: number;
  count: number;
  sources: ObservationSource[];
  keyNames: string[];
  targetDomains: string[];
  sampleUrls: string[];
}

export interface TrackingIdRecord {
  /** Normalized canonical identifier used for cross-site matching */
  id: string;
  /** Representative raw value as observed */
  displayValue: string;
  firstSeen: number;
  lastSeen: number;
  tracker: TrackerInfo | null;
  category: TrackerCategory;
  confidence: number;
  sites: Record<string, SiteObservationSummary>;
  observations: Observation[];
}

export interface SiteRecord {
  domain: string;
  title: string;
  favIconUrl?: string;
  pages: string[];
  firstVisited: number;
  lastVisited: number;
  visitCount: number;
}

export interface DetectionConfig {
  /** Built-in heuristic & curated tracker/common-ID rules */
  useRuleBased: boolean;
  /** Community-maintained Open Cookie Database (downloaded on demand) */
  useOpenCookieDb: boolean;
}

export type OpenCookieDbStatus = 'idle' | 'downloading' | 'ready' | 'error';

export interface OpenCookieDbMeta {
  status: OpenCookieDbStatus;
  source: string;
  downloadedAt?: number;
  rawEntries?: number;
  exactCount?: number;
  prefixCount?: number;
  error?: string;
}

export interface StoreState {
  recording: boolean;
  detectionConfig: DetectionConfig;
  openCookieDbMeta: OpenCookieDbMeta;
  sites: Record<string, SiteRecord>;
  trackingIds: Record<string, TrackingIdRecord>;
  totalEvents: number;
  updatedAt: number;
}

export interface ExtractedCandidate {
  normalizedId: string;
  rawValue: string;
  keyName: string;
  source: ObservationSource;
  targetDomain: string;
  tracker: TrackerInfo | null;
  confidence: number;
}

export interface GraphSiteNode {
  id: string;
  kind: 'site';
  label: string;
  siteDomain: string;
  title: string;
  favIconUrl?: string;
  pageCount: number;
  trackingIdCount: number;
  sharedIdCount: number;
  visitCount: number;
  lastVisited: number;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export interface GraphIdNode {
  id: string;
  kind: 'tracking_id';
  label: string;
  trackingId: string;
  grouped: boolean;
  groupKey?: string;
  isGroupHeader?: boolean;
  isExpanded?: boolean;
  parentGroupKey?: string;
  memberTrackingIds: string[];
  memberCount: number;
  displayValue: string;
  shortValue: string;
  tracker: TrackerInfo | null;
  category: TrackerCategory;
  siteCount: number;
  isShared: boolean;
  totalObservations: number;
  sources: ObservationSource[];
  keyNames: string[];
  targetDomains: string[];
  color: string;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export type GraphNode = GraphSiteNode | GraphIdNode;

export interface GraphLink {
  id: string;
  source: string | GraphNode;
  target: string | GraphNode;
  siteDomain: string;
  trackingId: string;
  targetNodeId: string;
  sources: ObservationSource[];
  primarySourceGroup: SourceGroup;
  keyNames: string[];
  targetDomains: string[];
  count: number;
  isShared: boolean;
  isHierarchy?: boolean;
}

export interface GraphMetrics {
  totalSites: number;
  totalIds: number;
  sharedIds: number;
  visibleSites: number;
  visibleIds: number;
  visibleLinks: number;
  knownTrackers: number;
  crossSitePairs: number;
}

export interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
  metrics: GraphMetrics;
}

export interface GraphFilter {
  onlyShared: boolean;
  groupByTracker: boolean;
  expandedGroups: string[];
  hideAuthSession: boolean;
  minSites: number;
  searchQuery: string;
  categories: TrackerCategory[];
  sourceGroups: SourceGroup[];
  maxIdNodes: number;
}

export type LayoutMode = 'bipartite' | 'table';

/** Messages exchanged between content script, UI, and background worker */
export type RuntimeMessage =
  | {
      type: 'STORAGE_SCAN_RESULT';
      pageUrl: string;
      pageTitle: string;
      items: Array<{
        source: 'local_storage' | 'session_storage' | 'document_cookie';
        key: string;
        value: string;
      }>;
    }
  | { type: 'GET_STATE' }
  | { type: 'TOGGLE_RECORDING'; recording?: boolean }
  | { type: 'SET_DETECTION_CONFIG'; config: DetectionConfig }
  | { type: 'DOWNLOAD_OPEN_COOKIE_DB' }
  | { type: 'CLEAR_DATA' }
  | { type: 'LOAD_DEMO_DATA' }
  | { type: 'STATE_UPDATED'; updatedAt: number };

export function sourceToGroup(source: ObservationSource): SourceGroup {
  switch (source) {
    case 'network_query':
    case 'network_body':
    case 'network_header':
      return 'network';
    case 'network_cookie':
    case 'browser_cookie':
    case 'document_cookie':
      return 'cookie';
    case 'local_storage':
    case 'session_storage':
      return 'storage';
  }
}
