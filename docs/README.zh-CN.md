<p align="center"><a href="../README.md">English</a> · <b>简体中文</b> · <a href="README.ja.md">日本語</a> · <a href="README.es.md">Español</a></p>

<p align="center"><img src="../public/icon.svg" width="72" alt=""></p>

<h1 align="center">webdesk</h1>

<p align="center"><b>你拥有的每一台远程电脑，都在同一个浏览器标签页里：无论用的是哪台 PC、手机还是折叠屏。</b><br>
UU Remote · RustDesk · RDP · VNC · SSH · SFTP · AI 编程智能体，由通行密钥登录保护，专为公用电脑设计。</p>

---

你在酒店商务中心、朋友的笔记本或办公室的公用终端前，手边只有一个浏览器。打开你的 webdesk，用手机上的通行密钥登录。
你能访问的每台机器都出现在同一个列表里：登录了 UU Remote 的 Mac、RustDesk 服务器上的 PC、公司的 RDP 主机、通过 SSH
连接的 Linux 服务器。点一下，它就在一个标签页中打开。退出登录后，不留任何痕迹。

webdesk 是一个自托管的单一容器。每种协议都是一个[插件](PLUGINS.md)，所以再加一种协议，只需要一个带清单文件的文件夹和几个文件。

## 亮点

**一个列表，多种协议，多个账号**
- **UU Remote（网易UU远程）：** 用 UU 手机 App 扫码，即可添加任意数量的账号。
  - 桌面视频**通过 WebRTC 从你的机器直达浏览器**；网关只负责信令。
  - 还提供远程终端。
- **RustDesk：** 可连接任意数量的自托管服务器（开源版或 Pro 版）。内置的 CortenDesk 网页客户端提供桌面和终端，ID/中继
  端口则隐藏在网关之后，不对外暴露。
- **RDP 和 VNC：** 通过内置的 Apache guacd。
- **SSH：**
  - 真正的终端（xterm.js，手机上有 Esc、Tab、Ctrl 和方向键的按键栏）。
  - **SFTP 文件浏览器**。
  - 首次使用时固定主机密钥。
  - 可选的按会话密码和双重验证提示。
- **代码编辑器 + git：** 用 CodeMirror 编辑任意 SSH 主机上的文件，包括：
  - 文件树、标签页、保存冲突检测和快速打开；
  - Git 面板：状态、差异、暂存、提交、分支、pull/push/fetch 和 clone。
- **AI 智能体：** 给 SSH 连接设置一个智能体命令（`claude`、`codex`、`orca`、`goose`、`aider`…），它的设备就会出现
  **Agent** 按钮。智能体在命名的 tmux 会话中运行，所以关掉标签页后它仍会继续工作，你也可以从另一台电脑重新连接。

**智能体工作区：在 webdesk 服务器上运行的 AI 智能体**
- **是什么：** **智能体工作区**连接会**在 webdesk 服务器本身上**运行 Claude Code、Codex、OpenCode 或普通 shell，
  所在的 tmux 会话在你关闭标签页后仍会继续运行。
- **能访问什么：** 每个工作区都会获得一个 MCP 令牌，其范围仅限于你列出的连接，所以智能体可以在你的服务器上执行
  `ssh_exec` 和编辑文件，除此之外什么也做不了。
- **隔离：**
  - 在容器中，工作区以单独的非特权用户运行，并有自己的 `/workspaces` 卷。
  - 它们无法读取 webdesk 的数据、密钥或其他用户的机密。
  - 该插件默认关闭，且仅限管理员使用。
- **智能体 CLI：** 这些 CLI 和 Chromium 不在镜像中，首次使用时会下载到 `/tools` 卷，也可在 **管理 → 附加组件** 中安装。可以为每个工作区添加 API 密钥，
  也可以在终端里直接登录。

**让 AI 智能体安全地替你做运维**
- **MCP 服务器：** webdesk 在 `/mcp` 提供 MCP 服务器，因此 Claude Code、Codex 或任何 MCP 客户端都可以列出你的连接，
  并在你允许的主机上运行命令（`ssh_exec`）以及读写文件。
- **令牌：** 个人令牌，需在你自己的设备上创建，仅限你选择的连接和权限（读取 / 执行 / 文件），并带有有效期。服务器只保存哈希值。
- **审计：** 每次调用都有速率限制，并连同命令一起记录，显示在**登录与安全**中。
- **可扩展：** 插件可以添加自己的智能体工具。

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

**在你不信任的电脑上也安全**
- **通行密钥：** 选择“使用手机或平板”，扫描二维码，公用键盘上不会输入任何机密信息。
  也支持 Google 登录（仅限已关联的账号）和密码 + TOTP。
- 每次登录后都会询问**“这是谁的电脑？”**
  - **公用电脑：** 剪贴板和文件传输关闭，闲置 15 分钟后自动退出登录。
  - 你之后可以把受信任的会话收紧为公用模式，但不能反向放宽。
