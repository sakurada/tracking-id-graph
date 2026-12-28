import {
  bytesToBase64,
  classifyIdentifierKind,
  computeMultiEmailHashes,
  createEmailHashMatcher,
  DEFAULT_EMAIL_HASH_OPTIONS,
  md5Hex,
  parseEmailQueries,
  sha256Bytes,
  sha256Hex,
  sha256OfMd5Hex,
} from './emailHash';
import { t } from './i18n';
import { extractSiteDomain, isNonUserIdentifier } from './idExtractor';
import { CATEGORY_META, getTrackerById, lookupOpenCookieDb, matchTracker } from './trackerCatalog';
import {
  sourceToGroup,
  type DetectionConfig,
  type EmailHashMatch,
  type EmailPerAddressSummary,
  type EmailSearchSummary,
  type ExtractedCandidate,
  type GraphData,
  type GraphFilter,
  type GraphIdNode,
  type GraphLink,
  type GraphSiteNode,
  type GraphTargetNode,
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
  showTargetDomains: true,
  expandedGroups: [],
  hideAuthSession: true,
  minSites: 2,
  searchQuery: '',
  emailQuery: '',
  emailHashOptions: {
    normalizations: [...DEFAULT_EMAIL_HASH_OPTIONS.normalizations],
    phoneNormalizations: [...(DEFAULT_EMAIL_HASH_OPTIONS.phoneNormalizations ?? [])],
    defaultCountryCode: DEFAULT_EMAIL_HASH_OPTIONS.defaultCountryCode ?? '81',
    algorithms: [...DEFAULT_EMAIL_HASH_OPTIONS.algorithms],
    encodings: [...DEFAULT_EMAIL_HASH_OPTIONS.encodings],
    salt: '',
    saltModes: [...DEFAULT_EMAIL_HASH_OPTIONS.saltModes],
  },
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
export const MAX_TRACKING_IDS = 4000;
const EVICTION_BATCH_SIZE = 200;

const PROTECTED_HASH_PATTERNS: RegExp[] = [
  /^[0-9a-f]{32}$/i,
  /^[0-9a-f]{40}$/i,
  /^[0-9a-f]{56}$/i,
  /^[0-9a-f]{64}$/i,
  /^[0-9a-f]{96}$/i,
  /^[0-9a-f]{128}$/i,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  /^[A-Za-z0-9+/_-]{22}={0,2}$/,
  /^[A-Za-z0-9+/_-]{27}={0,1}$/,
  /^[A-Za-z0-9+/_-]{38}={0,2}$/,
  /^[A-Za-z0-9+/_-]{43}={0,1}$/,
  /^[A-Za-z0-9+/_-]{64}$/,
  /^[A-Za-z0-9+/_-]{86}={0,2}$/,
  /^[A-Z2-7]{26,104}={0,6}$/i,
];

const EMAIL_HASH_KEY_PATTERN =
  /(?:^|[_.\-\[])(em|hem|email|mail)(?:$|[_.\-\]])/i;

const PHONE_HASH_KEY_PATTERN =
  /(?:^|[_.\-\[])(ph|hph|phone|tel)(?:$|[_.\-\]])/i;

const HASH_ALGO_KEY_PATTERN =
  /(?:^|[_.\-\[])(sha256|sha512|sha384|sha224|sha3|sha1|md5|hmac)(?:$|[_.\-\]])/i;

function hasEmailHashKeyHint(keys: string[]): boolean {
  return keys.some((k) => EMAIL_HASH_KEY_PATTERN.test(k));
}

function hasPhoneHashKeyHint(keys: string[]): boolean {
  return keys.some((k) => PHONE_HASH_KEY_PATTERN.test(k));
}

function isHashShapedRecord(rec: TrackingIdRecord): boolean {
  if (PROTECTED_HASH_PATTERNS.some((re) => re.test(rec.id) || re.test(rec.displayValue))) {
    return true;
  }
  for (const s of Object.values(rec.sites)) {
    if (
      s.keyNames.some(
        (k) =>
          EMAIL_HASH_KEY_PATTERN.test(k) ||
          PHONE_HASH_KEY_PATTERN.test(k) ||
          HASH_ALGO_KEY_PATTERN.test(k)
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Eviction priority tier (lower = evicted first):
 * 0: Single-site unknown non-hash ephemeral tokens
 * 1: Single-site auth/session cookies
 * 2: Single-site known tracker non-hash IDs
 * 3: Single-site common_id / hashed_email / cryptographic-hash-shaped IDs (protected)
 * 4: Cross-site shared IDs (2+ sites; never evicted while any single-site ID exists)
 */
function getEvictionTier(rec: TrackingIdRecord): number {
  const siteCount = Object.keys(rec.sites).length;
  if (siteCount >= 2) return 4;
  if (
    rec.tracker?.id === 'hashed_email' ||
    rec.category === 'common_id' ||
    isHashShapedRecord(rec)
  ) {
    return 3;
  }
  if (rec.category === 'auth_session') return 1;
  if (rec.tracker !== null) return 2;
  return 0;
}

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
      compactStateForStorage(state, MAX_TRACKING_IDS - EVICTION_BATCH_SIZE);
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

/**
 * Compacts lowest-priority single-site IDs down to `targetMaxIds` in O(N log N),
 * preserving cross-site shared IDs (tier 4) and cryptographic-hash / hashed-email IDs (tier 3).
 */
export function compactStateForStorage(state: StoreState, targetMaxIds: number): number {
  const entries = Object.entries(state.trackingIds);
  const excess = entries.length - targetMaxIds;
  if (excess <= 0) return 0;

  const candidates: Array<{ key: string; tier: number; lastSeen: number }> = [];
  for (const [key, rec] of entries) {
    const tier = getEvictionTier(rec);
    // Never evict cross-site shared IDs (tier 4) during compaction
    if (tier >= 4) continue;
    candidates.push({ key, tier, lastSeen: rec.lastSeen });
  }

  candidates.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    return a.lastSeen - b.lastSeen;
  });

  const toRemove = Math.min(excess, candidates.length);
  for (let i = 0; i < toRemove; i++) {
    delete state.trackingIds[candidates[i].key];
  }
  return toRemove;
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

  let ocdMatch: TrackerInfo | null = null;
  let ocdAuthMatch: TrackerInfo | null = null;
  if (config.useOpenCookieDb) {
    for (const key of allKeys) {
      const hit = lookupOpenCookieDb(key);
      if (!hit) continue;
      if (hit.category === 'auth_session') {
        if (!ocdAuthMatch) ocdAuthMatch = hit;
      } else if (!ocdMatch) {
        ocdMatch = hit;
      }
    }
  }
  const effectiveOcdMatch = ocdMatch ?? ocdAuthMatch;

  // Open Cookie Database ONLY mode
  if (config.useOpenCookieDb && !config.useRuleBased) {
    if (effectiveOcdMatch) {
      return {
        tracker: effectiveOcdMatch,
        category: effectiveOcdMatch.category,
        matchedOpenCookieDb: true,
      };
    }
    return {
      tracker: null,
      category: 'unknown_shared',
      matchedOpenCookieDb: false,
    };
  }

  // Evaluate each actual (keyName, targetDomain) pair from observations so one vendor
  // (e.g. Meta Pixel) does not hijack an ID that is actually shared across multiple vendors.
  const pairs: Array<{ key: string; target: string; siteDomain: string }> = [];
  const pairSeen = new Set<string>();
  const addPair = (key: string, target: string, siteDomain: string) => {
    const sig = `${key.toLowerCase()}::${target.toLowerCase()}::${siteDomain}`;
    if (pairSeen.has(sig)) return;
    pairSeen.add(sig);
    pairs.push({ key, target, siteDomain });
  };

  if (rec.observations.length > 0) {
    for (const obs of rec.observations) {
      addPair(obs.keyName, obs.targetDomain, obs.siteDomain);
    }
  } else {
    for (const s of sites) {
      const targets = s.targetDomains.length > 0 ? s.targetDomains : [''];
      const keys = s.keyNames.length > 0 ? s.keyNames : [''];
      for (const k of keys) {
        for (const td of targets) {
          addPair(k, td, s.siteDomain);
        }
      }
    }
  }

  const matchedTrackersById = new Map<string, TrackerInfo>();
  const thirdPartyTargetSites = new Set<string>();
  let authSessionMatch: TrackerInfo | null = null;

  for (const { key, target, siteDomain } of pairs) {
    if (target) {
      const targetSite = extractSiteDomain(target);
      if (targetSite && targetSite !== siteDomain) {
        thirdPartyTargetSites.add(targetSite);
      }
    }
    const matched = matchTracker(key, target, rec.displayValue, config);
    if (!matched) continue;
    if (matched.category === 'auth_session') {
      if (!authSessionMatch) authSessionMatch = matched;
      continue;
    }
    if (!matchedTrackersById.has(matched.id)) {
      matchedTrackersById.set(matched.id, matched);
    }
  }

  const matchedTrackers = Array.from(matchedTrackersById.values());
  const nonHashGenericTrackers = matchedTrackers.filter(
    (tr) => tr.id !== 'hashed_email' && tr.id !== 'hashed_phone'
  );
  const commonIdTrackers = nonHashGenericTrackers.filter((tr) => tr.category === 'common_id');
  const isMultiVendor = nonHashGenericTrackers.length >= 2 || thirdPartyTargetSites.size >= 2;
  const isPhoneLike =
    matchedTrackersById.has('hashed_phone') ||
    (isHashShapedRecord(rec) && hasPhoneHashKeyHint(allKeys));
  const isEmailLike =
    matchedTrackersById.has('hashed_email') ||
    (isHashShapedRecord(rec) && hasEmailHashKeyHint(allKeys));
  const hasStrongVendorValueFormat =
    /^GA\d\.\d\.\d+\.\d+$/i.test(rec.displayValue) ||
    /^fb\.\d+\.\d+\.\d+$/i.test(rec.displayValue);
  const matchedOcd = Boolean(effectiveOcdMatch);

  // 1. Multi-vendor hashed phone / hashed email -> vendor-neutral Hashed Phone / Hashed Email
  if (isMultiVendor && isPhoneLike && !isEmailLike) {
    const hphTracker = getTrackerById('hashed_phone');
    if (hphTracker) {
      return {
        tracker: hphTracker,
        category: 'common_id',
        matchedOpenCookieDb: matchedOcd,
      };
    }
  }

  if (isMultiVendor && isEmailLike) {
    const hemTracker = getTrackerById('hashed_email');
    if (hemTracker) {
      return {
        tracker: hemTracker,
        category: 'common_id',
        matchedOpenCookieDb: matchedOcd,
      };
    }
  }

  // 2. Multi-vendor non-email ID (e.g. cross-SSP cookie sync or customer UUID sent to multiple companies):
  //    Keep single common_id framework (SharedID/ID5/UID2/LiveRamp) or strong vendor format (GA/fbp),
  //    otherwise classify neutrally so one vendor (e.g. Meta or Google) does not hijack the whole ID.
  if (isMultiVendor) {
    if (commonIdTrackers.length === 1) {
      return {
        tracker: commonIdTrackers[0],
        category: commonIdTrackers[0].category,
        matchedOpenCookieDb: matchedOcd,
      };
    }
    if (hasStrongVendorValueFormat && matchedTrackers.length >= 1) {
      return {
        tracker: matchedTrackers[0],
        category: matchedTrackers[0].category,
        matchedOpenCookieDb: matchedOcd,
      };
    }
    return {
      tracker: null,
      category: 'unknown_shared',
      matchedOpenCookieDb: matchedOcd,
    };
  }

  if (matchedTrackers.length >= 1) {
    return {
      tracker: matchedTrackers[0],
      category: matchedTrackers[0].category,
      matchedOpenCookieDb: matchedOcd,
    };
  }

  if (authSessionMatch) {
    return {
      tracker: authSessionMatch,
      category: 'auth_session',
      matchedOpenCookieDb: matchedOcd,
    };
  }

  if (rec.tracker && config.useRuleBased) {
    return {
      tracker: rec.tracker,
      category: rec.tracker.category,
      matchedOpenCookieDb: matchedOcd,
    };
  }

  return {
    tracker: null,
    category: rec.category,
    matchedOpenCookieDb: matchedOcd,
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
  emailHashMatches?: EmailHashMatch[];
}

function mergeEmailHashMatches(lists: Array<EmailHashMatch[] | undefined>): EmailHashMatch[] | undefined {
  const merged: EmailHashMatch[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    if (!list) continue;
    for (const m of list) {
      const key = `${m.sourceEmail}:${m.algorithm}:${m.encoding}:${m.normalization}:${m.saltMode ?? ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(m);
      }
    }
  }
  return merged.length > 0 ? merged : undefined;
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
  const explicitEmails = parseEmailQueries(filter.emailQuery ?? '', false);
  const hasExplicitEmail = explicitEmails.length > 0;
  const searchBoxEmails = !hasExplicitEmail
    ? parseEmailQueries(filter.searchQuery ?? '', true)
    : [];
  const searchBoxIsEmail = searchBoxEmails.length > 0;
  const activeEmailQueries = hasExplicitEmail ? explicitEmails : searchBoxEmails;
  const activeEmailOptions = filter.emailHashOptions ?? DEFAULT_EMAIL_HASH_OPTIONS;
  const activeEmailDigests =
    activeEmailQueries.length > 0
      ? computeMultiEmailHashes(activeEmailQueries, activeEmailOptions)
      : [];

  let emailSearch: EmailSearchSummary | undefined;
  const emailMatchesById: Record<string, EmailHashMatch[]> = {};
  if (activeEmailQueries.length > 0 && activeEmailDigests.length > 0) {
    const matcher = createEmailHashMatcher(activeEmailDigests);
    let matchedTotalIds = 0;
    let matchedSharedIds = 0;
    let matchedSingleSiteIds = 0;
    const perEmailMap = new Map<string, EmailPerAddressSummary>();
    for (const em of activeEmailQueries) {
      perEmailMap.set(em, {
        email: em,
        kind: classifyIdentifierKind(em) ?? 'email',
        matchedTotalIds: 0,
        matchedSharedIds: 0,
        matchedSingleSiteIds: 0,
      });
    }

    // Run email hash matching across ALL enriched records (including auth_session)
    // so hashed emails are never silently hidden if observed under a session/functional cookie key.
    for (const { rec } of enrichedAll) {
      const matches = matcher.matchRecord(rec);
      if (matches.length > 0) {
        emailMatchesById[rec.id] = matches;
        const isShared = Object.keys(rec.sites).length >= 2;
        matchedTotalIds += 1;
        if (isShared) {
          matchedSharedIds += 1;
        } else {
          matchedSingleSiteIds += 1;
        }
        const matchedSourceEmails = new Set(matches.map((m) => m.sourceEmail));
        for (const em of matchedSourceEmails) {
          const stat = perEmailMap.get(em);
          if (!stat) continue;
          stat.matchedTotalIds += 1;
          if (isShared) stat.matchedSharedIds += 1;
          else stat.matchedSingleSiteIds += 1;
        }
      }
    }
    emailSearch = {
      query: activeEmailQueries.join(', '),
      queries: activeEmailQueries,
      perEmail: Array.from(perEmailMap.values()),
      source: hasExplicitEmail ? 'email_input' : 'search_box',
      options: activeEmailOptions,
      digests: activeEmailDigests,
      matchedTotalIds,
      matchedSharedIds,
      matchedSingleSiteIds,
      matchedById: emailMatchesById,
    };
  }

  const minSitesRequired = filter.onlyShared ? Math.max(2, filter.minSites) : 1;
  const allowedCategories = new Set(filter.categories);
  const allowedSourceGroups = new Set(filter.sourceGroups);

  // When email search is active, also include auth_session records that matched the email hash
  const candidatePool =
    activeEmailQueries.length > 0 && filter.hideAuthSession
      ? enrichedAll.filter(
          (e) => e.category !== 'auth_session' || Boolean(emailMatchesById[e.rec.id]?.length)
        )
      : relevantIds;

  const filtered: EnrichedRecord[] = [];
  for (const { rec, tracker, category } of candidatePool) {
    const recordEmailMatches = emailMatchesById[rec.id];
    const isEmailMatched = Boolean(recordEmailMatches && recordEmailMatches.length > 0);
    if (!allowedCategories.has(category) && !isEmailMatched) continue;

    const siteEntries = Object.values(rec.sites);
    const matchedSites = siteEntries.filter((s) =>
      s.sources.some((src) => allowedSourceGroups.has(sourceToGroup(src)))
    );
    if (matchedSites.length < minSitesRequired) continue;

    // Dedicated email hash search strictly filters to records matching the computed email hashes
    if (hasExplicitEmail && !isEmailMatched) {
      continue;
    }

    // If a record cryptographically matches the searched email AND is sent to multiple distinct
    // external domains, classify it as vendor-neutral Hashed Email (HEM) so it is not misattributed
    // to a single vendor (e.g. Meta Pixel).
    let effectiveTracker = tracker;
    let effectiveCategory = category;
    if (isEmailMatched) {
      const distinct3pTargets = new Set<string>();
      for (const s of matchedSites) {
        for (const td of s.targetDomains) {
          const tdSite = extractSiteDomain(td);
          if (tdSite && tdSite !== s.siteDomain) {
            distinct3pTargets.add(tdSite);
          }
        }
      }
      if (distinct3pTargets.size >= 2) {
        const matchedPhoneOnly = recordEmailMatches.every((m) => m.kind === 'phone');
        const neutralTracker = getTrackerById(matchedPhoneOnly ? 'hashed_phone' : 'hashed_email');
        if (neutralTracker) {
          effectiveTracker = neutralTracker;
          effectiveCategory = 'common_id';
        }
      }
    }

    if (query) {
      const haystacks = [
        rec.id,
        rec.displayValue,
        effectiveTracker?.name ?? '',
        effectiveTracker?.vendor ?? '',
        ...rec.observations.map((o) => o.rawValue),
        ...matchedSites.map((s) => s.siteDomain),
        ...matchedSites.flatMap((s) => s.keyNames),
        ...matchedSites.flatMap((s) => s.targetDomains),
      ];
      const textMatched = haystacks.some((h) => h.toLowerCase().includes(query));
      const hashMatched = searchBoxIsEmail && isEmailMatched;
      if (!textMatched && !hashMatched) {
        continue;
      }
    }

    filtered.push({
      rec,
      tracker: effectiveTracker,
      category: effectiveCategory,
      matchedSites,
      emailHashMatches: recordEmailMatches,
    });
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

      const uniqueTargetSites = new Set(
        allTargets.map((td) => extractSiteDomain(td)).filter(Boolean)
      );

      let groupKey: string;
      let label: string;
      if (item.tracker) {
        groupKey = `tracker:${item.tracker.id}`;
        label = item.tracker.name;
      } else if (allTargets.length > 0 && uniqueTargetSites.size <= 1) {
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
          emailHashMatches: mergeEmailHashMatches(bucket.items.map((it) => it.emailHashMatches)),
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
            emailHashMatches: it.emailHashMatches,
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
        emailHashMatches: mergeEmailHashMatches(bucket.items.map((it) => it.emailHashMatches)),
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

    for (const { rec, tracker, category, matchedSites, emailHashMatches } of limited) {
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
        emailHashMatches,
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

  if (!filter.onlyShared && !query && !hasExplicitEmail && visibleSiteDomains.size === 0) {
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

  // Build destination (target) domain nodes & ID -> Target links when enabled
  const targetNodes: GraphTargetNode[] = [];
  if (filter.showTargetDomains) {
    const targetAggMap = new Map<
      string,
      {
        sites: Set<string>;
        trackingIds: Set<string>;
        sources: Set<ObservationSource>;
        totalObservations: number;
        isThirdParty: boolean;
      }
    >();

    // Map each visible non-header ID node to its per-target-domain link aggregation
    const idTargetLinksMap = new Map<
      string,
      Map<
        string,
        {
          sources: Set<ObservationSource>;
          keyNames: Set<string>;
          sites: Set<string>;
          count: number;
          isShared: boolean;
          trackingId: string;
        }
      >
    >();

    const activeIdNodes = idNodes.filter((n) => !n.isGroupHeader);
    for (const idNode of activeIdNodes) {
      const perTarget = new Map<
        string,
        {
          sources: Set<ObservationSource>;
          keyNames: Set<string>;
          sites: Set<string>;
          count: number;
          isShared: boolean;
          trackingId: string;
        }
      >();

      for (const memberId of idNode.memberTrackingIds) {
        const rec = state.trackingIds[memberId];
        if (!rec) continue;

        const memberHasObs = rec.observations.length > 0;
        if (memberHasObs) {
          for (const obs of rec.observations) {
            if (!obs.targetDomain) continue;
            if (!allowedSourceGroups.has(sourceToGroup(obs.source))) continue;
            if (!visibleSiteDomains.has(obs.siteDomain)) continue;

            const td = obs.targetDomain.toLowerCase();
            let linkAgg = perTarget.get(td);
            if (!linkAgg) {
              linkAgg = {
                sources: new Set(),
                keyNames: new Set(),
                sites: new Set(),
                count: 0,
                isShared: idNode.isShared,
                trackingId: idNode.trackingId,
              };
              perTarget.set(td, linkAgg);
            }
            linkAgg.sources.add(obs.source);
            if (obs.keyName) linkAgg.keyNames.add(obs.keyName);
            linkAgg.sites.add(obs.siteDomain);
            linkAgg.count += obs.count;

            let tAgg = targetAggMap.get(td);
            if (!tAgg) {
              tAgg = {
                sites: new Set(),
                trackingIds: new Set(),
                sources: new Set(),
                totalObservations: 0,
                isThirdParty: false,
              };
              targetAggMap.set(td, tAgg);
            }
            tAgg.sites.add(obs.siteDomain);
            tAgg.trackingIds.add(memberId);
            tAgg.sources.add(obs.source);
            tAgg.totalObservations += obs.count;
            if (extractSiteDomain(td) !== obs.siteDomain) {
              tAgg.isThirdParty = true;
            }
          }
        } else {
          // Fallback to site summaries if observations array is empty
          for (const s of Object.values(rec.sites)) {
            if (!visibleSiteDomains.has(s.siteDomain)) continue;
            const filteredSources = s.sources.filter((src) =>
              allowedSourceGroups.has(sourceToGroup(src))
            );
            if (filteredSources.length === 0) continue;
            for (const rawTd of s.targetDomains) {
              const td = rawTd.toLowerCase();
              let linkAgg = perTarget.get(td);
              if (!linkAgg) {
                linkAgg = {
                  sources: new Set(),
                  keyNames: new Set(),
                  sites: new Set(),
                  count: 0,
                  isShared: idNode.isShared,
                  trackingId: idNode.trackingId,
                };
                perTarget.set(td, linkAgg);
              }
              for (const src of filteredSources) linkAgg.sources.add(src);
              for (const k of s.keyNames) linkAgg.keyNames.add(k);
              linkAgg.sites.add(s.siteDomain);
              linkAgg.count += s.count;

              let tAgg = targetAggMap.get(td);
              if (!tAgg) {
                tAgg = {
                  sites: new Set(),
                  trackingIds: new Set(),
                  sources: new Set(),
                  totalObservations: 0,
                  isThirdParty: false,
                };
                targetAggMap.set(td, tAgg);
              }
              tAgg.sites.add(s.siteDomain);
              tAgg.trackingIds.add(memberId);
              for (const src of filteredSources) tAgg.sources.add(src);
              tAgg.totalObservations += s.count;
              if (extractSiteDomain(td) !== s.siteDomain) {
                tAgg.isThirdParty = true;
              }
            }
          }
        }
      }

      if (perTarget.size > 0) {
        idTargetLinksMap.set(idNode.id, perTarget);
      }
    }

    const sortedTargets = Array.from(targetAggMap.entries()).sort((a, b) => {
      const tpDiff = Number(b[1].isThirdParty) - Number(a[1].isThirdParty);
      if (tpDiff !== 0) return tpDiff;
      const siteDiff = b[1].sites.size - a[1].sites.size;
      if (siteDiff !== 0) return siteDiff;
      const idDiff = b[1].trackingIds.size - a[1].trackingIds.size;
      if (idDiff !== 0) return idDiff;
      return a[0].localeCompare(b[0]);
    });

    for (const [domain, agg] of sortedTargets) {
      targetNodes.push({
        id: `target:${domain}`,
        kind: 'target',
        label: domain,
        targetDomain: domain,
        siteCount: agg.sites.size,
        trackingIdCount: agg.trackingIds.size,
        totalObservations: agg.totalObservations,
        sources: Array.from(agg.sources),
        isThirdParty: agg.isThirdParty,
      });
    }

    for (const [idNodeId, perTarget] of idTargetLinksMap.entries()) {
      for (const [td, agg] of perTarget.entries()) {
        const srcArr = Array.from(agg.sources);
        links.push({
          id: `tlink:${idNodeId}->target:${td}`,
          source: idNodeId,
          target: `target:${td}`,
          siteDomain: Array.from(agg.sites)[0] ?? '',
          trackingId: agg.trackingId,
          targetNodeId: `target:${td}`,
          targetDomain: td,
          sources: srcArr,
          primarySourceGroup: pickPrimarySourceGroup(srcArr),
          keyNames: Array.from(agg.keyNames),
          targetDomains: [td],
          count: agg.count,
          isShared: agg.isShared,
          isTargetLink: true,
        });
      }
    }
  }

  return {
    nodes: [...siteNodes, ...idNodes, ...targetNodes],
    links,
    metrics: {
      totalSites: allSites.length,
      totalIds: relevantIds.length,
      sharedIds: sharedIdRecords.length,
      visibleSites: siteNodes.length,
      visibleIds: idNodes.length,
      visibleTargets: targetNodes.length,
      visibleLinks: links.length,
      knownTrackers: knownTrackerSet.size,
      crossSitePairs: sitePairs.size,
    },
    emailSearch,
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

    // Hashed Email (SHA-256 of demo@example.com) shared across 2 sites (Meta Advanced Matching + HEM)
    ...[
      {
        site: 'shop-mall.example.com',
        src: 'network_query' as const,
        target: 'facebook.com',
        key: 'ud[em]',
        tracker: getTrackerById('hashed_email'),
      },
      {
        site: 'news-portal.example.jp',
        src: 'network_body' as const,
        target: 'rlcdn.com',
        key: 'sha256_email',
        tracker: getTrackerById('hashed_email'),
      },
    ].map((x) => {
      const demoSha256 = sha256Hex('demo@example.com');
      return {
        siteDomain: x.site,
        pageUrl: `https://${x.site}/`,
        candidate: {
          normalizedId: demoSha256,
          rawValue: demoSha256,
          keyName: x.key,
          source: x.src,
          targetDomain: x.target,
          tracker: x.tracker,
          confidence: 0.96,
        },
      };
    }),

    // Criteo double hash SHA-256(MD5(demo@example.com)) shared across 2 sites
    ...['shop-mall.example.com', 'recipe-blog.example.com'].map((site) => {
      const criteoDoubleHash = sha256OfMd5Hex('demo@example.com');
      return {
        siteDomain: site,
        pageUrl: `https://${site}/`,
        candidate: {
          normalizedId: criteoDoubleHash,
          rawValue: criteoDoubleHash,
          keyName: 'criteo_email',
          source: 'network_query' as const,
          targetDomain: 'gum.criteo.com',
          tracker: getTrackerById('criteo'),
          confidence: 0.95,
        },
      };
    }),

    // UID2-style Base64(SHA-256) of Gmail canonical alice.demo@gmail.com -> alicedemo@gmail.com
    ...['news-portal.example.jp', 'travel-guide.example.jp'].map((site) => {
      const uid2Base64 = bytesToBase64(sha256Bytes('alicedemo@gmail.com'));
      return {
        siteDomain: site,
        pageUrl: `https://${site}/`,
        candidate: {
          normalizedId: uid2Base64,
          rawValue: uid2Base64,
          keyName: 'uid2_token',
          source: 'network_body' as const,
          targetDomain: 'uidapi.com',
          tracker: getTrackerById('uid2'),
          confidence: 0.95,
        },
      };
    }),

    // Single-site Hashed Email (MD5 of demo@example.com)
    {
      siteDomain: 'recipe-blog.example.com',
      pageUrl: 'https://recipe-blog.example.com/curry',
      candidate: {
        normalizedId: md5Hex('demo@example.com'),
        rawValue: md5Hex('demo@example.com'),
        keyName: 'email_md5',
        source: 'local_storage' as const,
        targetDomain: 'recipe-blog.example.com',
        tracker: getTrackerById('hashed_email'),
        confidence: 0.94,
      },
    },

    // Hashed Phone (E.164 SHA-256 of 090-1234-5678 -> +819012345678) shared across 2 sites
    ...[
      {
        site: 'shop-mall.example.com',
        src: 'network_query' as const,
        target: 'googleadservices.com',
        key: 'ph',
      },
      {
        site: 'travel-guide.example.jp',
        src: 'network_body' as const,
        target: 'rlcdn.com',
        key: 'sha256_phone_number',
      },
    ].map((x) => {
      const phoneSha = sha256Hex('+819012345678');
      return {
        siteDomain: x.site,
        pageUrl: `https://${x.site}/`,
        candidate: {
          normalizedId: phoneSha,
          rawValue: phoneSha,
          keyName: x.key,
          source: x.src,
          targetDomain: x.target,
          tracker: getTrackerById('hashed_phone'),
          confidence: 0.96,
        },
      };
    }),

    // Single-site Meta-style Hashed Phone (digits only without '+': 819012345678)
    {
      siteDomain: 'shop-mall.example.com',
      pageUrl: 'https://shop-mall.example.com/cart',
      candidate: {
        normalizedId: sha256Hex('819012345678'),
        rawValue: sha256Hex('819012345678'),
        keyName: 'ud[ph]',
        source: 'network_query' as const,
        targetDomain: 'facebook.com',
        tracker: getTrackerById('meta_pixel'),
        confidence: 0.96,
      },
    },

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
