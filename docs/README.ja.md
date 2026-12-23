<p align="center"><a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>日本語</b> · <a href="README.es.md">Español</a></p>

<p align="center"><img src="../public/icon.svg" width="72" alt=""></p>

<h1 align="center">webdesk</h1>

<p align="center"><b>手元のすべてのリモートコンピューターを、ひとつのブラウザータブに。PC でも、スマートフォンでも、折りたたみ端末でも。</b><br>
UU Remote · RustDesk · RDP · VNC · SSH · SFTP · AI コーディングエージェントを、パスキーによるサインインの内側で。共用コンピューターでの利用を前提に作られています。</p>

---

ホテルのビジネスセンター、友人のノート PC、オフィスの共用端末。手元にあるのはブラウザーだけ。そんなときは webdesk を開き、
スマートフォンのパスキーでサインインします。アクセスできるすべてのマシンがひとつのリストに並びます。UU Remote にサインイン
している Mac、RustDesk サーバー上の PC、職場の RDP マシン、SSH でつなぐ Linux サーバー。クリックすればタブで開きます。
サインアウトすれば、何も残りません。

webdesk はセルフホストの単一コンテナーです。すべてのプロトコルは[プラグイン](PLUGINS.md)なので、新しいプロトコルの追加は
マニフェストと数個のファイルを入れたフォルダーひとつで済みます。

## 主な機能

**ひとつのリストに、複数のプロトコルと複数のアカウント**
- **UU Remote（网易UU远程）：** UU のスマートフォンアプリで QR コードを読み取るだけで、アカウントをいくつでも追加できます。
  - デスクトップの映像は **WebRTC であなたのマシンからブラウザーへ直接**届きます。ゲートウェイが扱うのはシグナリングだけです。
  - リモートターミナルも使えます。
- **RustDesk：** セルフホストのサーバー（OSS 版・Pro 版）をいくつでも接続できます。同梱の CortenDesk Web クライアントで
  デスクトップとターミナルが使え、ID／リレーのポートはゲートウェイの内側に閉じたままです。
- **RDP と VNC：** 同梱の Apache guacd 経由。
- **SSH：**
  - 本物のターミナル（xterm.js。スマートフォン向けに Esc、Tab、Ctrl、矢印キーのキーバー付き）。
  - **SFTP ファイルブラウザー**。
  - 初回接続時にホスト鍵を固定。
  - セッションごとのパスワードと二要素認証のプロンプト（任意）。
- **コードエディター + git：** 任意の SSH ホスト上のファイルを CodeMirror エディターで編集できます。
  - ファイルツリー、タブ、保存時の競合検出、クイックオープン。
  - Git パネル：ステータス、差分、ステージ、コミット、ブランチ、pull/push/fetch、clone。
- **AI エージェント：** SSH 接続にエージェントコマンド（`claude`、`codex`、`orca`、`goose`、`aider`…）を設定すると、その
  デバイスに **Agent** ボタンが付きます。名前付きの tmux セッションで動くので、タブを閉じてもエージェントは作業を続け、
  別のコンピューターから再接続できます。

**エージェントワークスペース：webdesk サーバー上で動く AI エージェント**
- **概要：** **エージェントワークスペース**接続は、Claude Code、Codex、OpenCode、または素のシェルを **webdesk サーバー
  そのもので**動かします。tmux セッションなので、タブを閉じても動き続けます。
- **アクセス範囲：** ワークスペースごとに、指定した接続だけを対象とする MCP トークンが発行されます。エージェントはあなたの
  サーバーで `ssh_exec` を実行したりファイルを編集したりできますが、それ以外は何もできません。
- **分離：**
  - コンテナー内では、ワークスペースは専用の非特権ユーザーとして、専用の `/workspaces` ボリュームで動きます。
  - webdesk のデータや鍵、他のユーザーのシークレットは読めません。
  - このプラグインは既定で無効で、管理者専用です。
- **エージェント CLI：** CLI と Chromium はイメージに含まれず、初回使用時に `/tools` ボリュームへダウンロードされます（**管理 → アドオン** からも可）。
  ワークスペースごとに API キーを追加するか、ターミナル内からサインインしてください。

