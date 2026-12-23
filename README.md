<p align="center"><b>English</b> · <a href="docs/README.zh-CN.md">简体中文</a> · <a href="docs/README.ja.md">日本語</a> · <a href="docs/README.es.md">Español</a></p>

<p align="center"><img src="public/icon.svg" width="72" alt=""></p>

<h1 align="center">webdesk</h1>

<p align="center"><b>Every remote computer you own, in one browser tab: from any PC, phone or foldable.</b><br>
UU Remote · RustDesk · RDP · VNC · SSH · SFTP · AI coding agents, behind passkey sign-in, built for shared computers.</p>

---

You're at a hotel business center, a friend's laptop or the office kiosk, and all you have is a browser. Open your
webdesk and sign in with the passkey on your phone. Every machine you can reach appears in one list: Macs signed in to
UU Remote, PCs on your RustDesk server, RDP boxes at work, a Linux server over SSH. Click one and it opens in a tab.
When you sign out, nothing is left behind.

webdesk is a single self-hosted container. Every protocol is a [plugin](docs/PLUGINS.md), so adding another one is a
folder with a manifest and a couple of files.

## Highlights

**One list, many protocols, many accounts**
- **UU Remote (网易UU远程):** add any number of accounts by scanning a QR code with the UU phone app.
  - Desktop video goes **straight from your machine to the browser over WebRTC**; the gateway only handles signaling.
  - There's also a remote terminal.
- **RustDesk:** connect any number of self-hosted servers (OSS or Pro). The bundled CortenDesk web client gives you
  desktop and terminal, and the ID/relay ports stay private behind the gateway.
- **RDP and VNC:** through the bundled Apache guacd.
- **SSH:**
  - A real terminal (xterm.js, with a phone key bar for Esc, Tab, Ctrl and arrows).
  - An **SFTP file browser**.
  - Host keys pinned on first use.
  - Optional per-session password and 2FA prompts.
- **Code editor + git:** a CodeMirror editor for files on any SSH host, with:
  - a file tree, tabs, save-conflict detection and quick open;
  - a Git panel: status, diffs, stage, commit, branches, pull/push/fetch and clone.
- **AI agents:** give an SSH connection an agent command (`claude`, `codex`, `orca`, `goose`, `aider`…) and its device
  gets an **Agent** button. It runs in a named tmux session, so the agent keeps working after you close the tab and you
  can reattach from another computer.

**Assistant: chat with an agent inside webdesk**
- **What it is:** a Claude-powered assistant panel in the web UI. Ask it to check your servers, fix things, edit
  files, drive a headless browser, open sessions for you, or organize your resources into folders.
- **Same tools as MCP agents:** it uses the same audited tools as external agents. Commands and file changes wait for
  your approval in the chat, unless you turn on auto-approve on your own device.
- **Setup:** an admin adds an Anthropic API key under **Admin → Assistant**. The default model is Claude Opus 5.5,
  with refusal fallback on.

**Headless browsers**
- **What it is:** a **Browser** resource is a headless Chromium on the server, or any DevTools endpoint. Watch and
  drive it live in a tab.
- **Agents:** you can let agents control it through `browser_navigate`, `browser_snapshot`, `browser_click`,
  `browser_type` and similar tools.
- **Safety:** agents can be limited to a domain allowlist. The browser can't reach private networks or the gateway
  itself unless you allow it.

**Agent workspaces: AI agents running on the webdesk server**
- **What it is:** an **Agent workspace** connection runs Claude Code, Codex, OpenCode or a plain shell **on the webdesk
  server itself**, in a tmux session that keeps running after you close the tab.
- **Reach:** each workspace gets an MCP token scoped to the connections you list, so the agent can `ssh_exec` and edit
  files on your servers, and nothing else.
- **Isolation:**
  - In the container, workspaces run as a separate unprivileged user with their own `/workspaces` volume.
  - They can't read webdesk's data, keys or other users' secrets.
  - The plugin is off by default and admins-only.
