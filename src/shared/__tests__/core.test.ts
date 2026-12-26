import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildGraphData,
  createDemoState,
  createEmptyState,
  DEFAULT_FILTER,
  ingestCandidate,
} from '../graphBuilder';
import { setLocaleOverride, t } from '../i18n';
import {
  extractFromCookieString,
  extractFromStorageItem,
  extractFromUrl,
  extractSiteDomain,
  isNonUserIdentifier,
  normalizeTrackingValue,
} from '../idExtractor';
import { compileOpenCookieDb, setActiveOpenCookieDb } from '../openCookieDb';
import { getCategoryMeta, getTrackerById, lookupOpenCookieDb, matchTracker } from '../trackerCatalog';

describe('extractSiteDomain', () => {
  it('groups subdomains under eTLD+1 including .co.jp', () => {
    expect(extractSiteDomain('https://www.news.example.co.jp/article/1')).toBe('example.co.jp');
    expect(extractSiteDomain('https://shop.example.com/cart')).toBe('example.com');
    expect(extractSiteDomain('example.org')).toBe('example.org');
  });
});

describe('idExtractor', () => {
  it('normalizes GA _ga cookie and network cid to the same tracking ID', () => {
    const fromCookie = extractFromCookieString(
      '_ga=GA1.2.1842910384.1735001200; theme=dark; lang=ja-JP',
      'document_cookie',
      'site-a.example.com'
    );
    const fromUrl = extractFromUrl(
      'https://www.google-analytics.com/g/collect?v=2&cid=1842910384.1735001200&sr=1920x1080&ts=1735001200'
    );

    expect(fromCookie).toHaveLength(1);
    expect(fromUrl).toHaveLength(1);
    expect(fromCookie[0].normalizedId).toBe('1842910384.1735001200');
    expect(fromUrl[0].normalizedId).toBe(fromCookie[0].normalizedId);
    expect(fromCookie[0].tracker?.id).toBe('google_analytics');
    expect(fromUrl[0].tracker?.id).toBe('google_analytics');
  });

  it('extracts UUIDs and filters out common false positives', () => {
    const uuid = '9F8E7D6C-4B3A-41D2-9C88-3F0A1B2C3D4E';
    const cands = extractFromUrl(
      `https://sync.partner.example/match?partner_uid=${uuid}&ts=1735001234567&ver=1.2.3&url=https%3A%2F%2Fexample.com&status=true`
    );

    expect(cands).toHaveLength(1);
    expect(cands[0].normalizedId).toBe(uuid.toLowerCase());
    expect(normalizeTrackingValue(uuid)).toBe(uuid.toLowerCase());
  });

  it('excludes site/property/tag identifiers like GA4 tid and GTM container IDs', () => {
    const cands = extractFromUrl(
      'https://analytics.google.com/g/collect?v=2&tid=G-9X8Y7Z6W5V&gtm=GTM-ABC1234&cid=1842910384.1735001200&site_id=a9b8c7d6e5f4a3b2'
    );
    expect(cands).toHaveLength(1);
    expect(cands[0].keyName).toBe('cid');
    expect(cands[0].normalizedId).toBe('1842910384.1735001200');
    expect(isNonUserIdentifier('tid', 'G-9X8Y7Z6W5V')).toBe(true);
    expect(isNonUserIdentifier('any_key', 'UA-12345678-1')).toBe(true);
    expect(isNonUserIdentifier('any_key', 'ca-pub-1234567890123456')).toBe(true);
  });

  beforeEach(() => {
    setActiveOpenCookieDb(null);
  });

  it('compiles Open Cookie Database dynamically and supports rule-only / OCD-only / combined modes', () => {
    const sampleRawOcd = {
      HubSpot: [
        {
          category: 'Analytics',
          cookie: 'hubspotutk',
          description: 'Tracks visitor identity across sessions.',
          dataController: 'HubSpot',
          wildcardMatch: '0',
        },
      ],
      Hotjar: [
        {
          category: 'Analytics',
          cookie: '_hjSessionUser_',
          description: 'Sets a unique ID for the session.',
          dataController: 'Hotjar',
          wildcardMatch: '1',
        },
      ],
      Cookiebot: [
        {
          category: 'Functional',
          cookie: 'CookieConsent',
          description: 'Stores consent state.',
          dataController: 'Cookiebot',
          wildcardMatch: '0',
        },
      ],
    };

    const compiled = compileOpenCookieDb(sampleRawOcd);
    setActiveOpenCookieDb(compiled);

    expect(compiled.meta.exactCount).toBe(2);
    expect(compiled.meta.prefixCount).toBe(1);

    // Direct lookup
    expect(lookupOpenCookieDb('hubspotutk')?.name).toBe('HubSpot');
    expect(lookupOpenCookieDb('CookieConsent')?.category).toBe('auth_session');

    // Rule-based ONLY should NOT return Hotjar from Open Cookie DB
    expect(
      matchTracker('_hjSessionUser_9876543', 'example.com', 'eyJpZCI6ImFiYzEyMyJ9', {
        useRuleBased: true,
        useOpenCookieDb: false,
      })
    ).toBeNull();

    // Open Cookie DB ONLY matches HubSpot/Hotjar but ignores unknown heuristic UUIDs
    const ocdOnly = extractFromCookieString(
      'hubspotutk=a1b2c3d4e5f60718293a4b5c6d7e8f90; custom_rand=9f8e7d6c-4b3a-41d2-9c88-3f0a1b2c3d4e',
      'document_cookie',
      'example.com',
      { useRuleBased: false, useOpenCookieDb: true }
    );
    expect(ocdOnly).toHaveLength(1);
    expect(ocdOnly[0].keyName).toBe('hubspotutk');
    expect(ocdOnly[0].tracker?.name).toBe('HubSpot');

    // Combined mode matches BOTH HubSpot (OCD) and unknown UUID (rule-based)
    const combined = extractFromCookieString(
      'hubspotutk=a1b2c3d4e5f60718293a4b5c6d7e8f90; custom_rand=9f8e7d6c-4b3a-41d2-9c88-3f0a1b2c3d4e',
      'document_cookie',
      'example.com',
      { useRuleBased: true, useOpenCookieDb: true }
    );
    expect(combined).toHaveLength(2);
  });

  it('extracts nested ID5 / SharedID values from JSON in localStorage', () => {
    const jsonVal = JSON.stringify({
      universal_uid: 'ID5*k8Qp3mN9xV2wR7zL4cB1tY6hJ0fS5gD8',
      signature: 'short',
    });
    const cands = extractFromStorageItem(
      'id5id',
      jsonVal,
      'local_storage',
      'news.example.jp'
    );

    expect(cands.length).toBeGreaterThanOrEqual(1);
    expect(cands[0].normalizedId).toBe('ID5*k8Qp3mN9xV2wR7zL4cB1tY6hJ0fS5gD8');
    expect(cands[0].tracker?.id).toBe('id5');
  });
});

