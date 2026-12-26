import type { RuntimeMessage } from '../shared/types';

const MAX_ITEMS_PER_STORAGE = 120;
const MAX_VALUE_LENGTH = 32_768;

function collectStorageItems(): Array<{
  source: 'local_storage' | 'session_storage' | 'document_cookie';
  key: string;
  value: string;
}> {
  const items: Array<{
    source: 'local_storage' | 'session_storage' | 'document_cookie';
    key: string;
    value: string;
  }> = [];

  const readWebStorage = (
    storage: Storage | null,
    source: 'local_storage' | 'session_storage'
  ) => {
    if (!storage) return;
    try {
      const len = Math.min(storage.length, MAX_ITEMS_PER_STORAGE);
      for (let i = 0; i < len; i++) {
        const key = storage.key(i);
        if (!key) continue;
        const val = storage.getItem(key);
        if (!val || val.length < 8 || val.length > MAX_VALUE_LENGTH) continue;
        items.push({ source, key, value: val });
      }
    } catch {
      // Access denied in restricted frames
    }
  };

  readWebStorage(window.localStorage, 'local_storage');
  readWebStorage(window.sessionStorage, 'session_storage');

  try {
    if (document.cookie && document.cookie.length > 0) {
      items.push({
        source: 'document_cookie',
        key: '__document_cookie__',
        value: document.cookie.slice(0, MAX_VALUE_LENGTH),
      });
    }
  } catch {
    // Ignore restricted document.cookie access
  }

  return items;
}

function scanAndReport(): void {
  if (window.top !== window.self) {
    // Only scan top-level pages to avoid noisy duplicate iframe reports
    return;
  }
  if (!location.href.startsWith('http://') && !location.href.startsWith('https://')) {
    return;
  }

  const items = collectStorageItems();
  if (items.length === 0) return;

  const payload: RuntimeMessage = {
    type: 'STORAGE_SCAN_RESULT',
    pageUrl: location.href,
    pageTitle: document.title || location.hostname,
    items,
  };

  try {
    chrome.runtime.sendMessage(payload).catch(() => {
      // Service worker might be restarting
    });
  } catch {
    // Extension context invalidated on reload
  }
}

// Initial scan after document_idle, plus a delayed pass for async ad/Prebid scripts
setTimeout(scanAndReport, 800);
setTimeout(scanAndReport, 4000);
