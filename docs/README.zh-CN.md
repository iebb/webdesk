<p align="center"><a href="../README.md">English</a> · <b>简体中文</b> · <a href="README.ja.md">日本語</a> · <a href="README.es.md">Español</a></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="logo-dark.svg">
    <img src="logo-light.svg" alt="webdesk" width="330">
  </picture>
</p>

<p align="center"><b>所有远程电脑、服务器和数据库，都在一个浏览器标签页里。</b></p>

<p align="center">
  <a href="https://github.com/iebb/webdesk/actions/workflows/ci.yml"><img src="https://github.com/iebb/webdesk/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="../LICENSING.md"><img src="https://img.shields.io/badge/license-MIT-25e5c3" alt="MIT"></a>
  <a href="https://github.com/iebb/webdesk/pkgs/container/webdesk"><img src="https://img.shields.io/badge/image-amd64%20%7C%20arm64-0b1230" alt="Docker: amd64, arm64"></a>
</p>

<p align="center"><a href="#快速开始">快速开始</a> · <a href="#可以连接什么">功能</a> · <a href="#安全">安全</a> · <a href="#文档">文档</a> · <a href="#参与贡献">参与贡献</a></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="images/resources.webp">
    <img src="images/resources-light.webp" alt="webdesk">
  </picture>
</p>

webdesk 是一个自托管的网关，通往你使用的每一台机器。在任意浏览器中用通行密钥登录，远程桌面、SSH 服务器、数据库和 AI 智能体都在同一个列表里，点一下就在标签页中打开。眼前这台电脑不用安装任何东西，退出登录后也不会留下任何痕迹。

## 为什么选择 webdesk

- **为不可信的电脑而设计。** 在手机上确认登录，不必在公用键盘上输入密码。在公用电脑上，剪贴板和文件传输保持关闭，闲置的会话会自动结束。
- **一切集中在一处。** 远程桌面、终端、文件、带 git 的代码编辑器和数据库控制台，账号和服务器数量不限。
- **你的服务器，你的数据。** 只需运行一个容器。密码和密钥在服务器上加密保存，绝不发送到浏览器。
- **离开时也在值守。** 关闭标签页或断开连接后，终端仍会继续运行。webdesk 会监控你的服务器，在服务器无法连接或磁盘将满时发消息给你。
- **为 AI 智能体做好准备。** 只开放你选定的连接，在对话中批准有风险的操作，并可回放它做过的每一步。
- **易于扩展。** 每种协议都是插件，你也可以编写自己的插件。

## 可以连接什么

| 类型 | 连接到 | 提供的功能 |
|---|---|---|
| **远程桌面** | UU 远程、RustDesk、RDP、VNC | 桌面。UU 和 RustDesk 还有终端，UU 支持文件传输。 |
| **服务器** | 任意 SSH 主机 | 终端、SFTP 文件、带 git 的代码编辑器、实时监控、Docker 容器、Web 应用预览、tmux 中的编程智能体。支持跳板机。 |
| **数据库** | MySQL、MariaDB、PostgreSQL、MongoDB、Redis、SQLite | 查询控制台、结构浏览、CSV 和 JSON 导出。默认只读，除非你允许修改。 |
| **网络** | Tailscale | 查看设备及其状态，一键添加。 |
| **浏览器** | 无头 Chromium，或任意 DevTools 端点 | 你和智能体共用的实时浏览器 |
| **智能体** | Claude Code、Codex、OpenCode | 运行在你服务器上的工作区，关闭标签页后仍继续运行 |

## 一览

<table>
<tr>
<td width="50%"><img src="images/terminal.webp" alt="配色随主题变化的终端"><br><sub>配色随主题变化的终端</sub></td>
<td width="50%"><img src="images/editor.webp" alt="通过 SSH 编辑文件并提交"><br><sub>通过 SSH 编辑文件并提交</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/monitor.webp" alt="实时查看服务器状态，服务器上无需安装任何东西"><br><sub>实时查看服务器状态，服务器上无需安装任何东西</sub></td>
<td width="50%"><img src="images/preview.webp" alt="打开只在服务器上运行的 Web 应用，例如开发服务器"><br><sub>打开只在服务器上运行的 Web 应用，例如开发服务器</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/containers.webp" alt="查看容器、阅读日志，并在容器内打开 Shell"><br><sub>查看容器、阅读日志，并在容器内打开 Shell</sub></td>
<td width="50%"><img src="images/tasks.webp" alt="让智能体每天早上检查你的服务器"><br><sub>让智能体每天早上检查你的服务器</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/database.webp" alt="查询数据库，默认只读"><br><sub>查询数据库，默认只读</sub></td>
<td width="50%"><img src="images/activity.webp" alt="逐步回放智能体做过的事"><br><sub>逐步回放智能体做过的事</sub></td>
</tr>
<tr>
<td width="50%"><img src="images/themes.webp" alt="20 多款主题和主题编辑器"><br><sub>20 多款主题和主题编辑器</sub></td>
<td width="50%"><img src="images/theme-luna.webp" alt="有些主题颇有年代感"><br><sub>有些主题颇有年代感</sub></td>
</tr>
</table>