- **Agent CLIs:** the CLIs and Chromium are not in the image; they download on first use into the `/tools` volume, or from **Admin → Add-ons**. Add an API key per
  workspace, or sign in from inside the terminal.

**Let AI agents do the ops work: safely**
- **MCP server:** webdesk is an MCP server at `/mcp`, so Claude Code, Codex or any MCP client can list your connections
  and, on hosts you allow, run commands (`ssh_exec`) and read and write files.
- **Tokens:** personal, created on your own device, limited to the connections and permissions (read / exec / files)
  you pick, with an expiry. Only a hash is stored.
- **Audit:** every call is rate-limited and recorded with its command, and appears under **Sign-in & security**.
- **Extensible:** plugins add their own agent tools.

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

**Safe on computers you don't trust**
- **Passkeys:** choose "use a phone or tablet", scan the QR code, and nothing secret is typed on the shared keyboard.
  Google sign-in (linked accounts only) and password + TOTP are also available.
- **"Whose computer is this?"** is asked after every sign-in.
  - **Shared computer:** clipboard and file transfer are off, and you're signed out after 15 idle minutes.
  - You can tighten a trusted session to shared later, but not loosen it.
- **Credentials never reach the browser.** UU tokens, host passwords and RustDesk device passwords are AES-256-GCM
  encrypted on the gateway.
- **Signing out** closes every remote session and clears the site's browser data. **Sign out everywhere** also ends
  sessions on other computers.
- **Request checks and headers:** strict CSP, a CSRF token plus `Origin` check on every write, and a cookie and
  `Origin` check on every WebSocket.

**Import sessions**
- Bring your hosts over from Termius (CSV export or SSH config), `~/.ssh/config`, PuTTY (`.reg`), MobaXterm
  (`.mxtsessions`), Remote Desktop (`.rdp`), Remmina or any CSV. Groups become folders, duplicates are skipped, and
  passwords and key files are never imported.

**Multi-user**
- **Users:** admins invite people with one-time links. Lost a passkey? Send a recovery link.
- **Sharing:** share a connection with chosen users or everyone. **Can use** means connect only. **Can manage** also
  allows editing it and signing the account in again. Shared users connect with the owner's stored credentials but never
  see them.
- **Audit trail:** the gateway logs each session's user and connection owner. Plugins can subscribe to
  `session.open` / `session.close` events to build audit logs or notifications.

**Languages**
- English, 简体中文, 繁體中文, 日本語, 한국어 and Español, including the plugin viewers (terminal, file browser,
  editor).
- Follows the browser language before sign-in; afterwards you can pick one, and it is saved to your account.

**Themes**
- Choose a fixed theme or pair light and dark themes with your system settings. You can also edit colors, window styles and terminal palettes.
- To match the app icon, download [Mint Cursor](docs/mint-cursor.webdesk-theme.json), import it under **Settings → Appearance → Import**, then select it.
- Saved to your account, so it follows you to any computer. Terminals follow the theme.

**Phones and foldables**
- **Folded phone:** a bottom tab bar, full-screen sessions, and the session toolbar within thumb reach. Tuned for the
  iPhone Duo: ≈466 pt wide folded, ≈626 pt unfolded.
- **Unfolded or tablet:** an icon rail. In landscape, sessions take the whole screen.
- **Typing:** a soft-keyboard bridge for remote desktops, and terminal sizing that follows the on-screen keyboard.
- **Install:** add to the Home Screen for a full-screen app.

## Quick start

```bash
docker run -d --name webdesk -p 8080:8080 -v webdesk-data:/data -v webdesk-workspaces:/workspaces -v webdesk-tools:/tools \
  -e WEBREMOTE_PUBLIC_URL=https://desk.example.com -e WEBREMOTE_TRUST_PROXY=1 \
  ghcr.io/iebb/webdesk:latest
docker logs webdesk        # prints a one-time setup link
```

