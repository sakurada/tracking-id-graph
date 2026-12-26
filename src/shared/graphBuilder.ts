import { t } from './i18n';
import { isNonUserIdentifier } from './idExtractor';
import { CATEGORY_META, getTrackerById, lookupOpenCookieDb, matchTracker } from './trackerCatalog';
import {
  sourceToGroup,
  type DetectionConfig,
  type ExtractedCandidate,
  type GraphData,
  type GraphFilter,
  type GraphIdNode,
  type GraphLink,
  type GraphSiteNode,
  type Observation,
  type ObservationSource,
  type OpenCookieDbMeta,
  type SiteObservationSummary,
  type SiteRecord,
  type SourceGroup,
  type StoreState,
  type TrackerCategory,
  type TrackerInfo,
  type TrackingIdRecord,
} from './types';

export const DEFAULT_DETECTION_CONFIG: DetectionConfig = {
  useRuleBased: true,
  useOpenCookieDb: false,
};

export const DEFAULT_OPEN_COOKIE_DB_META: OpenCookieDbMeta = {
  status: 'idle',
  source: 'jkwakman/Open-Cookie-Database',
};

export const DEFAULT_FILTER: GraphFilter = {
  onlyShared: true,
  groupByTracker: true,
  expandedGroups: [],
  hideAuthSession: true,
  minSites: 2,
  searchQuery: '',
  categories: ['common_id', 'adtech', 'analytics', 'social', 'auth_session', 'unknown_shared'],
  sourceGroups: ['network', 'cookie', 'storage'],
  maxIdNodes: 80,
};

export function createEmptyState(): StoreState {
  return {
    recording: true,
    detectionConfig: { ...DEFAULT_DETECTION_CONFIG },
    openCookieDbMeta: { ...DEFAULT_OPEN_COOKIE_DB_META },
    sites: {},
    trackingIds: {},
    totalEvents: 0,
    updatedAt: Date.now(),
  };
}

export function shortenId(val: string, maxLen = 16): string {
  if (val.length <= maxLen) return val;
  const head = Math.ceil((maxLen - 3) * 0.6);
  const tail = maxLen - 3 - head;
  return `${val.slice(0, head)}...${val.slice(-tail)}`;
}

const MAX_PAGES_PER_SITE = 30;
const MAX_OBSERVATIONS_PER_ID = 40;
const MAX_TRACKING_IDS = 1200;

export function recordSiteVisit(
  state: StoreState,
  siteDomain: string,
  pageUrl: string,
  title?: string,
  favIconUrl?: string,
  timestamp = Date.now()
): void {
  if (!siteDomain) return;
  const existing = state.sites[siteDomain];
  if (!existing) {
    state.sites[siteDomain] = {
      domain: siteDomain,
      title: title || siteDomain,
      favIconUrl,
      pages: pageUrl ? [pageUrl] : [],
      firstVisited: timestamp,
      lastVisited: timestamp,
      visitCount: 1,
    };
  } else {
    existing.lastVisited = Math.max(existing.lastVisited, timestamp);
    existing.visitCount += 1;
    if (title && title !== siteDomain) existing.title = title;
    if (favIconUrl) existing.favIconUrl = favIconUrl;
    if (pageUrl && !existing.pages.includes(pageUrl)) {
      existing.pages.push(pageUrl);
      if (existing.pages.length > MAX_PAGES_PER_SITE) {
        existing.pages.shift();
      }
    }
  }
  state.updatedAt = timestamp;
}