describe('graphBuilder', () => {
  it('links multiple sites sharing the same tracking ID and filters single-site IDs when onlyShared=true', () => {
    const state = createEmptyState();
    const sharedCand = extractFromUrl(
      'https://id5-sync.com/gm/v3?id5id=ID5*a1B2c3D4e5F6g7H8i9J0k1L2'
    )[0];
    const singleCand = extractFromCookieString(
      '_ga=GA1.2.999999111.1735001200',
      'document_cookie',
      'site-a.example.com'
    )[0];

    ingestCandidate(state, 'site-a.example.com', 'https://site-a.example.com/', sharedCand);
    ingestCandidate(state, 'site-b.example.org', 'https://site-b.example.org/', sharedCand);
    ingestCandidate(state, 'site-a.example.com', 'https://site-a.example.com/', singleCand);

    const sharedGraph = buildGraphData(state, { ...DEFAULT_FILTER, onlyShared: true });
    expect(sharedGraph.metrics.sharedIds).toBe(1);
    expect(sharedGraph.metrics.visibleIds).toBe(1);
    expect(sharedGraph.metrics.visibleSites).toBe(2);
    expect(sharedGraph.links).toHaveLength(2);

    const allGraph = buildGraphData(state, { ...DEFAULT_FILTER, onlyShared: false });
    expect(allGraph.metrics.visibleIds).toBe(2);
  });

  it('classifies Google __Secure-3PSID as auth_session and hides it when hideAuthSession=true', () => {
    const cands = extractFromCookieString(
      '__Secure-3PSID=g.a000qQ9xM7vK2pL4nR8wZ6yF3bN0cT1xA; __Secure-ENID=24.SE=k9Qp3mN8vR2wL7cT4xZ1',
      'network_cookie',
      'analytics.google.com'
    );
    expect(cands).toHaveLength(2);
    expect(cands[0].tracker?.category).toBe('auth_session');
    expect(cands[1].tracker?.category).toBe('auth_session');

    const demo = createDemoState();
    const hiddenGraph = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      hideAuthSession: true,
      groupByTracker: false,
    });
    const shownGraph = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      hideAuthSession: false,
      groupByTracker: false,
    });
    expect(shownGraph.metrics.sharedIds).toBeGreaterThan(hiddenGraph.metrics.sharedIds);
  });

  it('groups multiple IDs under the same tracker when groupByTracker=true', () => {
    const demo = createDemoState();
    const grouped = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      hideAuthSession: true,
      groupByTracker: true,
    });
    const ungrouped = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      hideAuthSession: true,
      groupByTracker: false,
    });
    // Demo has 2 Google Ads IDs (IDE & DSID) which collapse into 1 node when grouped
    expect(grouped.metrics.visibleIds).toBeLessThan(ungrouped.metrics.visibleIds);
    const googleAdsGroup = grouped.nodes.find(
      (n) => n.kind === 'tracking_id' && n.tracker?.id === 'google_ads'
    );
    expect(googleAdsGroup?.kind).toBe('tracking_id');
    if (googleAdsGroup?.kind === 'tracking_id') {
      expect(googleAdsGroup.grouped).toBe(true);
      expect(googleAdsGroup.memberCount).toBe(2);
    }
  });

  it('expands a clicked tracker group inline into child ID nodes linked to sites', () => {
    const demo = createDemoState();
    const expanded = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      hideAuthSession: true,
      groupByTracker: true,
      expandedGroups: ['tracker:google_ads'],
    });

    const header = expanded.nodes.find(
      (n) => n.kind === 'tracking_id' && n.id === 'group:tracker:google_ads'
    );
    const children = expanded.nodes.filter(
      (n) => n.kind === 'tracking_id' && n.parentGroupKey === 'tracker:google_ads'
    );
    expect(header?.kind).toBe('tracking_id');
    if (header?.kind === 'tracking_id') {
      expect(header.isGroupHeader).toBe(true);
      expect(header.isExpanded).toBe(true);
    }
    expect(children).toHaveLength(2);
    // Child IDs connect directly to visited sites
    const childIds = new Set(children.map((c) => c.id));
    const siteLinksToChildren = expanded.links.filter(
      (l) => !l.isHierarchy && childIds.has(l.targetNodeId)
    );
    expect(siteLinksToChildren.length).toBeGreaterThanOrEqual(4);
  });

  it('produces valid graph data from demo state', () => {
    const demo = createDemoState();
    const graph = buildGraphData(demo, DEFAULT_FILTER);
    expect(graph.metrics.totalSites).toBe(5);
    expect(graph.metrics.sharedIds).toBeGreaterThanOrEqual(5);
    expect(graph.nodes.length).toBeGreaterThan(0);
    expect(graph.links.length).toBeGreaterThan(0);
  });
});

describe('i18n', () => {
  afterEach(() => {
    setLocaleOverride(null);
  });

  it('switches UI messages, categories, and tracker descriptions between ja and en', () => {
    setLocaleOverride('ja');
    expect(t('recording')).toBe('記録中');
    expect(getCategoryMeta('auth_session').shortLabel).toBe('セッション系');
    expect(getTrackerById('google_analytics')?.description).toContain('クライアントID');

    setLocaleOverride('en');
    expect(t('recording')).toBe('Recording');
    expect(getCategoryMeta('auth_session').shortLabel).toBe('Auth/Session');
    expect(getTrackerById('google_analytics')?.description).toContain('client identifier');
  });
});
