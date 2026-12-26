export type Locale = 'ja' | 'en';

let localeOverride: Locale | null = null;

export function setLocaleOverride(locale: Locale | null): void {
  localeOverride = locale;
}

/**
 * Returns 'ja' when the browser UI language is Japanese; 'en' for all other languages.
 */
export function detectLocale(): Locale {
  if (localeOverride) return localeOverride;
  const chromeLang =
    typeof chrome !== 'undefined' && typeof chrome.i18n?.getUILanguage === 'function'
      ? chrome.i18n.getUILanguage()
      : '';
  const navLang = typeof navigator !== 'undefined' ? navigator.language : '';
  const lang = (chromeLang || navLang || 'en').toLowerCase();
  return lang.startsWith('ja') ? 'ja' : 'en';
}

export function isJapanese(locale: Locale = detectLocale()): boolean {
  return locale === 'ja';
}

const MESSAGES = {
  ja: {
    appSubtitle: 'クロスサイト共通トラッキングID可視化',
    pageTitleSidePanel: 'Tracking ID Graph — サイドパネル',
    pageTitleDashboard: 'Tracking ID Graph — クロスサイト共通ID可視化',
    recording: '記録中',
    paused: '停止中',
    pauseRecordingTitle: '記録を一時停止',
    resumeRecordingTitle: '記録を再開',
    demo: 'デモ',
    demoTitle: 'デモデータを読み込む',
    exportJsonTitle: 'JSONエクスポート',
    clearDataTitle: '収集データをクリア',
    fullscreen: '全画面',
    fullscreenTitle: '専用タブで大きく開く',
    metricSites: '閲覧サイト',
    metricSharedIds: '共通ID (2サイト+)',
    metricTotalIds: '検出ID総数',
    metricSitePairs: '連結サイト組',
    searchPlaceholder: 'ドメイン・ID・トラッカー・キー名で検索...',
    onlyShared: '共通IDのみ ({count})',
    onlySharedTitle: '複数サイト間で共有されているIDのみ表示',
    groupedMode: 'トラッカー集約',
    ungroupedMode: '個別ID表示',
    groupToggleTitle: '同一トラッカーの複数IDを1ノードにまとめて見やすく表示',
    collapseExpanded: '展開を閉じる',
    collapseExpandedTitle: '展開中のトラッカーを折り畳む',
    hideAuthSession: 'セッション系を隠す',
    hideAuthSessionTitle: '__Secure-3PSID / SID などのログイン・セッション系Cookieを除外',
    viewModeLabel: '表示モード',
    viewBipartite: '二部グラフ',
    viewBipartiteTitle: 'サイト ↔ ID 二部グラフ',
    viewTable: '一覧',
    viewTableTitle: 'テーブル一覧',
    detectionEngine: '判定エンジン:',
    ruleBased: 'ルールベース',
    ruleBasedTitle: '内蔵の共通ID辞書＋ヒューリスティクスでユーザーIDを判定',
    openCookieDb: 'Open Cookie DB',
    openCookieDbTitle: '有効化時に Open Cookie Database の最新版をダウンロードして判定に利用',
    downloadingSuffix: ' (取得中...)',
    ruleCountSuffix: ' ({count}件)',
    refreshDb: '最新を取得',
    refreshDbTitle: 'GitHub から Open Cookie Database の最新版を再ダウンロード',
    dbFetchError: '取得失敗（再試行してください）',
    emptySharedTitle: '複数サイト共通のIDはまだ検出されていません',
    emptySharedBody:
      '現在 {sites} サイト・{ids} 件のIDを観測中です。別のWebサイトをいくつか閲覧すると、サイト間で共有されているIDが自動で結び付いて表示されます。',
    showSingleSiteIds: '単一サイトのIDもすべて表示',
    tryDemo: 'デモデータで試す',
    emptyInitialTitle: '複数のWebサイトを閲覧してみてください',
    emptyInitialBody:
      'ニュースサイト・ECサイト・ブログなどを複数開くと、ネットワーク通信・Cookie・localStorage から共通のトラッキングIDを自動抽出し、サイト同士の繋がりを二部グラフで図示します。',
    loadDemoButton: 'デモデータを読み込む',

    // Graph Canvas
    siteCardSub: '共通ID: {shared} / 計{total}',
    collapseBadge: '{count} 畳む',
    zoomIn: '拡大',
    zoomOut: '縮小',
    resetZoom: '全体を表示（自動フィット）',
    legendSite: '閲覧サイト',
    legendSharedId: '共通ID（円内=共有サイト数 / ▸IDsはクリックで展開）',
    legendNetworkShared: 'Network通信（共通ID）',
    legendNetworkSingle: 'Network通信（単一サイト）',
    legendCookie: 'Cookie',
    legendStorage: 'Storage',
    tooltipSiteMeta: '閲覧ページ数: {pages} ・ 共通ID: {shared}件 / 総ID: {total}件',
    tooltipIdSites: '{count} サイトで検出',
    tooltipClickCollapse: ' ・ クリックで折り畳み',
    tooltipClickExpand: ' ・ クリックで個別IDを展開',
    tooltipKeys: ' ・ キー: {keys}',
    tooltipLinkKey: 'キー:',
    tooltipLinkTarget: '送信先/ドメイン: {targets}',
    tooltipLinkCount: '観測回数: {count}回',

    // Table View
    colTrackerType: 'トラッカー / 種別',
    colTrackingIdValue: 'トラッキングID値',
    colSharedSites: '共有サイト',
    colKeySource: 'キー / 取得元',
    colTargetDomain: '送信先ドメイン',
    sitesBadge: '{count} サイト',

    // Inspector
    close: '閉じる',
    copy: 'コピー',
    copyValue: '値をコピー',
    sectionDescription: '解説',
    sectionSharedSites: '共通で観測されたサイト ({count})',
    sectionGroupIds: 'このグループに含まれるID ({count})',
    sectionIdValue: 'ID値（正規化キー）',
    sectionObservedSites: 'このIDが観測されたサイト ({count})',
    sectionConnectedPeers: '共通IDで繋がっている他サイト ({count})',
    sectionSiteIds: 'このサイトで検出されたID ({count})',
    sectionVisitedPages: '閲覧ページ ({count})',
    autoDetectedId: '自動検出トラッキングID',
    sharedAcrossSites: '{count} サイトで共有',
    groupBadge: '{sites} サイト ・ {ids} IDs',
    firstLastSeen: '初回検出: {first} / 最終: {last}',
    obsCount: '{count}回',
    targetDomainLine: '送信先/対象: {targets}',
    noPeerSites: '他の閲覧サイトと共通のIDはまだありません。',
    sharedPeerCount: '共通ID {count}件',
    sitesShort: '{count}サイト',
    expandedShortValue: '{count} IDs 展開中 ({keys})',

    // Categories
    catCommonId: '共通ID基盤 (Common ID)',
    catCommonIdShort: '共通ID基盤',
    catAdtech: '広告・ID Sync (AdTech)',
    catAdtechShort: 'AdTech',
    catAnalytics: 'アクセス解析 (Analytics)',
    catAnalyticsShort: 'Analytics',
    catSocial: 'SNSトラッカー (Social)',
    catSocialShort: 'Social',
    catAuthSession: '認証・セッション (Auth / Session)',
    catAuthSessionShort: 'セッション系',
    catUnknownShared: '自動検出された共通ID',
    catUnknownSharedShort: '自動検出ID',

    // Sources
    srcNetworkQuery: 'URLクエリ',
    srcNetworkCookie: '通信Cookie',
    srcNetworkBody: 'POSTボディ',
    srcNetworkHeader: 'HTTPヘッダ',
    srcBrowserCookie: 'ブラウザCookie',
    srcLocalStorage: 'localStorage',
    srcSessionStorage: 'sessionStorage',
    srcDocumentCookie: 'document.cookie',

    srcShortNetworkQuery: 'Query',
    srcShortNetworkCookie: 'Req Cookie',
    srcShortNetworkBody: 'POST Body',
    srcShortNetworkHeader: 'Header',
    srcShortBrowserCookie: 'Cookie',
    srcShortLocalStorage: 'localStorage',
    srcShortSessionStorage: 'sessionStorage',
    srcShortDocumentCookie: 'doc.cookie',

    // Open Cookie DB errors/fallbacks
    ocdFetchFailed: 'Open Cookie Database の取得に失敗しました (HTTP {status})',
    ocdDefaultDesc: 'Open Cookie Database 登録キー ({platform})',
  },
  en: {
    appSubtitle: 'Cross-Site Tracking ID Visualizer',
    pageTitleSidePanel: 'Tracking ID Graph — Side Panel',
    pageTitleDashboard: 'Tracking ID Graph — Cross-Site Tracking Visualizer',
    recording: 'Recording',
    paused: 'Paused',
    pauseRecordingTitle: 'Pause recording',
    resumeRecordingTitle: 'Resume recording',
    demo: 'Demo',
    demoTitle: 'Load sample demo data',
    exportJsonTitle: 'Export JSON',
    clearDataTitle: 'Clear collected data',
    fullscreen: 'Full Tab',
    fullscreenTitle: 'Open in a full browser tab',
    metricSites: 'Visited Sites',
    metricSharedIds: 'Shared IDs (2+)',
    metricTotalIds: 'Detected IDs',
    metricSitePairs: 'Linked Site Pairs',
    searchPlaceholder: 'Search domains, IDs, trackers, keys...',
    onlyShared: 'Shared only ({count})',
    onlySharedTitle: 'Show only IDs observed across 2 or more sites',
    groupedMode: 'Group by Tracker',
    ungroupedMode: 'Individual IDs',
    groupToggleTitle: 'Collapse multiple IDs from the same tracker into one node',
    collapseExpanded: 'Collapse',
    collapseExpandedTitle: 'Collapse expanded tracker group',
    hideAuthSession: 'Hide Auth/Session',
    hideAuthSessionTitle: 'Exclude login/session cookies such as __Secure-3PSID and SID',
    viewModeLabel: 'View mode',
    viewBipartite: 'Graph',
    viewBipartiteTitle: 'Site ↔ ID Bipartite Graph',
    viewTable: 'Table',
    viewTableTitle: 'Table View',
    detectionEngine: 'Detection:',
    ruleBased: 'Rule-Based',
    ruleBasedTitle: 'Detect user IDs via built-in common-ID catalog + heuristics',
    openCookieDb: 'Open Cookie DB',
    openCookieDbTitle: 'Download latest Open Cookie Database on enable to classify cookies',
    downloadingSuffix: ' (Downloading...)',
    ruleCountSuffix: ' ({count} rules)',
    refreshDb: 'Update DB',
    refreshDbTitle: 'Re-download latest Open Cookie Database from GitHub',
    dbFetchError: 'Download failed (click Update DB to retry)',
    emptySharedTitle: 'No cross-site shared IDs detected yet',
    emptySharedBody:
      'Currently tracking {sites} site(s) and {ids} ID(s). Browse a few more websites and any IDs shared across sites will automatically connect here.',
    showSingleSiteIds: 'Show single-site IDs too',
    tryDemo: 'Try with demo data',
    emptyInitialTitle: 'Browse multiple websites to start',
    emptyInitialBody:
      'Visit several news, shopping, or blog sites. Tracking ID Graph extracts tracking IDs from network traffic, cookies, and localStorage and maps cross-site connections.',
    loadDemoButton: 'Load Demo Data',

    // Graph Canvas
    siteCardSub: 'Shared: {shared} / Total {total}',
    collapseBadge: '{count} hide',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    resetZoom: 'Reset view (Auto-fit)',
    legendSite: 'Visited Site',
    legendSharedId: 'Shared ID (circle = site count / click ▸IDs to expand)',
    legendNetworkShared: 'Network (Shared ID)',
    legendNetworkSingle: 'Network (Single Site)',
    legendCookie: 'Cookie',
    legendStorage: 'Storage',
    tooltipSiteMeta: 'Pages: {pages} · Shared IDs: {shared} / Total: {total}',
    tooltipIdSites: 'Seen on {count} site(s)',
    tooltipClickCollapse: ' · Click to collapse',
    tooltipClickExpand: ' · Click to expand IDs',
    tooltipKeys: ' · Keys: {keys}',
    tooltipLinkKey: 'Keys:',
    tooltipLinkTarget: 'Target domain: {targets}',
    tooltipLinkCount: 'Observations: {count}',

    // Table View
    colTrackerType: 'Tracker / Category',
    colTrackingIdValue: 'Tracking ID Value',
    colSharedSites: 'Shared Sites',
    colKeySource: 'Keys / Sources',
    colTargetDomain: 'Target Domains',
    sitesBadge: '{count} sites',

    // Inspector
    close: 'Close',
    copy: 'Copy',
    copyValue: 'Copy value',
    sectionDescription: 'Description',
    sectionSharedSites: 'Observed Sites ({count})',
    sectionGroupIds: 'IDs in This Group ({count})',
    sectionIdValue: 'ID Value (Canonical)',
    sectionObservedSites: 'Sites Observing This ID ({count})',
    sectionConnectedPeers: 'Connected Peer Sites ({count})',
    sectionSiteIds: 'IDs Detected on This Site ({count})',
    sectionVisitedPages: 'Visited Pages ({count})',
    autoDetectedId: 'Auto-Detected Tracking ID',
    sharedAcrossSites: 'Shared on {count} site(s)',
    groupBadge: '{sites} sites · {ids} IDs',
    firstLastSeen: 'First seen: {first} / Last: {last}',
    obsCount: '{count}x',
    targetDomainLine: 'Target: {targets}',
    noPeerSites: 'No tracking IDs shared with other visited sites yet.',
    sharedPeerCount: '{count} shared ID(s)',
    sitesShort: '{count} sites',
    expandedShortValue: '{count} IDs expanded ({keys})',

    // Categories
    catCommonId: 'Common ID Frameworks',
    catCommonIdShort: 'Common ID',
    catAdtech: 'AdTech / ID Sync',
    catAdtechShort: 'AdTech',
    catAnalytics: 'Analytics',
    catAnalyticsShort: 'Analytics',
    catSocial: 'Social Trackers',
    catSocialShort: 'Social',
    catAuthSession: 'Auth / Session Cookies',
    catAuthSessionShort: 'Auth/Session',
    catUnknownShared: 'Auto-Detected Shared IDs',
    catUnknownSharedShort: 'Auto-Detected',

    // Sources
    srcNetworkQuery: 'URL Query',
    srcNetworkCookie: 'Request Cookie',
    srcNetworkBody: 'POST Body',
    srcNetworkHeader: 'HTTP Header',
    srcBrowserCookie: 'Browser Cookie',
    srcLocalStorage: 'localStorage',
    srcSessionStorage: 'sessionStorage',
    srcDocumentCookie: 'document.cookie',

    srcShortNetworkQuery: 'Query',
    srcShortNetworkCookie: 'Req Cookie',
    srcShortNetworkBody: 'POST Body',
    srcShortNetworkHeader: 'Header',
    srcShortBrowserCookie: 'Cookie',
    srcShortLocalStorage: 'localStorage',
    srcShortSessionStorage: 'sessionStorage',
    srcShortDocumentCookie: 'doc.cookie',

    // Open Cookie DB errors/fallbacks
    ocdFetchFailed: 'Failed to fetch Open Cookie Database (HTTP {status})',
    ocdDefaultDesc: 'Open Cookie Database entry ({platform})',
  },
} as const;

export type MessageKey = keyof typeof MESSAGES.ja;

export function t(
  key: MessageKey,
  params?: Record<string, string | number>,
  locale: Locale = detectLocale()
): string {
  let template: string = MESSAGES[locale][key];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}
