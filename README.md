# 一文字プロンプター

動画面接・自己PR動画の撮影用の、一文字表示型テレプロンプターです。
原稿を画面上の同じ位置に一文字ずつ表示するので、カメラの近くの一点を見たまま読み上げられます。
表示時間は文字数ではなく、日本語の発音の長さ（モーラ数）に合わせて自動で決まります。

- 原稿編集モード：原稿入力、タイミング編集、設定（プレビュー付き）
- 原稿再生モード：一文字表示、経過時間・進捗、再生操作

原稿と設定はブラウザ内（IndexedDB）にだけ保存し、外部のサーバーには送信しません。

公開ページの URL は、このリポジトリの **Settings → Pages** に表示されます（`https://<GitHub ユーザー名>.github.io/teleprompter/`）。
単体HTML版は、公開ページの画面下部のリンク（`…/teleprompter/teleprompter.html`）からダウンロードできます。

個人利用を目的としているため、ページには `noindex, nofollow` を指定し、検索エンジンに登録されないようにしています。

## 2 つの使い方

| | 単体 HTML 版 | Web 公開版 |
|---|---|---|
| 入手先 | 公開ページの `teleprompter.html`（約 23MB） | 公開ページ（GitHub Pages） |
| 起動 | ダウンロードしてダブルクリック（`file://`） | URL を開く |
| インストール・サーバー | 不要 | 不要（公開後） |
| オフライン | 常に可（辞書を内蔵） | 初回表示後は可（Service Worker） |
| ホーム画面に追加（PWA） | 不可 | 可 |
| おすすめ | Mac / Windows の PC | スマートフォン（特に iPhone） |

### 単体 HTML 版（teleprompter.html）

1. Web 公開版の画面下部のリンクから `teleprompter.html` をダウンロードする。
2. ダブルクリックして、Chrome・Edge・Safari・Firefox のいずれかで開く。

npm・ターミナル・ローカルサーバーは不要で、インターネットに接続しなくても読み仮名解析を含めすべて動作します。
JS・CSS・Web Worker・kuromoji 辞書（base64）・アイコンはすべて 1 つの HTML に入っており、外部への通信はしません。

単体 HTML 版の仕組みとブラウザの制約:

| 機能 | 単体 HTML 版での動作 |
|---|---|
| 読み仮名解析（Web Worker） | Worker のコードを HTML に埋め込み、Blob URL から起動します（使えない場合は data: URL）。それも使えないブラウザでは、メインスレッドで解析します（数秒間、画面の反応が遅くなることがあります）。 |
| 辞書 | `<script type="application/octet-stream">` に base64 で埋め込み、起動時に展開します（初回の準備に PC で約 1〜2 秒）。 |
| 保存 | IndexedDB → LocalStorage → 一時メモリの順に使えるものを使います。保存できない場合は画面上部に警告を表示します。`file://` の保存領域はブラウザごとに別で、ファイルを移動・名前変更すると別扱いになるブラウザもあります。大切な原稿は「原稿 ▾ → JSON で書き出し」でバックアップしてください。 |
| スリープ防止 | Screen Wake Lock API → 使えなければ無音の極小ループ動画（NoSleep.js の手法）→ どちらも使えなければ、再生画面に「自動ロックの時間を長めに設定してください」と表示します。 |
| PWA・Service Worker | `file://` では登録できないため使いません（ファイル自体がオフラインで動くので不要です）。 |
| 全画面 | 対応ブラウザで利用できます（iPhone の Safari は非対応のため、ボタンを表示しません）。 |

端末ごとの注意:

- **Mac / Windows**：Chrome・Edge で動作を確認しています（Chromium、`file://`、オフライン）。Safari・Firefox も同じ仕組みで動く想定ですが、この環境では実機確認をしていません。
- **iPhone / iPad**：「ファイル」アプリで HTML を開くとプレビュー表示になり、JavaScript が動きません。**Web 公開版の URL を Safari で開いてください**（ホーム画面に追加するとアプリのように使えます）。
- **Android**：ファイルアプリから Chrome で開けば動く場合がありますが、端末によっては保存が残りません。Web 公開版の URL をおすすめします。

