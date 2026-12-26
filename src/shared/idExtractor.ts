import { lookupOpenCookieDb, matchTracker, TRACKING_KEY_HINTS } from './trackerCatalog';
import type { DetectionConfig, ExtractedCandidate, ObservationSource } from './types';

const DEFAULT_EXTRACT_CONFIG: DetectionConfig = {
  useRuleBased: true,
  useOpenCookieDb: false,
};

const COMMON_SECOND_LEVEL_TLDS = new Set([
  'co.jp',
  'ne.jp',
  'or.jp',
  'go.jp',
  'ac.jp',
  'ed.jp',
  'gr.jp',
  'lg.jp',
  'co.uk',
  'org.uk',
  'ac.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.kr',
  'com.cn',
  'com.tw',
  'com.br',
  'co.in',
]);

/**
 * Extracts a normalized site domain (eTLD+1 approximation) so subdomains of the same
 * publisher (e.g., www.example.co.jp & news.example.co.jp) group cleanly as one site.
 */
export function extractSiteDomain(urlOrHost: string): string {
  let host = urlOrHost.trim().toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  host = host.replace(/^\.+/, '').replace(/:\d+$/, '');
  if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return host;
  }
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  if (COMMON_SECOND_LEVEL_TLDS.has(lastTwo) && parts.length >= 3) {
    return `${parts[parts.length - 3]}.${lastTwo}`;
  }
  return lastTwo;
}

export function extractHostname(urlOrHost: string): string {
  try {
    return new URL(urlOrHost).hostname.toLowerCase();
  } catch {
    return urlOrHost.trim().toLowerCase().replace(/^\.+/, '');
  }
}

/**
 * Keys that identify the website / measurement property / ad tag / publisher / app rather than an end user.
 * These are excluded unconditionally even on known tracker domains (e.g. GA4 `tid=G-XXXXXXXXXX`).
 */
const NON_USER_ID_KEYS = new Set([
  'tid',
  'gtm',
  'gtm_id',
  'ga_id',
  'aw_id',
  'measurement_id',
  'property_id',
  'propertyid',
  'container_id',
  'containerid',
  'site_id',
  'siteid',
  'account_id',
  'accountid',
  'app_id',
  'appid',
  'pixel_id',
  'pixelid',
  'fb_pixel_id',
  'tag_id',
  'tagid',
  'ti',
  'publisher_id',
  'publisherid',
  'pub_id',
  'pubid',
  'partner_id',
  'partnerid',
  'slot_id',
  'slotid',
  'placement_id',
  'placementid',
  'zone_id',
  'zoneid',
  'campaign_id',
  'campaignid',
  'ad_unit',
  'adunit',
  'ad_unit_id',
  'api_key',
  'apikey',
  'client_key',
  'sdkid',
  'rsid',
]);

const NON_USER_VALUE_PATTERNS: RegExp[] = [
  /^G-[A-Z0-9]{6,14}$/i, // GA4 Measurement ID
  /^UA-\d{4,12}-\d{1,4}$/i, // Universal Analytics Property ID
  /^GTM-[A-Z0-9]{5,10}$/i, // Google Tag Manager Container ID
  /^(AW|DC|GT)-[A-Z0-9]{6,14}$/i, // Google Ads / Floodlight / Google Tag ID
  /^(ca-)?pub-\d{10,20}$/i, // Google AdSense Publisher ID
];

/**
 * Returns true if the key or value represents a site/property/tag identifier rather than a user identifier.
 */
