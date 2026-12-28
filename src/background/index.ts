import {
  compactStateForStorage,
  createDemoState,
  createEmptyState,
  DEFAULT_DETECTION_CONFIG,
  DEFAULT_OPEN_COOKIE_DB_META,
  ingestCandidate,
  recordSiteVisit,
} from '../shared/graphBuilder';
import {
  extractFromBrowserCookie,
  extractFromCookieString,
  extractFromRequestBody,
  extractFromSetCookieHeader,
  extractFromStorageItem,
  extractFromUrl,
  extractHostname,
  extractSiteDomain,
} from '../shared/idExtractor';
import {
  fetchLatestOpenCookieDb,
  OPEN_COOKIE_DB_STORAGE_KEY,
  setActiveOpenCookieDb,
  type CompiledOpenCookieDb,
} from '../shared/openCookieDb';
import type { ExtractedCandidate, RuntimeMessage, StoreState } from '../shared/types';

const STORAGE_KEY = 'shared_id_graph_state_v1';

interface TabContext {
  url: string;
  siteDomain: string;
  title: string;
  favIconUrl?: string;
}

interface PendingWebRequest {
  tabId: number;
  initiator?: string;
  requestUrl: string;
  candidates: ExtractedCandidate[];
  timestamp: number;
}

let state: StoreState = createEmptyState();
let stateInitialized = false;
const pendingWebRequests: PendingWebRequest[] = [];
const MAX_PENDING_WEB_REQUESTS = 200;
const tabMap = new Map<number, TabContext>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let downloadPromise: Promise<void> | null = null;

function isTrackableUrl(url?: string): url is string {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

async function initState(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get([STORAGE_KEY, OPEN_COOKIE_DB_STORAGE_KEY]);
    if (stored && stored[STORAGE_KEY]) {
      const saved = stored[STORAGE_KEY] as Partial<StoreState>;
      state = {
        ...createEmptyState(),
        ...saved,
        detectionConfig: saved.detectionConfig ?? { ...DEFAULT_DETECTION_CONFIG },
        openCookieDbMeta: saved.openCookieDbMeta ?? { ...DEFAULT_OPEN_COOKIE_DB_META },
      };
    }
    if (stored && stored[OPEN_COOKIE_DB_STORAGE_KEY]) {
      const cachedDb = stored[OPEN_COOKIE_DB_STORAGE_KEY] as CompiledOpenCookieDb;
      setActiveOpenCookieDb(cachedDb);
      state.openCookieDbMeta = cachedDb.meta;
    }
  } catch (err) {
    console.warn('[TrackingIDGraph] Failed to restore state:', err);
  }

  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id !== undefined && isTrackableUrl(tab.url)) {
        const siteDomain = extractSiteDomain(tab.url);
        if (siteDomain) {
          tabMap.set(tab.id, {
            url: tab.url,
            siteDomain,
            title: tab.title || siteDomain,
            favIconUrl: tab.favIconUrl,
          });
        }
      }
    }
  } catch (err) {
    console.warn('[TrackingIDGraph] Failed to query initial tabs:', err);
  }

  stateInitialized = true;

  if (pendingWebRequests.length > 0 && state.recording) {
    let replayed = false;
    for (const item of pendingWebRequests.splice(0)) {
      const siteCtx = resolveTabSite(item.tabId, item.initiator, item.requestUrl);
      if (!siteCtx) continue;
      for (const cand of item.candidates) {
        if (ingestCandidate(state, siteCtx.siteDomain, siteCtx.pageUrl, cand, item.timestamp)) {
          replayed = true;
        }
      }
    }
    if (replayed) {
      schedulePersist();
    }
  } else {
    pendingWebRequests.length = 0;
  }

  updateActionBadge();
}

const stateReady = initState();

function updateActionBadge(): void {
  const sharedCount = Object.values(state.trackingIds).filter(
    (rec) => Object.keys(rec.sites).length >= 2
  ).length;

  try {
    if (!state.recording) {
      chrome.action.setBadgeText({ text: 'OFF' });
      chrome.action.setBadgeBackgroundColor({ color: '#64748b' });
    } else if (sharedCount > 0) {
      chrome.action.setBadgeText({ text: sharedCount > 99 ? '99+' : String(sharedCount) });
      chrome.action.setBadgeBackgroundColor({ color: '#f43f5e' });
    } else {
      chrome.action.setBadgeText({ text: '' });
    }
  } catch {
    // Ignore when action API is unavailable
  }
}

async function persistStateSafe(): Promise<void> {
  if (!stateInitialized) {
    await stateReady;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: state });
      updateActionBadge();
      chrome.runtime
        .sendMessage({ type: 'STATE_UPDATED', updatedAt: state.updatedAt } satisfies RuntimeMessage)
        .catch(() => {});
      return;
    } catch (err) {
      const idCount = Object.keys(state.trackingIds).length;
      if (attempt < 2 && idCount > 400) {
        const target = Math.max(400, Math.floor(idCount * 0.7));
        const removed = compactStateForStorage(state, target);
        if (removed > 0) continue;
      }
      console.warn('[TrackingIDGraph] Failed to persist state:', err);
      return;
    }
  }
}