### 開発・ビルド

```bash
npm install
npm run dev       # 開発サーバー
npm run build     # dist/ に本番ビルド（PWA・オフライン対応）
npm run preview   # ビルド結果を配信
```

```bash
npm run build:single   # 単体 HTML 版 teleprompter.html を生成（リポジトリ直下と dist-single/ に出力。git には含めない）
npm run build:pages    # Web 公開版 + 単体 HTML 版を dist/ にまとめる（GitHub Pages 用）
```

`dist/` を静的ホスティングに置けば、スマートフォンからも使えます。
相対パスでビルドしているので、サブディレクトリにも置けます。
PWA の Service Worker と Wake Lock API は HTTPS（または localhost）でのみ動作します。

### GitHub Pages での公開

`.github/workflows/pages.yml` が、`main` への push ごとにテストとビルドを実行し、GitHub Pages に公開します（pull request ではテストとビルドのみ）。

- `https://<GitHub ユーザー名>.github.io/teleprompter/`：Web 公開版（PWA）
- `https://<GitHub ユーザー名>.github.io/teleprompter/teleprompter.html`：単体 HTML 版

リポジトリの **Settings → Pages → Build and deployment → Source** が **GitHub Actions** になっている必要があります（初回のみ設定）。

ワークフローの実行結果（Artifacts）からも `teleprompter.html` をダウンロードできます。

### 再生画面の操作

| 操作 | ボタン | キー |
|---|---|---|
| 再生・一時停止・再開 | 中央のボタン | Space |
| 数文字前に戻る | ◀◀ n字 | ← |
| 最初から再生 | ⟲ | R |
| 停止（先頭へ） | ■ | S |
| 再生速度 | − / ＋ | − / ＋ |
| 文字位置の調整 | 位置（ドラッグ、矢印キーで微調整） | |
| 全画面 | ⛶ | F |
| 編集に戻る | ✎ | Esc |

任意の文字から再生するには、タイミングタブで文字を選んで「この文字から再生」を押すか、原稿タブで「カーソル位置から再生」を押します。

## うまく動かないとき（診断機能）

**設定タブ → 診断** で、次の情報を確認・コピーできます（原稿の本文は含まれません）。

- アプリのバージョン、ブラウザ（User-Agent・iOS のバージョン・ホーム画面アプリか）、各機能の対応状況
- 辞書の読み込み状態（Worker・所要時間・エラー）、再生エンジンの状態、スリープ防止の方式、Service Worker の状態
- 操作・エラーのログ（前回の起動時のログも残るので、強制終了した場合も原因を調べられます）

画面が古いまま・反応がおかしいときは、診断の **「キャッシュを消去して再読み込み」** を押してください（原稿と設定は消えません）。
JavaScript の起動に失敗した場合は、真っ白・無反応にはならず、エラー内容と再読み込みボタンが表示されます。

設計上の約束:

- 辞書（展開後 約 96MB）は Web Worker の中だけで構築し、画面の操作を止めません。Worker が使えない・失敗した場合は簡易解析で続けます（単体 HTML 版のみ、Worker が使えなければメインスレッドで構築）。
- 再生ボタンは辞書の準備を最大 1.5 秒しか待ちません。スリープ防止・全画面などの補助機能が失敗しても再生は続きます。
- 新しいバージョンを公開すると、開いているページは自動で更新されます（再生中は終了後）。

## 時間の計算

```
1モーラの時間 = (目標時間 − 停止時間の合計 − 手動で固定した表示時間の合計) ÷ 自動調整する文字の補正後モーラ数の合計
各文字の表示時間 = 1モーラの時間 × モーラ数 × 文字種の補正 × 個別の速度補正係数
```

