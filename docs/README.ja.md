<p align="center"><a href="../README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>日本語</b> · <a href="README.es.md">Español</a></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="logo-dark.svg">
    <img src="logo-light.svg" alt="webdesk" width="330">
  </picture>
</p>

<p align="center"><b>リモートのパソコンもサーバーもデータベースも、ひとつのブラウザータブに。</b></p>

<p align="center">
  <a href="https://github.com/iebb/webdesk/actions/workflows/ci.yml"><img src="https://github.com/iebb/webdesk/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="../LICENSING.md"><img src="https://img.shields.io/badge/license-MIT-25e5c3" alt="MIT"></a>
  <a href="https://github.com/iebb/webdesk/pkgs/container/webdesk"><img src="https://img.shields.io/badge/image-amd64%20%7C%20arm64-0b1230" alt="Docker: amd64, arm64"></a>
</p>

<p align="center"><a href="#クイックスタート">クイックスタート</a> · <a href="#接続できるもの">機能</a> · <a href="#セキュリティ">セキュリティ</a> · <a href="#ドキュメント">ドキュメント</a> · <a href="#貢献">貢献</a></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/resources.webp">
    <img src="images/resources-light.webp" alt="webdesk">
  </picture>
</p>

webdesk は、普段使うマシンへの入口になるセルフホスト型のゲートウェイです。どのブラウザーからでもパスキーでサインインすれば、リモートデスクトップ、SSH サーバー、データベース、AI エージェントがひとつの一覧に並び、クリックするだけでタブに開きます。目の前のコンピューターには何もインストールせず、サインアウトすれば何も残りません。

## webdesk の特長

- **信頼できないコンピューターのための設計。** サインインはスマートフォンで承認するので、共用キーボードでパスワードを入力せずに済みます。共用コンピューターではクリップボードとファイル転送が無効になり、放置したセッションは自動で終了します。
- **すべてを一か所に。** リモートデスクトップ、ターミナル、ファイル、git 対応のコードエディター、データベースコンソール。アカウントやサーバーの数に制限はありません。
- **自分のサーバー、自分のデータ。** 動かすのはコンテナーひとつ。パスワードと鍵はサーバー上で暗号化され、ブラウザーには送られません。
- **離れている間も見守り。** タブを閉じても接続が切れても、ターミナルは動き続けます。webdesk がサーバーを監視し、停止や容量不足をメッセージで知らせます。
- **AI エージェントに対応。** 使わせる接続を選び、危険な操作はチャットで承認し、行ったことをすべて再生できます。
- **拡張しやすい構造。** どのプロトコルもプラグインで、自分で作ることもできます。

## 接続できるもの

| 種類 | 接続先 | できること |
|---|---|---|
| **リモートデスクトップ** | UU Remote（网易UU远程）、RustDesk、RDP、VNC | デスクトップ操作。UU と RustDesk はターミナルも、UU はファイル転送も使えます。 |
| **サーバー** | 任意の SSH ホスト | ターミナル、SFTP、git 対応のコードエディター、ライブモニター、Docker コンテナー、Web アプリのプレビュー、tmux で動くコーディングエージェント。踏み台サーバーにも対応。 |
| **データベース** | MySQL、MariaDB、PostgreSQL、MongoDB、Redis、SQLite | クエリコンソール、スキーマ表示、CSV と JSON の書き出し。変更を許可しない限り読み取り専用です。 |
| **ネットワーク** | Tailscale | デバイスと状態の一覧。クリックで追加できます。 |
| **ブラウザー** | ヘッドレス Chromium、または任意の DevTools エンドポイント | 自分とエージェントが一緒に使えるブラウザー |
| **エージェント** | Claude Code、Codex、OpenCode | タブを閉じても動き続ける、サーバー上のワークスペース |

## 画面紹介

<table>
<tr>
<td width="50%"><img src="images/terminal.webp" alt="テーマに合わせて配色が変わるターミナル"><br><sub>テーマに合わせて配色が変わるターミナル</sub></td>
<td width="50%"><img src="images/editor.webp" alt="SSH 越しにファイルを編集してコミット"><br><sub>SSH 越しにファイルを編集してコミット</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/monitor.webp" alt="サーバーの状態をその場で確認（サーバーへのインストールは不要）"><br><sub>サーバーの状態をその場で確認（サーバーへのインストールは不要）</sub></td>
<td width="50%"><img src="images/preview.webp" alt="サーバー上だけで動く Web アプリ（開発サーバーなど）を開く"><br><sub>サーバー上だけで動く Web アプリ（開発サーバーなど）を開く</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/containers.webp" alt="コンテナーの状態とログを確認し、中でシェルを開く"><br><sub>コンテナーの状態とログを確認し、中でシェルを開く</sub></td>
<td width="50%"><img src="images/tasks.webp" alt="毎朝エージェントにサーバーを点検させる"><br><sub>毎朝エージェントにサーバーを点検させる</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/database.webp" alt="データベースの照会（既定は読み取り専用）"><br><sub>データベースの照会（既定は読み取り専用）</sub></td>
<td width="50%"><img src="images/activity.webp" alt="エージェントの作業を一手ずつ再生"><br><sub>エージェントの作業を一手ずつ再生</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/themes.webp" alt="20 種類以上のテーマとテーマエディター"><br><sub>20 種類以上のテーマとテーマエディター</sub></td>
<td width="50%"><img src="images/theme-luna.webp" alt="懐かしい見た目のテーマも"><br><sub>懐かしい見た目のテーマも</sub></td>
</tr>
</table>