export function ingestCandidate(
  state: StoreState,
  siteDomain: string,
  pageUrl: string,
  candidate: ExtractedCandidate,
  timestamp = Date.now()
): boolean {
  if (!siteDomain || !candidate.normalizedId) return false;

  if (!state.sites[siteDomain]) {
    recordSiteVisit(state, siteDomain, pageUrl, siteDomain, undefined, timestamp);
  }

  let record = state.trackingIds[candidate.normalizedId];
  if (!record) {
    const keys = Object.keys(state.trackingIds);
    if (keys.length >= MAX_TRACKING_IDS) {
      evictOldestSingleSiteId(state);
    }

    const category: TrackerCategory = candidate.tracker?.category ?? 'unknown_shared';
    record = {
      id: candidate.normalizedId,
      displayValue: candidate.rawValue,
      firstSeen: timestamp,
      lastSeen: timestamp,
      tracker: candidate.tracker,
      category,
      confidence: candidate.confidence,
      sites: {},
      observations: [],
    };
    state.trackingIds[candidate.normalizedId] = record;
  } else {
    record.lastSeen = Math.max(record.lastSeen, timestamp);
    if (
      candidate.tracker &&
      (!record.tracker || candidate.tracker.category === 'auth_session')
    ) {
      record.tracker = candidate.tracker;
      record.category = candidate.tracker.category;
    }
    if (candidate.confidence > record.confidence) {
      record.confidence = candidate.confidence;
    }
  }

  // Update per-site summary
  let siteSummary = record.sites[siteDomain];
  if (!siteSummary) {
    siteSummary = {
      siteDomain,
      firstSeen: timestamp,
      lastSeen: timestamp,
      count: 1,
      sources: [candidate.source],
      keyNames: [candidate.keyName],
      targetDomains: candidate.targetDomain ? [candidate.targetDomain] : [],
      sampleUrls: pageUrl ? [pageUrl] : [],
    };
    record.sites[siteDomain] = siteSummary;
  } else {
    siteSummary.lastSeen = Math.max(siteSummary.lastSeen, timestamp);
    siteSummary.count += 1;
    if (!siteSummary.sources.includes(candidate.source)) {
      siteSummary.sources.push(candidate.source);
    }
    if (candidate.keyName && !siteSummary.keyNames.includes(candidate.keyName)) {
      siteSummary.keyNames.push(candidate.keyName);
    }
    if (
      candidate.targetDomain &&
      !siteSummary.targetDomains.includes(candidate.targetDomain)
    ) {
      siteSummary.targetDomains.push(candidate.targetDomain);
    }
    if (
      pageUrl &&
      !siteSummary.sampleUrls.includes(pageUrl) &&
      siteSummary.sampleUrls.length < 5
    ) {
      siteSummary.sampleUrls.push(pageUrl);
    }
  }

  const existingObs = record.observations.find(
    (o) =>
      o.siteDomain === siteDomain &&
      o.source === candidate.source &&
      o.keyName === candidate.keyName &&
      o.targetDomain === candidate.targetDomain
  );
  if (existingObs) {
    existingObs.count += 1;
    existingObs.timestamp = timestamp;
  } else {
    const obs: Observation = {
      siteDomain,
      pageUrl,
      source: candidate.source,
      keyName: candidate.keyName,
      targetDomain: candidate.targetDomain,
      rawValue: candidate.rawValue,
      timestamp,
      count: 1,
    };
    record.observations.push(obs);
    if (record.observations.length > MAX_OBSERVATIONS_PER_ID) {
      record.observations.sort((a, b) => b.timestamp - a.timestamp);
      record.observations.length = MAX_OBSERVATIONS_PER_ID;
    }
  }

  state.totalEvents += 1;
  state.updatedAt = timestamp;
  return true;
}

function evictOldestSingleSiteId(state: StoreState): void {
  let oldestKey: string | null = null;
  let oldestTs = Infinity;

  for (const [k, rec] of Object.entries(state.trackingIds)) {
    const siteCount = Object.keys(rec.sites).length;
    if (siteCount <= 1 && rec.lastSeen < oldestTs) {
      oldestTs = rec.lastSeen;
      oldestKey = k;
    }
  }
  if (oldestKey) {
    delete state.trackingIds[oldestKey];
  }
}

function pickPrimarySourceGroup(sources: ObservationSource[]): SourceGroup {
  if (sources.some((s) => sourceToGroup(s) === 'network')) return 'network';
  if (sources.some((s) => sourceToGroup(s) === 'cookie')) return 'cookie';
  return 'storage';
}

/**
 * Re-evaluates stored records against the active DetectionConfig (rule-based, Open Cookie DB, or both).
 */
