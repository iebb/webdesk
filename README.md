<p align="center"><b>English</b> · <a href="docs/README.zh-CN.md">简体中文</a> · <a href="docs/README.ja.md">日本語</a> · <a href="docs/README.es.md">Español</a></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
    <img src="docs/logo-light.svg" alt="webdesk" width="330">
  </picture>
</p>

<p align="center"><b>All your remote computers, servers and databases in one browser tab.</b></p>

<p align="center">
  <a href="https://github.com/iebb/webdesk/actions/workflows/ci.yml"><img src="https://github.com/iebb/webdesk/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSING.md"><img src="https://img.shields.io/badge/license-MIT-25e5c3" alt="MIT"></a>
  <a href="https://github.com/iebb/webdesk/pkgs/container/webdesk"><img src="https://img.shields.io/badge/image-amd64%20%7C%20arm64-0b1230" alt="Docker: amd64, arm64"></a>
</p>

<p align="center"><a href="#quick-start">Quick start</a> · <a href="#what-you-can-connect-to">Features</a> · <a href="#security">Security</a> · <a href="#documentation">Documentation</a> · <a href="#contributing">Contributing</a></p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/resources.webp">
    <img src="docs/images/resources-light.webp" alt="webdesk">
  </picture>
</p>

webdesk is a self-hosted gateway to the machines you use. Sign in with a passkey from any browser, and your remote desktops, SSH servers, databases and AI agents are in one list. Click one and it opens in a tab. There is nothing to install on the computer in front of you, and signing out leaves nothing behind on it.

## Why webdesk

- **Made for computers you don't trust.** Approve the sign-in on your phone, so you never type a password on a shared keyboard. On a shared computer, clipboard and file transfer stay off and idle sessions end by themselves.
- **One place for everything.** Remote desktops, terminals, files, a code editor with git, and database consoles, across as many accounts and servers as you like.
- **Your server, your data.** One container that you run. Passwords and keys are encrypted there and never sent to the browser.
- **On duty while you are away.** Terminals keep running when you close the tab or lose the connection. webdesk watches your servers and sends you a message when one goes down or fills up.
- **Ready for AI agents.** Give an agent access to chosen connections only, approve risky steps in the chat, and replay everything it did.
- **Made to be extended.** Every protocol is a plugin, and you can write your own.

## What you can connect to

| Type | Connect to | What you get |
|---|---|---|
| **Remote desktops** | UU Remote (网易UU远程), RustDesk, RDP, VNC | Desktop. UU and RustDesk also have a terminal; UU has file transfer. |
| **Servers** | Any SSH host | Terminal, SFTP files, code editor with git, live monitor, Docker containers, previews of web apps, coding agents in tmux. Jump hosts work too. |
| **Databases** | MySQL, MariaDB, PostgreSQL, MongoDB, Redis, SQLite | Query console, schema browser, CSV and JSON export. Read-only unless you allow changes. |
| **Networks** | Tailscale | Your devices and their status. Add any of them in a click. |
| **Browsers** | Headless Chromium, or any DevTools endpoint | A live browser that you and your agents share |
| **Agents** | Claude Code, Codex, OpenCode | Workspaces on your server that keep running after you close the tab |

## A closer look

<table>
<tr>
<td width="50%"><img src="docs/images/terminal.webp" alt="Terminals that follow your theme"><br><sub>Terminals that follow your theme</sub></td>
<td width="50%"><img src="docs/images/editor.webp" alt="Edit files and commit over SSH"><br><sub>Edit files and commit over SSH</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/monitor.webp" alt="See how a server is doing, with nothing to install on it"><br><sub>See how a server is doing, with nothing to install on it</sub></td>
<td width="50%"><img src="docs/images/preview.webp" alt="Open web apps that only run on the server, such as a development server"><br><sub>Open web apps that only run on the server, such as a development server</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/containers.webp" alt="See your containers, read their logs and open a shell inside"><br><sub>See your containers, read their logs and open a shell inside</sub></td>
<td width="50%"><img src="docs/images/tasks.webp" alt="Let an agent check your servers every morning"><br><sub>Let an agent check your servers every morning</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/database.webp" alt="Query databases, read-only by default"><br><sub>Query databases, read-only by default</sub></td>
<td width="50%"><img src="docs/images/activity.webp" alt="Replay what an agent did, step by step"><br><sub>Replay what an agent did, step by step</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/themes.webp" alt="More than 20 themes and a theme editor"><br><sub>More than 20 themes and a theme editor</sub></td>
<td width="50%"><img src="docs/images/theme-luna.webp" alt="Some of them go back a while"><br><sub>Some of them go back a while</sub></td>
</tr>
</table>

