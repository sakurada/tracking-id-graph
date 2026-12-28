import { isJapanese, t, type Locale } from './i18n';
import { lookupOpenCookieDb } from './openCookieDb';
import type { DetectionConfig, TrackerCategory, TrackerInfo } from './types';

export { lookupOpenCookieDb } from './openCookieDb';

export interface TrackerRule extends TrackerInfo {
  nameEn?: string;
  descriptionEn: string;
  domains: string[];
  keys: string[];
  /** Keys that are too generic to match without a matching domain (e.g. `sid`, `cid`, `mid`, `sess`) */
  domainOnlyKeys?: string[];
  keyPrefixes?: string[];
  valuePattern?: RegExp;
  /** When true, never match solely by domain fallback (step 5). */
  requireKeyMatch?: boolean;
}

export const CATEGORY_META: Record<
  TrackerCategory,
  { label: string; shortLabel: string; color: string; bg: string }
> = {
  common_id: {
    label: '共通ID基盤 (Common ID)',
    shortLabel: '共通ID基盤',
    color: '#f43f5e',
    bg: 'rgba(244, 63, 94, 0.16)',
  },
  adtech: {
    label: '広告・ID Sync (AdTech)',
    shortLabel: 'AdTech',
    color: '#f59e0b',
    bg: 'rgba(245, 158, 11, 0.16)',
  },
  analytics: {
    label: 'アクセス解析 (Analytics)',
    shortLabel: 'Analytics',
    color: '#38bdf8',
    bg: 'rgba(56, 189, 248, 0.16)',
  },
  social: {
    label: 'SNSトラッカー (Social)',
    shortLabel: 'Social',
    color: '#a855f7',
    bg: 'rgba(168, 85, 247, 0.16)',
  },
  auth_session: {
    label: '認証・セッション (Auth / Session)',
    shortLabel: 'セッション系',
    color: '#94a3b8',
    bg: 'rgba(148, 163, 184, 0.16)',
  },
  unknown_shared: {
    label: '自動検出された共通ID',
    shortLabel: '自動検出ID',
    color: '#10b981',
    bg: 'rgba(16, 185, 129, 0.16)',
  },
};

export function getCategoryMeta(
  category: TrackerCategory,
  locale?: Locale
): { label: string; shortLabel: string; color: string; bg: string } {
  const base = CATEGORY_META[category];
  switch (category) {
    case 'common_id':
      return { ...base, label: t('catCommonId', undefined, locale), shortLabel: t('catCommonIdShort', undefined, locale) };
    case 'adtech':
      return { ...base, label: t('catAdtech', undefined, locale), shortLabel: t('catAdtechShort', undefined, locale) };
    case 'analytics':
      return { ...base, label: t('catAnalytics', undefined, locale), shortLabel: t('catAnalyticsShort', undefined, locale) };
    case 'social':
      return { ...base, label: t('catSocial', undefined, locale), shortLabel: t('catSocialShort', undefined, locale) };
    case 'auth_session':
      return { ...base, label: t('catAuthSession', undefined, locale), shortLabel: t('catAuthSessionShort', undefined, locale) };
    case 'unknown_shared':
      return { ...base, label: t('catUnknownShared', undefined, locale), shortLabel: t('catUnknownSharedShort', undefined, locale) };
  }
}