export function resolveEffectiveClassification(
  rec: TrackingIdRecord,
  config: DetectionConfig = DEFAULT_DETECTION_CONFIG
): {
  tracker: TrackerInfo | null;
  category: TrackerCategory;
  matchedOpenCookieDb: boolean;
} {
  const sites = Object.values(rec.sites);
  const allKeys = Array.from(new Set(sites.flatMap((s) => s.keyNames)));
  const allTargets = Array.from(new Set(sites.flatMap((s) => s.targetDomains)));

  let ocdMatch: TrackerInfo | null = null;
  if (config.useOpenCookieDb) {
    for (const key of allKeys) {
      const hit = lookupOpenCookieDb(key);
      if (hit) {
        ocdMatch = hit;
        if (hit.category === 'auth_session') break;
      }
    }
  }

  // Open Cookie Database ONLY mode
  if (config.useOpenCookieDb && !config.useRuleBased) {
    if (ocdMatch) {
      return {
        tracker: ocdMatch,
        category: ocdMatch.category,
        matchedOpenCookieDb: true,
      };
    }
    return {
      tracker: null,
      category: 'unknown_shared',
      matchedOpenCookieDb: false,
    };
  }

  let bestMatch: TrackerInfo | null = null;
  for (const key of allKeys) {
    const matched = matchTracker(key, allTargets[0] ?? '', rec.displayValue, config);
    if (matched?.category === 'auth_session') {
      return {
        tracker: matched,
        category: 'auth_session',
        matchedOpenCookieDb: Boolean(ocdMatch),
      };
    }
    if (matched && !bestMatch) {
      bestMatch = matched;
    }
  }

  if (bestMatch) {
    return {
      tracker: bestMatch,
      category: bestMatch.category,
      matchedOpenCookieDb: Boolean(ocdMatch),
    };
  }

  if (rec.tracker && config.useRuleBased) {
    return {
      tracker: rec.tracker,
      category: rec.tracker.category,
      matchedOpenCookieDb: Boolean(ocdMatch),
    };
  }

  return {
    tracker: null,
    category: rec.category,
    matchedOpenCookieDb: Boolean(ocdMatch),
  };
}

function isRecordNonUserIdentifier(rec: TrackingIdRecord): boolean {
  const sites = Object.values(rec.sites);
  const allKeys = Array.from(new Set(sites.flatMap((s) => s.keyNames)));
  if (allKeys.length === 0) {
    return isNonUserIdentifier('', rec.displayValue);
  }
  return allKeys.every((k) => isNonUserIdentifier(k, rec.displayValue));
}

interface EnrichedRecord {
  rec: TrackingIdRecord;
  tracker: TrackerInfo | null;
  category: TrackerCategory;
  matchedSites: SiteObservationSummary[];
}

