# Licensing

webdesk is licensed as permissively as its pieces allow. Plugins in particular are free to use any license.

| Part | License |
|---|---|
| Gateway (`server/`), web app and plugin SDK (`public/`, including `/sdk/` and `/i18n/`) | **MIT** ([LICENSE](LICENSE)) |
| First-party plugins: `ssh`, `guacamole`, `browser`, `workspace`, and the `rustdesk` plugin's own code | **MIT** |
| `plugins/uu`: a port of [VallierDev/uu-remote-linux](https://github.com/VallierDev/uu-remote-linux) | **GPL-3.0** ([plugins/uu/LICENSE](plugins/uu/LICENSE)); the original is GPL-3.0, so the port must be too |
| `plugins/rustdesk/public/vendor/rdclient`: the CortenDesk web client, unmodified | **AGPL-3.0** (its own LICENSE). It runs in its own frame and talks to the plugin only by `postMessage`. |
| Vendored libraries: Apache Guacamole (Apache-2.0), xterm.js (MIT), CodeMirror 5 (MIT), Google Sans fonts (SIL OFL 1.1) | Their own licenses, kept in their folders |
| npm dependencies (`ws`, `ssh2`, `otplib`, `qrcode`, `@simplewebauthn/server`, `@anthropic-ai/sdk`) | MIT / Apache-2.0 |

## Plugin interface exception

The plugin interface is MIT. It covers `plugin.json`, the `setup(webdesk)` API, protocol adapters, routes, hooks, agent
tools, and the browser SDK under `/sdk/` and `/i18n/`.

A plugin that only uses this interface is **not** a derivative work of webdesk. You may license it however you like,
including as closed source, and distribute it separately or drop it into `/data/plugins`.

The copyleft pieces above stay inside their own plugins. They don't change the license of webdesk or of any other
plugin.

## What this means in practice

- **Your own plugins and modified first-party plugins:** use, change, host and sell them under MIT terms, keeping the
  copyright notice.
- **Shipping the UU plugin:** whoever distributes it, for example inside the Docker image, must provide that plugin's
  source under GPL-3.0. Delete `plugins/uu` if you don't want that.
- **The CortenDesk client:** it is served to browsers unmodified. If you modify it and offer it over a network, offer
  your modified source as the AGPL requires. Delete `plugins/rustdesk` if you don't want that.
