import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ALL_EMAIL_NORMALIZATIONS,
  bytesToBase32,
  bytesToBase64,
  bytesToBase64NoPad,
  bytesToBase64Url,
  bytesToHex,
  bytesToUuid,
  computeEmailHashes,
  DEFAULT_EMAIL_HASH_OPTIONS,
  hmacBytes,
  looksLikeEmail,
  looksLikePhone,
  md5Bytes,
  md5Hex,
  normalizeEmailVariants,
  normalizePhoneVariants,
  parseEmailQueries,
  sha1Bytes,
  sha1Hex,
  sha224Bytes,
  sha224Hex,
  sha256Bytes,
  sha256Hex,
  sha256OfMd5Hex,
  sha256OfSha256Hex,
  sha384Bytes,
  sha384Hex,
  sha3_256Bytes,
  sha3_256Hex,
  sha512Bytes,
  sha512Hex,
} from '../emailHash';
import {
  buildGraphData,
  compactStateForStorage,
  createDemoState,
  createEmptyState,
  DEFAULT_FILTER,
  ingestCandidate,
  MAX_TRACKING_IDS,
} from '../graphBuilder';
import { setLocaleOverride, t } from '../i18n';
import {
  extractFromCookieString,
  extractFromRequestBody,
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
    expect(sharedGraph.metrics.visibleTargets).toBe(1);
    const siteLinks = sharedGraph.links.filter((l) => !l.isTargetLink);
    const targetLinks = sharedGraph.links.filter((l) => l.isTargetLink);
    expect(siteLinks).toHaveLength(2);
    expect(targetLinks).toHaveLength(1);
    expect(targetLinks[0].targetDomain).toBe('id5-sync.com');

    const targetNode = sharedGraph.nodes.find((n) => n.kind === 'target');
    expect(targetNode?.kind).toBe('target');
    if (targetNode?.kind === 'target') {
      expect(targetNode.targetDomain).toBe('id5-sync.com');
      expect(targetNode.isThirdParty).toBe(true);
      expect(targetNode.siteCount).toBe(2);
    }

    const withoutTargets = buildGraphData(state, {
      ...DEFAULT_FILTER,
      onlyShared: true,
      showTargetDomains: false,
    });
    expect(withoutTargets.metrics.visibleTargets).toBe(0);
    expect(withoutTargets.links).toHaveLength(2);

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
      (l) => !l.isHierarchy && !l.isTargetLink && childIds.has(l.targetNodeId)
    );
    expect(siteLinksToChildren.length).toBeGreaterThanOrEqual(4);
    // Child IDs also connect directly to their destination domains
    const targetLinksFromChildren = expanded.links.filter(
      (l) => l.isTargetLink && typeof l.source === 'string' && childIds.has(l.source)
    );
    expect(targetLinksFromChildren.length).toBe(2);
    expect(targetLinksFromChildren.every((l) => l.targetDomain === 'doubleclick.net')).toBe(true);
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