**運用作業を AI エージェントに、安全に任せる**
- **MCP サーバー：** webdesk は `/mcp` で MCP サーバーとして動きます。Claude Code、Codex、その他の MCP クライアントから
  接続の一覧を取得し、許可したホストでコマンドを実行（`ssh_exec`）したり、ファイルを読み書きしたりできます。
- **トークン：** 個人用で、自分のデバイスで作成します。選んだ接続と権限（読み取り／実行／ファイル）に限定され、有効期限が
  あります。保存されるのはハッシュだけです。
- **監査：** すべての呼び出しはレート制限され、コマンドとともに記録されて**サインインとセキュリティ**に表示されます。
- **拡張可能：** プラグインが独自のエージェントツールを追加できます。

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

**信頼できないコンピューターでも安全**
- **パスキー：**「スマートフォンまたはタブレットを使用」を選んで QR コードを読み取れば、共用のキーボードで秘密情報を入力する
  ことはありません。Google サインイン（連携済みアカウントのみ）とパスワード + TOTP も使えます。
- サインインのたびに**「このコンピューターは誰のものですか？」**と尋ねます。
  - **共用のコンピューター：** クリップボードとファイル転送はオフになり、15 分操作がないとサインアウトされます。
  - 信頼済みのセッションを後から共用に切り替えることはできますが、逆はできません。
- **認証情報はブラウザーに届きません。** UU のトークン、ホストのパスワード、RustDesk のデバイスパスワードは、ゲートウェイ上で
  AES-256-GCM により暗号化されます。
- **サインアウト**するとすべてのリモートセッションが閉じ、サイトのブラウザーデータが消去されます。**すべての場所でサインアウト**
  すると、他のコンピューターのセッションも終了します。
- **リクエストの検査とヘッダー：** 厳格な CSP、すべての書き込みで CSRF トークンと `Origin` を検査、すべての WebSocket で
  Cookie と `Origin` を検査。

**マルチユーザー**
- **ユーザー：** 管理者はワンタイムリンクでユーザーを招待します。パスキーをなくしたら、復旧リンクを送れます。
- **共有：** 接続を特定のユーザーまたは全員と共有できます。**使用可**は接続のみ。**管理可**は接続の編集とアカウントへの再サイン
  インもできます。共有されたユーザーは所有者が保存した認証情報で接続しますが、その内容を見ることはありません。
- **監査ログ：** ゲートウェイは各セッションのユーザーと接続の所有者を記録します。プラグインは `session.open` / `session.close`
  イベントを購読して、監査ログや通知を作れます。

**言語**
- English、简体中文、繁體中文、日本語、한국어、Español。プラグインのビューアー（ターミナル、ファイルブラウザー、エディター）も
  翻訳済みです。
- サインイン前はブラウザーの言語に従います。サインイン後は自分で選べ、アカウントに保存されます。

**テーマ**
- テーマを固定するか、システム設定に合わせてライト用とダーク用のテーマを切り替えられます。色やウィンドウのスタイル、ターミナルの配色も変更できます。
- アプリアイコンに合わせるには、[Mint Cursor](mint-cursor.webdesk-theme.json) をダウンロードし、**設定 → 表示 → インポート** から読み込んで選択してください。
- アカウントに保存されるので、どのコンピューターでも同じです。ターミナルもテーマに従います。

**スマートフォンと折りたたみ端末**
- **折りたたんだ状態：** 下部のタブバー、全画面のセッション、親指の届く位置にあるセッションツールバー。iPhone Duo に合わせて
  調整しています（折りたたみ時の幅 約 466 pt、展開時 約 626 pt）。
- **展開時やタブレット：** アイコンレール。横向きでは、セッションが画面全体を使います。
- **入力：** リモートデスクトップ用のソフトキーボードブリッジと、画面キーボードに合わせて変わるターミナルのサイズ。
- **インストール：** ホーム画面に追加すると、全画面アプリとして使えます。

## クイックスタート

```bash
docker run -d --name webdesk -p 8080:8080 -v webdesk-data:/data -v webdesk-workspaces:/workspaces \
  -e WEBREMOTE_PUBLIC_URL=https://desk.example.com -e WEBREMOTE_TRUST_PROXY=1 \
  ghcr.io/iebb/webdesk:latest
docker logs webdesk        # prints a one-time setup link
```