Put it behind HTTPS: passkeys need a real certificate. The simplest setup is the bundled
[Caddy compose file](deploy/docker-compose.yml), which gets certificates automatically:

```bash
cd deploy && echo "DOMAIN=desk.example.com" > .env && docker compose up -d && docker compose logs webdesk
```

Open the setup link, add a passkey (that account becomes the admin), then:
1. **Connections → Add connection** for each account or server you have.
2. **Admin → Users** to invite people.
3. **Admin → Google sign-in** if you want it.

### Where to host it

webdesk needs one always-on container, long-lived WebSockets, a small volume and HTTPS on your domain. UU sessions send
video browser-to-host, so they barely use gateway bandwidth. RDP/VNC/SSH and RustDesk traffic does go through the
gateway.

| Option | Verdict |
|---|---|
| **A small VPS from any provider** | Best fit. Pick a region close to the people using it. 1 vCPU / 1 GB runs remote desktops and SSH; give it 2 vCPU / 4 GB for headless browsers or agent workspaces. No WebSocket limits; install Tailscale on the host to reach machines on private networks. |
| **A managed container host with volumes** (e.g. Fly.io) | Good. Outbound traffic is usually billed per GB, and sessions reconnect on redeploy. |
| **A free ARM tier** (e.g. Oracle Cloud) | Free when capacity exists. The image runs on arm64. |
| Home server + Cloudflare Tunnel | Works, but Cloudflare's free-plan terms restrict video-like traffic. |
| Cloud Run, Render free, Tailscale Funnel | Avoid. Cloud Run cuts connections at 60 minutes, Render free sleeps, and Funnel can't use your own domain (passkeys need one). |

## Configuration

| Variable | Default | |
|---|---|---|
| `WEBREMOTE_PUBLIC_URL` | (from request) | Public origin. Set it in production; passkeys and Google sign-in use it. |
| `WEBREMOTE_TRUST_PROXY` | off | Trust `X-Forwarded-*` headers. Turn it on only behind your own proxy. |
| `WEBREMOTE_MASTER_KEY` | generated in `/data` | 32 bytes, base64. Encrypts the stored secrets. |
| `WEBREMOTE_IDLE_MIN` / `WEBREMOTE_ABSOLUTE_HOURS` | 15 / 8 | Session timeouts. |
| `WEBDESK_PLUGIN_DIRS` | `/data/plugins` | Extra plugin folders, colon-separated. |
| `WEBDESK_SFTP_MAX_UPLOAD_MB` | 2048 | SFTP upload limit. |
| `WEBREMOTE_RECORDING_DIR` | off | guacd session recordings for RDP/VNC. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | none | Or set them in **Admin**. |

## Built-in plugins

Turn each on or off under **Admin → Plugins**; settings are on the same page.

| Plugin | Default | What it adds |
|---|---|---|
| UU Remote, RustDesk, RDP & VNC, SSH | on | The connection types |
| Browser | on | Headless Chromium you and agents can drive |
| Agent workspaces | off | Claude Code / Codex / OpenCode on the server |
| Activity & recording | on | The Activity page, recordings, the `recent_activity` agent tool |
| Databases | on | MySQL/MariaDB, PostgreSQL, MongoDB, Redis and SQLite (a file on one of your SSH hosts): query console with schema browser, CSV/JSON export, and read-only-by-default agent tools |
| Tailscale | on | Your tailnet's devices with live status and addresses; add any as an SSH/RDP/VNC connection; agent tools to list, inspect and approve devices and read the access policy. Install Tailscale on the webdesk server so it can reach 100.x addresses. |
| Cloudflare | off | Cloudflare Access sign-in; agent tools for zones, DNS, cache purge, tunnels |
| Notifications | off | Slack, Discord or webhook messages when an agent needs approval or a run fails |

