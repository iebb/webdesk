# Features in detail

The [README](../README.md) has the short version. For setup, see [DEPLOYMENT.md](DEPLOYMENT.md).

## One list, many protocols, many accounts

- **UU Remote (网易UU远程):** add any number of accounts by scanning a QR code with the UU phone app.
  - Desktop video goes **straight from your machine to the browser over WebRTC**; the gateway only handles signaling.
  - There's also a remote terminal, file transfer and clipboard sync.
- **RustDesk:** connect any number of self-hosted servers (OSS or Pro). The bundled CortenDesk web client gives you
  desktop and terminal, and the ID/relay ports stay private behind the gateway.
- **RDP and VNC:** through the bundled Apache guacd.
- **SSH:**
  - A real terminal (xterm.js, with a phone key bar for Esc, Tab, Ctrl and arrows).
  - **Terminals that keep running:** a lost connection is noticed within seconds and picked up again by itself. Closing the tab leaves the terminal
    running on your server, so you can continue later or on another computer. The **End** button stops it. The session
    bar lists the terminals you have on that host.
    - They end after 24 hours without a browser (an admin can change that under **Admin → Plugins → SSH**), when you
      sign out everywhere, and when webdesk restarts or updates.
    - If you typed a password to connect, only the same sign-in can return to the terminal, and signing out ends it.
  - An **SFTP file browser**. Uploads ask before they replace a file.
  - Host keys pinned on first use.
  - Optional per-session password and 2FA prompts.
  - **Jump hosts:** connect through another of your SSH connections (up to four in a row). Terminal, files, editor,
    monitor and agents all use it. People you share a connection with go through it too, but can't see or change its settings.
  - A **live monitor** with CPU, memory, load, network, disks and processes. It reads what the system already reports,
    so nothing is installed on the host. For Linux and macOS; other systems show what they can.
  - **Containers:** what Docker runs on the host, grouped by Compose project, with CPU and memory. Follow the logs, open a
    shell inside, or start, stop and restart. The SSH user needs access to Docker, or `sudo` without a password.
  - **App previews:** open a web app that only runs on the host, such as a development server on port 3000, inside
    webdesk or in a tab of its own. webdesk lists the apps it finds, and you can type any address the host can reach.
    Sign-ins, WebSockets and live reload work. An admin [sets up an address for them](DEPLOYMENT.md#app-previews) once.
- **In every terminal:**
  - **Snippets:** save the commands you use often to your account, then put one at the prompt or run it. They are
    encrypted on the server. On a shared computer you can use them but not change them.
  - Errors, warnings, addresses and paths in plain output get a color. Turn it off under **Settings → Appearance**.

  ![Snippets beside a terminal](images/snippets.webp)
- **Code editor + git:** a CodeMirror editor for files on any SSH host, with:
  - a file tree, tabs, save-conflict detection and quick open;
  - a Git panel: status, diffs, stage, commit, branches, pull/push/fetch and clone.
- **AI agents:** give an SSH connection an agent command (`claude`, `codex`, `orca`, `goose`, `aider`…) and its device
  gets an **Agent** button. It runs in a named tmux session, so the agent keeps working after you close the tab and you
  can reattach from another computer.

## Assistant: chat with an agent inside webdesk

- **What it is:** a Claude-powered assistant panel in the web UI. Ask it to check your servers, fix things, edit
  files, drive a headless browser, open sessions for you, or organize your resources into folders.
- **Same tools as MCP agents:** it uses the same audited tools as external agents. Commands and file changes wait for
  your approval in the chat, unless you turn on auto-approve on your own device.
- **Setup:** an admin adds an Anthropic API key under **Admin**, or each user signs in with their own Claude or ChatGPT subscription or API key. The default model is Claude Opus 5.5,
  with refusal fallback on.

## Alerts and scheduled tasks

Both are on the **Automation** page and keep going when webdesk isn't open.

![Results of a scheduled task](images/tasks.webp)

- **Alerts:** turn on **Watch** for a connection, and webdesk checks it once a minute.
  - Any SSH, RDP, VNC, MySQL, PostgreSQL or Redis connection: you hear when it stops answering, and when it is back.
  - SSH hosts: also when a disk is nearly full (90%), or memory (95%) or load is high. Change the limits per host. This
    needs a stored password or key, and webdesk keeps one SSH connection open to each host it watches.
- **Scheduled tasks:** tell the assistant what to do and when, such as "look through last night's logs" on weekdays at
  08:00. You choose which connections it may use, and whether it may run commands or change files.
  - It works **without asking first**. Give it only what it needs, and use an SSH user with few rights for checks.
  - You get a message when something needs attention, after every run, or never. Every step is recorded under **Activity**.
  - Runs use the same model or subscription as your assistant, and stop after 15 minutes.
- **Messages** go to Slack, Discord, the ntfy phone app or any webhook. An admin sets this up once, for everyone.

## Headless browsers

- **What it is:** a **Browser** resource is a headless Chromium on the server, or any DevTools endpoint. Watch and
  drive it live in a tab.
- **Agents:** you can let agents control it through `browser_navigate`, `browser_snapshot`, `browser_click`,
  `browser_type` and similar tools.
- **Safety:** agents can be limited to a domain allowlist. The browser can't reach private networks or the gateway
  itself unless you allow it.

## Agent workspaces: AI agents running on the webdesk server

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

## Let AI agents do the ops work: safely

- **MCP server:** webdesk is an MCP server at `/mcp`, so Claude Code, Codex or any MCP client can list your connections
  and, on hosts you allow, run commands (`ssh_exec`) and read and write files.
- **Tokens:** personal, created on your own device, limited to the connections and permissions (read / exec / files)
  you pick, with an expiry. Only a hash is stored.
- **Audit:** every call is rate-limited and recorded with its command, and appears under **Settings → Assistant & agents**.
- **Messages:** agents can send you a short message with `notify_user`, for example when a long job is done.
- **Extensible:** plugins add their own agent tools.

```bash
claude mcp add --transport http webdesk https://desk.example.com/mcp --header "Authorization: Bearer wd_…"
```

## Safe on computers you don't trust

- **Passkeys:** choose "use a phone or tablet", scan the QR code, and nothing secret is typed on the shared keyboard.
  Google sign-in (linked accounts only) and password + TOTP are also available.
- **"Whose computer is this?"** is asked after every sign-in.
  - **Shared computer:** clipboard and file transfer are off, and you're signed out after 15 idle minutes.
  - You can tighten a trusted session to shared later, but not loosen it.
- **Credentials never reach the browser.** UU tokens, host passwords and RustDesk device passwords are AES-256-GCM
  encrypted on the gateway.
- **Signing out** closes every remote session in the browser and clears the site's data. Terminals you left running stay
  on the server until you return. **Sign out everywhere** ends those too, and the sessions on other computers.
- **Request checks and headers:** strict CSP, a CSRF token plus `Origin` check on every write, and a cookie and
  `Origin` check on every WebSocket.

## Import sessions

- Bring your hosts over from Termius (CSV export or SSH config), `~/.ssh/config`, PuTTY (`.reg`), MobaXterm
  (`.mxtsessions`), Remote Desktop (`.rdp`), Remmina or any CSV. Groups become folders, duplicates are skipped, and
  passwords and key files are never imported.

## Multi-user

- **Users:** admins invite people with one-time links. Lost a passkey? Send a recovery link.
- **Removing a user** deletes their connections, SSH keys, tasks and unused links, and ends their sessions. Admins keep the activity log.
- **Sharing:** share a connection with chosen users or everyone. **Can use** means connect only. **Can manage** also
  allows editing it and signing the account in again. Shared users connect with the owner's stored credentials but never
  see them.
- **Audit trail:** the gateway logs each session's user and connection owner. Plugins can subscribe to
  `session.open` / `session.close` events to build audit logs or notifications.

## Languages

- English, 简体中文, 繁體中文, 日本語, 한국어 and Español, including the plugin viewers (terminal, file browser,
  editor).
- Follows the browser language before sign-in; afterwards you can pick one, and it is saved to your account.

## Themes

- Choose a fixed theme or pair light and dark themes with your system settings. You can also edit colors, window styles and terminal palettes.
- More than 20 built-in themes, from Mint Cursor (which matches the app icon) to Windows 98, XP, 7 and classic Mac OS styles.
- Make your own in the theme editor, with custom CSS if you need it, and share it as a file.
- Saved to your account, so it follows you to any computer. Terminals follow the theme.

## Phones and foldables

- **Folded phone:** a bottom tab bar, full-screen sessions, and the session toolbar within thumb reach. Tuned for the
  iPhone Duo: ≈466 pt wide folded, ≈626 pt unfolded.
- **Unfolded or tablet:** an icon rail. In landscape, sessions take the whole screen.
- **Typing:** a soft-keyboard bridge for remote desktops, and terminal sizing that follows the on-screen keyboard.
- **Install:** add to the Home Screen for a full-screen app.

## Built-in plugins

Turn each on or off under **Admin → Plugins**; settings are on the same page. Turning one off ends its open sessions and
stops everything it does in the background.

| Plugin | Default | What it adds |
|---|---|---|
| UU Remote, RustDesk, RDP & VNC, SSH | on | The connection types |
| Browser | on | Headless Chromium you and agents can drive |
| Agent workspaces | off | Claude Code / Codex / OpenCode on the server |
| Activity & recording | on | The Activity page, recordings, the `recent_activity` agent tool |
| Databases | on | MySQL/MariaDB, PostgreSQL, MongoDB, Redis and SQLite (a file on one of your SSH hosts): query console with schema browser, CSV/JSON export, and read-only-by-default agent tools |
| Tailscale | on | Your tailnet's devices with live status and addresses; add any as an SSH/RDP/VNC connection; agent tools to list, inspect and approve devices and read the access policy. Install Tailscale on the webdesk server so it can reach 100.x addresses. |
| Cloudflare | off | Cloudflare Access sign-in; agent tools for zones, DNS, cache purge, tunnels |
| Notifications | off | Slack, Discord, ntfy or webhook messages: approvals, failed runs, alerts, scheduled tasks and sign-ins. A message that can't be sent is tried again for a day. |
| Alerts & scheduled tasks | on | The Automation page. Nothing is watched or scheduled until you set it up. |

Writing your own is described in [PLUGINS.md](PLUGINS.md): protocols, pages, agent tools, sign-in methods, recorders,
events and settings.

## Activity and recording

Agents now do much of the work on your machines, so the **Activity & recording** plugin (on by default; turn it off and nothing is recorded) records what happened and lets you replay it from **Activity**:

- **Agent runs**: every assistant turn, Claude Code/Codex chat turn and MCP client. You see the prompt, each tool call with its connection, input and output, whether you approved it (or it was auto-approved or declined), the timing, and the reply.
- **Terminals**: SSH and agent-workspace terminals as asciicast, with play/pause, speed, idle skipping and seeking. Only screen output is stored, never keystrokes.
- **Desktops**: RDP and VNC (off by default; larger files), played back with Guacamole's own player.

Agents can read this history too: the MCP tool `recent_activity` lists earlier runs and their steps, so a new session can pick up where the last one stopped.

Recordings are gzip-compressed and encrypted per recording with a key derived from the master key. Admins choose what is recorded, which connections are never recorded, how many days recordings are kept and the total size cap (**Admin → Plugins → Activity & recording**). Each recording can be downloaded (`.jsonl`, asciicast `.cast`, Guacamole `.guac`). People see `● REC` in the session bar while a session is recorded. Each user sees their own sessions and anything that touched their connections; admins see everything. Playback is refused on shared computers. UU Remote and RustDesk go straight from the browser to the device, so they cannot be recorded by the gateway.

## Limits and notes

- **UU Remote:** the adapter is an unofficial implementation (a port of
  [VallierDev/uu-remote-linux](https://github.com/VallierDev/uu-remote-linux)) and isn't affiliated with NetEase.
  - Use it only with your own accounts.
  - Free UU accounts allow one remote session at a time, shared across everyone using that account.
  - Signing in registers the gateway as a Windows device on your account.
  - The soft keyboard on phones sends ASCII only for UU sessions.
- **App previews:** a preview works for as long as its tab in webdesk is open.
  - Pages are passed on unchanged. An app whose pages load from a second fixed address, such as an API on
    `http://localhost:8000`, needs its development server to pass those requests on.
  - If previews are on a different domain than webdesk, some browsers keep apps from signing you in inside webdesk. Open
    the app in a new tab instead.
- **Orca and similar tools:** Orca (stablyai/orca) has no public web client or documented protocol, so it is supported
  by running `orca` as an SSH **Agent**. The same goes for Claude Code, Codex, Goose and Aider.