<p align="center"><img src="docs/images/phone.webp" alt="It works on your phone, too: add it to the Home Screen for a full-screen app." width="260"><br><sub>It works on your phone, too: add it to the Home Screen for a full-screen app.</sub></p>

## Quick start

You need a server with Docker, a domain that points to it, and ports 80 and 443 open. HTTPS is set up for you.

```bash
git clone https://github.com/iebb/webdesk.git && cd webdesk/deploy
echo "DOMAIN=desk.example.com" > .env
docker compose up -d
docker compose logs webdesk        # prints a one-time setup link
```

Open the link and add a passkey. That account becomes the admin. Then:

1. Choose **Connections → Add connection** for each machine or account. You can also import from Termius, PuTTY, MobaXterm, Remmina, `.rdp` files or your SSH config.
2. Invite people under **Admin → Users**, if you share the server.

1 CPU and 1 GB of memory are enough for remote desktops and SSH. Plan for 2 CPUs and 4 GB if you use headless browsers or agent workspaces. To use your own proxy, or for backups, updates and settings, see the [deployment guide](docs/DEPLOYMENT.md).

## For AI agents

webdesk is an MCP server, so Claude Code, Codex or any other MCP client can work on your machines through it. Create a token under **Settings → Assistant & agents** and choose which connections it may use and whether it may read, run commands or change files.

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

Commands an agent runs are logged, and its runs can be replayed under **Activity**. There is also an assistant inside webdesk, which asks before it runs a command or changes a file. It can also work on a schedule, such as checking the logs every morning, and message you only when something needs attention.

## Security

- Passkeys, Google sign-in, or a password with an authenticator code
- Secrets encrypted with AES-256-GCM on your server, and SSH host keys pinned
- Strict content security policy, with CSRF and origin checks on every change
- Agent workspaces, browsers and remote-desktop decoding run as separate unprivileged users

webdesk has not had an independent security audit. [SECURITY.md](SECURITY.md) explains the design, its limits, and how to report a problem privately.

## How it works

```mermaid
flowchart LR
  B["Any browser"] <-->|HTTPS| W["webdesk<br/>sign-in, users, encrypted secrets, plugins"]
  A["AI agents"] -->|MCP| W
  W <--> H["RDP · VNC · SSH<br/>databases · RustDesk"]
  B <-->|"WebRTC: video, direct"| U["UU Remote devices"]
  W -.-> U
```

UU video goes straight from the device to your browser. RustDesk can also connect directly. Everything else passes through your server.

## Documentation

- [Features in detail](docs/FEATURES.md): every feature, plugin and known limit
- [Deployment](docs/DEPLOYMENT.md): hosting, settings, relay, backups and updates
- [Plugins](docs/PLUGINS.md): write your own protocol, page or agent tool
- [Architecture](docs/ARCHITECTURE.md): what lives where in the code
- [Changelog](CHANGELOG.md): what changed

## Contributing

Bug reports, fixes, translations and plugins are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

webdesk is [MIT](LICENSE) licensed, and plugins can use any license. Two included plugins contain copyleft code: the UU plugin is GPL-3.0, and the web client inside the RustDesk plugin is AGPL-3.0. Details are in [LICENSING.md](LICENSING.md).

webdesk is an independent project. It is not affiliated with NetEase, RustDesk or any other product it connects to.