<p align="center"><img src="images/phone.webp" alt="在手机上同样好用：添加到主屏幕即可全屏使用。" width="260"><br><sub>在手机上同样好用：添加到主屏幕即可全屏使用。</sub></p>

## 快速开始

你需要一台装有 Docker 的服务器、一个指向它的域名，并开放 80 和 443 端口。HTTPS 会自动配置。

```bash
git clone https://github.com/iebb/webdesk.git && cd webdesk/deploy
echo "DOMAIN=desk.example.com" > .env
docker compose up -d
docker compose logs webdesk        # 显示一次性设置链接
```

打开链接并添加通行密钥，该账号即成为管理员。然后：

1. 为每台机器或每个账号选择**连接 → 添加连接**。也可以从 Termius、PuTTY、MobaXterm、Remmina、`.rdp` 文件或 SSH 配置导入。
2. 如果与他人共用服务器，在**管理 → 用户**中邀请他们。

远程桌面和 SSH 只需 1 个 CPU 和 1 GB 内存。如果使用无头浏览器或智能体工作区，建议 2 个 CPU 和 4 GB 内存。使用自己的反向代理，或了解备份、更新和设置，请看[部署指南](DEPLOYMENT.md)。

## 用于 AI 智能体

webdesk 是 MCP 服务器，Claude Code、Codex 或其他 MCP 客户端都可以通过它操作你的机器。在**设置**中创建令牌，选择它可以使用哪些连接，以及能否读取、执行命令或修改文件。

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

智能体执行的命令都有记录，运行过程可以回放。webdesk 内也有一个助手，执行命令或修改文件前会先征求你的同意。它还能按计划工作，例如每天早上检查日志，只在需要关注时给你发消息。

## 安全

- 通行密钥、Google 登录，或密码加验证器动态码
- 机密信息在服务器上以 AES-256-GCM 加密，SSH 主机密钥首次使用后固定
- 严格的内容安全策略，每次修改都检查 CSRF 令牌和来源
- 智能体工作区、浏览器和远程桌面解码分别以独立的非特权用户运行

webdesk 尚未经过独立的安全审计。[SECURITY.md](../SECURITY.md) 说明了设计、局限，以及如何私下报告问题。

## 工作原理

```mermaid
flowchart LR
  B["任意浏览器"] <-->|HTTPS| W["webdesk<br/>登录、用户、加密的机密信息、插件"]
  A["AI 智能体"] -->|MCP| W
  W <--> H["RDP · VNC · SSH<br/>数据库 · RustDesk"]
  B <-->|"WebRTC: 视频直连"| U["UU 远程设备"]
  W -.-> U
```

UU 的视频从设备直达浏览器，RustDesk 也可以直连。其他流量都经过你的服务器。

## 文档

以下文档为英文。

- [功能详解](FEATURES.md): 所有功能、插件和已知限制
- [部署](DEPLOYMENT.md): 托管、设置、中继、备份和更新
- [插件](PLUGINS.md): 编写自己的协议、页面或智能体工具
- [架构](ARCHITECTURE.md): 代码的组织方式
- [更新日志](../CHANGELOG.md): 各项变更

## 参与贡献

欢迎提交问题、修复、翻译和插件。请看 [CONTRIBUTING.md](../CONTRIBUTING.md)。

## 许可证

webdesk 采用 [MIT](../LICENSE) 许可证，插件可以使用任何许可证。有两个内置插件含有 copyleft 代码：UU 插件为 GPL-3.0，RustDesk 插件中的网页客户端为 AGPL-3.0。详见 [LICENSING.md](../LICENSING.md)。

webdesk 是独立项目，与网易、RustDesk 或它所连接的任何其他产品均无关联。