- **凭据永远不会到达浏览器。** UU 令牌、主机密码和 RustDesk 设备密码都在网关上以 AES-256-GCM 加密。
- **退出登录**会关闭所有远程会话并清除该站点的浏览器数据。**在所有设备上退出**还会结束其他电脑上的会话。
- **请求检查与响应头：** 严格的 CSP，每次写入都要 CSRF 令牌并检查 `Origin`，每个 WebSocket 都要检查 Cookie 和 `Origin`。

**多用户**
- **用户：** 管理员通过一次性链接邀请他人。丢了通行密钥？发送一个恢复链接即可。
- **共享：** 可以把连接共享给指定用户或所有人。**可使用**表示只能连接。**可管理**还允许编辑连接并重新登录该账号。
  被共享的用户使用所有者保存的凭据连接，但永远看不到这些凭据。
- **审计记录：** 网关会记录每个会话的用户和连接所有者。插件可以订阅 `session.open` / `session.close` 事件，
  以构建审计日志或通知。

**语言**
- English、简体中文、繁體中文、日本語、한국어 和 Español，插件查看器（终端、文件浏览器、编辑器）也已翻译。
- 登录前跟随浏览器语言；登录后你可以自行选择，并保存到你的账号中。

**主题**
- 可以固定使用一个主题，也可以分别指定浅色和深色主题，跟随系统切换。颜色、窗口样式和终端配色都可以自定义。
- 想用和应用图标相配的主题？下载 [Mint Cursor](mint-cursor.webdesk-theme.json)，在**设置 → 外观 → 导入**中导入文件，然后选用该主题。
- 保存到你的账号，换到哪台电脑都一样。终端也会跟随主题。

**手机和折叠屏**
- **折叠状态的手机：** 底部标签栏、全屏会话，会话工具栏在拇指可及之处。针对 iPhone Duo 调校：折叠时宽约 466 pt，
  展开时约 626 pt。
- **展开或平板：** 图标侧栏。横屏时，会话占满整个屏幕。
- **输入：** 远程桌面有软键盘桥接，终端尺寸会随屏幕键盘自动调整。
- **安装：** 添加到主屏幕，即可作为全屏 App 使用。

## 快速开始

```bash
docker run -d --name webdesk -p 8080:8080 -v webdesk-data:/data -v webdesk-workspaces:/workspaces \
  -e WEBREMOTE_PUBLIC_URL=https://desk.example.com -e WEBREMOTE_TRUST_PROXY=1 \
  ghcr.io/iebb/webdesk:latest
docker logs webdesk        # prints a one-time setup link
```

请把它放在 HTTPS 之后：通行密钥需要真实的证书。最简单的做法是使用内置的
[Caddy compose 文件](../deploy/docker-compose.yml)，它会自动获取证书：

```bash
cd deploy && echo "DOMAIN=desk.example.com" > .env && docker compose up -d && docker compose logs webdesk
```

打开设置链接，添加一个通行密钥（该账号将成为管理员），然后：
1. 在**连接 → 添加连接**中添加你的每个账号或服务器。
2. 在**管理 → 用户**中邀请他人。
3. 如有需要，在**管理 → Google 登录**中进行设置。

### 部署在哪里

webdesk 需要一个常驻的容器、长连接 WebSocket、一个小容量的卷，以及你自己域名上的 HTTPS。UU 会话的视频直接在浏览器和
主机之间传输，几乎不占用网关带宽。RDP/VNC/SSH 和 RustDesk 的流量则会经过网关。

| 方案 | 结论 |
|---|---|
| **任意服务商的小型 VPS** | 最合适。选离使用者近的地区。1 vCPU / 1 GB 足以运行远程桌面和 SSH；如需无头浏览器或智能体工作区，建议 2 vCPU / 4 GB。没有 WebSocket 限制；在主机上安装 Tailscale 即可访问私有网络中的机器。 |
| **支持数据卷的托管容器平台**（如 Fly.io） | 不错。出站流量通常按 GB 计费，重新部署时会话会重连。 |
| **免费 ARM 方案**（如 Oracle Cloud） | 有空闲容量时免费。镜像支持 arm64。 |
| 家用服务器 + Cloudflare Tunnel | 可用，但 Cloudflare 免费套餐条款限制类似视频的流量。 |
| Cloud Run、Render 免费版、Tailscale Funnel | 不建议。Cloud Run 会在 60 分钟时断开连接，Render 免费版会休眠，Funnel 无法使用你自己的域名（通行密钥需要自有域名）。 |

## 配置