- **目標時間固定**（初期設定）：一部の文字の時間や息継ぎを変えても、全体は目標時間のまま。残りの文字が自動で調整されます。
- **速度固定**：1モーラの時間（基本表示間隔）は変わらず、全体の時間が変わります。切り替えたときは、その時点の速度・時間を引き継ぎます。
- 句点と改行のように停止が続くときは、長いほうの停止時間だけを使います。足し合わせはしません。「文字表示後の停止時間」は追加の時間として加算します。
- 原稿の先頭と末尾の停止は、目標時間に含めません。開始前のカウントダウンと終了後の余白も別扱いです。
- 手動で設定した時間と停止時間だけで目標時間を超える場合は、警告を表示します。

## 読み仮名の自動取得

[kuromoji.js](https://github.com/takuyaa/kuromoji.js)（IPADIC）をブラウザ内の Web Worker で動かし、単語単位で読みを解析します。

- 単語の読みは、送り仮名の位置と辞書の一字ごとの読み（連濁・促音化を含む）を手がかりに、各文字に分けます（例：研究 → けん／きゅう、学校 → がっ／こう、取り組む → と／り／く／む）。
- 熟字訓（今日・明日・大人など）のように一字ずつに分けられない語は、単語全体のモーラ数を各文字に暫定配分します。カードは点線で表示されます。
- 数字は位取りと助数詞による音の変化（100% → ひゃっぱーせんと、3本 → さんぼん、1分 → いっぷん）に対応しています。英字の略語（DNA、LC-MS、AI）はアルファベットを一文字ずつ読みます。
- 辞書（約 17MB）を読み込むまでは簡易解析で表示し、読み込みが終わると自動で解析し直します。

自動解析は完全ではないので、タイミングタブで読み仮名、モーラ数、表示時間を修正できます。

## 構成

```
src/core/        文字分割・かな処理(text) / 数字(numbers) / 英字・記号(alphabet)
                 読みの文字単位分割(align) / 原稿解析(analyze)
                 タイミング計算(timing) / 再生エンジン(playback) / 個別設定の移動(overrides)
src/analysis/    kuromoji 辞書ローダー・Web Worker・解析サービス
                 （createWorker.ts: 公開版 / createWorker.single.ts: 単体 HTML 版の Blob Worker）
vite.single.config.ts, scripts/build-single.mjs   単体 HTML 版のビルド
src/storage/     IndexedDB / LocalStorage・原稿リポジトリ・JSON/TXT 入出力
src/ui/          画面（編集タブ・再生画面・プレビュー）
tests/           ユニットテスト（Vitest、実辞書を使用）
e2e/run-e2e.cjs  ブラウザでの動作確認（Playwright）
```

再生エンジンは `performance.now()` を基準にした絶対時刻で位置を計算します。そのため、フレームごとの誤差は累積しません。
タブがバックグラウンドに移ったときや、描画が 0.5 秒以上止まったときは、正確な再生を保証できないため自動で一時停止します。

文字は、大きさと位置が固定された表示枠の中央に描画します（e2e では各文字のレイアウト上の中心が ±1px 以内で一致することを確認しています）。文字の幅や種類が違っても、中心の座標は変わりません。
画面の向きを変えても、表示枠は画面からはみ出しません。

## テスト

```bash
npm run typecheck
npm test          # ユニットテスト
npm run build:pages && npm run e2e   # Web 公開版のブラウザ確認（PC・iPhone 相当・オフライン）
npm run e2e:single                    # 単体 HTML 版を file:// ・ネットワーク遮断で確認（BROWSER=webkit で WebKit）
npm run e2e:webkit                    # iPhone Safari 相当（Playwright WebKit・タッチ操作）で確認
BASE_URL=https://<GitHub ユーザー名>.github.io/teleprompter/ npm run e2e:webkit   # 公開版を確認
```

WebKit は次のコマンドで導入します（Linux ではシステムライブラリも必要です）。

```bash
npx playwright install webkit
npx playwright install-deps webkit
```
