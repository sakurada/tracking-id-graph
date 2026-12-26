import { t } from './i18n';
import type { OpenCookieDbMeta, TrackerCategory, TrackerInfo } from './types';

export const OPEN_COOKIE_DB_URL =
  'https://raw.githubusercontent.com/jkwakman/Open-Cookie-Database/master/open-cookie-database.json';

export const OPEN_COOKIE_DB_STORAGE_KEY = 'shared_id_open_cookie_db_v1';

export type OcdCategoryCode = 'a' | 'm' | 's';
export type OcdExactEntry = [string, string, OcdCategoryCode, string];
export type OcdPrefixEntry = [string, string, string, OcdCategoryCode, string];

export interface CompiledOpenCookieDb {
  meta: OpenCookieDbMeta;
  exact: Record<string, OcdExactEntry>;
  prefixes: OcdPrefixEntry[];
}

const CATEGORY_COLORS: Record<TrackerCategory, string> = {
  common_id: '#f43f5e',
  adtech: '#f59e0b',
  analytics: '#38bdf8',
  social: '#a855f7',
  auth_session: '#94a3b8',
  unknown_shared: '#10b981',
};

let activeDb: CompiledOpenCookieDb | null = null;

export function setActiveOpenCookieDb(db: CompiledOpenCookieDb | null): void {
  activeDb = db;
}

export function getActiveOpenCookieDb(): CompiledOpenCookieDb | null {
  return activeDb;
}

function mapCategory(rawCategory: unknown): OcdCategoryCode {
  const c = String(rawCategory || '').toLowerCase();
  if (c.includes('marketing') || c.includes('advert')) return 'm';
  if (c.includes('analytic') || c.includes('statist')) return 'a';
  return 's';
}

function ocdCodeToCategory(code: OcdCategoryCode): TrackerCategory {
  if (code === 'a') return 'analytics';
  if (code === 'm') return 'adtech';
  return 'auth_session';
}

function cleanDescription(text: unknown): string {
  const normalized = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length <= 160) return normalized;
  return normalized.slice(0, 157) + '...';
}

function slugifyPlatform(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'unknown'
  );
}

/**
 * Compiles raw JSON from jkwakman/Open-Cookie-Database into a compact lookup index.
 */
export function compileOpenCookieDb(
  raw: Record<string, unknown>,
  downloadedAt = Date.now()
): CompiledOpenCookieDb {
  const exact: Record<string, OcdExactEntry> = {};
  const prefixMap = new Map<string, OcdPrefixEntry>();
  const priority: Record<OcdCategoryCode, number> = { m: 3, a: 2, s: 1 };

  let rawEntries = 0;

  for (const [platform, entries] of Object.entries(raw)) {
    if (!Array.isArray(entries)) continue;
    for (const item of entries) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      rawEntries += 1;

      const cookieRaw = String(entry.cookie || '').trim();
      if (!cookieRaw) continue;

      const cat = mapCategory(entry.category);
      const vendor = String(entry.dataController || platform || '').trim() || platform;
      const desc = cleanDescription(entry.description);
      const isWildcard = String(entry.wildcardMatch) === '1' || cookieRaw.includes('*');

      if (isWildcard) {
        const prefix = cookieRaw.replace(/\*.*$/, '').trim().toLowerCase();
        if (prefix.length < 4) continue;
        const prev = prefixMap.get(prefix);
        if (!prev || priority[cat] > priority[prev[3]]) {
          prefixMap.set(prefix, [prefix, platform, vendor, cat, desc]);
        }
      } else {
        const key = cookieRaw.toLowerCase();
        if (key.length < 3) continue;
        const prev = exact[key];
        if (!prev || priority[cat] > priority[prev[2]]) {
          exact[key] = [platform, vendor, cat, desc];
        }
      }
    }
  }

  const prefixes = Array.from(prefixMap.values()).sort((a, b) => b[0].length - a[0].length);

  return {
    meta: {
      status: 'ready',
      source: 'jkwakman/Open-Cookie-Database',
      downloadedAt,
      rawEntries,
      exactCount: Object.keys(exact).length,
      prefixCount: prefixes.length,
    },
    exact,
    prefixes,
  };
}

/**
 * Fetches the latest Open Cookie Database directly from GitHub and compiles it.
 */
export async function fetchLatestOpenCookieDb(): Promise<CompiledOpenCookieDb> {
  const res = await fetch(OPEN_COOKIE_DB_URL, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(t('ocdFetchFailed', { status: res.status }));
  }
  const raw = (await res.json()) as Record<string, unknown>;
  return compileOpenCookieDb(raw, Date.now());
}

/**
 * Looks up a cookie/storage key in the currently loaded Open Cookie Database.
 */
export function lookupOpenCookieDb(
  keyName: string,
  db: CompiledOpenCookieDb | null = activeDb
): TrackerInfo | null {
  if (!db) return null;
  const lower = keyName.toLowerCase().trim();
  if (lower.length < 3) return null;

  const exactHit = db.exact[lower];
  if (exactHit) {
    const [platform, vendor, code, desc] = exactHit;
    const category = ocdCodeToCategory(code);
    return {
      id: `ocd_${slugifyPlatform(platform)}`,
      name: platform,
      vendor,
      category,
      description: desc
        ? `${desc} (Open Cookie Database)`
        : t('ocdDefaultDesc', { platform }),
      color: CATEGORY_COLORS[category],
    };
  }

  for (const entry of db.prefixes) {
    if (lower.startsWith(entry[0])) {
      const [, platform, vendor, code, desc] = entry;
      const category = ocdCodeToCategory(code);
      return {
        id: `ocd_${slugifyPlatform(platform)}`,
        name: platform,
        vendor,
        category,
        description: desc
          ? `${desc} (Open Cookie Database)`
          : t('ocdDefaultDesc', { platform }),
        color: CATEGORY_COLORS[category],
      };
    }
  }

  return null;
}