HTTPS の内側に置いてください。パスキーには正規の証明書が必要です。いちばん簡単なのは、証明書を自動取得する同梱の
[Caddy compose ファイル](../deploy/docker-compose.yml)を使う方法です。

```bash
cd deploy && echo "DOMAIN=desk.example.com" > .env && docker compose up -d && docker compose logs webdesk
```

セットアップリンクを開いてパスキーを追加すると（そのアカウントが管理者になります）、あとは次のとおりです。
1. **接続 → 接続を追加**で、お持ちのアカウントやサーバーをそれぞれ追加します。
2. **管理 → ユーザー**でユーザーを招待します。
3. 必要なら**管理 → Google サインイン**を設定します。

### どこでホストするか

webdesk には、常時稼働するコンテナー 1 つ、長時間の WebSocket、小さなボリューム、そして自分のドメインでの HTTPS が必要です。
UU のセッションは映像をブラウザーとホストの間で直接やり取りするため、ゲートウェイの帯域はほとんど使いません。RDP/VNC/SSH と
RustDesk の通信はゲートウェイを経由します。

| 選択肢 | 評価 |
|---|---|
| **任意の事業者の小さな VPS** | 最適。利用者に近いリージョンを選んでください。リモートデスクトップと SSH なら 1 vCPU / 1 GB、ヘッドレスブラウザーやエージェントワークスペースを使うなら 2 vCPU / 4 GB。WebSocket の制限はなく、ホストに Tailscale を入れればプライベートネットワークのマシンにも届きます。 |
| **ボリューム付きのマネージドコンテナ**（Fly.io など） | 良い選択肢。送信トラフィックは多くの場合 GB 単位の課金で、再デプロイ時にセッションが再接続します。 |
| **無料の ARM 枠**（Oracle Cloud など） | 空きがあれば無料。イメージは arm64 で動きます。 |
| 自宅サーバー + Cloudflare Tunnel | 動きますが、Cloudflare の無料プランの規約は動画のような通信を制限しています。 |
| Cloud Run、Render 無料プラン、Tailscale Funnel | 避けてください。Cloud Run は 60 分で接続を切り、Render の無料プランはスリープし、Funnel では自分のドメインを使えません（パスキーには必要です）。 |

## 設定

| 変数 | 既定値 | |
|---|---|---|
| `WEBREMOTE_PUBLIC_URL` | （リクエストから取得） | 公開オリジン。本番では設定してください。パスキーと Google サインインが使います。 |
| `WEBREMOTE_TRUST_PROXY` | オフ | `X-Forwarded-*` ヘッダーを信頼します。自分で管理するプロキシの内側でのみオンにしてください。 |
| `WEBREMOTE_MASTER_KEY` | `/data` に生成 | 32 バイト、base64。保存されるシークレットを暗号化します。 |
| `WEBREMOTE_IDLE_MIN` / `WEBREMOTE_ABSOLUTE_HOURS` | 15 / 8 | セッションのタイムアウト。 |
| `WEBDESK_PLUGIN_DIRS` | `/data/plugins` | 追加のプラグインフォルダー（コロン区切り）。 |
| `WEBDESK_SFTP_MAX_UPLOAD_MB` | 2048 | SFTP のアップロード上限。 |
| `WEBREMOTE_RECORDING_DIR` | オフ | RDP/VNC の guacd セッション録画。 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | なし | **管理**画面でも設定できます。 |

## ウェブからの更新

**管理 → アップデート** には、実行中のバージョン、設定したブランチの最新コミット、その間の変更が表示されます。**今すぐ更新** を押すと、ホストでそのコミットをビルドし、webdesk を再起動してヘルスチェックを行います。新しいバージョンが正常に起動しない場合は、前のイメージに自動で戻ります。

ゲートウェイ自体は Docker を操作できません。実際の処理はホスト側の小さなサービス [`deploy/updater`](../deploy/updater) が行います。まず `sudo sh deploy/updater/install.sh <リポジトリURL> main` を実行し、次に `webdesk` サービスに 2 つのマウントを追加して、ローカルでビルドしたイメージを使うように変更します。

- `./updates/inbox:/updates/inbox`
- `./updates/outbox:/updates/outbox:ro`

デプロイされるのは、そのリポジトリのそのブランチにあるコミットだけです。更新を実行できるのは、10 分以内にサインインした管理者に限られます。

