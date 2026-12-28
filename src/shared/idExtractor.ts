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
const STANDARD_HASH_HEX_REGEX =
  /^[0-9a-f]{32}$|^[0-9a-f]{40}$|^[0-9a-f]{56}$|^[0-9a-f]{64}$|^[0-9a-f]{96}$|^[0-9a-f]{128}$/i;
const EMBEDDED_HEX_HASH_REGEX =
  /(?<![0-9a-f])([0-9a-f]{128}|[0-9a-f]{96}|[0-9a-f]{64}|[0-9a-f]{56}|[0-9a-f]{40}|[0-9a-f]{32})(?![0-9a-f])/gi;
const GOOGLE_ENHANCED_CONV_EM_REGEX =
  /(?:^|~)em\.([0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{56}|[0-9a-f]{64}|[0-9a-f]{96}|[0-9a-f]{128})(?:~|$)/i;
const TILDE_PAIR_REGEX = /(?:^|~)([a-z0-9_]{1,16})\.([^~]{8,240})(?=~|$)/gi;
const BASE64_JSON_REGEX = /^(?:eyJ|W3s)[A-Za-z0-9+/_-]{10,32000}={0,2}$/;
const URL_REFERRER_KEYS = new Set([
  'url',
  'href',
  'ref',
  'referrer',
  'referer',
  'dl',
  'dr',
  'dt',
  'path',
  'pathname',
  'origin',
]);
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
  const googleEmMatch = trimmed.match(GOOGLE_ENHANCED_CONV_EM_REGEX);
  if (googleEmMatch) {
    return googleEmMatch[1].toLowerCase();
  }
  if (UUID_REGEX.test(trimmed) || STANDARD_HASH_HEX_REGEX.test(trimmed)) {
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

  const isKeyHint =
    TRACKING_KEY_HINTS.has(key) ||
    /(?:^|[_-])(uid|cid|vid|guid|uuid|userid|visitorid|clientid|sharedid|pubcid|id5|tdid|fbp|fbc|ga|hem|hph|email_hash|hashed_email|em_hash|phone_hash|hashed_phone|tel_hash|hashed_tel|sha256|sha512|sha384|sha224|sha3|sha1|md5|hmac)(?:$|[_-])/.test(
      key
    );

  // High-confidence structured IDs (UUID and cryptographic hashes bypass generic IGNORED_KEYS like t/v/q/x/y)
  if (UUID_REGEX.test(val)) return 0.98;
  if (STANDARD_HASH_HEX_REGEX.test(val) && shannonEntropy(val) >= 2.8) {
    if (URL_REFERRER_KEYS.has(key)) return 0;
    return hasKnownTracker || isKeyHint ? 0.94 : 0.84;
  }

  if (IGNORED_KEYS.has(key) && !hasKnownTracker) return 0;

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

const PATH_HASH_HINT_SEGMENTS = new Set([
  'e',
  'em',
  'hem',
  'email',
  'email_hash',
  'hashed_email',
  'uid',
  'id',
  'user',
  'sync',
  'match',
  'hash',
  'sha256',
  'sha512',
  'sha1',
  'md5',
]);

function safeDecodeMulti(raw: string, maxPasses = 2): string {
  let current = raw;
  for (let i = 0; i < maxPasses; i++) {
    if (!current.includes('%')) break;
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

function tryDecodeBase64Json(val: string): string | null {
  if (!BASE64_JSON_REGEX.test(val)) return null;
  try {
    const std = val.replace(/-/g, '+').replace(/_/g, '/');
    const pad = std.length % 4 === 0 ? '' : '='.repeat(4 - (std.length % 4));
    const decoded = atob(std + pad);
    const trimmed = decoded.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      return trimmed;
    }
  } catch {
    // not valid base64
  }
  return null;
}

function extractEmbeddedHexHashes(
  text: string,
  keyName: string,
  source: ObservationSource,
  targetDomain: string,
  config: DetectionConfig
): ExtractedCandidate[] {
  if (!text || text.length < 32 || text.length > 131_072) return [];
  if (URL_REFERRER_KEYS.has(keyName.toLowerCase().trim())) return [];
  if (text.includes('://')) return [];

  const results: ExtractedCandidate[] = [];
  const seen = new Set<string>();
  EMBEDDED_HEX_HASH_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EMBEDDED_HEX_HASH_REGEX.exec(text)) !== null) {
    const hex = match[1];
    const lower = hex.toLowerCase();
    if (seen.has(lower)) continue;
    // Skip static asset filenames like `<hash>.js`
    const after = text.slice(match.index + hex.length, match.index + hex.length + 6);
    if (/^\.(js|css|png|jpg|jpeg|gif|svg|webp|woff2?|ico|html|php)/i.test(after)) continue;
    if (shannonEntropy(lower) < 2.8) continue;

    seen.add(lower);
    const cand = buildCandidate(keyName || 'embedded_hash', hex, source, targetDomain, config);
    if (cand) {
      results.push(cand);
      if (results.length >= 25) break;
    }
  }
  return results;
}

/**
 * Extracts tracking IDs and hashed emails from rich/encoded parameter values:
 * - Double URL-encoded values (e.g. Criteo `p1=e%3Dce%26m%3D%255B<hash>%255D`)
 * - JSON and Base64-encoded JSON (`eyJ...`)
 * - Google Enhanced Conversions tilde pairs (`tv.1~em.<hash>~fn.<hash>...` even when >240 chars)
 * - Nested query strings (`e=ce&m=[<hash>]`, `p=e=<hash>&...`)
 * - Bracketed / comma-separated lists (`[<hash1>,<hash2>]`)
 * - Embedded standalone cryptographic hex hashes (e.g. RTB House `pr_xxx_uid_<sha256>`)
 */
function extractStructuredValue(
  keyName: string,
  rawValue: string,
  source: ObservationSource,
  targetDomain: string,
  config: DetectionConfig,
  depth = 0
): ExtractedCandidate[] {
  if (!rawValue || depth > 2) return [];
  const decoded = safeDecodeMulti(rawValue, 2).trim();
  if (!decoded || decoded.length < 8) return [];

  const out: ExtractedCandidate[] = [];
  const seen = new Set<string>();
  const push = (c: ExtractedCandidate | null) => {
    if (!c) return;
    const sig = `${c.normalizedId}::${c.keyName}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      out.push(c);
    }
  };

  // 1. JSON or Base64-encoded JSON
  if (decoded.startsWith('{') || decoded.startsWith('[')) {
    const jsonCands = extractFromJsonLike(decoded, keyName, source, targetDomain, 7, config);
    if (jsonCands.length > 0) {
      for (const c of jsonCands) push(c);
      return out;
    }
  } else {
    const b64Json = tryDecodeBase64Json(decoded);
    if (b64Json) {
      const jsonCands = extractFromJsonLike(b64Json, keyName, source, targetDomain, 7, config);
      if (jsonCands.length > 0) {
        for (const c of jsonCands) push(c);
        return out;
      }
    }
  }

  // 2. Tilde-delimited key.value pairs (e.g. Google Enhanced Conversions `tv.1~em.<hash>~fn.<hash>...`)
  if (decoded.includes('~') && decoded.includes('.')) {
    let tildeMatched = false;
    TILDE_PAIR_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TILDE_PAIR_REGEX.exec(decoded)) !== null) {
      const subKey = match[1];
      const subVal = match[2];
      const cand = buildCandidate(subKey, subVal, source, targetDomain, config);
      if (cand) {
        push(cand);
        tildeMatched = true;
      }
    }
    if (tildeMatched) {
      return out;
    }
  }

  // 3. Nested query strings (e.g. Criteo `e=ce&m=[<hash>]` or `e=<hash>&foo=bar`)
  if (
    !decoded.includes('://') &&
    decoded.includes('=') &&
    (decoded.includes('&') || /^[a-z0-9_[\]-]{1,24}=[^=]/i.test(decoded))
  ) {
    const parts = decoded.split('&');
    let nestedMatched = false;
    for (const part of parts) {
      const eqIdx = part.indexOf('=');
      if (eqIdx <= 0) continue;
      const subKey = part.slice(0, eqIdx).trim();
      const subVal = part.slice(eqIdx + 1).trim();
      if (!subKey || !subVal || subVal.length < 8) continue;
      const nested = extractStructuredValue(subKey, subVal, source, targetDomain, config, depth + 1);
      if (nested.length > 0) {
        for (const c of nested) push(c);
        nestedMatched = true;
      }
    }
    if (nestedMatched) {
      return out;
    }
  }

  // 4. Bracketed or comma-separated values (e.g. `[<hash>]`, `["<hash1>","<hash2>"]`, `<h1">,<h2">`)
  if (
    (decoded.startsWith('[') && decoded.endsWith(']')) ||
    (!decoded.includes('://') && decoded.includes(',') && decoded.length <= 2048)
  ) {
    const inner =
      decoded.startsWith('[') && decoded.endsWith(']') ? decoded.slice(1, -1) : decoded;
    const items = inner.split(',');
    let listMatched = false;
    for (const rawItem of items) {
      const item = rawItem.trim().replace(/^["']|["']$/g, '');
      if (item.length < 8) continue;
      const cand = buildCandidate(keyName, item, source, targetDomain, config);
      if (cand) {
        push(cand);
        listMatched = true;
      }
    }
    if (listMatched) {
      return out;
    }
  }

  // 5. Standard candidate extraction
  const direct = buildCandidate(keyName, decoded, source, targetDomain, config);
  if (direct) {
    push(direct);
  }

  // 6. Embedded cryptographic hex hash fallback (e.g. RTB House `pr_xxx_uid_<sha256>` or long composite tokens)
  const embedded = extractEmbeddedHexHashes(decoded, keyName, source, targetDomain, config);
  for (const c of embedded) {
    push(c);
  }

  return out;
}

/**
 * Recursively extracts candidate IDs from JSON strings/objects (e.g. ID5 / SharedID / Prebid / Rakuten RAT payloads).
 */
export function extractFromJsonLike(
  rawText: string,
  rootKey: string,
  source: ObservationSource,
  targetDomain: string,
  maxDepth = 7,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  const trimmed = rawText.trim();
  if (
    trimmed.length < 2 ||
    trimmed.length > 262_144 ||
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
  const seen = new Set<string>();
  const push = (cand: ExtractedCandidate | null) => {
    if (!cand) return;
    const sig = `${cand.normalizedId}::${cand.keyName}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      results.push(cand);
    }
  };

  const walk = (node: unknown, keyPath: string, depth: number) => {
    if (depth > maxDepth || results.length >= 100) return;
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
        push(cand);
      } else if (node.length >= 32 && !URL_REFERRER_KEYS.has(effectiveKey.toLowerCase())) {
        // Handle tilde-delimited / embedded hashes inside JSON string values
        for (const emb of extractEmbeddedHexHashes(node, effectiveKey, source, targetDomain, config)) {
          push(emb);
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 50); i++) {
        walk(node[i], keyPath, depth + 1);
      }
      return;
    }
    if (node && typeof node === 'object') {
      const entries = Object.entries(node as Record<string, unknown>);
      for (let i = 0; i < Math.min(entries.length, 150); i++) {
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
    for (const cand of extractStructuredValue(key, value, 'network_query', targetDomain, config)) {
      pushUnique(cand);
    }
  }

  // Also check standalone hash segments in URL paths (e.g. /hem/<sha256> or tracker /match/<md5>)
  const segments = parsed.pathname.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!STANDARD_HASH_HEX_REGEX.test(seg) || shannonEntropy(seg) < 2.8) continue;
    const prev = i > 0 ? segments[i - 1].toLowerCase() : '';
    const isHintedPath = PATH_HASH_HINT_SEGMENTS.has(prev);
    const domainTracker = matchTracker('', targetDomain, seg, config);
    if (isHintedPath || domainTracker) {
      const keyHint = isHintedPath ? prev : 'path_hash';
      pushUnique(buildCandidate(keyHint, seg, 'network_query', targetDomain, config));
    }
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
      results.push(...extractFromJsonLike(decoded, key, source, targetDomain, 7, config));
    } else {
      const b64Json = tryDecodeBase64Json(decoded);
      if (b64Json) {
        results.push(...extractFromJsonLike(b64Json, key, source, targetDomain, 7, config));
      } else {
        const cand = buildCandidate(key, decoded, source, targetDomain, config);
        if (cand) {
          results.push(cand);
        } else {
          results.push(...extractEmbeddedHexHashes(decoded, key, source, targetDomain, config));
        }
      }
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
    return extractFromJsonLike(decoded, name, 'browser_cookie', targetDomain, 7, config);
  }
  const b64Json = tryDecodeBase64Json(decoded);
  if (b64Json) {
    return extractFromJsonLike(b64Json, name, 'browser_cookie', targetDomain, 7, config);
  }
  const cand = buildCandidate(name, decoded, 'browser_cookie', targetDomain, config);
  if (cand) return [cand];
  return extractEmbeddedHexHashes(decoded, name, 'browser_cookie', targetDomain, config);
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
    return extractFromJsonLike(trimmed, key, source, siteHostname, 7, config);
  }
  const b64Json = tryDecodeBase64Json(trimmed);
  if (b64Json) {
    const nested = extractFromJsonLike(b64Json, key, source, siteHostname, 7, config);
    if (nested.length > 0) return nested;
  }
  const cand = buildCandidate(key, trimmed, source, siteHostname, config);
  if (cand) return [cand];
  return extractEmbeddedHexHashes(trimmed, key, source, siteHostname, config);
}

