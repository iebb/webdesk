# Changelog

Notable changes, newest first. Versions follow [Semantic Versioning](https://semver.org): a new major version can need changes on your side, and says so here.

## Unreleased

### Added
- App previews: open web apps that run on your SSH hosts, inside webdesk or in a new tab. They need a wildcard address, set on the Admin page.
- Jump hosts: an SSH connection can go through another one. Importing an SSH config keeps `ProxyJump` when the jump host is in the same file.
- A live monitor for SSH hosts: CPU, memory, load, network, disks and processes, with nothing to install.
- Snippets: save commands to your account and use them in any terminal.
- Colors for errors, warnings, addresses and paths in plain terminal output. Turn them off under Settings → Appearance.
- The host's name is shown when you are asked to trust its key.

### Changed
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
