# Changelog

Notable changes, newest first. Versions follow [Semantic Versioning](https://semver.org): a new major version can need changes on your side, and says so here.

## 1.1.1 (2026-12-24)

### Fixed
- Turning off a plugin only hid it. Now it stops: no more messages, checks or scheduled tasks, and its open sessions and running agents end. You are asked first.
- When a user was removed, their SSH keys stayed, and a new user with the same name got them. The same went for unused invite and recovery links, recordings and the activity log. Keys that an earlier version left behind are deleted when webdesk starts.
- A message that could not be sent was lost. Now it is sent again for up to a day, and the Automation page says when messages aren't arriving.
- "Only admins may schedule tasks" did not stop tasks that other users already had.
- Inside a session, the sidebar's buttons had no names, only icons. They now have tooltips, and screen readers can read them.
- Text on buttons was hard to read in the light theme and five others, and so were some red, amber and accent-colored texts. In every built-in theme these now meet the usual contrast standard (4.5:1). The light theme's green is darker.

## 1.1.0 (2026-12-24)

### Added
- Terminals that survive a disconnect: they reconnect by themselves, and keep running after you close the tab, so you can continue on another computer.
- Alerts: a message when a server goes down, a disk is nearly full, or memory or load is high.
- Scheduled tasks: the assistant works at set times and tells you when something needs attention.
- Containers: Docker containers of an SSH host, with figures, logs, a shell inside, and start, stop and restart.
- Agents can send you a message with the new `notify_user` tool, and messages can go to the ntfy phone app.
- App previews: open web apps that run on your SSH hosts, inside webdesk or in a new tab. They need a wildcard address, set on the Admin page.
- Jump hosts: an SSH connection can go through another one. Importing an SSH config keeps `ProxyJump` when the jump host is in the same file.
- A live monitor for SSH hosts: CPU, memory, load, network, disks and processes, with nothing to install.
- Snippets: save commands to your account and use them in any terminal.
- Colors for errors, warnings, addresses and paths in plain terminal output. Turn them off under Settings → Appearance.
- The host's name is shown when you are asked to trust its key.

### Changed
- Closing an SSH terminal's tab no longer ends its programs. Use the End button, or set the time to 0 under Admin → Plugins → SSH.
- Lists and headings in the assistant's replies are shown as such.
- The Docker Compose file now uses a `Caddyfile` next to it.
- Cards show at most four buttons. The other actions are in the ⋯ menu.
- For SQLite, you pick the SSH connection from a list instead of typing its name.

## 1.0.0 (2026-12-24)

The first release.

### Added
- UU Remote, RustDesk, RDP, VNC and SSH in one list, with SFTP, a code editor with git, and folders and memos.
- MySQL, PostgreSQL, MongoDB, Redis and SQLite query consoles.
- Tailscale, Cloudflare, notification, headless browser and agent workspace plugins.
- An assistant, and an MCP server with scoped tokens, for AI agents.
- Activity: recorded agent runs, terminals and, optionally, desktops.
- Passkey, Google, phone QR and password sign-in; shared-computer mode; users and sharing.
- Direct or via-server connections, with an optional relay.
- More than 20 themes, window styles, a theme editor and custom CSS.
- Encrypted nightly backups, and updates from the web that wait for passing tests.
- Version, documentation and support links under Settings.

### Changed
- Connections that are a single machine are listed under the name you gave them, with the address below.
- Node.js 22 or later is required.

### Fixed
- About 1 in 256 generated SSH keys could not be used.
- A running agent run never finished loading on the Activity page.
- Agent runs that named a connection, instead of using its ID, were not linked to it.
- Choosing a theme right after moving a slider could restore the old theme.
- Headings were hard to read in the retro themes.