| 变量 | 默认值 | |
|---|---|---|
| `WEBREMOTE_PUBLIC_URL` | （取自请求） | 对外的源地址。生产环境请设置；通行密钥和 Google 登录会用到。 |
| `WEBREMOTE_TRUST_PROXY` | 关闭 | 信任 `X-Forwarded-*` 头。仅在你自己的代理之后才开启。 |
| `WEBREMOTE_MASTER_KEY` | 在 `/data` 中生成 | 32 字节，base64 编码。用于加密保存的机密。 |
| `WEBREMOTE_IDLE_MIN` / `WEBREMOTE_ABSOLUTE_HOURS` | 15 / 8 | 会话超时。 |
| `WEBDESK_PLUGIN_DIRS` | `/data/plugins` | 额外的插件文件夹，用冒号分隔。 |
| `WEBDESK_SFTP_MAX_UPLOAD_MB` | 2048 | SFTP 上传上限。 |
| `WEBREMOTE_RECORDING_DIR` | 关闭 | RDP/VNC 的 guacd 会话录像。 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 无 | 也可以在**管理**中设置。 |

## 网页更新

**管理 → 更新** 会显示当前版本、已配置分支上的最新提交，以及两者之间的更改。点 **立即更新** 后，主机会构建该提交、重启 webdesk 并做健康检查；如果新版本无法正常启动，会自动回滚到旧镜像。

网关本身不会获得 Docker 权限。实际工作由主机上的一个小服务 [`deploy/updater`](../deploy/updater) 完成：先运行 `sudo sh deploy/updater/install.sh <仓库地址> main`，然后给 `webdesk` 服务加上两个挂载，并改用本地构建的镜像：

- `./updates/inbox:/updates/inbox`
- `./updates/outbox:/updates/outbox:ro`

只会部署该仓库该分支上的提交。执行更新的管理员需要在 10 分钟内登录过。

## 插件

| 插件 | 协议 | 操作 |
|---|---|---|
| [`uu`](../plugins/uu) | UU Remote 账号 | 桌面 · 终端 |
| [`rustdesk`](../plugins/rustdesk) | RustDesk 服务器 | 桌面 · 终端 |
| [`guacamole`](../plugins/guacamole) | RDP、VNC 主机 | 桌面 |
| [`ssh`](../plugins/ssh) | SSH 主机 | 终端 · 编辑器（git） · 文件（SFTP） · 智能体 |
| [`workspace`](../plugins/workspace) | 服务器上的智能体工作区 | 打开（Claude Code / Codex / OpenCode / shell）。默认关闭。 |

要添加你自己的插件，把文件夹放进 `/data/plugins` 并重启即可。插件可以添加：
- 带任意数量操作的协议；
- JSON API 路由；
- 事件钩子（审计、通知、计量）；
- 管理设置；
- 用于自身页面的额外 CSP 来源。

浏览器 SDK 提供终端、文件浏览器和提示卡片。详见 **[PLUGINS.md](PLUGINS.md)**。

## 工作原理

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

## 开发

```bash
npm install
docker compose -f dev/docker-compose.yml up -d     # guacd, an SSH target (127.0.0.1:2222), a RustDesk server
WEBREMOTE_INSECURE_COOKIE=1 npm start              # http://127.0.0.1:8443, prints a setup link
npm test                                           # unit tests + end-to-end auth, passkey, sharing, plugin tests
```

## 限制与说明

- **UU Remote：** 该适配器是非官方实现（移植自
  [VallierDev/uu-remote-linux](https://github.com/VallierDev/uu-remote-linux)），与网易无关。
  - 请只用于你自己的账号。
  - 免费 UU 账号同一时间只允许一个远程会话，由所有使用该账号的人共享。
  - 登录时，网关会以一台 Windows 设备的身份注册到你的账号。
  - UU 的文件传输和剪贴板尚未移植。
  - 在手机上，UU 会话的软键盘只能发送 ASCII 字符。
- **Orca 及类似工具：** Orca（stablyai/orca）没有公开的网页客户端或文档化的协议，因此通过把 `orca` 作为 SSH **智能体**
  运行来支持。Claude Code、Codex、Goose 和 Aider 也是如此。

## 许可证

webdesk 及其官方插件采用 **MIT** 许可。通过插件接口开发的插件可以使用任何许可，包括闭源。例外：UU 插件（移植自 GPL 代码，故为 GPL-3.0）和 RustDesk 插件内附带的 CortenDesk 客户端（AGPL-3.0），二者都只限于各自的插件。详见 [LICENSING.md](../LICENSING.md)。内置组件：

| 组件 | 许可证 |
|---|---|
| CortenDesk 网页客户端（`plugins/rustdesk/public/vendor/rdclient`） | AGPL-3.0 |
| UU 插件 | GPL-3.0 |
| Apache Guacamole 客户端 | Apache-2.0 |
| xterm.js | MIT |
| CodeMirror 5 | MIT |
| Google Sans, Google Sans Code | SIL OFL 1.1 |
| ssh2 | MIT |
