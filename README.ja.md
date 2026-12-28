# Tracking ID Graph — クロスサイト共通トラッキングID可視化

[English](README.md) | **日本語**

ブラウザで複数のWebサイトを閲覧した際に、サイト間で共有されているトラッキングIDを自動検出し、インタラクティブな二部グラフで図示する Chrome 拡張機能（Manifest V3）です。

## 主な機能

### 1. マルチチャネルでのトラッキングID収集
- **ネットワーク通信 (`webRequest`)**: URLクエリパラメータ（Criteo `p1=e%3Dce%26m%3D%255B<hash>%255D` 等の二重URLエンコード・入れ子クエリ、Google 拡張コンバージョン `tv.1~em.<hash>` / `tv.1~ph.<hash>`、Base64 JSON、URLパス内ハッシュを含む）、送信 `Cookie` ヘッダ、レスポンス `Set-Cookie` ヘッダ、POSTボディ（Form / `multipart/form-data` / JSON / NDJSON / 改行区切りバッチ）を解析。
- **ブラウザ保存データ (`cookies` API / Content Script)**: 閲覧サイトのブラウザ Cookie、`document.cookie`、`localStorage`、`sessionStorage`（非同期の広告・Prebid スクリプトにも対応するためページ読込後 0.8秒・4秒の2回スキャン。JSON や Base64 エンコード JSON 形式の SharedID / ID5 等を展開）。
- **チャネル横断の正規化**: Cookie の `_ga=GA1.2.123456.789012` とネットワーク送信の `cid=123456.789012` などを同一IDとして正規化し、取得経路をまたいで結び付けます。
- **サイト／タグ側IDの除外**: Google Analytics の `tid`（`G-XXXXXXXXXX`, `UA-XXXXXX-X`）や `GTM-XXXX`、`AW-XXXX`、`ca-pub-XXXX`、`site_id`、`pixel_id`、`api_key` など、利用者識別子ではない固定IDを自動除外します。