<p align="center"><img src="images/phone.webp" alt="スマートフォンでも使えます。ホーム画面に追加すると全画面のアプリになります。" width="260"><br><sub>スマートフォンでも使えます。ホーム画面に追加すると全画面のアプリになります。</sub></p>

## クイックスタート

Docker が動くサーバー、そのサーバーを指すドメイン、ポート 80 と 443 の開放が必要です。HTTPS は自動で設定されます。

```bash
git clone https://github.com/iebb/webdesk.git && cd webdesk/deploy
echo "DOMAIN=desk.example.com" > .env
docker compose up -d
docker compose logs webdesk        # 一度だけ使えるセットアップ用リンクを表示
```

リンクを開いてパスキーを追加すると、そのアカウントが管理者になります。続いて：

1. マシンやアカウントごとに **接続 → 接続を追加** を選びます。Termius、PuTTY、MobaXterm、Remmina、`.rdp` ファイル、SSH 設定からのインポートもできます。
2. ほかの人と共有する場合は、**管理 → ユーザー** から招待します。

リモートデスクトップと SSH なら CPU 1 個、メモリ 1 GB で足ります。ヘッドレスブラウザーやエージェントワークスペースを使う場合は、CPU 2 個、メモリ 4 GB が目安です。自前のプロキシ、バックアップ、更新、設定については[デプロイガイド](DEPLOYMENT.md)をご覧ください。

## AI エージェントから使う

webdesk は MCP サーバーなので、Claude Code や Codex などの MCP クライアントから各マシンを操作できます。**設定** でトークンを作成し、使わせる接続と、読み取り・コマンド実行・ファイル変更の可否を選んでください。

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

エージェントが実行したコマンドは記録され、作業の流れを後から再生できます。webdesk の中にもアシスタントがあり、コマンドの実行やファイルの変更の前に確認を求めます。毎朝のログ確認のように決まった時刻に動かし、対応が必要なときだけメッセージを受け取ることもできます。

## セキュリティ

- パスキー、Google サインイン、またはパスワードと認証アプリのコード
- シークレットはサーバー上で AES-256-GCM により暗号化し、SSH ホスト鍵は初回接続時に固定
- 厳格なコンテンツセキュリティポリシー。変更のたびに CSRF トークンと送信元を確認
- エージェントワークスペース、ブラウザー、リモートデスクトップの復号処理は、それぞれ別の非特権ユーザーで実行

webdesk は第三者によるセキュリティ監査を受けていません。設計と限界、問題を非公開で報告する方法は [SECURITY.md](../SECURITY.md) にあります。

## 仕組み

```mermaid
flowchart LR
  B["任意のブラウザー"] <-->|HTTPS| W["webdesk<br/>サインイン、ユーザー、暗号化されたシークレット、プラグイン"]
  A["AI エージェント"] -->|MCP| W
  W <--> H["RDP · VNC · SSH<br/>データベース · RustDesk"]
  B <-->|"WebRTC: 映像は直接"| U["UU Remote のデバイス"]
  W -.-> U
```

UU の映像はデバイスからブラウザーへ直接届きます。RustDesk も直接接続できます。それ以外はサーバーを経由します。

## ドキュメント

以下のドキュメントは英語です。

- [機能の詳細](FEATURES.md): すべての機能、プラグイン、既知の制限
- [デプロイ](DEPLOYMENT.md): ホスティング、設定、リレー、バックアップ、更新
- [プラグイン](PLUGINS.md): プロトコル、ページ、エージェント用ツールの作り方
- [アーキテクチャ](ARCHITECTURE.md): コードの構成
- [変更履歴](../CHANGELOG.md): 変更点

## 貢献

バグ報告、修正、翻訳、プラグインを歓迎します。[CONTRIBUTING.md](../CONTRIBUTING.md) をご覧ください。

## ライセンス

webdesk は [MIT](../LICENSE) ライセンスで、プラグインには任意のライセンスを使えます。同梱プラグインのうち 2 つはコピーレフトのコードを含みます。UU プラグインは GPL-3.0、RustDesk プラグイン内の Web クライアントは AGPL-3.0 です。詳しくは [LICENSING.md](../LICENSING.md) をご覧ください。

webdesk は独立したプロジェクトです。NetEase、RustDesk、その他の接続先製品とは提携していません。