export const TRACKER_RULES: TrackerRule[] = [
  {
    id: 'google_session',
    name: 'Google Account / Session Cookie',
    vendor: 'Google',
    category: 'auth_session',
    requireKeyMatch: true,
    description:
      'Googleアカウントの認証・セッション維持用Cookie（__Secure-3PSID / SID / ENID等）。analytics.google.com等のサブドメイン通信にもブラウザから自動送信されます。',
    descriptionEn:
      'Google account authentication and session cookies (__Secure-3PSID / SID / ENID, etc.). Automatically sent by the browser to .google.com subdomains such as analytics.google.com.',
    color: '#94a3b8',
    domains: [
      'google.com',
      'google.co.jp',
      'analytics.google.com',
      'google-analytics.com',
      'youtube.com',
      'gstatic.com',
      'googleusercontent.com',
    ],
    keys: [
      'hsid',
      'ssid',
      'apisid',
      'sapisid',
      'sidcc',
      '__secure-enid',
      '__secure-bucket',
      '__secure-rollout_token',
      '__secure-1psid',
      '__secure-3psid',
      '__secure-1papisid',
      '__secure-3papisid',
      '__secure-1psidcc',
      '__secure-3psidcc',
      '__secure-1psidts',
      '__secure-3psidts',
    ],
    domainOnlyKeys: ['sid', 'nid', 'aec', 'socs', 'otz', 'lsid', 'osid'],
    keyPrefixes: ['__secure-1p', '__secure-3p', '__host-1p', '__host-3p', '__secure-enid', '__secure-rollout'],
  },
  {
    id: 'auth_session_generic',
    name: '認証・セキュリティ Cookie',
    nameEn: 'Auth / Security Cookie',
    vendor: 'Auth / CDN',
    category: 'auth_session',
    requireKeyMatch: true,
    description:
      'ログインセッションやボット対策・CDN（Cloudflare等）で使われる認証・セキュリティ系Cookie。',
    descriptionEn:
      'Authentication, session, or bot-protection cookies used by login systems and CDNs (such as Cloudflare).',
    color: '#64748b',
    domains: [],
    keys: [
      '__cf_bm',
      'cf_clearance',
      'awsalb',
      'awsalbcors',
      'datr',
      'sb',
      'xs',
      'wd',
      'auth_token',
      'ct0',
      'kdt',
      'jsessionid',
      'phpsessid',
      'connect.sid',
      'session_id',
      'sessionid',
    ],
    keyPrefixes: ['__host-next-auth', '__secure-next-auth'],
  },
  {
    id: 'prebid_sharedid',
    name: 'Prebid SharedID / PubCommon',
    vendor: 'Prebid.org',
    category: 'common_id',
    description: 'Prebid.js のファーストパーティ共通ID。サイト横断の入札・ユーザー識別に利用されます。',
    descriptionEn: 'First-party common identifier from Prebid.js used for cross-site bidding and user recognition.',
    color: '#f43f5e',
    domains: ['sharedid.org', 'prebid.org'],
    keys: ['_sharedid', 'sharedid', '_pubcid', 'pubcid', 'sharedid_cst', '_sharedid_last'],
    keyPrefixes: ['_sharedid', '_pubcid', 'pbjs_sharedid'],
  },
  {
    id: 'id5',
    name: 'ID5 Universal ID',
    vendor: 'ID5',
    category: 'common_id',
    description: '広告エコシステム向けのユニバーサル共通ID（ID5 ID）。暗号化・同期されて複数媒体で利用されます。',
    descriptionEn: 'Universal advertising identifier (ID5 ID) synchronized and shared across publisher domains.',
    color: '#fb7185',
    domains: ['id5-sync.com', 'id5.io'],
    keys: ['id5id', 'id5_id', 'pbjs-id5id', 'id5id_last', 'id5id_cst'],
    keyPrefixes: ['id5id', 'pbjs-id5id'],
  },
  {
    id: 'uid2',
    name: 'Unified ID 2.0 / Trade Desk',
    vendor: 'The Trade Desk',
    category: 'common_id',
    description: 'The Trade Desk主導の共通ID基盤（UID2 / TDID）。プログラマティック広告の横断識別に使われます。',
    descriptionEn: 'Cross-site advertising identity framework (UID2 / TDID) led by The Trade Desk.',
    color: '#e11d48',
    domains: ['adsrvr.org', 'uidapi.com', 'unifiedid.com'],
    keys: ['__uid2_advertising_token', 'uid2', 'uid2_token', 'tdid', 'ttd_id'],
    keyPrefixes: ['__uid2', 'uid2_'],
  },
  {
    id: 'liveramp',
    name: 'LiveRamp ATS / RampID',
    vendor: 'LiveRamp',
    category: 'common_id',
    description: 'LiveRampのAuthenticated Traffic Solution（ATS / RampID）による共通IDエンベロープ。',
    descriptionEn: 'LiveRamp Authenticated Traffic Solution (ATS / RampID) identity envelope.',
    color: '#ec4899',
    domains: ['rlcdn.com', 'pippio.com', 'liveramp.com', 'launchpad-wrapper.privacymanager.io'],
    keys: ['_lr_env', 'idl_env', '_lr_sampling_rate', 'ats_ri', '_lr_id_'],
    keyPrefixes: ['_lr_env', 'idl_env'],
  },
  {
    id: 'im_uid',
    name: 'IM-UID (Intimate Merger)',
    vendor: 'Intimate Merger',
    category: 'common_id',
    description: '国内大手DMP Intimate Mergerが提供するポストCookie共通ID基盤。',
    descriptionEn: 'Post-cookie common identifier provided by Intimate Merger DMP.',
    color: '#f43f5e',
    domains: ['intimatemerger.com', 'im-apps.net', 'im-uid.com'],
    keys: ['_im_uid', 'im_uid', 'imid', 'itm_uid', '_im_vid'],
    keyPrefixes: ['_im_uid', '_im_vid'],
  },
  {
    id: 'google_analytics',
    name: 'Google Analytics',
    vendor: 'Google',
    category: 'analytics',
    description: 'Google Analytics (GA4 / UA) のクライアントID（_ga / cid）。ページ閲覧・セッション計測に利用されます。',
    descriptionEn: 'Google Analytics (GA4 / UA) client identifier (_ga / cid) used to track visitors and sessions.',
    color: '#38bdf8',
    domains: ['google-analytics.com', 'analytics.google.com', 'googletagmanager.com'],
    keys: ['_ga', '_gid', '_gcl_au', 'gclid', 'ga_cid'],
    domainOnlyKeys: ['cid'],
    keyPrefixes: ['_ga_', '_gcl_'],
    valuePattern: /^GA\d\.\d\.\d+\.\d+$/,
  },
  {
    id: 'google_ads',
    name: 'Google Ads / DoubleClick',
    vendor: 'Google',
    category: 'adtech',
    description: 'DoubleClick / Google広告のクロスサイトCookie・ID（IDE, DSID等）によるターゲティング・計測。',
    descriptionEn: 'Google Ads / DoubleClick cross-site advertising cookies and IDs (IDE, DSID, etc.) for targeting and attribution.',
    color: '#f59e0b',
    domains: ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'google.com/pagead'],
    keys: ['dsid', 'anid', 'google_gid', 'google_cver', '__gads', '__gpi'],
    domainOnlyKeys: ['ide', 'em', 'ph'],
    keyPrefixes: ['__gads', '__gpi'],
  },
  {
    id: 'meta_pixel',
    name: 'Meta / Facebook Pixel',
    vendor: 'Meta',
    category: 'social',
    description: 'Meta Pixel (_fbp / _fbc / fr) によるサイト横断の広告効果測定およびリターゲティング識別子。',
    descriptionEn: 'Meta Pixel browser identifiers (_fbp / _fbc / fr) used for cross-site ad attribution and retargeting.',
    color: '#a855f7',
    domains: ['facebook.com', 'connect.facebook.net', 'fbcdn.net'],
    keys: [
      '_fbp',
      '_fbc',
      'fbp',
      'fbc',
      'fr',
      'c_user',
      'fbclid',
      'ud[em]',
      'udff[em]',
      'ud[ph]',
      'udff[ph]',
    ],
    valuePattern: /^fb\.\d+\.\d+\.\d+$/,
  },
  {
    id: 'criteo',
    name: 'Criteo ID',
    vendor: 'Criteo',
    category: 'adtech',
    description: 'Criteo のリターゲティング・共通IDバンドル（cto_bundle / gum.criteo.com）。',
    descriptionEn: 'Criteo retargeting and common ID bundle (cto_bundle / gum.criteo.com).',
    color: '#fb923c',
    domains: ['criteo.com', 'criteo.net', 'gum.criteo.com', 'sslwidget.criteo.com', 'dis.criteo.com'],
    keys: [
      'cto_bundle',
      'cto_bidid',
      'cto_idcpy',
      'cto_lwid',
      'criteo_id',
      'criteo_email',
      'm',
      'sm',
      'pm',
    ],
    keyPrefixes: ['cto_'],
  },
  {
    id: 'microsoft_ads',
    name: 'Microsoft Ads / Clarity',
    vendor: 'Microsoft',
    category: 'analytics',
    description: 'Microsoft Advertising (UET / MUID) および Clarity のユーザー識別子。',
    descriptionEn: 'Microsoft Advertising (UET / MUID) and Clarity visitor identifiers.',
    color: '#0ea5e9',
    domains: ['bat.bing.com', 'bing.com', 'clarity.ms', 'msn.com'],
    keys: ['muid', '_uetsid', '_uetvid', '_clck', '_clsk', 'msclkid'],
  },
  {
    id: 'x_twitter',
    name: 'X (Twitter) Ads',
    vendor: 'X Corp.',
    category: 'social',
    description: 'X (旧Twitter) 広告ピクセルのユーザー識別子（personalization_id / muc_ads）。',
    descriptionEn: 'X (formerly Twitter) advertising pixel user identifiers (personalization_id / muc_ads).',
    color: '#8b5cf6',
    domains: ['ads-twitter.com', 't.co', 'twitter.com', 'x.com'],
    keys: ['personalization_id', 'muc_ads', 'twclid', 'guest_id'],
  },
  {
    id: 'tiktok',
    name: 'TikTok Pixel',
    vendor: 'ByteDance / TikTok',
    category: 'social',
    description: 'TikTok広告ピクセルのブラウザ識別子（_ttp / ttclid）。',
    descriptionEn: 'TikTok advertising pixel browser identifier (_ttp / ttclid).',
    color: '#c084fc',
    domains: ['analytics.tiktok.com', 'tiktok.com', 'byteoversea.com'],
    keys: ['_ttp', 'ttclid', 'ttp'],
  },
  {
    id: 'yahoo_ly',
    name: 'Yahoo / LY Corp Ads',
    vendor: 'LY Corporation / Yahoo',
    category: 'adtech',
    description: 'Yahoo!広告・YDN/YDAのCookieおよび識別子。',
    descriptionEn: 'Yahoo! / LY Corp advertising cookies and user identifiers.',
    color: '#f97316',
    domains: [
      'yahoo.co.jp',
      'yimg.jp',
      'yahoo.com',
      'b92.yahoo.co.jp',
      'b97.yahoo.co.jp',
      'yads.c.yimg.jp',
      's.yimg.jp',
      'tr.line.me',
      'landpress.line.me',
    ],
    keys: ['_yjsu_yjad', 'yuid', 'yclid', '_yj_uid', 'b', 'yahoo_email', 'em'],
    keyPrefixes: ['_yjsu_'],
  },
  {
    id: 'adobe_ec',
    name: 'Adobe Experience Cloud',
    vendor: 'Adobe',
    category: 'analytics',
    description: 'Adobe Experience Cloud ID (ECID / AMCV / Demdex) によるクロスドメイン識別。',
    descriptionEn: 'Adobe Experience Cloud ID (ECID / AMCV / Demdex) for cross-domain visitor tracking.',
    color: '#06b6d4',
    domains: ['demdex.net', 'omtrdc.net', 'everesttech.net', 'adobedtm.com'],
    keys: ['demdex', 's_vi', 'mcid', 'd_mid'],
    domainOnlyKeys: ['mid'],
    keyPrefixes: ['amcv_', 'amcvs_'],
  },
  {
    id: 'xandr_appnexus',
    name: 'Xandr / AppNexus',
    vendor: 'Microsoft Xandr',
    category: 'adtech',
    description: 'Xandr (旧AppNexus) の広告交換・ID Sync識別子（uuid2）。',
    descriptionEn: 'Xandr (formerly AppNexus) ad exchange and cookie-sync identifier (uuid2).',
    color: '#eab308',
    domains: ['adnxs.com', 'ib.adnxs.com'],
    keys: ['uuid2'],
    domainOnlyKeys: ['anj', 'sess'],
  },
  {
    id: 'pubmatic',
    name: 'PubMatic ID Sync',
    vendor: 'PubMatic',
    category: 'adtech',
    description: 'PubMatic SSPのユーザー同期Cookie（KADUSERCOOKIE / KRTBCOOKIE）。',
    descriptionEn: 'PubMatic SSP user synchronization cookies (KADUSERCOOKIE / KRTBCOOKIE).',
    color: '#d97706',
    domains: ['pubmatic.com', 'ads.pubmatic.com'],
    keys: ['kadusercookie', 'pubcid', 'pm_uid'],
    keyPrefixes: ['krtbcookie'],
  },
  {
    id: 'magnite_rubicon',
    name: 'Magnite / Rubicon',
    vendor: 'Magnite',
    category: 'adtech',
    description: 'Magnite (旧Rubicon Project) のSSP Cookie同期（khaos / audit）。',
    descriptionEn: 'Magnite (formerly Rubicon Project) SSP cookie synchronization (khaos / audit).',
    color: '#f59e0b',
    domains: ['rubiconproject.com', 'pixel.rubiconproject.com'],
    keys: ['khaos', 'rubicon_uid'],
    domainOnlyKeys: ['rpb'],
  },
  {
    id: 'openx',
    name: 'OpenX',
    vendor: 'OpenX',
    category: 'adtech',
    description: 'OpenX SSP のユーザー同期ID。',
    descriptionEn: 'OpenX SSP user synchronization identifier.',
    color: '#ca8a04',
    domains: ['openx.net', 'us-u.openx.net'],
    keys: ['ox_uid', 'openx_uid'],
  },
  {
    id: 'amazon_ads',
    name: 'Amazon Ad System',
    vendor: 'Amazon',
    category: 'adtech',
    description: 'Amazon広告・APS（ad-id / ad-privacy）によるクロスサイト計測・入札識別子。',
    descriptionEn: 'Amazon Advertising / APS cross-site measurement and bidding identifiers (ad-id / ad-privacy).',
    color: '#f59e0b',
    domains: ['amazon-adsystem.com', 'aax.amazon-adsystem.com'],
    keys: ['ad-id', 'ad-privacy', 'amz_uid'],
  },
  {
    id: 'taboola_outbrain',
    name: 'Taboola / Outbrain',
    vendor: 'Taboola / Outbrain',
    category: 'adtech',
    description: 'レコメンドウィジェット系広告ネットワークのユーザー識別子。',
    descriptionEn: 'Content recommendation ad network user identifiers.',
    color: '#fb923c',
    domains: ['taboola.com', 'trc.taboola.com', 'outbrain.com', 'widgets.outbrain.com'],
    keys: ['t_gid', 'taboola_select', 'obuid', 'tblci'],
  },
  {
    id: 'rtbhouse',
    name: 'RTB House',
    vendor: 'RTB House',
    category: 'adtech',
    description: 'RTB House のリターゲティング・クロスサイト識別ピクセル（creativecdn.com）。',
    descriptionEn: 'RTB House retargeting and cross-site tracking pixel (creativecdn.com).',
    color: '#f59e0b',
    domains: ['creativecdn.com', 'rtbhouse.com'],
    keys: ['rtbh_id', 'rtbhouse_uid'],
  },
  {
    id: 'rakuten_ads',
    name: 'Rakuten Analytics / Ads (RAT)',
    vendor: 'Rakuten',
    category: 'analytics',
    description: '楽天グループ（RAT / R-Ad / LinkShare）の計測・広告識別タグ。',
    descriptionEn: 'Rakuten Group analytics and advertising tracking tags (RAT / R-Ad / LinkShare).',
    color: '#ef4444',
    domains: [
      'rat.rakuten.co.jp',
      'rmp.rakuten.co.jp',
      'rd.rakuten.co.jp',
      'rakutenmarketing.com',
      'linksynergy.com',
    ],
    keys: ['easy_id', 'rat_uid'],
    domainOnlyKeys: ['rp', 'ckp'],
  },
  {
    id: 'domestic_adtech',
    name: 'Domestic SSP / DMP (MicroAd / Fluct / Geniee)',
    vendor: 'AdTech Network',
    category: 'adtech',
    description: '国内SSP・DSPネットワークによるユーザーID同期。',
    descriptionEn: 'SSP / DSP ad network user ID synchronization (MicroAd / Fluct / Geniee).',
    color: '#f97316',
    domains: ['microad.jp', 'send.microad.jp', 'fluct.jp', 'geniee.jp', 'gsspcln.jp', 'adingo.jp'],
    keys: ['_ma_uid', 'microad_uid', 'fluct_uid', 'geniee_uid'],
  },
  {
    id: 'hashed_email',
    name: 'Hashed Email (HEM)',
    nameEn: 'Hashed Email (HEM)',
    vendor: 'Hashed Email ID',
    category: 'common_id',
    requireKeyMatch: true,
    description:
      'メールアドレスを SHA-256 / SHA-1 / MD5 / SHA-512 / SHA3-256 / 2重ハッシュ等でハッシュ化した共通識別子（HEM）。拡張コンバージョン・詳細マッチング・各種名寄せ基盤で横断識別に利用されます。',
    descriptionEn:
      'Hashed Email (HEM) identifier derived from SHA-256 / SHA-1 / MD5 / SHA-512 / SHA3-256 / double-hash email digests, used for Enhanced Conversions, Advanced Matching, and cross-site identity resolution.',
    color: '#ec4899',
    domains: [],
    keys: [
      'hem',
      'hashed_email',
      'hashedemail',
      'email_hash',
      'emailhash',
      'em_hash',
      'user_email_hash',
      'sha256_email',
      'sha256_email_address',
      'email_sha256',
      'hashed_email_sha256',
      'sha512_email',
      'email_sha512',
      'sha384_email',
      'email_sha384',
      'sha3_email',
      'email_sha3',
      'md5_email',
      'email_md5',
      'hashed_email_md5',
      'sha1_email',
      'email_sha1',
      'hashed_email_sha1',
      'criteo_email',
      'e_sha256',
      'e_md5',
      'e_sha1',
      'hashed_mail',
      'mail_hash',
      'mail_sha256',
      'mail_md5',
    ],
    keyPrefixes: [
      'hashed_email',
      'email_hash',
      'sha256_email',
      'sha512_email',
      'md5_email',
      'sha1_email',
    ],
  },
  {
    id: 'hashed_phone',
    name: 'Hashed Phone (電話番号ハッシュ)',
    nameEn: 'Hashed Phone',
    vendor: 'Hashed Phone ID',
    category: 'common_id',
    requireKeyMatch: true,
    description:
      '電話番号（E.164形式 +81... / 81... / 国内番号等）を SHA-256 / SHA-1 / MD5 等でハッシュ化した共通識別子。拡張コンバージョン・詳細マッチング・各種名寄せ基盤で横断識別に利用されます。',
    descriptionEn:
      'Hashed Phone identifier derived from SHA-256 / SHA-1 / MD5 phone number hashes (E.164, digits-only, or domestic formats), used for Enhanced Conversions, Advanced Matching, and cross-site identity resolution.',
    color: '#14b8a6',
    domains: [],
    keys: [
      'hph',
      'hashed_phone',
      'hashedphone',
      'phone_hash',
      'phonehash',
      'ph_hash',
      'sha256_phone',
      'sha256_phone_number',
      'phone_sha256',
      'hashed_phone_sha256',
      'sha512_phone',
      'phone_sha512',
      'md5_phone',
      'phone_md5',
      'sha1_phone',
      'phone_sha1',
      'tel_hash',
      'hashed_tel',
      'user_phone_hash',
    ],
    keyPrefixes: [
      'hashed_phone',
      'phone_hash',
      'sha256_phone',
      'md5_phone',
      'sha1_phone',
      'hashed_tel',
    ],
  },
];