function schedulePersist(): void {
  if (!stateInitialized || persistTimer) return;
  persistTimer = setTimeout(async () => {
    persistTimer = null;
    await persistStateSafe();
  }, 500);
}

async function persistImmediately(): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await persistStateSafe();
}

async function downloadLatestOpenCookieDb(): Promise<void> {
  if (downloadPromise) return downloadPromise;

  downloadPromise = (async () => {
    state.openCookieDbMeta = {
      ...state.openCookieDbMeta,
      status: 'downloading',
      error: undefined,
    };
    state.updatedAt = Date.now();
    await persistImmediately();

    try {
      const compiled = await fetchLatestOpenCookieDb();
      setActiveOpenCookieDb(compiled);
      await chrome.storage.local.set({ [OPEN_COOKIE_DB_STORAGE_KEY]: compiled });
      state.openCookieDbMeta = compiled.meta;
      state.updatedAt = Date.now();
      await persistImmediately();
    } catch (err) {
      state.openCookieDbMeta = {
        ...state.openCookieDbMeta,
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      };
      state.updatedAt = Date.now();
      await persistImmediately();
    } finally {
      downloadPromise = null;
    }
  })();

  return downloadPromise;
}

function resolveTabSite(
  tabId: number,
  initiator?: string,
  requestUrl?: string
): { siteDomain: string; pageUrl: string } | null {
  if (tabId >= 0) {
    const ctx = tabMap.get(tabId);
    if (ctx && ctx.siteDomain) {
      return { siteDomain: ctx.siteDomain, pageUrl: ctx.url };
    }
  }
  if (isTrackableUrl(initiator)) {
    const siteDomain = extractSiteDomain(initiator);
    if (siteDomain) return { siteDomain, pageUrl: initiator };
  }
  if (isTrackableUrl(requestUrl)) {
    const siteDomain = extractSiteDomain(requestUrl);
    if (siteDomain) return { siteDomain, pageUrl: requestUrl };
  }
  return null;
}

function ingestAll(
  siteDomain: string,
  pageUrl: string,
  candidates: ExtractedCandidate[]
): void {
  if (!candidates.length || !state.recording) return;
  let changed = false;
  const now = Date.now();
  for (const cand of candidates) {
    if (ingestCandidate(state, siteDomain, pageUrl, cand, now)) {
      changed = true;
    }
  }
  if (changed) {
    schedulePersist();
  }
}