export function buildGraphData(state: StoreState, filter: GraphFilter): GraphData {
  const allSites = Object.values(state.sites);
  const allIds = Object.values(state.trackingIds);
  const config = state.detectionConfig ?? DEFAULT_DETECTION_CONFIG;

  const enrichedAll = allIds
    .filter((rec) => !isRecordNonUserIdentifier(rec))
    .map((rec) => {
      const { tracker, category, matchedOpenCookieDb } = resolveEffectiveClassification(rec, config);
      return { rec, tracker, category, matchedOpenCookieDb };
    })
    .filter((e) => {
      // In Open Cookie Database ONLY mode, display strictly records matched by Open Cookie Database
      if (config.useOpenCookieDb && !config.useRuleBased) {
        return e.matchedOpenCookieDb;
      }
      return true;
    });

  // Compute global metrics respecting hideAuthSession so KPI cards match what the user cares about
  const relevantIds = filter.hideAuthSession
    ? enrichedAll.filter((e) => e.category !== 'auth_session')
    : enrichedAll;

  const sharedIdRecords = relevantIds.filter((e) => Object.keys(e.rec.sites).length >= 2);
  const knownTrackerSet = new Set<string>();
  for (const e of relevantIds) {
    if (e.tracker) knownTrackerSet.add(e.tracker.id);
  }

  const sitePairs = new Set<string>();
  for (const e of sharedIdRecords) {
    const domains = Object.keys(e.rec.sites).sort();
    for (let i = 0; i < domains.length; i++) {
      for (let j = i + 1; j < domains.length; j++) {
        sitePairs.add(`${domains[i]}<->${domains[j]}`);
      }
    }
  }

  const query = filter.searchQuery.trim().toLowerCase();
  const minSitesRequired = filter.onlyShared ? Math.max(2, filter.minSites) : 1;
  const allowedCategories = new Set(filter.categories);
  const allowedSourceGroups = new Set(filter.sourceGroups);

  const filtered: EnrichedRecord[] = [];
  for (const { rec, tracker, category } of relevantIds) {
    if (!allowedCategories.has(category)) continue;

    const siteEntries = Object.values(rec.sites);
    const matchedSites = siteEntries.filter((s) =>
      s.sources.some((src) => allowedSourceGroups.has(sourceToGroup(src)))
    );
    if (matchedSites.length < minSitesRequired) continue;

    if (query) {
      const haystacks = [
        rec.id,
        rec.displayValue,
        tracker?.name ?? '',
        tracker?.vendor ?? '',
        ...matchedSites.map((s) => s.siteDomain),
        ...matchedSites.flatMap((s) => s.keyNames),
        ...matchedSites.flatMap((s) => s.targetDomains),
      ];
      if (!haystacks.some((h) => h.toLowerCase().includes(query))) {
        continue;
      }
    }

    filtered.push({ rec, tracker, category, matchedSites });
  }

  filtered.sort((a, b) => {
    const siteDiff = b.matchedSites.length - a.matchedSites.length;
    if (siteDiff !== 0) return siteDiff;
    const trackerDiff = Number(Boolean(b.tracker)) - Number(Boolean(a.tracker));
    if (trackerDiff !== 0) return trackerDiff;
    return b.rec.lastSeen - a.rec.lastSeen;
  });

  const siteSharedIdCounts = new Map<string, number>();
  const siteTotalIdCounts = new Map<string, number>();
  for (const { rec } of relevantIds) {
    const domains = Object.keys(rec.sites);
    const isShared = domains.length >= 2;
    for (const d of domains) {
      siteTotalIdCounts.set(d, (siteTotalIdCounts.get(d) ?? 0) + 1);
      if (isShared) {
        siteSharedIdCounts.set(d, (siteSharedIdCounts.get(d) ?? 0) + 1);
      }
    }
  }

  const visibleSiteDomains = new Set<string>();
  const idNodes: GraphIdNode[] = [];
  const links: GraphLink[] = [];

  if (filter.groupByTracker) {
    // Group tracking IDs by tracker ID (or primary targetDomain for unknown shared IDs)
    const buckets = new Map<
      string,
      {
        groupKey: string;
        tracker: TrackerInfo | null;
        category: TrackerCategory;
        label: string;
        items: EnrichedRecord[];
      }
    >();

    for (const item of filtered) {
      const allTargets = Array.from(
        new Set(item.matchedSites.flatMap((s) => s.targetDomains))
      );
      const allKeys = Array.from(new Set(item.matchedSites.flatMap((s) => s.keyNames)));

      let groupKey: string;
      let label: string;
      if (item.tracker) {
        groupKey = `tracker:${item.tracker.id}`;
        label = item.tracker.name;
      } else if (allTargets[0]) {
        groupKey = `domain:${allTargets[0]}`;
        label = allTargets[0];
      } else {
        groupKey = `single:${item.rec.id}`;
        label = allKeys[0] ? `ID (${allKeys[0]})` : 'Shared ID';
      }

      const existing = buckets.get(groupKey);
      if (existing) {
        existing.items.push(item);
      } else {
        buckets.set(groupKey, {
          groupKey,
          tracker: item.tracker,
          category: item.category,
          label,
          items: [item],
        });
      }
    }

    const sortedBuckets = Array.from(buckets.values())
      .map((bucket) => {
        const siteSet = new Set<string>();
        for (const it of bucket.items) {
          for (const s of it.matchedSites) siteSet.add(s.siteDomain);
        }
        return { ...bucket, uniqueSiteCount: siteSet.size };
      })
      .sort((a, b) => {
        if (b.uniqueSiteCount !== a.uniqueSiteCount) {
          return b.uniqueSiteCount - a.uniqueSiteCount;
        }
        return b.items.length - a.items.length;
      })
      .slice(0, filter.maxIdNodes);

    const expandedSet = new Set(filter.expandedGroups ?? []);

    for (const bucket of sortedBuckets) {
      const isMulti = bucket.items.length > 1;
      const isExpanded = isMulti && expandedSet.has(bucket.groupKey);
      const primary = bucket.items[0];
      const memberTrackingIds = bucket.items.map((it) => it.rec.id);
      const groupNodeId = isMulti ? `group:${bucket.groupKey}` : `id:${primary.rec.id}`;
      const bucketColor = bucket.tracker?.color ?? CATEGORY_META[bucket.category].color;

      if (isExpanded) {
        // Emit collapsible group header node + individual child ID nodes directly linked to sites
        const allBucketSources = new Set<ObservationSource>();
        const allBucketKeys = new Set<string>();
        const allBucketTargets = new Set<string>();
        const allBucketSites = new Set<string>();
        let bucketTotalObs = 0;

        for (const it of bucket.items) {
          for (const s of it.matchedSites) {
            allBucketSites.add(s.siteDomain);
            bucketTotalObs += s.count;
            for (const src of s.sources) {
              if (allowedSourceGroups.has(sourceToGroup(src))) allBucketSources.add(src);
            }
            for (const k of s.keyNames) allBucketKeys.add(k);
            for (const td of s.targetDomains) allBucketTargets.add(td);
          }
        }

        const headerKeys = Array.from(allBucketKeys);
        idNodes.push({
          id: groupNodeId,
          kind: 'tracking_id',
          label: bucket.label,
          trackingId: primary.rec.id,
          grouped: true,
          groupKey: bucket.groupKey,
          isGroupHeader: true,
          isExpanded: true,
          memberTrackingIds,
          memberCount: memberTrackingIds.length,
          displayValue: primary.rec.displayValue,
          shortValue: t('expandedShortValue', {
            count: memberTrackingIds.length,
            keys: headerKeys.slice(0, 2).join(', '),
          }),
          tracker: bucket.tracker,
          category: bucket.category,
          siteCount: allBucketSites.size,
          isShared: allBucketSites.size >= 2,
          totalObservations: bucketTotalObs,
          sources: Array.from(allBucketSources),
          keyNames: headerKeys,
          targetDomains: Array.from(allBucketTargets),
          color: bucketColor,
        });

        for (const it of bucket.items) {
          const childNodeId = `id:${it.rec.id}`;
          const childSources = Array.from(
            new Set(
              it.matchedSites.flatMap((s) =>
                s.sources.filter((src) => allowedSourceGroups.has(sourceToGroup(src)))
              )
            )
          );
          const childKeys = Array.from(new Set(it.matchedSites.flatMap((s) => s.keyNames)));
          const childTargets = Array.from(
            new Set(it.matchedSites.flatMap((s) => s.targetDomains))
          );
          const childObs = it.matchedSites.reduce((acc, s) => acc + s.count, 0);
          const childShared = it.matchedSites.length >= 2;
          const childLabel = childKeys[0] ? `${childKeys[0]}` : shortenId(it.rec.displayValue, 16);

          idNodes.push({
            id: childNodeId,
            kind: 'tracking_id',
            label: childLabel,
            trackingId: it.rec.id,
            grouped: false,
            parentGroupKey: bucket.groupKey,
            memberTrackingIds: [it.rec.id],
            memberCount: 1,
            displayValue: it.rec.displayValue,
            shortValue: shortenId(it.rec.displayValue, 22),
            tracker: it.tracker,
            category: it.category,
            siteCount: it.matchedSites.length,
            isShared: childShared,
            totalObservations: childObs,
            sources: childSources,
            keyNames: childKeys,
            targetDomains: childTargets,
            color: bucketColor,
          });

          // Structural link between expanded tracker header and child ID (used in Force layout & hover)
          links.push({
            id: `hier:${groupNodeId}->${childNodeId}`,
            source: groupNodeId,
            target: childNodeId,
            siteDomain: '',
            trackingId: it.rec.id,
            targetNodeId: childNodeId,
            sources: childSources,
            primarySourceGroup: pickPrimarySourceGroup(childSources),
            keyNames: childKeys,
            targetDomains: childTargets,
            count: childObs,
            isShared: childShared,
            isHierarchy: true,
          });

          for (const s of it.matchedSites) {
            visibleSiteDomains.add(s.siteDomain);
            const filteredSources = s.sources.filter((src) =>
              allowedSourceGroups.has(sourceToGroup(src))
            );
            links.push({
              id: `link:${s.siteDomain}->${childNodeId}`,
              source: `site:${s.siteDomain}`,
              target: childNodeId,
              siteDomain: s.siteDomain,
              trackingId: it.rec.id,
              targetNodeId: childNodeId,
              sources: filteredSources,
              primarySourceGroup: pickPrimarySourceGroup(filteredSources),
              keyNames: s.keyNames,
              targetDomains: s.targetDomains,
              count: s.count,
              isShared: childShared,
            });
          }
        }
        continue;
      }

      const siteLinkAgg = new Map<
        string,
        {
          sources: Set<ObservationSource>;
          keyNames: Set<string>;
          targetDomains: Set<string>;
          count: number;
        }
      >();

      const allSources = new Set<ObservationSource>();
      const allKeys = new Set<string>();
      const allTargets = new Set<string>();
      let totalObs = 0;

      for (const it of bucket.items) {
        for (const s of it.matchedSites) {
          visibleSiteDomains.add(s.siteDomain);
          const filteredSources = s.sources.filter((src) =>
            allowedSourceGroups.has(sourceToGroup(src))
          );
          let agg = siteLinkAgg.get(s.siteDomain);
          if (!agg) {
            agg = {
              sources: new Set(),
              keyNames: new Set(),
              targetDomains: new Set(),
              count: 0,
            };
            siteLinkAgg.set(s.siteDomain, agg);
          }
          for (const src of filteredSources) {
            agg.sources.add(src);
            allSources.add(src);
          }
          for (const k of s.keyNames) {
            agg.keyNames.add(k);
            allKeys.add(k);
          }
          for (const td of s.targetDomains) {
            agg.targetDomains.add(td);
            allTargets.add(td);
          }
          agg.count += s.count;
          totalObs += s.count;
        }
      }

      const siteCount = siteLinkAgg.size;
      const isShared = siteCount >= 2;
      const keyArr = Array.from(allKeys);

      idNodes.push({
        id: groupNodeId,
        kind: 'tracking_id',
        label: bucket.label,
        trackingId: primary.rec.id,
        grouped: isMulti,
        groupKey: isMulti ? bucket.groupKey : undefined,
        isExpanded: false,
        memberTrackingIds,
        memberCount: memberTrackingIds.length,
        displayValue: primary.rec.displayValue,
        shortValue: isMulti
          ? `${memberTrackingIds.length} IDs (${keyArr.slice(0, 2).join(', ')}${keyArr.length > 2 ? '…' : ''})`
          : shortenId(primary.rec.displayValue, 18),
        tracker: bucket.tracker,
        category: bucket.category,
        siteCount,
        isShared,
        totalObservations: totalObs,
        sources: Array.from(allSources),
        keyNames: keyArr,
        targetDomains: Array.from(allTargets),
        color: bucketColor,
      });

      for (const [siteDomain, agg] of siteLinkAgg.entries()) {
        const srcArr = Array.from(agg.sources);
        links.push({
          id: `link:${siteDomain}->${groupNodeId}`,
          source: `site:${siteDomain}`,
          target: groupNodeId,
          siteDomain,
          trackingId: primary.rec.id,
          targetNodeId: groupNodeId,
          sources: srcArr,
          primarySourceGroup: pickPrimarySourceGroup(srcArr),
          keyNames: Array.from(agg.keyNames),
          targetDomains: Array.from(agg.targetDomains),
          count: agg.count,
          isShared,
        });
      }
    }
  } else {
    // Detailed 1-node-per-ID mode
    const limited = filtered.slice(0, filter.maxIdNodes);

    for (const { rec, tracker, category, matchedSites } of limited) {
      const isShared = matchedSites.length >= 2;
      const allSources = Array.from(new Set(matchedSites.flatMap((s) => s.sources)));
      const allKeys = Array.from(new Set(matchedSites.flatMap((s) => s.keyNames)));
      const allTargets = Array.from(new Set(matchedSites.flatMap((s) => s.targetDomains)));
      const totalObs = matchedSites.reduce((acc, s) => acc + s.count, 0);

      const nodeId = `id:${rec.id}`;
      const label = tracker
        ? tracker.name
        : allKeys[0]
          ? `ID (${allKeys[0]})`
          : 'Shared ID';

      idNodes.push({
        id: nodeId,
        kind: 'tracking_id',
        label,
        trackingId: rec.id,
        grouped: false,
        memberTrackingIds: [rec.id],
        memberCount: 1,
        displayValue: rec.displayValue,
        shortValue: shortenId(rec.displayValue, 18),
        tracker,
        category,
        siteCount: matchedSites.length,
        isShared,
        totalObservations: totalObs,
        sources: allSources,
        keyNames: allKeys,
        targetDomains: allTargets,
        color: tracker?.color ?? CATEGORY_META[category].color,
      });

      for (const s of matchedSites) {
        visibleSiteDomains.add(s.siteDomain);
        const filteredSources = s.sources.filter((src) =>
          allowedSourceGroups.has(sourceToGroup(src))
        );
        links.push({
          id: `link:${s.siteDomain}->${nodeId}`,
          source: `site:${s.siteDomain}`,
          target: nodeId,
          siteDomain: s.siteDomain,
          trackingId: rec.id,
          targetNodeId: nodeId,
          sources: filteredSources,
          primarySourceGroup: pickPrimarySourceGroup(filteredSources),
          keyNames: s.keyNames,
          targetDomains: s.targetDomains,
          count: s.count,
          isShared,
        });
      }
    }
  }

  if (!filter.onlyShared && !query && visibleSiteDomains.size === 0) {
    for (const s of allSites) {
      visibleSiteDomains.add(s.domain);
    }
  }

  const siteNodes: GraphSiteNode[] = Array.from(visibleSiteDomains)
    .sort()
    .map((domain) => {
      const site: SiteRecord | undefined = state.sites[domain];
      return {
        id: `site:${domain}`,
        kind: 'site',
        label: domain,
        siteDomain: domain,
        title: site?.title ?? domain,
        favIconUrl: site?.favIconUrl,
        pageCount: site?.pages.length ?? 1,
        trackingIdCount: siteTotalIdCounts.get(domain) ?? 0,
        sharedIdCount: siteSharedIdCounts.get(domain) ?? 0,
        visitCount: site?.visitCount ?? 1,
        lastVisited: site?.lastVisited ?? Date.now(),
      };
    });

  return {
    nodes: [...siteNodes, ...idNodes],
    links,
    metrics: {
      totalSites: allSites.length,
      totalIds: relevantIds.length,
      sharedIds: sharedIdRecords.length,
      visibleSites: siteNodes.length,
      visibleIds: idNodes.length,
      visibleLinks: links.length,
      knownTrackers: knownTrackerSet.size,
      crossSitePairs: sitePairs.size,
    },
  };
}