export function isNonUserIdentifier(keyName: string, rawValue: string): boolean {
  const key = keyName.toLowerCase().trim();
  const val = rawValue.trim().replace(/^["']|["']$/g, '');
  if (NON_USER_ID_KEYS.has(key)) return true;
  if (NON_USER_VALUE_PATTERNS.some((re) => re.test(val))) return true;
  return false;
}

/** Keys that almost never hold cross-site user tracking IDs */
const IGNORED_KEYS = new Set([
  'url',
  'href',
  'ref',
  'referrer',
  'referer',
  'dl',
  'dr',
  'dt',
  'title',
  'path',
  'pathname',
  'host',
  'hostname',
  'origin',
  'domain',
  'lang',
  'language',
  'locale',
  'hl',
  'ul',
  'sr',
  'vp',
  'sd',
  'de',
  'charset',
  'encoding',
  'tz',
  'timezone',
  't',
  'ts',
  'time',
  'timestamp',
  'cb',
  'cachebuster',
  'rnd',
  'rand',
  'random',
  'nonce',
  'v',
  'ver',
  'version',
  'sdk',
  'sdkv',
  'platform',
  'os',
  'browser',
  'ua',
  'useragent',
  'user_agent',
  'width',
  'height',
  'w',
  'h',
  'x',
  'y',
  'format',
  'fmt',
  'type',
  'event',
  'en',
  'ev',
  'ea',
  'ec',
  'el',
  'action',
  'status',
  'code',
  'callback',
  'jsonp',
  'csrf',
  'xsrf',
  'csrftoken',
  'gdpr',
  'gdpr_consent',
  'us_privacy',
  'gpp',
  'consent',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'theme',
  'color',
  'mode',
  'debug',
  'page',
  'limit',
  'offset',
  'sort',
  'order',
  'q',
  'query',
  'search',
]);

const IGNORED_VALUES = new Set([
  'true',
  'false',
  'null',
  'undefined',
  'none',
  'nan',
  'anonymous',
  'unknown',
  'default',
  'pageview',
  'page_view',
  'desktop',
  'mobile',
  'tablet',
  'granted',
  'denied',
  'accept',
  'accepted',
  'rejected',
  'essential',
  'functional',
  'analytics',
  'marketing',
  'en-us',
  'ja-jp',
  'utf-8',
  'application/json',
  'text/html',
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GA_COOKIE_REGEX = /^GA\d\.\d\.(\d+\.\d+)$/i;
const GA_CID_REGEX = /^\d{6,12}\.\d{9,12}$/;
const FBP_REGEX = /^fb\.\d+\.\d+\.(\d{8,16})$/i;
const PURE_HEX_REGEX = /^[0-9a-f]{16,128}$/i;
const TOKEN_CHAR_REGEX = /^[A-Za-z0-9_\-.~+=/|:*]{8,240}$/;
const EPOCH_MS_OR_SEC_REGEX = /^1[5-9]\d{8}(\d{3})?$/;
const SEMVER_REGEX = /^v?\d{1,4}\.\d{1,4}(\.\d{1,4})?(-[a-z0-9.]+)?$/i;
const RESOLUTION_REGEX = /^\d{2,4}x\d{2,4}$/i;
const DATE_REGEX = /^\d{4}[-/]\d{2}[-/]\d{2}(T\d{2}:\d{2}.*)?$/;

export function shannonEntropy(str: string): number {
  if (!str.length) return 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * Normalizes known wrapper formats so identical IDs observed via different channels
 * (e.g. Cookie `_ga=GA1.2.123456789.1700000000` and Network query `cid=123456789.1700000000`)
 * resolve to the same canonical tracking ID.
 */
export function normalizeTrackingValue(raw: string): string {
  const trimmed = raw.trim().replace(/^["']|["']$/g, '');
  const gaMatch = trimmed.match(GA_COOKIE_REGEX);
  if (gaMatch) {
    return gaMatch[1];
  }
  if (UUID_REGEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return trimmed;
}

/**
 * Evaluates whether a key/value pair looks like a persistent user/tracking ID
 * and returns a confidence score in [0, 1]. Returns 0 if rejected.
 */
export function scoreTrackingCandidate(
  keyName: string,
  rawValue: string,
  hasKnownTracker: boolean
): number {
  const key = keyName.toLowerCase().trim();
  const val = rawValue.trim().replace(/^["']|["']$/g, '');

  if (!val || val.length < 8 || val.length > 240) return 0;
  if (isNonUserIdentifier(key, val)) return 0;
  if (/\s/.test(val)) return 0;
  if (/^https?:\/\//i.test(val) || val.startsWith('/') || val.includes('://')) return 0;
  if (IGNORED_VALUES.has(val.toLowerCase())) return 0;
  if (EPOCH_MS_OR_SEC_REGEX.test(val)) return 0;
  if (SEMVER_REGEX.test(val)) return 0;
  if (RESOLUTION_REGEX.test(val)) return 0;
  if (DATE_REGEX.test(val)) return 0;

  // Reject pure small integers or repeating characters like 0000000000
  if (/^(.)\1{5,}$/.test(val)) return 0;
  if (/^\d{1,9}$/.test(val)) return 0;

  const isKeyHint = TRACKING_KEY_HINTS.has(key) || /(?:^|[_-])(uid|cid|vid|guid|uuid|userid|visitorid|clientid|sharedid|pubcid|id5|tdid|fbp|fbc|ga)(?:$|[_-])/.test(key);

  if (IGNORED_KEYS.has(key) && !hasKnownTracker) return 0;

  // High-confidence structured IDs
  if (UUID_REGEX.test(val)) return 0.98;
  if (GA_COOKIE_REGEX.test(val) || GA_CID_REGEX.test(val)) return 0.96;
  if (FBP_REGEX.test(val)) return 0.96;
  if (PURE_HEX_REGEX.test(val) && shannonEntropy(val) >= 2.8) {
    return hasKnownTracker || isKeyHint ? 0.94 : 0.82;
  }

  if (!TOKEN_CHAR_REGEX.test(val)) return 0;

  const hasDigit = /\d/.test(val);
  const hasAlpha = /[a-zA-Z]/.test(val);
  const entropy = shannonEntropy(val);

  // Known tracker key or explicit tracking key hint
  if (hasKnownTracker && isKeyHint && val.length >= 8 && entropy >= 2.2) {
    return 0.92;
  }
  if (isKeyHint && val.length >= 10 && entropy >= 2.6 && (hasDigit || hasAlpha)) {
    return 0.86;
  }
  if (hasKnownTracker && val.length >= 12 && entropy >= 3.0 && hasDigit && hasAlpha) {
    return 0.84;
  }

  // Generic automatic detection: strict threshold to avoid false positives
  if (
    val.length >= 16 &&
    hasDigit &&
    hasAlpha &&
    entropy >= 3.45 &&
    !/^[a-z]+[-_][a-z]+[-_][a-z]+$/i.test(val) &&
    !/\.(js|css|png|jpg|jpeg|gif|svg|webp|woff2?|json|html|php)$/i.test(val)
  ) {
    return 0.72;
  }

  return 0;
}

function buildCandidate(
  keyName: string,
  rawValue: string,
  source: ObservationSource,
  targetDomain: string,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate | null {
  let decoded = rawValue;
  if (decoded.includes('%')) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep raw
    }
  }
  decoded = decoded.trim().replace(/^["']|["']$/g, '');
  if (!decoded || decoded.length < 8) return null;
  if (isNonUserIdentifier(keyName, decoded)) return null;

  // Open Cookie Database ONLY mode: accept strictly keys registered in Open Cookie Database
  if (config.useOpenCookieDb && !config.useRuleBased) {
    const ocdTracker = lookupOpenCookieDb(keyName);
    if (!ocdTracker) return null;
    if (
      decoded.length > 240 ||
      /\s/.test(decoded) ||
      IGNORED_VALUES.has(decoded.toLowerCase()) ||
      EPOCH_MS_OR_SEC_REGEX.test(decoded)
    ) {
      return null;
    }
    return {
      normalizedId: normalizeTrackingValue(decoded),
      rawValue: decoded,
      keyName,
      source,
      targetDomain,
      tracker: ocdTracker,
      confidence: 0.9,
    };
  }

  const tracker = matchTracker(keyName, targetDomain, decoded, config);
  const ocdHit = config.useOpenCookieDb ? lookupOpenCookieDb(keyName) : null;
  let confidence = scoreTrackingCandidate(keyName, decoded, tracker !== null);

  // When combining Open Cookie DB + rule-based, boost confirmed DB entries with reasonable token values
  if (confidence <= 0 && ocdHit && decoded.length >= 8 && decoded.length <= 240 && !/\s/.test(decoded) && !IGNORED_VALUES.has(decoded.toLowerCase()) && shannonEntropy(decoded) >= 2.2) {
    confidence = 0.85;
  }

  if (confidence <= 0) return null;

  return {
    normalizedId: normalizeTrackingValue(decoded),
    rawValue: decoded,
    keyName,
    source,
    targetDomain,
    tracker: tracker ?? ocdHit,
    confidence,
  };
}

/**
 * Recursively extracts candidate IDs from JSON strings/objects (e.g. ID5 / SharedID / Prebid payloads).
 */
export function extractFromJsonLike(
  rawText: string,
  rootKey: string,
  source: ObservationSource,
  targetDomain: string,
  maxDepth = 3,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  const trimmed = rawText.trim();
  if (
    trimmed.length < 2 ||
    trimmed.length > 64_000 ||
    !(trimmed.startsWith('{') || trimmed.startsWith('['))
  ) {
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }

  const results: ExtractedCandidate[] = [];
  const walk = (node: unknown, keyPath: string, depth: number) => {
    if (depth > maxDepth || results.length >= 25) return;
    if (typeof node === 'string') {
      const effectiveKey = keyPath || rootKey;
      const cand = buildCandidate(effectiveKey, node, source, targetDomain, config);
      if (cand) {
        if (!cand.tracker && rootKey) {
          const rootTracker = matchTracker(rootKey, targetDomain, node, config);
          if (rootTracker) {
            cand.tracker = rootTracker;
            cand.confidence = Math.max(cand.confidence, 0.9);
          }
        }
        results.push(cand);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 15); i++) {
        walk(node[i], keyPath, depth + 1);
      }
      return;
    }
    if (node && typeof node === 'object') {
      const entries = Object.entries(node as Record<string, unknown>);
      for (let i = 0; i < Math.min(entries.length, 40); i++) {
        const [k, v] = entries[i];
        const nextKey =
          k === 'id' || k === 'uid' || k === 'value' || k === 'universal_uid'
            ? rootKey || k
            : k;
        walk(v, nextKey, depth + 1);
      }
    }
  };

  walk(parsed, rootKey, 0);
  return results;
}

/** Extract tracking ID candidates from a request URL's query parameters */
export function extractFromUrl(
  requestUrl: string,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return [];
  }

  const targetDomain = extractHostname(requestUrl);
  const candidates: ExtractedCandidate[] = [];
  const seen = new Set<string>();

  const pushUnique = (c: ExtractedCandidate | null) => {
    if (!c) return;
    const sig = `${c.normalizedId}::${c.keyName}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      candidates.push(c);
    }
  };

  for (const [key, value] of parsed.searchParams.entries()) {
    if (!value) continue;
    if (value.startsWith('{') || value.startsWith('[')) {
      for (const nested of extractFromJsonLike(value, key, 'network_query', targetDomain, 3, config)) {
        pushUnique(nested);
      }
      continue;
    }
    pushUnique(buildCandidate(key, value, 'network_query', targetDomain, config));
  }

  return candidates;
}

/** Parse a `Cookie` header or `document.cookie` string (`a=1; b=2`) */
export function extractFromCookieString(
  cookieString: string,
  source: 'network_cookie' | 'document_cookie',
  targetDomain: string,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  if (!cookieString) return [];
  const results: ExtractedCandidate[] = [];
  const pairs = cookieString.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (!key || !val) continue;

    let decoded = val;
    if (decoded.includes('%7B') || decoded.includes('%22')) {
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        // ignore
      }
    }

    if (decoded.startsWith('{') || decoded.startsWith('[')) {
      results.push(...extractFromJsonLike(decoded, key, source, targetDomain, 3, config));
    } else {
      const cand = buildCandidate(key, decoded, source, targetDomain, config);
      if (cand) results.push(cand);
    }
  }
  return results;
}

/** Parse a single `Set-Cookie` header value */
export function extractFromSetCookieHeader(
  setCookieValue: string,
  targetDomain: string,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  const firstSegment = setCookieValue.split(';')[0];
  if (!firstSegment) return [];
  return extractFromCookieString(firstSegment, 'network_cookie', targetDomain, config);
}

/** Extract from a single browser cookie (chrome.cookies API) */
export function extractFromBrowserCookie(
  name: string,
  value: string,
  cookieDomain: string,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  const targetDomain = cookieDomain.replace(/^\.+/, '').toLowerCase();
  let decoded = value;
  if (decoded.includes('%7B') || decoded.includes('%22')) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // ignore
    }
  }
  if (decoded.startsWith('{') || decoded.startsWith('[')) {
    return extractFromJsonLike(decoded, name, 'browser_cookie', targetDomain, 3, config);
  }
  const cand = buildCandidate(name, decoded, 'browser_cookie', targetDomain, config);
  return cand ? [cand] : [];
}

/** Extract from a key/value stored in localStorage or sessionStorage */
export function extractFromStorageItem(
  key: string,
  value: string,
  source: 'local_storage' | 'session_storage',
  siteHostname: string,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  if (!value) return [];
  const trimmed = value.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return extractFromJsonLike(trimmed, key, source, siteHostname, 3, config);
  }
  if (
    (key.toLowerCase().includes('id5') || key.toLowerCase().includes('sharedid')) &&
    /^[A-Za-z0-9+/=]{20,2000}$/.test(trimmed)
  ) {
    try {
      const decoded = atob(trimmed);
      if (decoded.startsWith('{')) {
        const nested = extractFromJsonLike(decoded, key, source, siteHostname, 3, config);
        if (nested.length > 0) return nested;
      }
    } catch {
      // not base64 json
    }
  }
  const cand = buildCandidate(key, trimmed, source, siteHostname, config);
  return cand ? [cand] : [];
}

/** Extract from HTTP POST body (formData or raw JSON / urlencoded bytes) */
export function extractFromRequestBody(
  requestBody: chrome.webRequest.WebRequestBody | null | undefined,
  targetDomain: string,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  if (!requestBody) return [];
  const results: ExtractedCandidate[] = [];

  if (requestBody.formData) {
    for (const [key, values] of Object.entries(requestBody.formData)) {
      for (const value of values) {
        if (value.startsWith('{') || value.startsWith('[')) {
          results.push(...extractFromJsonLike(value, key, 'network_body', targetDomain, 3, config));
        } else {
          const cand = buildCandidate(key, value, 'network_body', targetDomain, config);
          if (cand) results.push(cand);
        }
      }
    }
  }

  if (requestBody.raw && requestBody.raw.length > 0) {
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let combined = '';
    for (const part of requestBody.raw) {
      if (part.bytes && part.bytes.byteLength <= 65_536) {
        combined += decoder.decode(part.bytes);
      }
    }
    const trimmed = combined.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      results.push(...extractFromJsonLike(trimmed, '', 'network_body', targetDomain, 3, config));
    } else if (trimmed.includes('=') && trimmed.length < 16_000) {
      const params = new URLSearchParams(trimmed);
      for (const [key, val] of params.entries()) {
        const cand = buildCandidate(key, val, 'network_body', targetDomain, config);
        if (cand) results.push(cand);
      }
    }
  }

  return results;
}