async function scanCookiesForUrl(url: string, siteDomain: string): Promise<void> {
  if (!state.recording || !isTrackableUrl(url)) return;
  try {
    const cookies = await chrome.cookies.getAll({ url });
    const candidates: ExtractedCandidate[] = [];
    for (const c of cookies) {
      candidates.push(
        ...extractFromBrowserCookie(c.name, c.value, c.domain, state.detectionConfig)
      );
    }
    ingestAll(siteDomain, url, candidates);
  } catch (err) {
    console.warn('[TrackingIDGraph] Cookie scan failed:', err);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await stateReady;
  const url = changeInfo.url ?? tab.url;
  if (!isTrackableUrl(url)) return;

  const siteDomain = extractSiteDomain(url);
  if (!siteDomain) return;

  const prev = tabMap.get(tabId);
  const title = tab.title || prev?.title || siteDomain;
  const favIconUrl = tab.favIconUrl || prev?.favIconUrl;
  tabMap.set(tabId, { url, siteDomain, title, favIconUrl });

  if (state.recording && (changeInfo.status === 'complete' || changeInfo.url)) {
    recordSiteVisit(state, siteDomain, url, title, favIconUrl);
    schedulePersist();
    if (changeInfo.status === 'complete') {
      await scanCookiesForUrl(url, siteDomain);
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabMap.delete(tabId);
});

function handleWebRequestCandidates(
  tabId: number,
  initiator: string | undefined,
  requestUrl: string,
  candidates: ExtractedCandidate[]
): void {
  if (!candidates.length) return;
  if (!stateInitialized) {
    if (pendingWebRequests.length < MAX_PENDING_WEB_REQUESTS) {
      pendingWebRequests.push({
        tabId,
        initiator,
        requestUrl,
        candidates,
        timestamp: Date.now(),
      });
    }
    return;
  }
  if (!state.recording) return;
  const siteCtx = resolveTabSite(tabId, initiator, requestUrl);
  if (!siteCtx) return;
  ingestAll(siteCtx.siteDomain, siteCtx.pageUrl, candidates);
}

chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (!isTrackableUrl(details.url)) return;
    if (details.tabId < 0 && !isTrackableUrl(details.initiator)) return;
    if (stateInitialized && !state.recording) return;

    const targetDomain = extractHostname(details.url);
    const cfg = state.detectionConfig;
    const candidates = [
      ...extractFromUrl(details.url, cfg),
      ...extractFromRequestBody(details.requestBody, targetDomain, cfg),
    ];
    handleWebRequestCandidates(details.tabId, details.initiator, details.url, candidates);
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['requestBody']
);

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (!isTrackableUrl(details.url) || !details.requestHeaders) return;
    if (details.tabId < 0 && !isTrackableUrl(details.initiator)) return;
    if (stateInitialized && !state.recording) return;

    const targetDomain = extractHostname(details.url);
    const candidates: ExtractedCandidate[] = [];
    for (const h of details.requestHeaders) {
      if (h.name.toLowerCase() === 'cookie' && h.value) {
        candidates.push(
          ...extractFromCookieString(h.value, 'network_cookie', targetDomain, state.detectionConfig)
        );
      }
    }
    handleWebRequestCandidates(details.tabId, details.initiator, details.url, candidates);
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['requestHeaders', 'extraHeaders']
);

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (!isTrackableUrl(details.url) || !details.responseHeaders) return;
    if (details.tabId < 0 && !isTrackableUrl(details.initiator)) return;
    if (stateInitialized && !state.recording) return;

    const targetDomain = extractHostname(details.url);
    const candidates: ExtractedCandidate[] = [];
    for (const h of details.responseHeaders) {
      if (h.name.toLowerCase() === 'set-cookie' && h.value) {
        candidates.push(
          ...extractFromSetCookieHeader(h.value, targetDomain, state.detectionConfig)
        );
      }
    }
    handleWebRequestCandidates(details.tabId, details.initiator, details.url, candidates);
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['responseHeaders', 'extraHeaders']
);

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  (async () => {
    await stateReady;

    switch (message.type) {
      case 'STORAGE_SCAN_RESULT': {
        if (!state.recording || !isTrackableUrl(message.pageUrl)) {
          sendResponse({ ok: true });
          return;
        }
        const siteDomain = extractSiteDomain(message.pageUrl);
        if (!siteDomain) {
          sendResponse({ ok: true });
          return;
        }
        const host = extractHostname(message.pageUrl);
        recordSiteVisit(
          state,
          siteDomain,
          message.pageUrl,
          message.pageTitle || siteDomain,
          sender.tab?.favIconUrl
        );

        const cfg = state.detectionConfig;
        const candidates: ExtractedCandidate[] = [];
        for (const item of message.items) {
          if (item.source === 'document_cookie') {
            candidates.push(...extractFromCookieString(item.value, 'document_cookie', host, cfg));
          } else {
            candidates.push(...extractFromStorageItem(item.key, item.value, item.source, host, cfg));
          }
        }
        ingestAll(siteDomain, message.pageUrl, candidates);
        sendResponse({ ok: true, found: candidates.length });
        return;
      }

      case 'GET_STATE': {
        sendResponse({ state });
        return;
      }

      case 'TOGGLE_RECORDING': {
        state.recording =
          typeof message.recording === 'boolean' ? message.recording : !state.recording;
        state.updatedAt = Date.now();
        await persistImmediately();
        sendResponse({ state });
        return;
      }

      case 'SET_DETECTION_CONFIG': {
        const wasUsingOcd = state.detectionConfig.useOpenCookieDb;
        const next = {
          useRuleBased: Boolean(message.config.useRuleBased),
          useOpenCookieDb: Boolean(message.config.useOpenCookieDb),
        };
        if (!next.useRuleBased && !next.useOpenCookieDb) {
          next.useRuleBased = true;
        }
        state.detectionConfig = next;
        state.updatedAt = Date.now();
        await persistImmediately();

        // Whenever Open Cookie Database is turned ON, download the latest version on demand
        if (next.useOpenCookieDb && !wasUsingOcd) {
          await downloadLatestOpenCookieDb();
        }
        sendResponse({ state });
        return;
      }

      case 'DOWNLOAD_OPEN_COOKIE_DB': {
        await downloadLatestOpenCookieDb();
        sendResponse({ state });
        return;
      }

      case 'CLEAR_DATA': {
        const prevRecording = state.recording;
        const prevConfig = state.detectionConfig;
        const prevDbMeta = state.openCookieDbMeta;
        state = createEmptyState();
        state.recording = prevRecording;
        state.detectionConfig = prevConfig;
        state.openCookieDbMeta = prevDbMeta;
        await persistImmediately();
        sendResponse({ state });
        return;
      }

      case 'LOAD_DEMO_DATA': {
        const prevRecording = state.recording;
        const prevConfig = state.detectionConfig;
        const prevDbMeta = state.openCookieDbMeta;
        state = createDemoState();
        state.recording = prevRecording;
        state.detectionConfig = prevConfig;
        state.openCookieDbMeta = prevDbMeta;
        await persistImmediately();
        sendResponse({ state });
        return;
      }

      default:
        sendResponse({ ok: false });
    }
  })();

  return true;
});
