# Tracking ID Graph — Cross-Site Tracking ID Visualizer

**English** | [日本語](README.ja.md)

**Tracking ID Graph** is a Chrome Extension (Manifest V3) that detects tracking identifiers shared across multiple websites as you browse and visualizes cross-site connections in an interactive bipartite graph.

## Features

### 1. Multi-Channel Tracking ID Collection
- **Network Traffic (`webRequest`)**: Parses URL query parameters, outgoing `Cookie` headers, `Set-Cookie` response headers, and `POST` request bodies (Form / JSON).
- **Browser Storage (`cookies` API & Content Script)**: Scans browser cookies, `document.cookie`, `localStorage`, and `sessionStorage` (performed twice after page load at 0.8s and 4s to capture asynchronously initialized ad/Prebid scripts, including nested JSON and Base64-encoded JSON payloads such as SharedID and ID5).
- **Cross-Channel Normalization**: Normalizes wrapper formats (e.g., matching cookie `_ga=GA1.2.123456.789012` with network query `cid=123456.789012`) so the same user ID is connected across channels and sites.
- **Non-User ID Filtering**: Automatically excludes site/property/tag identifiers such as Google Analytics `tid` (`G-XXXXXXXXXX`, `UA-XXXXXX-X`), `GTM-XXXX`, `AW-XXXX`, `ca-pub-XXXX`, `site_id`, `pixel_id`, and `api_key`.