Writing your own is described in [PLUGINS.md](docs/PLUGINS.md): protocols, pages, agent tools, sign-in methods, recorders,
events and settings.

## Direct or via server

Connections that can work both ways have a switch in the session bar (and in the device's ⋯ menu):

| | Direct | Via server |
|---|---|---|
| UU Remote (default: direct) | Browser to device over WebRTC. UU's own relay is the fallback. | Only through your server's TURN relay |
| RustDesk (default: via server) | WebRTC with RustDesk 1.5+ devices. Falls back to the server. | Through the gateway to your hbbs/hbbr |
| RDP, VNC, SSH, databases | Not possible from a browser | Always |

UU needs a relay for **Via server**. Install one with `sudo sh deploy/relay/install.sh <public-ip>`, add `./relay/relay.env` to the webdesk service's `env_file`, and allow UDP+TCP 3478 and UDP 49160-49259.

Some networks block TURN. To get through those, add a DNS name that points straight at the server (not through a CDN) and has a Let's Encrypt certificate: `install.sh <public-ip> /opt/webdesk relay.example.com`. That adds TURN over TLS on TCP 5349, which you also need to allow. The certificate is copied again after each renewal.

Browsers get credentials that expire after 24 hours. The relay refuses private, loopback and link-local addresses; it can still send UDP to the server's own public address, so treat UDP services listening there as reachable by signed-in users. Media stays end-to-end encrypted, so the relay only sees ciphertext.

## Activity and recording

Agents now do much of the work on your machines, so the **Activity & recording** plugin (on by default; turn it off and nothing is recorded) records what happened and lets you replay it from **Activity**:

- **Agent runs**: every assistant turn, Claude Code/Codex chat turn and MCP client. You see the prompt, each tool call with its connection, input and output, whether you approved it (or it was auto-approved or declined), the timing, and the reply.
- **Terminals**: SSH and agent-workspace terminals as asciicast, with play/pause, speed, idle skipping and seeking. Only screen output is stored, never keystrokes.
- **Desktops**: RDP and VNC (off by default; larger files), played back with Guacamole's own player.

Agents can read this history too: the MCP tool `recent_activity` lists earlier runs and their steps, so a new session can pick up where the last one stopped.

Recordings are gzip-compressed and encrypted per recording with a key derived from the master key. Admins choose what is recorded, which connections are never recorded, how many days recordings are kept and the total size cap (**Admin → Plugins → Activity & recording**). Each recording can be downloaded (`.jsonl`, asciicast `.cast`, Guacamole `.guac`). People see `● REC` in the session bar while a session is recorded. Each user sees their own sessions and anything that touched their connections; admins see everything. Playback is refused on shared computers. UU Remote and RustDesk go straight from the browser to the device, so they cannot be recorded by the gateway.

## Backups

Run `sudo sh deploy/backup/install.sh` on the docker host once. Every night it saves the data and workspace volumes and the settings in `/opt/webdesk` (including `.env`, which holds the master key) as one encrypted file in `/var/backups/webdesk`, and keeps the newest 14.

- **Keep the passphrase elsewhere.** It is created in `/opt/webdesk/backup/passphrase`. Without it the backups can't be read, and anyone with it and a backup can read your saved secrets.
- **Copy backups off the server.** Set `RSYNC_TARGET` or `RCLONE_TARGET` in `/opt/webdesk/backup/backup.conf`. A backup on the same disk doesn't survive losing that disk.
- **Restore** with `sudo /opt/webdesk/backup/restore.sh <file>`. It saves the current state first, then replaces it.

## Updating from the web

**Admin → Updates** shows the running version, the newest commit on the configured branch and the changes in between. **Update now** builds that commit on the host, restarts webdesk and checks its health. If the new version doesn't come up healthy, it rolls back to the previous image.

The gateway never gets Docker access. A small host service in [`deploy/updater`](deploy/updater) does the work:

```bash
sudo sh deploy/updater/install.sh https://github.com/iebb/webdesk.git main
```

Then add two mounts to the `webdesk` service and use a locally built image (`build: …`, `image: webdesk:local`):

```yaml
    volumes:
      - ./updates/inbox:/updates/inbox            # the gateway drops a one-line request here
      - ./updates/outbox:/updates/outbox:ro       # status, available changes, log
```

- The updater only deploys commits that are on that branch of that repository. A request names `latest` or a commit id, and nothing else.
- It only installs a commit whose tests passed on GitHub (the `test` check), and waits up to 15 minutes for them to finish. For a repository without that check, set `CI_CHECK=` in `/opt/webdesk/updater.conf`.
- After changing `update.sh`, run `install.sh` again: the updater doesn't update itself.
- It checks for new commits every 6 hours.
- An update needs an admin who signed in within the last 10 minutes.

## Plugins

| Plugin | Protocols | Actions |
|---|---|---|
| [`uu`](plugins/uu) | UU Remote accounts | Desktop · Terminal |
| [`rustdesk`](plugins/rustdesk) | RustDesk servers | Desktop · Terminal |
| [`guacamole`](plugins/guacamole) | RDP, VNC hosts | Desktop |
| [`ssh`](plugins/ssh) | SSH hosts | Terminal · Editor (git) · Files (SFTP) · Agent |
| [`browser`](plugins/browser) | Headless Chromium or a DevTools endpoint | Browser (live view; agent tools) |
| [`workspace`](plugins/workspace) | Agent workspaces on the server | Open (Claude Code / Codex / OpenCode / shell). Off by default. |

To add your own, drop a folder into `/data/plugins` and restart. A plugin can add:
- protocols with any number of actions;
- JSON API routes;
- event hooks (audit, notifications, metering);
- admin settings;
- extra CSP sources for its own pages.

The browser SDK gives you a terminal, a file browser and prompt cards. See **[PLUGINS.md](docs/PLUGINS.md)**.

## How it works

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

## Development

```bash
npm install
docker compose -f dev/docker-compose.yml up -d     # guacd, an SSH target (127.0.0.1:2222), a RustDesk server
WEBREMOTE_INSECURE_COOKIE=1 npm start              # http://127.0.0.1:8443, prints a setup link
npm run check                                      # lint + unit tests + end-to-end auth, passkey, sharing, plugin tests
```

No framework and no build step. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows what lives where and how to add an endpoint, a view or a text.

## Limits and notes

- **UU Remote:** the adapter is an unofficial implementation (a port of
  [VallierDev/uu-remote-linux](https://github.com/VallierDev/uu-remote-linux)) and isn't affiliated with NetEase.
  - Use it only with your own accounts.
  - Free UU accounts allow one remote session at a time, shared across everyone using that account.
  - Signing in registers the gateway as a Windows device on your account.
  - UU file transfer and clipboard aren't ported yet.
  - The soft keyboard on phones sends ASCII only for UU sessions.
- **Orca and similar tools:** Orca (stablyai/orca) has no public web client or documented protocol, so it is supported
  by running `orca` as an SSH **Agent**. The same goes for Claude Code, Codex, Goose and Aider.

## License

**MIT** for webdesk and its first-party plugins. Plugins that use the plugin interface may carry any license, including closed source. The exceptions are the UU plugin (GPL-3.0, because it is a port of GPL code) and the vendored CortenDesk client inside the RustDesk plugin (AGPL-3.0); both stay confined to their plugin. See [LICENSING.md](LICENSING.md).

| Component | License |
|---|---|
| CortenDesk web client (`plugins/rustdesk/public/vendor/rdclient`) | AGPL-3.0 |
| UU plugin | GPL-3.0 |
| Apache Guacamole client | Apache-2.0 |
| xterm.js | MIT |
| CodeMirror 5 | MIT |
| Google Sans, Google Sans Code | SIL OFL 1.1 |
| ssh2 | MIT |