/** Extract from HTTP POST body (formData, multipart/form-data, JSON, NDJSON, or urlencoded bytes) */
export function extractFromRequestBody(
  requestBody: chrome.webRequest.WebRequestBody | null | undefined,
  targetDomain: string,
  config: DetectionConfig = DEFAULT_EXTRACT_CONFIG
): ExtractedCandidate[] {
  if (!requestBody) return [];
  const results: ExtractedCandidate[] = [];
  const seen = new Set<string>();
  const pushUnique = (c: ExtractedCandidate | null) => {
    if (!c) return;
    const sig = `${c.normalizedId}::${c.keyName}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      results.push(c);
    }
  };

  if (requestBody.formData) {
    for (const [key, values] of Object.entries(requestBody.formData)) {
      for (const value of values) {
        for (const cand of extractStructuredValue(key, value, 'network_body', targetDomain, config)) {
          pushUnique(cand);
        }
      }
    }
  }

  if (requestBody.raw && requestBody.raw.length > 0) {
    const decoder = new TextDecoder('utf-8', { fatal: false });
    let combined = '';
    for (const part of requestBody.raw) {
      if (part.bytes && part.bytes.byteLength <= 262_144) {
        combined += decoder.decode(part.bytes);
      }
    }
    const trimmed = combined.trim();
    if (!trimmed) return results;

    // 1. multipart/form-data (e.g. Meta Pixel / sendBeacon with FormData)
    if (trimmed.includes('Content-Disposition:') && trimmed.includes('form-data')) {
      const mpRegex =
        /Content-Disposition:\s*form-data;\s*name="([^"]+)"[^\r\n]*\r?\n(?:[^\r\n]*\r?\n)*?\r?\n([\s\S]*?)(?=\r?\n--|$)/gi;
      let match: RegExpExecArray | null;
      while ((match = mpRegex.exec(trimmed)) !== null) {
        const fieldName = match[1].trim();
        const fieldValue = match[2].trim();
        if (!fieldValue) continue;
        for (const cand of extractStructuredValue(
          fieldName,
          fieldValue,
          'network_body',
          targetDomain,
          config
        )) {
          pushUnique(cand);
        }
      }
    } else if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      // 2. JSON or NDJSON
      const jsonCands = extractFromJsonLike(trimmed, '', 'network_body', targetDomain, 7, config);
      if (jsonCands.length > 0) {
        for (const c of jsonCands) pushUnique(c);
      } else if (trimmed.includes('\n')) {
        for (const line of trimmed.split(/\r?\n/)) {
          const l = line.trim();
          if (l.startsWith('{') || l.startsWith('[')) {
            for (const c of extractFromJsonLike(l, '', 'network_body', targetDomain, 7, config)) {
              pushUnique(c);
            }
          }
        }
      }
    } else if (trimmed.includes('=') && trimmed.length <= 131_072) {
      // 3. Single-line or multi-line URL-encoded body (e.g. GA4 batch /g/collect, Rakuten RAT form)
      const lines = trimmed.split(/\r?\n/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('{') || line.startsWith('[')) {
          for (const c of extractFromJsonLike(line, '', 'network_body', targetDomain, 7, config)) {
            pushUnique(c);
          }
          continue;
        }
        if (!line.includes('=')) continue;
        const params = new URLSearchParams(line);
        for (const [key, val] of params.entries()) {
          if (!val) continue;
          for (const cand of extractStructuredValue(
            key,
            val,
            'network_body',
            targetDomain,
            config
          )) {
            pushUnique(cand);
          }
        }
      }
    } else {
      // 4. Fallback: Base64-JSON or raw embedded cryptographic hex hashes
      for (const cand of extractStructuredValue('', trimmed, 'network_body', targetDomain, config)) {
        pushUnique(cand);
      }
    }
  }

  return results;
}