## プラグイン

| プラグイン | プロトコル | アクション |
|---|---|---|
| [`uu`](../plugins/uu) | UU Remote アカウント | デスクトップ · ターミナル |
| [`rustdesk`](../plugins/rustdesk) | RustDesk サーバー | デスクトップ · ターミナル |
| [`guacamole`](../plugins/guacamole) | RDP、VNC ホスト | デスクトップ |
| [`ssh`](../plugins/ssh) | SSH ホスト | ターミナル · エディター（git） · ファイル（SFTP） · エージェント |
| [`workspace`](../plugins/workspace) | サーバー上のエージェントワークスペース | 開く（Claude Code / Codex / OpenCode / シェル）。既定で無効。 |

独自のプラグインを追加するには、フォルダーを `/data/plugins` に置いて再起動します。プラグインで追加できるもの：
- 任意の数のアクションを持つプロトコル
- JSON API ルート
- イベントフック（監査、通知、計測）
- 管理設定
- 自身のページ用の追加の CSP ソース

ブラウザー SDK には、ターミナル、ファイルブラウザー、プロンプトカードが用意されています。詳しくは **[PLUGINS.md](PLUGINS.md)** を
ご覧ください。

## しくみ

```
 browser (any PC / phone)                         webdesk container                          your machines
 ───────────────────────                ──────────────────────────────────────         ─────────────────────
 UI + plugin viewers  ── HTTPS / WSS ──▶  Node gateway: auth, users, sharing,  ──────▶  UU cloud signaling
                                          encrypted secrets, plugin host                (video: browser ⇄ host P2P/TURN)
                                               ├─ uu        ─────────────────────────▶  RustDesk hbbs/hbbr
                                               ├─ rustdesk  (WebSocket proxy)          RDP / VNC hosts
                                               ├─ guacamole ─▶ guacd (in container) ─▶  SSH hosts (terminal, SFTP, agents)
                                               └─ ssh       (ssh2, pure JS)
```

## 開発

```bash
npm install
docker compose -f dev/docker-compose.yml up -d     # guacd, an SSH target (127.0.0.1:2222), a RustDesk server
WEBREMOTE_INSECURE_COOKIE=1 npm start              # http://127.0.0.1:8443, prints a setup link
npm test                                           # unit tests + end-to-end auth, passkey, sharing, plugin tests
```

## 制限と注意事項

- **UU Remote：** このアダプターは非公式の実装（[VallierDev/uu-remote-linux](https://github.com/VallierDev/uu-remote-linux)
  の移植）で、NetEase とは関係ありません。
  - 自分のアカウントでのみ使ってください。
  - 無料の UU アカウントで同時に使えるリモートセッションは 1 つだけで、そのアカウントを使う全員で共有されます。
  - サインインすると、ゲートウェイが Windows デバイスとしてあなたのアカウントに登録されます。
  - UU のファイル転送とクリップボードはまだ移植されていません。
  - スマートフォンのソフトキーボードから UU セッションに送れるのは ASCII 文字だけです。
- **Orca などのツール：** Orca（stablyai/orca）には公開された Web クライアントも文書化されたプロトコルもないため、`orca` を
  SSH の**エージェント**として実行する形で対応しています。Claude Code、Codex、Goose、Aider も同様です。

## ライセンス

webdesk と公式プラグインは **MIT** ライセンスです。プラグインインターフェースを使うプラグインは、クローズドソースを含め自由にライセンスを選べます。例外は UU プラグイン（GPL コードの移植のため GPL-3.0）と、RustDesk プラグインに同梱の CortenDesk クライアント（AGPL-3.0）で、いずれもそのプラグイン内に限られます。詳しくは [LICENSING.md](../LICENSING.md) を参照してください。同梱のコンポーネント：

| コンポーネント | ライセンス |
|---|---|
| CortenDesk Web クライアント（`plugins/rustdesk/public/vendor/rdclient`） | AGPL-3.0 |
| UU プラグイン | GPL-3.0 |
| Apache Guacamole クライアント | Apache-2.0 |
| xterm.js | MIT |
| CodeMirror 5 | MIT |
| Google Sans, Google Sans Code | SIL OFL 1.1 |
| ssh2 | MIT |