/** Key names strongly associated with user/device/sync IDs across arbitrary domains */
export const TRACKING_KEY_HINTS = new Set([
  'uid',
  'userid',
  'user_id',
  'uuid',
  'uuid2',
  'guid',
  'cid',
  'client_id',
  'clientid',
  'visitor_id',
  'visitorid',
  'vid',
  'did',
  'device_id',
  'deviceid',
  'buyeruid',
  'partner_uid',
  'sync_id',
  'syncid',
  'tdid',
  'id5id',
  'sharedid',
  '_sharedid',
  'pubcid',
  '_pubcid',
  'fp',
  'fingerprint',
  'anon_id',
  'anonymous_id',
  'distinct_id',
  'ajs_anonymous_id',
  'ajs_user_id',
  'mp_distinct_id',
  'amplitude_id',
  '_ga',
  '_gid',
  '_fbp',
  '_fbc',
  '_ttp',
  '_clck',
  '_uetsid',
  '_uetvid',
  'muid',
  'ide',
  'cto_bundle',
  '_im_uid',
  'idl_env',
  '_lr_env',
  'google_gid',
  'khaos',
  'kadusercookie',
  't_gid',
  'obuid',
  'ad-id',
  'demdex',
  'personalization_id',
  'muc_ads',
  'em',
  'hem',
  'e_m',
  'email_hash',
  'emailhash',
  'hashed_email',
  'hashedemail',
  'sha256_email',
  'sha256_email_address',
  'email_sha256',
  'md5_email',
  'email_md5',
  'sha1_email',
  'email_sha1',
  'hashed_mail',
  'mail_hash',
  'em_hash',
  'user_email_hash',
  'sha512_email',
  'email_sha512',
  'sha384_email',
  'email_sha384',
  'sha3_email',
  'email_sha3',
  'criteo_email',
  'e_sha256',
  'e_md5',
  'e_sha1',
  'mail_sha256',
  'mail_md5',
  'hashed_email_sha256',
  'hashed_email_md5',
  'hashed_email_sha1',
  'ud[em]',
  'udff[em]',
  'ph',
  'hph',
  'ud[ph]',
  'udff[ph]',
  'hashed_phone',
  'hashedphone',
  'phone_hash',
  'phonehash',
  'ph_hash',
  'sha256_phone',
  'sha256_phone_number',
  'phone_sha256',
  'md5_phone',
  'phone_md5',
  'sha1_phone',
  'phone_sha1',
  'tel_hash',
  'hashed_tel',
  'user_phone_hash',
]);