### 2. 判定エンジンの切替・併用
UI上からいつでも判定エンジンを切り替え・併用できます（収集済みデータにもリアルタイムで再評価・反映されます）：
- **ルールベース（デフォルト）**: 主要な共通ID基盤・トラッカー辞書（Prebid SharedID / PubCommon、ID5、UID2、LiveRamp ATS、IM-UID、Google Analytics、Google Ads / DoubleClick、Meta Pixel、Criteo、Microsoft Ads / Clarity、X、TikTok、Adobe ECID、主要SSPの ID Sync など）＋高エントロピー自動検出。
- **Open Cookie Database（オンデマンド最新版取得）**: ON にしたタイミングで GitHub の [Open Cookie Database](https://github.com/jkwakman/Open-Cookie-Database)（約2,200ルール）の最新版を自動ダウンロードし、`chrome.storage.local` にキャッシュします。**「最新を取得」** ボタンからいつでも再取得可能です。
- **併用モード（OR条件）**: ルールベースと Open Cookie Database の両方を有効化し、どちらかで検出されたIDを拾いつつ、Open Cookie Database のプラットフォーム名・用途説明・セッション系判定で補完します。

### 3. インタラクティブ可視化 UI（サイドパネル & 専用タブ両対応）
- **3列フローグラフ（閲覧サイト → トラッキングID → 送信先ドメイン）& テーブル一覧**: 左に閲覧サイト、真ん中にトラッキングID／トラッカー、右に送信先ドメイン（外部送信 3rd Party はオレンジ枠、同一サイト 1st Party はグレー枠。2列表示への切替も可能）を整列表示。ズーム・パン・ドラッグ・自動フィット・ホバー/選択時の3列連動ハイライトに対応。
- **トラッカー集約 & 排他インライン展開**: 同一トラッカーの複数IDを1ノード（`▸ N IDs`）に集約。クリックするとそのトラッカーだけグラフ上で個別IDに展開され、別のトラッカーを開くと前の展開は自動で折り畳まれます。複数ベンダーへ共通送信されるメール／電話ハッシュは特定1社に寄せず `Hashed Email (HEM)` / `Hashed Phone` として中立分類します。
- **認証・セッション系 Cookie の自動分離**: `__Secure-3PSID` / `SID` / `__cf_bm` や Open Cookie Database の `Functional / Security` カテゴリを「セッション系」として分類し、デフォルトで非表示にできます。
- **取得元別の線種**:
  - ピンク実線：Network通信（共通ID）
  - 水色実線：Network通信（単一サイト）
  - オレンジ破線：Cookie（通信Cookie / ブラウザCookie / `document.cookie`）
  - 緑点線：Storage（`localStorage` / `sessionStorage`）
- **メール・電話番号ハッシュ検索（ローカル完結・複数入力・各種名寄せ方式対応）**: メールアドレスや電話番号を1件または複数（チップ追加・改行/カンマ区切り一括貼付・混在入力可）入力すると、ブラウザ内でローカル計算して観測済みIDと照合・強調表示します。
  - *メール前処理*: 標準小文字化・大文字化・入力そのまま・Gmail正規化（`.`/`+`除去）・`+エイリアス`除去・NFKC全角半角・末尾改行
  - *電話番号前処理*: E.164（`+81...`）・国番号数字のみ（`81...`, Meta/Yahoo 形式）・国内数字のみ（`090...`）・国内ハイフン付き（`090-...`）・先頭 `0` なし・国番号+`0`・入力そのまま（デフォルト国番号変更可）
  - *ハッシュ関数*: **SHA-256 / SHA-1 / MD5 / SHA-512 / SHA-384 / SHA-224 / SHA3-256 / SHA-256(MD5) [Criteo方式] / SHA-256(SHA-256)** ＋任意のソルト先頭/末尾付加・**HMAC-SHA256 / SHA512 / SHA1 / MD5**
  - *出力エンコード*: **Hex（小文字/大文字）・Base64・Base64（パディング無）・Base64URL・Base64(Hex)・Base32・UUID形式**
  - 入力したメールアドレス・電話番号・ソルトが外部へ送信・保存されることはありません。
- **インスペクター & 各種ユーティリティ**: サイト・グループ・ID・送信先ドメイン別の詳細パネル（送信先×キー別の内訳表示、フルIDコピー、観測URL）、ツールバーバッジへの共通ID数表示、**デモ**データ読込、**JSONエクスポート**。
- **自動バイリンガルUI**: ブラウザの言語設定が日本語の場合は日本語、それ以外は英語で自動表示されます。

## プライバシーと権限

- **ローカル完結**: 収集した閲覧データ・ID情報はすべてブラウザ内の `chrome.storage.local` のみに保存され、外部サーバーへ送信されることはありません。
- **外部通信**: 拡張機能自身が外部へ通信するのは、ユーザーが **Open Cookie DB** を有効化または「最新を取得」を押した際の GitHub（`raw.githubusercontent.com`）からの読み取り専用ダウンロードのみです。
- **使用権限と用途**:
  - `webRequest` + `<all_urls>`: 閲覧サイト上の通信に含まれるトラッキング用パラメータや Cookie を観測するため
  - `cookies`: 閲覧ページに紐づくブラウザ Cookie を取得するため
  - `tabs`: 通信を閲覧中のサイトドメイン・タイトルと紐づけるため
  - `storage`: 収集データおよびダウンロード済み Open Cookie Database をローカル保存するため
  - `sidePanel`: ページ閲覧と並行してサイドパネルにグラフを表示するため

## ビルドと Chrome への読み込み手順

### 方法 1: 配布用 ZIP をダウンロード（ビルド不要・おすすめ）
1. **GitHub Releases**（または GitHub Actions の Artifact）から最新の `tracking-id-graph-v*.zip` をダウンロードします。
2. ZIP ファイルを解凍します。
3. Google Chrome で `chrome://extensions/` を開き、右上の **デベロッパー モード** を ON にします。
4. **パッケージ化されていない拡張機能を読み込む** をクリックし、解凍したフォルダを選択します。

### 方法 2: ソースからビルドする
#### 前提環境
- Node.js 20 以上および npm
- Google Chrome（Manifest V3 Side Panel 対応ブラウザ）

```bash
npm install
npm run build
```

1. Google Chrome で `chrome://extensions/` を開く
2. 右上の **デベロッパー モード** を ON にする
3. **パッケージ化されていない拡張機能を読み込む** をクリックし、ビルド出力フォルダ `dist/` を選択する
4. ツールバーの **Tracking ID Graph** アイコンをクリックするとサイドパネルが開きます（「全画面」ボタンで専用タブ表示、「デモ」ボタンでサンプルデータの即時確認が可能です）

## 開発コマンド

```bash
npm test          # 単体テスト（Vitest）を実行
npm run typecheck # TypeScript 型チェック
npm run build     # 型チェック & dist/ へ Chrome 拡張一式をビルド
npm run package   # ビルド & 配布用 ZIP を release/ に生成
npm run dev       # デモデータを用いた UI 開発プレビュー
```

## 技術スタック
- **Chrome 拡張**: Manifest V3（`webRequest`, `cookies`, `tabs`, `storage`, `sidePanel`, `_locales`）
- **フロントエンド**: React 19, TypeScript, D3.js（SVG 二部グラフ & ズーム/ドラッグ）, Lucide Icons
- **ビルド・テスト**: Vite, esbuild, Vitest

## プロジェクト構成

```text
├── public/
│   ├── manifest.json            # Chrome 拡張 Manifest V3（多言語対応）
│   └── _locales/                # Chrome 拡張メタデータ翻訳（en / ja）
├── scripts/
│   └── build.mjs                # Vite + esbuild バンドラ & PNG アイコン生成
├── src/
│   ├── background/index.ts      # Service Worker（webRequest, cookies, tabs, DB オンデマンド取得）
│   ├── content/index.ts         # Content Script（localStorage / sessionStorage / document.cookie スキャン）
│   ├── shared/
│   │   ├── types.ts             # 共通 TypeScript 型定義
│   │   ├── i18n.ts              # 日英自動切替ロケール定義
│   │   ├── trackerCatalog.ts    # 共通ID・主要トラッカー辞書
│   │   ├── openCookieDb.ts      # Open Cookie Database オンデマンド取得 & 検索インデックス
│   │   ├── emailHash.ts         # メール・電話番号のローカルハッシュ生成・前処理・照合
│   │   ├── idExtractor.ts       # ID 抽出・正規化・サイト側固定ID除外
│   │   ├── graphBuilder.ts      # 3列グラフ構築・集約・インライン展開・デモデータ生成
│   │   └── __tests__/core.test.ts
│   └── ui/
│       ├── main.tsx             # エントリーポイント（lang / title 動的設定）
│       ├── App.tsx              # メイン画面・フィルタ・ハッシュ検索・判定エンジン切替
│       ├── GraphCanvas.tsx      # D3 インタラクティブ3列フローグラフ
│       ├── TableView.tsx        # テーブル一覧ビュー
│       ├── InspectorPanel.tsx   # サイト / グループ / ID / 送信先ドメイン詳細インスペクター
│       └── styles.css
└── dist/                        # Chrome 読み込み用ビルド出力
```

## クレジット
- オプションの Cookie 分類データとして [Open Cookie Database](https://github.com/jkwakman/Open-Cookie-Database) を利用しています。

## ライセンス
本プロジェクトは [MIT License](LICENSE) のもとで公開されています。