describe('emailHash', () => {
  it('computes all hash algorithms and HMACs matching Node crypto across empty, long multi-block, and UTF-8 inputs', () => {
    const samples = [
      '',
      'abc',
      'demo@example.com',
      'taro.yamada+campaign@gmail.com',
      'very.long.email.address.spanning.more.than.one.hundred.thirty.six.bytes.to.exercise.multi.block.sha512.and.sha3.256.hashing.accurately@sub.example.co.jp',
      '太郎@example.jp',
    ];

    for (const sample of samples) {
      expect(sha256Hex(sample)).toBe(createHash('sha256').update(sample, 'utf8').digest('hex'));
      expect(sha224Hex(sample)).toBe(createHash('sha224').update(sample, 'utf8').digest('hex'));
      expect(sha512Hex(sample)).toBe(createHash('sha512').update(sample, 'utf8').digest('hex'));
      expect(sha384Hex(sample)).toBe(createHash('sha384').update(sample, 'utf8').digest('hex'));
      expect(sha3_256Hex(sample)).toBe(createHash('sha3-256').update(sample, 'utf8').digest('hex'));
      expect(sha1Hex(sample)).toBe(createHash('sha1').update(sample, 'utf8').digest('hex'));
      expect(md5Hex(sample)).toBe(createHash('md5').update(sample, 'utf8').digest('hex'));

      // Double / chained hashes
      const md5OfSample = createHash('md5').update(sample, 'utf8').digest('hex');
      expect(sha256OfMd5Hex(sample)).toBe(
        createHash('sha256').update(md5OfSample, 'utf8').digest('hex')
      );
      const sha256OfSample = createHash('sha256').update(sample, 'utf8').digest('hex');
      expect(sha256OfSha256Hex(sample)).toBe(
        createHash('sha256').update(sha256OfSample, 'utf8').digest('hex')
      );

      // Encodings
      expect(bytesToBase64(sha256Bytes(sample))).toBe(
        createHash('sha256').update(sample, 'utf8').digest('base64')
      );
      expect(bytesToBase64NoPad(sha256Bytes(sample))).toBe(
        createHash('sha256').update(sample, 'utf8').digest('base64').replace(/=+$/g, '')
      );
      expect(bytesToBase64(sha512Bytes(sample))).toBe(
        createHash('sha512').update(sample, 'utf8').digest('base64')
      );
      expect(bytesToBase64(sha384Bytes(sample))).toBe(
        createHash('sha384').update(sample, 'utf8').digest('base64')
      );
      expect(bytesToBase64(sha224Bytes(sample))).toBe(
        createHash('sha224').update(sample, 'utf8').digest('base64')
      );
      expect(bytesToBase64(sha3_256Bytes(sample))).toBe(
        createHash('sha3-256').update(sample, 'utf8').digest('base64')
      );
      expect(bytesToBase64(sha1Bytes(sample))).toBe(
        createHash('sha1').update(sample, 'utf8').digest('base64')
      );
      expect(bytesToBase64(md5Bytes(sample))).toBe(
        createHash('md5').update(sample, 'utf8').digest('base64')
      );
      expect(bytesToBase64Url(sha256Bytes(sample))).toBe(
        createHash('sha256').update(sample, 'utf8').digest('base64url')
      );

      // HMAC verification (short key and long key > block size)
      for (const key of ['secret-pepper', 'k'.repeat(140)]) {
        expect(bytesToHex(hmacBytes(sha256Bytes, 64, key, sample))).toBe(
          createHmac('sha256', key).update(sample, 'utf8').digest('hex')
        );
        expect(bytesToHex(hmacBytes(sha512Bytes, 128, key, sample))).toBe(
          createHmac('sha512', key).update(sample, 'utf8').digest('hex')
        );
        expect(bytesToHex(hmacBytes(sha1Bytes, 64, key, sample))).toBe(
          createHmac('sha1', key).update(sample, 'utf8').digest('hex')
        );
        expect(bytesToHex(hmacBytes(md5Bytes, 64, key, sample))).toBe(
          createHmac('md5', key).update(sample, 'utf8').digest('hex')
        );
      }
    }

    // RFC 4648 Base32 & UUID formatting sanity checks
    expect(bytesToBase32(new TextEncoder().encode('foobar'))).toBe('MZXW6YTBOI');
    expect(bytesToUuid(md5Bytes('demo@example.com'))).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
  });

  it('normalizes standard, uppercase, raw, Gmail, +alias, NFKC, and trailing newline variants', () => {
    expect(looksLikeEmail('user@example.com')).toBe(true);
    expect(looksLikeEmail('ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ')).toBe(true);
    expect(looksLikeEmail('not-an-email')).toBe(false);

    const gmailVariants = normalizeEmailVariants(
      ' Taro.Yamada+shop@Gmail.com ',
      ALL_EMAIL_NORMALIZATIONS
    );
    expect(gmailVariants).toEqual([
      { normalization: 'standard', email: 'taro.yamada+shop@gmail.com' },
      { normalization: 'uppercase', email: 'TARO.YAMADA+SHOP@GMAIL.COM' },
      { normalization: 'raw', email: 'Taro.Yamada+shop@Gmail.com' },
      { normalization: 'strip_plus_alias', email: 'taro.yamada@gmail.com' },
      { normalization: 'gmail_canonical', email: 'taroyamada@gmail.com' },
      { normalization: 'gmail_no_dots', email: 'taroyamada+shop@gmail.com' },
      { normalization: 'trailing_newline', email: 'taro.yamada+shop@gmail.com\n' },
    ]);

    const fullWidthVariants = normalizeEmailVariants('ｔａｒｏ＠ｅｘａｍｐｌｅ．ｃｏｍ');
    expect(fullWidthVariants.some((v) => v.email === 'taro@example.com')).toBe(true);

    const digests = computeEmailHashes('Taro.Yamada+shop@Gmail.com');
    expect(
      digests.some(
        (d) =>
          d.algorithm === 'SHA-256' &&
          d.encoding === 'hex_lower' &&
          d.normalization === 'gmail_canonical' &&
          d.digest === sha256Hex('taroyamada@gmail.com')
      )
    ).toBe(true);
  });

  it('extracts hashed email IDs from uppercase hex, Google Enhanced Conversions tv.1~em, Meta ud[em], Criteo nested p=e%3D, and SHA-512', () => {
    const email = 'alice@example.com';
    const sha = sha256Hex(email);
    const upperSha = sha.toUpperCase();
    const criteoDouble = sha256OfMd5Hex(email);
    const sha512 = sha512Hex(email);

    const metaCands = extractFromUrl(
      `https://www.facebook.com/tr?id=12345&ud[em]=${upperSha}`
    );
    expect(metaCands).toHaveLength(1);
    expect(metaCands[0].normalizedId).toBe(sha);
    expect(metaCands[0].rawValue).toBe(upperSha);
    expect(metaCands[0].tracker?.id).toBe('meta_pixel');

    const googleEcCands = extractFromUrl(
      `https://www.googleadservices.com/pagead/conversion/123/?em=tv.1~em.${sha}`
    );
    expect(googleEcCands).toHaveLength(1);
    expect(googleEcCands[0].normalizedId).toBe(sha);
    expect(googleEcCands[0].tracker?.id).toBe('google_ads');

    const criteoNested = extractFromUrl(
      `https://gum.criteo.com/sid/json?p=e%3D${criteoDouble}%26foo%3Dbar`
    );
    expect(criteoNested).toHaveLength(1);
    expect(criteoNested[0].normalizedId).toBe(criteoDouble);
    expect(criteoNested[0].tracker?.id).toBe('criteo');

    const sha512Cand = extractFromUrl(
      `https://dmp.example.com/sync?sha512_email=${sha512}`
    );
    expect(sha512Cand).toHaveLength(1);
    expect(sha512Cand[0].normalizedId).toBe(sha512);
    expect(sha512Cand[0].tracker?.id).toBe('hashed_email');

    const genericHem = extractFromStorageItem(
      'user_data',
      JSON.stringify({ profile: { nested: { sha256_email_address: sha } } }),
      'local_storage',
      'shop.example.com'
    );
    expect(genericHem).toHaveLength(1);
    expect(genericHem[0].normalizedId).toBe(sha);
    expect(genericHem[0].tracker?.id).toBe('hashed_email');
  });

  it('filters graph across diverse encodings, algorithms, preprocessors, and salt/HMAC modes', () => {
    const demo = createDemoState();

    // Dedicated emailQuery with onlyShared=true finds both SHA-256 and Criteo SHA-256(MD5), plus counts single-site MD5
    const sharedOnly = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      onlyShared: true,
      emailQuery: 'DEMO@example.com',
    });
    expect(sharedOnly.emailSearch?.matchedTotalIds).toBe(3);
    expect(sharedOnly.emailSearch?.matchedSharedIds).toBe(2);
    expect(sharedOnly.emailSearch?.matchedSingleSiteIds).toBe(1);
    expect(sharedOnly.metrics.visibleIds).toBe(2);

    // With onlyShared=false, all 3 demo hashed email IDs (SHA-256, SHA-256(MD5), MD5) appear
    const includeSingle = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      onlyShared: false,
      groupByTracker: false,
      emailQuery: 'demo@example.com',
    });
    expect(includeSingle.metrics.visibleIds).toBe(3);

    // Typing an email directly into the standard search box also matches by hash
    const viaSearchBox = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      onlyShared: true,
      searchQuery: 'demo@example.com',
    });
    expect(viaSearchBox.emailSearch?.source).toBe('search_box');
    expect(viaSearchBox.metrics.visibleIds).toBe(2);

    // Verify Base64, Base64(Hex), Base32, UUID, SHA3-256, uppercase preprocessing, and HMAC-SHA256
    const state = createEmptyState();
    const cases = [
      {
        key: 'uid2',
        val: bytesToBase64(sha256Bytes('taroyamada@gmail.com')),
        expectedAlg: 'SHA-256',
        expectedEnc: 'base64',
      },
      {
        key: 'hem_b64hex',
        val: bytesToBase64(new TextEncoder().encode(sha256Hex('taro.yamada+news@gmail.com'))),
        expectedAlg: 'SHA-256',
        expectedEnc: 'base64_of_hex',
      },
      {
        key: 'hem_b32',
        val: bytesToBase32(sha3_256Bytes('TARO.YAMADA+NEWS@GMAIL.COM')),
        expectedAlg: 'SHA3-256',
        expectedEnc: 'base32',
      },
      {
        key: 'hem_uuid',
        val: bytesToUuid(md5Bytes('taro.yamada@gmail.com')),
        expectedAlg: 'MD5',
        expectedEnc: 'uuid',
      },
      {
        key: 'hem_hmac',
        val: bytesToHex(hmacBytes(sha256Bytes, 64, 'my-cleanroom-salt', 'taro.yamada+news@gmail.com')),
        expectedAlg: 'HMAC-SHA256',
        expectedEnc: 'hex_lower',
      },
    ];

    for (const c of cases) {
      const cand = extractFromUrl(
        `https://sync.example.net/id?${c.key}=${encodeURIComponent(c.val)}`
      )[0];
      expect(cand, `failed to extract ${c.key}`).toBeDefined();
      ingestCandidate(state, 'site-a.example.com', 'https://site-a.example.com/', cand);
      ingestCandidate(state, 'site-b.example.com', 'https://site-b.example.com/', cand);
    }

    const allMatched = buildGraphData(state, {
      ...DEFAULT_FILTER,
      onlyShared: true,
      groupByTracker: false,
      emailQuery: 'Taro.Yamada+news@gmail.com',
      emailHashOptions: {
        ...DEFAULT_EMAIL_HASH_OPTIONS,
        salt: 'my-cleanroom-salt',
      },
    });
    expect(allMatched.emailSearch?.matchedSharedIds).toBe(cases.length);
    expect(allMatched.metrics.visibleIds).toBe(cases.length);

    for (const c of cases) {
      const node = allMatched.nodes.find(
        (n) =>
          n.kind === 'tracking_id' &&
          n.emailHashMatches?.some(
            (m) => m.algorithm === c.expectedAlg && m.encoding === c.expectedEnc
          )
      );
      expect(node, `expected match for ${c.expectedAlg} (${c.expectedEnc})`).toBeDefined();
    }

    // Restricting encoding to hex_upper only should NOT match lowercase hex
    const upperOnly = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      onlyShared: false,
      emailQuery: 'demo@example.com',
      emailHashOptions: {
        ...DEFAULT_EMAIL_HASH_OPTIONS,
        encodings: ['hex_upper'],
      },
    });
    expect(upperOnly.emailSearch?.matchedTotalIds).toBe(0);
  });

  it('supports searching multiple email addresses simultaneously with per-email attribution', () => {
    expect(
      parseEmailQueries(
        'demo@example.com, alice.demo@gmail.com;\nnomatch@example.org  not-an-email demo@example.com'
      )
    ).toEqual(['demo@example.com', 'alice.demo@gmail.com', 'nomatch@example.org']);

    const demo = createDemoState();
    const multi = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      onlyShared: false,
      groupByTracker: false,
      emailQuery: 'demo@example.com\nalice.demo@gmail.com\nnomatch@example.org',
    });

    expect(multi.emailSearch?.queries).toEqual([
      'demo@example.com',
      'alice.demo@gmail.com',
      'nomatch@example.org',
    ]);
    expect(multi.emailSearch?.matchedTotalIds).toBe(4);
    expect(multi.emailSearch?.matchedSharedIds).toBe(3);
    expect(multi.emailSearch?.matchedSingleSiteIds).toBe(1);
    expect(multi.emailSearch?.perEmail).toEqual([
      {
        email: 'demo@example.com',
        kind: 'email',
        matchedTotalIds: 3,
        matchedSharedIds: 2,
        matchedSingleSiteIds: 1,
      },
      {
        email: 'alice.demo@gmail.com',
        kind: 'email',
        matchedTotalIds: 1,
        matchedSharedIds: 1,
        matchedSingleSiteIds: 0,
      },
      {
        email: 'nomatch@example.org',
        kind: 'email',
        matchedTotalIds: 0,
        matchedSharedIds: 0,
        matchedSingleSiteIds: 0,
      },
    ]);

    const aliceNode = multi.nodes.find(
      (n) =>
        n.kind === 'tracking_id' &&
        n.emailHashMatches?.some((m) => m.sourceEmail === 'alice.demo@gmail.com')
    );
    expect(aliceNode).toBeDefined();
    if (aliceNode?.kind === 'tracking_id') {
      expect(aliceNode.emailHashMatches?.[0]?.encoding).toBe('base64');
      expect(aliceNode.emailHashMatches?.[0]?.normalization).toBe('gmail_canonical');
    }
  });

  it('extracts hashed emails from multi-line GA4 POST bodies, NDJSON POST bodies, and URL path segments', () => {
    const email = 'batch@example.com';
    const sha = sha256Hex(email);
    const enc = new TextEncoder();

    // Multi-line GA4 batch POST body
    const ga4BatchBody = `en=page_view&em=tv.1~em.${sha}&cid=1842910384.1735001200\nen=user_engagement&v=2`;
    const ga4Cands = extractFromRequestBody(
      { raw: [{ bytes: enc.encode(ga4BatchBody).buffer }] },
      'analytics.google.com'
    );
    expect(ga4Cands.some((c) => c.normalizedId === sha)).toBe(true);
    expect(ga4Cands.some((c) => c.normalizedId === '1842910384.1735001200')).toBe(true);

    // NDJSON POST body
    const ndjsonBody = `${JSON.stringify({ event: 'pv', user_data: { sha256_email_address: sha } })}\n${JSON.stringify({ event: 'click', status: 'ok' })}`;
    const ndjsonCands = extractFromRequestBody(
      { raw: [{ bytes: enc.encode(ndjsonBody).buffer }] },
      'events.dmp.example'
    );
    expect(ndjsonCands.some((c) => c.normalizedId === sha)).toBe(true);

    // URL path segment containing hashed email
    const pathCands = extractFromUrl(`https://sync.partner.example/v1/hem/${sha}`);
    expect(pathCands).toHaveLength(1);
    expect(pathCands[0].normalizedId).toBe(sha);
  });

  it('protects hashed email IDs from eviction during long browsing and keeps them visible even if observed under auth_session keys', () => {
    const state = createEmptyState();
    const email = 'persist@example.com';
    const sha = sha256Hex(email);

    // 1. Early single-site hashed email ID
    ingestCandidate(
      state,
      'shop.example.com',
      'https://shop.example.com/checkout',
      {
        normalizedId: sha,
        rawValue: sha,
        keyName: 'ud[em]',
        source: 'network_query',
        targetDomain: 'facebook.com',
        tracker: getTrackerById('meta_pixel'),
        confidence: 0.96,
      },
      1000
    );

    // 2. Flood with ephemeral single-site non-hash tokens exceeding MAX_TRACKING_IDS
    for (let i = 0; i < MAX_TRACKING_IDS + 50; i++) {
      const token = `tok_${i.toString(36).padStart(6, '0')}_X9mQ7vR2kL4p`;
      ingestCandidate(
        state,
        `noise-${i % 20}.example.org`,
        `https://noise-${i % 20}.example.org/p/${i}`,
        {
          normalizedId: token,
          rawValue: token,
          keyName: 'req_tok',
          source: 'network_query',
          targetDomain: 'cdn.noise.example',
          tracker: null,
          confidence: 0.72,
        },
        2000 + i
      );
    }

    // Hashed email ID must survive eviction
    expect(state.trackingIds[sha]).toBeDefined();

    // Compacting for storage quota must also preserve hashed email ID over noise
    compactStateForStorage(state, 500);
    expect(state.trackingIds[sha]).toBeDefined();

    // Even if a hashed email is observed under a session cookie key, email search must still show it with hideAuthSession=true
    const sessionEmail = 'session-hem@example.com';
    const sessionSha = sha256Hex(sessionEmail);
    ingestCandidate(
      state,
      'portal.example.jp',
      'https://portal.example.jp/',
      {
        normalizedId: sessionSha,
        rawValue: sessionSha,
        keyName: 'session_id',
        source: 'browser_cookie',
        targetDomain: 'portal.example.jp',
        tracker: getTrackerById('auth_session_generic'),
        confidence: 0.9,
      },
      999_999
    );

    const graph = buildGraphData(state, {
      ...DEFAULT_FILTER,
      onlyShared: false,
      hideAuthSession: true,
      emailQuery: `${email}\n${sessionEmail}`,
    });
    expect(graph.emailSearch?.matchedTotalIds).toBe(2);
    expect(graph.metrics.visibleIds).toBe(2);
  });

  it('extracts hashed emails from Rakuten-embedded tracking pixels (Criteo p1/m=[...], long Google EC >240ch, Meta multipart, RTB House, Base64 JSON, large RAT JSON)', () => {
    const email = 'rakuten.user@example.co.jp';
    const sha = sha256Hex(email);
    const md5 = md5Hex(email);
    const criteoDouble = sha256OfMd5Hex(email);
    const otherHash = sha256Hex('firstname');
    const enc = new TextEncoder();

    // 1. Criteo pixel with double-URL-encoded brackets m=%255B<hash>%255D and sm=[<sha256>]
    const criteoUrl = `https://sslwidget.criteo.com/event?a=12345&v=5.27.0&p1=${encodeURIComponent(
      `e=ce&m=%5B${md5}%5D&sm=%5B${criteoDouble}%5D`
    )}`;
    const criteoCands = extractFromUrl(criteoUrl);
    expect(criteoCands.some((c) => c.normalizedId === md5)).toBe(true);
    expect(criteoCands.some((c) => c.normalizedId === criteoDouble)).toBe(true);
    expect(criteoCands[0].tracker?.id).toBe('criteo');

    // 2. Google Enhanced Conversions em=tv.1~em.<sha256>~fn... exceeding 240 chars
    const longGoogleEc = `tv.1~em.${sha}~fn.${otherHash}~ln.${otherHash}~ph.${otherHash}~st.${otherHash}`;
    expect(longGoogleEc.length).toBeGreaterThan(240);
    const googleCands = extractFromUrl(
      `https://www.googleadservices.com/pagead/conversion/987654/?em=${encodeURIComponent(longGoogleEc)}`
    );
    expect(googleCands.some((c) => c.normalizedId === sha)).toBe(true);

    // 3. Meta Pixel sendBeacon multipart/form-data POST body
    const multipart = [
      '------WebKitFormBoundary7MA4YWxkTrZu0gW',
      'Content-Disposition: form-data; name="id"',
      '',
      '1234567890',
      '------WebKitFormBoundary7MA4YWxkTrZu0gW',
      'Content-Disposition: form-data; name="ud[em]"',
      '',
      sha,
      '------WebKitFormBoundary7MA4YWxkTrZu0gW--',
    ].join('\r\n');
    const metaMpCands = extractFromRequestBody(
      { raw: [{ bytes: enc.encode(multipart).buffer }] },
      'www.facebook.com'
    );
    expect(metaMpCands.some((c) => c.normalizedId === sha && c.tracker?.id === 'meta_pixel')).toBe(
      true
    );

    // 4. RTB House pixel with embedded hash in id=pr_xxx_uid_<sha256>
    const rtbhCands = extractFromUrl(
      `https://creativecdn.com/tags?id=pr_rakuten123_uid_${sha}&id=pr_rakuten123_home`
    );
    expect(rtbhCands.some((c) => c.normalizedId === sha)).toBe(true);

    // 5. Base64-encoded JSON in query param & hash under short key `t`
    const b64Json = bytesToBase64(enc.encode(JSON.stringify({ user: { email_hash: sha } })));
    const b64Cands = extractFromUrl(
      `https://pixel.partner.example/px?payload=${encodeURIComponent(b64Json)}&t=${md5}`
    );
    expect(b64Cands.some((c) => c.normalizedId === sha)).toBe(true);
    expect(b64Cands.some((c) => c.normalizedId === md5)).toBe(true);

    // 6. Large Rakuten RAT JSON (> 60 keys) with hashed email near the end
    const largeRatObj: Record<string, string> = {};
    for (let i = 0; i < 70; i++) {
      largeRatObj[`k${i}`] = `val_${i}`;
    }
    largeRatObj.email_sha256 = sha;
    const ratCands = extractFromUrl(
      `https://rat.rakuten.co.jp/?d=${encodeURIComponent(JSON.stringify(largeRatObj))}`
    );
    expect(ratCands.some((c) => c.normalizedId === sha)).toBe(true);
  });

  it('classifies a hashed email sent to Meta + Criteo + Google from Rakuten as Hashed Email (HEM), not Meta Pixel', () => {
    const state = createEmptyState();
    const email = 'shopper@rakuten-user.example.jp';
    const sha = sha256Hex(email);

    // Meta Pixel fires FIRST on rakuten.co.jp, followed by Criteo and Google Ads with the exact same SHA-256
    const urls = [
      `https://www.facebook.com/tr?id=12345&ud[em]=${sha}`,
      `https://sslwidget.criteo.com/event?a=999&p1=${encodeURIComponent(`e=ce&m=%5B${sha}%5D`)}`,
      `https://www.googleadservices.com/pagead/conversion/888/?em=tv.1~em.${sha}`,
      `https://tr.line.me/tag.gif?em=${sha}`,
    ];

    for (const u of urls) {
      for (const cand of extractFromUrl(u)) {
        ingestCandidate(state, 'rakuten.co.jp', 'https://www.rakuten.co.jp/', cand);
      }
    }

    // Also ingest a genuine Meta-only _fbp cookie to confirm it remains separate
    for (const cand of extractFromCookieString(
      '_fbp=fb.1.1735001122334.8842109472',
      'document_cookie',
      'rakuten.co.jp'
    )) {
      ingestCandidate(state, 'rakuten.co.jp', 'https://www.rakuten.co.jp/', cand);
    }

    const graph = buildGraphData(state, {
      ...DEFAULT_FILTER,
      onlyShared: false,
      groupByTracker: true,
      emailQuery: email,
    });

    const idNodes = graph.nodes.filter((n) => n.kind === 'tracking_id');
    expect(idNodes).toHaveLength(1);
    if (idNodes[0].kind === 'tracking_id') {
      expect(idNodes[0].tracker?.id).toBe('hashed_email');
      expect(idNodes[0].tracker?.id).not.toBe('meta_pixel');
      expect(idNodes[0].label).toBe('Hashed Email (HEM)');
    }

    const targetDomains = graph.nodes
      .filter((n) => n.kind === 'target')
      .map((n) => (n.kind === 'target' ? n.targetDomain : ''))
      .sort();
    expect(targetDomains).toEqual([
      'sslwidget.criteo.com',
      'tr.line.me',
      'www.facebook.com',
      'www.googleadservices.com',
    ]);
  });

  it('prevents ambiguous keys (sid/cid/mid/sess) and multi-vendor non-email IDs from being misattributed to a single vendor', () => {
    // 1. Ambiguous keys on unrelated domains must NOT match Google Session / GA / Adobe / Xandr
    expect(matchTracker('sid', 'other-cdp.example.jp', 'a1b2c3d4e5f6g7h8i9j0')).toBeNull();
    expect(matchTracker('cid', 'other-cdp.example.jp', '9f8e7d6c-4b3a-41d2-9c88-3f0a1b2c3d4e')).toBeNull();
    expect(matchTracker('mid', 'shop.example.jp', 'a1b2c3d4e5f60718293a4b5c6d7e8f90')).toBeNull();
    expect(matchTracker('sess', 'shop.example.jp', 'a1b2c3d4e5f60718293a4b5c6d7e8f90')).toBeNull();

    // Still matches on actual vendor domains
    expect(matchTracker('sid', 'analytics.google.com', 'g.a000qQ9xM7vK2pL4nR8')?.id).toBe(
      'google_session'
    );
    expect(matchTracker('cid', 'www.google-analytics.com', '1842910384.1735001200')?.id).toBe(
      'google_analytics'
    );
    expect(matchTracker('mid', 'dpm.demdex.net', '12345678901234567890')?.id).toBe('adobe_ec');

    // 2. Non-email ID synced across multiple vendors (Cookie Sync / customer UUID) must stay vendor-neutral
    //    and must NOT be labeled with allTargets[0]
    const state = createEmptyState();
    const syncToken = 'CAESE9xK2pL7vQ4nM8cR1wZ6yF3bN0';
    for (const u of [
      `https://cm.g.doubleclick.net/pixel?google_gid=${syncToken}`,
      `https://ads.pubmatic.com/AdServer/js/user_sync.html?pm_uid=${syncToken}`,
      `https://ib.adnxs.com/setuid?uid=${syncToken}`,
    ]) {
      for (const c of extractFromUrl(u)) {
        ingestCandidate(state, 'site-a.example.jp', 'https://site-a.example.jp/', c);
      }
    }

    const customerUuid = '9f8e7d6c-4b3a-41d2-9c88-3f0a1b2c3d4e';
    for (const u of [
      `https://www.facebook.com/tr?external_id=${customerUuid}`,
      `https://track.custom-dmp.example.jp/collect?user_id=${customerUuid}`,
    ]) {
      for (const c of extractFromUrl(u)) {
        ingestCandidate(state, 'site-a.example.jp', 'https://site-a.example.jp/', c);
      }
    }

    const graph = buildGraphData(state, {
      ...DEFAULT_FILTER,
      onlyShared: false,
      groupByTracker: true,
    });
    const idNodes = graph.nodes.filter((n) => n.kind === 'tracking_id');
    expect(idNodes).toHaveLength(2);
    for (const node of idNodes) {
      if (node.kind === 'tracking_id') {
        expect(node.tracker).toBeNull();
        expect(node.label).not.toContain('facebook.com');
        expect(node.label).not.toContain('doubleclick.net');
      }
    }
  });

  it('normalizes and searches hashed phone numbers (E.164, Meta digits-only, domestic, full-width, mixed with emails)', () => {
    expect(looksLikePhone('090-1234-5678')).toBe(true);
    expect(looksLikePhone('０９０ー１２３４ー５６７８')).toBe(true);
    expect(looksLikePhone('+81 90 1234 5678')).toBe(true);
    // Strict search-box mode rejects bare 10-digit IDs without leading 0/+/-
    expect(looksLikePhone('8842109472', true)).toBe(false);
    expect(looksLikePhone('09012345678', true)).toBe(true);

    const variants = normalizePhoneVariants('０９０ー１２３４ー５６７８');
    const values = variants.map((v) => v.value);
    expect(values).toContain('+819012345678');
    expect(values).toContain('819012345678');
    expect(values).toContain('09012345678');
    expect(values).toContain('090-1234-5678');
    expect(values).toContain('9012345678');
    expect(values).toContain('+8109012345678');

    // Mixed email + spaced phone number parsing preserves spaces inside phone numbers
    expect(parseEmailQueries('demo@example.com\n+81 90 1234 5678, 03-1234-5678')).toEqual([
      'demo@example.com',
      '+81 90 1234 5678',
      '03-1234-5678',
    ]);

    // Search demo data with a Japanese domestic phone number -> matches BOTH E.164 (+81...) shared and Meta (81...) single-site
    const demo = createDemoState();
    const phoneGraph = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      onlyShared: false,
      groupByTracker: false,
      emailQuery: '090-1234-5678',
    });
    expect(phoneGraph.emailSearch?.matchedTotalIds).toBe(2);
    expect(phoneGraph.emailSearch?.matchedSharedIds).toBe(1);
    expect(phoneGraph.emailSearch?.matchedSingleSiteIds).toBe(1);
    expect(phoneGraph.emailSearch?.perEmail[0]?.kind).toBe('phone');

    // Also works directly from the main search box
    const viaSearchBox = buildGraphData(demo, {
      ...DEFAULT_FILTER,
      onlyShared: true,
      searchQuery: '090-1234-5678',
    });
    expect(viaSearchBox.emailSearch?.source).toBe('search_box');
    expect(viaSearchBox.metrics.visibleIds).toBe(1);

    // Multi-vendor phone hash (Meta ud[ph] + Google tv.1~ph) classifies as Hashed Phone, not Meta Pixel
    const state = createEmptyState();
    const e164Sha = sha256Hex('+819098765432');
    for (const u of [
      `https://www.facebook.com/tr?id=123&ud[ph]=${e164Sha}`,
      `https://www.googleadservices.com/pagead/conversion/456/?em=tv.1~ph.${e164Sha}`,
    ]) {
      for (const c of extractFromUrl(u)) {
        ingestCandidate(state, 'ec.example.jp', 'https://ec.example.jp/', c);
      }
    }
    const multiPhone = buildGraphData(state, {
      ...DEFAULT_FILTER,
      onlyShared: false,
      emailQuery: '09098765432',
    });
    const node = multiPhone.nodes.find((n) => n.kind === 'tracking_id');
    expect(node?.kind).toBe('tracking_id');
    if (node?.kind === 'tracking_id') {
      expect(node.tracker?.id).toBe('hashed_phone');
      expect(node.emailHashMatches?.[0]?.kind).toBe('phone');
      expect(node.emailHashMatches?.[0]?.normalization).toBe('e164');
    }
  });
});