function domainMatches(domain: string, ruleDomain: string): boolean {
  const d = domain.toLowerCase();
  const r = ruleDomain.toLowerCase();
  return d === r || d.endsWith('.' + r);
}

const DEFAULT_MATCH_CONFIG: DetectionConfig = {
  useRuleBased: true,
  useOpenCookieDb: false,
};

/**
 * Identify a known tracker/common ID system from key name, target domain, and/or value pattern
 * respecting the user's DetectionConfig (rule-based, Open Cookie Database, or both).
 */
export function matchTracker(
  keyName: string,
  targetDomain: string,
  rawValue: string,
  config: DetectionConfig = DEFAULT_MATCH_CONFIG
): TrackerInfo | null {
  const lowerKey = keyName.toLowerCase().trim();
  const lowerDomain = targetDomain.toLowerCase().trim();

  if (config.useRuleBased) {
    // 1. Exact key + domain match (highest precision; includes domainOnlyKeys)
    for (const rule of TRACKER_RULES) {
      const keyHit =
        rule.keys.includes(lowerKey) ||
        (rule.domainOnlyKeys?.includes(lowerKey) ?? false) ||
        (rule.keyPrefixes?.some((prefix) => lowerKey.startsWith(prefix)) ?? false);
      const domainHit = rule.domains.some((d) => domainMatches(lowerDomain, d));
      if (keyHit && domainHit) {
        return toTrackerInfo(rule);
      }
    }

    // 2. Strong value pattern match (e.g., GA1.2.xxx.yyy, fb.1.xxx.yyy)
    for (const rule of TRACKER_RULES) {
      if (rule.valuePattern && rule.valuePattern.test(rawValue)) {
        return toTrackerInfo(rule);
      }
    }

    // 3. Specific key match from curated rules (skip overly short ambiguous keys without domain match)
    for (const rule of TRACKER_RULES) {
      const keyHit =
        (lowerKey.length >= 3 && rule.keys.includes(lowerKey)) ||
        (rule.keyPrefixes?.some((prefix) => lowerKey.startsWith(prefix)) ?? false);
      if (keyHit) {
        return toTrackerInfo(rule);
      }
    }
  }

  // 4. Open Cookie Database lookup (when enabled and downloaded)
  if (config.useOpenCookieDb) {
    const ocdHit = lookupOpenCookieDb(lowerKey);
    if (ocdHit) {
      return ocdHit;
    }
  }

  // 5. Known tracker domain fallback match (rule-based only)
  if (config.useRuleBased) {
    for (const rule of TRACKER_RULES) {
      if (rule.requireKeyMatch) continue;
      if (rule.domains.some((d) => domainMatches(lowerDomain, d))) {
        return toTrackerInfo(rule);
      }
    }
  }

  return null;
}

export function getTrackerById(ruleId: string): TrackerInfo | null {
  const rule = TRACKER_RULES.find((r) => r.id === ruleId);
  return rule ? toTrackerInfo(rule) : null;
}

function toTrackerInfo(rule: TrackerRule): TrackerInfo {
  const ja = isJapanese();
  return {
    id: rule.id,
    name: ja ? rule.name : rule.nameEn ?? rule.name,
    vendor: rule.vendor,
    category: rule.category,
    description: ja ? rule.description : rule.descriptionEn,
    color: rule.color,
  };
}