### 2. Switchable & Combinable Detection Engines
Switch or combine detection engines directly from the UI at any time (collected records are re-evaluated in real time):
- **Rule-Based (Default)**: Built-in catalog of common-ID frameworks and trackers (Prebid SharedID / PubCommon, ID5, UID2, LiveRamp ATS, IM-UID, Google Analytics, Google Ads / DoubleClick, Meta Pixel, Criteo, Microsoft Ads / Clarity, X, TikTok, Adobe ECID, SSP ID Sync) plus high-entropy ID heuristics.
- **Open Cookie Database (On-Demand Latest Download)**: When enabled, automatically downloads the latest [Open Cookie Database](https://github.com/jkwakman/Open-Cookie-Database) (~2,200 community-maintained cookie definitions) directly from GitHub and caches it in `chrome.storage.local`. You can also click **Update DB** anytime to re-download the latest rules.
- **Combined Mode (OR)**: Enables both Rule-Based detection and Open Cookie Database classification simultaneously—matching IDs found by either engine while enriching labels and `Auth/Session` filtering with Open Cookie Database metadata.

### 3. Interactive Visualization (Side Panel & Full-Tab Dashboard)
- **Site ↔ Tracking ID Bipartite Graph & Table View**: Displays visited sites on the left and tracking IDs/trackers on the right with zoom, pan, drag, auto-fit, and hover/click path highlighting.
- **Tracker Grouping & Exclusive Inline Expansion**: Collapses multiple IDs from the same tracker into one compact node (`▸ N IDs`). Clicking a tracker expands its individual IDs inline in the graph while automatically collapsing any previously expanded tracker.
- **Auth / Session Cookie Filtering**: Classifies login/session and CDN security cookies (e.g., `__Secure-3PSID`, `SID`, `__cf_bm`, and `Functional / Security` entries from Open Cookie Database) as `Auth/Session` and hides them by default.
- **Channel-Coded Edges**:
  - Solid pink: Network traffic (shared cross-site ID)
  - Solid blue: Network traffic (single-site ID)
  - Dashed orange: Cookie (`Cookie` / `Set-Cookie` / browser cookie / `document.cookie`)
  - Dotted green: Storage (`localStorage` / `sessionStorage`)
- **Inspector & Utilities**: Detailed site/group/ID inspector with one-click ID copy, observed URLs, target domains, toolbar badge showing the shared ID count, built-in **Demo** mode, and **JSON Export**.
- **Automatic Bilingual UI**: Automatically renders in Japanese when the browser UI language is Japanese, and in English for all other languages.

## Privacy & Permissions

- **Local-Only Storage**: All browsing records and extracted IDs are stored strictly in local `chrome.storage.local` and are never uploaded anywhere.
- **External Network Access**: The only network request initiated by the extension is a read-only `GET` to `raw.githubusercontent.com` when you enable or refresh **Open Cookie Database**.
- **Why These Permissions Are Required**:
  - `webRequest` + `<all_urls>`: Observe tracking parameters and cookies in outgoing/incoming requests across visited sites.
  - `cookies`: Read cookies associated with visited pages.
  - `tabs`: Associate network requests with the active site domain and page title.
  - `storage`: Persist collected graph state and cache the downloaded Open Cookie Database locally.
  - `sidePanel`: Display the interactive graph alongside browsed pages.

## Installation (Load Unpacked)

### Option 1: Download Pre-Built ZIP (Recommended)
1. Download the latest `tracking-id-graph-v*.zip` from **GitHub Releases** (or from a GitHub Actions workflow artifact).
2. Unzip the archive to a local folder.
3. Open `chrome://extensions/` in Chrome and enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select the unzipped folder.

### Option 2: Build from Source
#### Prerequisites
- Node.js 20+ and npm
- Google Chrome (or Chromium-based browser supporting Manifest V3 Side Panel)

```bash
npm install
npm run build
```

1. Open `chrome://extensions/` in Chrome.
2. Enable **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the generated `dist/` folder.
4. Click the **Tracking ID Graph** toolbar icon to open the Side Panel (click **Full Tab** for a full-screen view, or **Demo** to explore with sample data immediately).

## Development

```bash
npm test          # Run unit tests (Vitest)
npm run typecheck # Run TypeScript type checking
npm run build     # Typecheck and build the Chrome extension into dist/
npm run package   # Build and create distribution ZIP in release/
npm run dev       # Launch UI preview with demo data in Vite dev server
```

## Tech Stack
- **Extension**: Chrome Manifest V3 (`webRequest`, `cookies`, `tabs`, `storage`, `sidePanel`, `_locales`)
- **Frontend**: React 19, TypeScript, D3.js (SVG bipartite graph & zoom/drag), Lucide Icons
- **Build & Test**: Vite, esbuild, Vitest

## Project Structure

```text
├── public/
│   ├── manifest.json            # Chrome Extension Manifest V3 (i18n-enabled)
│   └── _locales/                # Chrome i18n messages (en / ja)
├── scripts/
│   └── build.mjs                # Vite + esbuild extension bundler & PNG icon generator
├── src/
│   ├── background/index.ts      # Service worker (webRequest, cookies, tabs, on-demand DB sync)
│   ├── content/index.ts         # Content script (localStorage / sessionStorage / document.cookie scan)
│   ├── shared/
│   │   ├── types.ts             # Shared TypeScript interfaces
│   │   ├── i18n.ts              # Auto EN/JA localization
│   │   ├── trackerCatalog.ts    # Curated common-ID & tracker catalog
│   │   ├── openCookieDb.ts      # On-demand Open Cookie Database fetcher & lookup index
│   │   ├── idExtractor.ts       # Extraction, normalization, non-user ID exclusion
│   │   ├── graphBuilder.ts      # Bipartite graph builder, grouping, inline expansion & demo state
│   │   └── __tests__/core.test.ts
│   └── ui/
│       ├── main.tsx             # Entry point (sets document lang & localized title)
│       ├── App.tsx              # Dashboard, filters & detection engine switcher
│       ├── GraphCanvas.tsx      # D3 interactive bipartite graph
│       ├── TableView.tsx        # Tabular tracking ID view
│       ├── InspectorPanel.tsx   # Site / group / ID detail inspector
│       └── styles.css
└── dist/                        # Unpacked Chrome extension build output
```

## Acknowledgements
- Optional cookie classification data powered by the [Open Cookie Database](https://github.com/jkwakman/Open-Cookie-Database).

## License
This project is licensed under the [MIT License](LICENSE).