/**
 * Generates realistic sample browsing data so users can immediately explore the graph UI
 * even before visiting multiple live websites.
 */
export function createDemoState(): StoreState {
  const now = Date.now();
  const state = createEmptyState();

  const sites: Array<{ domain: string; title: string; pages: string[] }> = [
    {
      domain: 'news-portal.example.jp',
      title: 'Tech News Portal',
      pages: ['https://news-portal.example.jp/', 'https://news-portal.example.jp/articles/ai-2026'],
    },
    {
      domain: 'shop-mall.example.com',
      title: 'Example Online Mall',
      pages: ['https://shop-mall.example.com/items/headphones', 'https://shop-mall.example.com/cart'],
    },
    {
      domain: 'travel-guide.example.jp',
      title: 'Kyoto Travel Guide',
      pages: ['https://travel-guide.example.jp/kyoto/hotels'],
    },
    {
      domain: 'recipe-blog.example.com',
      title: 'Daily Recipe Blog',
      pages: ['https://recipe-blog.example.com/curry'],
    },
    {
      domain: 'gadget-review.example.org',
      title: 'Gadget Review Weekly',
      pages: ['https://gadget-review.example.org/laptops'],
    },
  ];

  for (const s of sites) {
    for (const p of s.pages) {
      recordSiteVisit(state, s.domain, p, s.title, undefined, now - 60_000);
    }
  }

  const demoSamples: Array<{
    siteDomain: string;
    pageUrl: string;
    candidate: ExtractedCandidate;
  }> = [
    // SharedID across 4 sites
    ...[
      { site: 'news-portal.example.jp', src: 'local_storage' as const, target: 'news-portal.example.jp', key: '_sharedid' },
      { site: 'shop-mall.example.com', src: 'browser_cookie' as const, target: 'shop-mall.example.com', key: '_sharedid' },
      { site: 'travel-guide.example.jp', src: 'network_query' as const, target: 'sharedid.org', key: 'sharedid' },
      { site: 'gadget-review.example.org', src: 'local_storage' as const, target: 'gadget-review.example.org', key: '_pubcid' },
    ].map((x) => ({
      siteDomain: x.site,
      pageUrl: `https://${x.site}/`,
      candidate: {
        normalizedId: '9f8e7d6c-4b3a-41d2-9c88-3f0a1b2c3d4e',
        rawValue: '9f8e7d6c-4b3a-41d2-9c88-3f0a1b2c3d4e',
        keyName: x.key,
        source: x.src,
        targetDomain: x.target,
        tracker: getTrackerById('prebid_sharedid'),
        confidence: 0.98,
      },
    })),

    // ID5 Universal ID across 3 sites
    ...[
      { site: 'news-portal.example.jp', src: 'network_query' as const, target: 'id5-sync.com', key: 'id5id' },
      { site: 'recipe-blog.example.com', src: 'local_storage' as const, target: 'recipe-blog.example.com', key: 'pbjs-id5id' },
      { site: 'gadget-review.example.org', src: 'network_body' as const, target: 'id5-sync.com', key: 'id5id' },
    ].map((x) => ({
      siteDomain: x.site,
      pageUrl: `https://${x.site}/`,
      candidate: {
        normalizedId: 'ID5*k8Qp3mN9xV2wR7zL4cB1tY6hJ0fS5gD8',
        rawValue: 'ID5*k8Qp3mN9xV2wR7zL4cB1tY6hJ0fS5gD8',
        keyName: x.key,
        source: x.src,
        targetDomain: x.target,
        tracker: getTrackerById('id5'),
        confidence: 0.95,
      },
    })),

    // DoubleClick IDE & DSID cookies (demonstrates grouping 2 Google Ads IDs into 1 node)
    ...[
      'news-portal.example.jp',
      'shop-mall.example.com',
      'travel-guide.example.jp',
      'recipe-blog.example.com',
    ].map((site) => ({
      siteDomain: site,
      pageUrl: `https://${site}/`,
      candidate: {
        normalizedId: 'AHWqTUm9xK2pL7vQ4nM8cR1wZ6yF3bN0',
        rawValue: 'AHWqTUm9xK2pL7vQ4nM8cR1wZ6yF3bN0',
        keyName: 'IDE',
        source: 'network_cookie' as const,
        targetDomain: 'doubleclick.net',
        tracker: getTrackerById('google_ads'),
        confidence: 0.95,
      },
    })),
    ...['news-portal.example.jp', 'shop-mall.example.com'].map((site) => ({
      siteDomain: site,
      pageUrl: `https://${site}/`,
      candidate: {
        normalizedId: 'AAO-7r4nK9pL2vQ8mR1wZ5yF3bN6cT0x',
        rawValue: 'AAO-7r4nK9pL2vQ8mR1wZ5yF3bN6cT0x',
        keyName: 'DSID',
        source: 'network_cookie' as const,
        targetDomain: 'doubleclick.net',
        tracker: getTrackerById('google_ads'),
        confidence: 0.95,
      },
    })),

    // Google Session cookies (hidden by default when hideAuthSession=true)
    ...['news-portal.example.jp', 'shop-mall.example.com', 'travel-guide.example.jp'].map(
      (site) => ({
        siteDomain: site,
        pageUrl: `https://${site}/`,
        candidate: {
          normalizedId: 'g.a000qQ9xM7vK2pL4nR8wZ6yF3bN0cT1xA',
          rawValue: 'g.a000qQ9xM7vK2pL4nR8wZ6yF3bN0cT1xA',
          keyName: '__Secure-3PSID',
          source: 'network_cookie' as const,
          targetDomain: 'analytics.google.com',
          tracker: getTrackerById('google_session'),
          confidence: 0.92,
        },
      })
    ),

    // Meta Pixel _fbp across 2 sites
    ...[
      { site: 'shop-mall.example.com', src: 'network_query' as const, target: 'facebook.com', key: 'fbp' },
      { site: 'travel-guide.example.jp', src: 'browser_cookie' as const, target: 'travel-guide.example.jp', key: '_fbp' },
    ].map((x) => ({
      siteDomain: x.site,
      pageUrl: `https://${x.site}/`,
      candidate: {
        normalizedId: 'fb.1.1735001122334.8842109472',
        rawValue: 'fb.1.1735001122334.8842109472',
        keyName: x.key,
        source: x.src,
        targetDomain: x.target,
        tracker: getTrackerById('meta_pixel'),
        confidence: 0.96,
      },
    })),

    // Criteo cto_bundle across 3 sites
    ...['shop-mall.example.com', 'news-portal.example.jp', 'recipe-blog.example.com'].map((site) => ({
      siteDomain: site,
      pageUrl: `https://${site}/`,
      candidate: {
        normalizedId: 'cto_7x9K2mPq4nVw8zR1bL5tY3hJ6fS0',
        rawValue: 'cto_7x9K2mPq4nVw8zR1bL5tY3hJ6fS0',
        keyName: 'cto_bundle',
        source: 'network_query' as const,
        targetDomain: 'gum.criteo.com',
        tracker: getTrackerById('criteo'),
        confidence: 0.94,
      },
    })),

    // Unknown auto-detected cross-site hash shared across 2 sites
    ...['travel-guide.example.jp', 'gadget-review.example.org'].map((site) => ({
      siteDomain: site,
      pageUrl: `https://${site}/`,
      candidate: {
        normalizedId: 'a7f3e9021c844b6da12e9045f7c2881a',
        rawValue: 'a7f3e9021c844b6da12e9045f7c2881a',
        keyName: 'partner_uid',
        source: 'network_query' as const,
        targetDomain: 'sync.ad-exchange.example',
        tracker: null,
        confidence: 0.88,
      },
    })),

    // Single-site GA4 client ID
    {
      siteDomain: 'news-portal.example.jp',
      pageUrl: 'https://news-portal.example.jp/',
      candidate: {
        normalizedId: '1842910384.1735001200',
        rawValue: 'GA1.2.1842910384.1735001200',
        keyName: '_ga',
        source: 'browser_cookie',
        targetDomain: 'news-portal.example.jp',
        tracker: getTrackerById('google_analytics'),
        confidence: 0.96,
      },
    },
  ];

  for (const item of demoSamples) {
    ingestCandidate(state, item.siteDomain, item.pageUrl, item.candidate, now);
  }

  return state;
}
