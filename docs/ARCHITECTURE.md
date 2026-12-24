# Architecture

webdesk is a Node.js gateway (`server/`), a browser UI (`public/`) and plugins (`plugins/`). There is no framework and no build step: the files in the repository are the files that run.

```
server/             the gateway
  index.js            starts it and wires the parts together; no features here
  http/               router (route table), JSON in/out, headers and CSP, static files, WebSockets
  api/                the JSON API, one file per area; sign-in.js is the only part that works signed out
  auth/               web sessions, and each way to sign in: Google, invites, phone QR, plugin identities
  core/               saved data (store.js), connections, gateway events (hooks.js), recording
  agents/             agent (MCP) access: tokens, tools, audit log
  assistant/          the in-app assistant: settings, subscriptions, tools, chat turns
  plugins/            loads plugins and gives them their API
  previews/           serves previewed web apps, each at an address of its own
  services/           add-ons, updates, TURN relay, sandbox users, reachability checks, session import
  tests/              tests that start the whole gateway, or span several folders
public/             the browser UI
  app.js              entry point
  app/core/           state, API calls, router, DOM helpers, dialogs, icons, theme
  app/views/          one file per screen or panel
  app/session/        the frame around a remote session
  css/                styles, loaded in the order listed in index.html
  i18n/               UI texts, one file per language
  sdk/                browser code shared with plugins: terminal, file browser, prompts, zip
plugins/<id>/       everything specific to one protocol or service
  plugin.json         name, version, entry point
  server/             runs in the gateway; index.js is the entry
  public/             runs in the browser, served at /plugins/<id>/
docs/               this guide, PLUGINS.md, translated READMEs
docker/, Dockerfile the image
deploy/             production compose file, web updater, TURN relay, nightly backups
dev/                browser tests, README screenshots, and local test targets (guacd, SSH, RustDesk)
```

## Rules

- **Protocol code belongs in a plugin.** The core asks plugins for labels, icons, order, fields and actions. If you are about to write `kind === '...'` in `server/` or `public/app/`, add a field to the adapter instead.
- **The core never imports a plugin.** A plugin that has something to offer calls `webdesk.provide(name, functions)`, and the core uses `plugins.service(name)`.
- **Built-in plugins import the core as `#server/...`** (for example `#server/core/store.js`), never with `../../..`.
- **The server decides.** Access checks happen in the API and sockets, never only in the UI.
- **Secrets stay on the server.** Fields marked `secret` are encrypted at rest and never sent to a browser. Don't log them.
- **Nothing foreign on webdesk's own address.** Pages from elsewhere go through `server/previews/`: a plugin calls `register()` with a way to reach the app.
- **Text goes in as text.** Build DOM with `h()`; never use `innerHTML` with data.
- **Modules may import each other in circles**, so don't use an import while a module is loading; use it inside functions.
- **Only the owner writes.** Imported variables are read-only, so a module that owns changing state exports a function for it (`holdUrl`, `touch`).
- **One job per file.** The linter stops at 320 lines of code. Split by job, not by size.

## Common changes

**An API endpoint.** Add a `route(...)` to the right file in `server/api/`:

```js
route('PUT', '/things/:id', async ({ user, params, body }) => {
  const b = await body(4096);                      // size limit in bytes
  if (!b.name) throw httpError(400, 'Name it.');   // the message is shown to the user
  return save(user, params.id, b);                 // sent as JSON
}, { admin: true })                                // optional: admins only
```

**A UI view.** Add a module in `public/app/views/`, import it where it is used, and add its `modulepreload` line to `public/index.html`.

**A style.** Put it in the file for that part of the UI in `public/css/`. A plugin's own page or viewer brings its own stylesheet.

**A text.** Add the key to every file in `public/i18n/`, or to the plugin's `i18n.js` (large plugins have one file per language in `i18n/`). Tests fail on missing and unused keys.

**A connection type or service.** Write a plugin: see [PLUGINS.md](PLUGINS.md).

## Larger plugins

- **SSH editor:** `server/editor/` has the file and git operations; `public/editor/` has the screen. Its parts share one `ed` object, described in `ui.js`.
- **SSH terminals:** `server/shells.js` owns the running terminals; a browser only attaches to one. It keeps a copy of each screen with the same terminal library as the browser.
- **Automation:** `server/rules.js` and `server/schedule.js` decide what is a problem and when a task runs, without touching anything else; `watch.js` and `tasks.js` do the work.
- **UU Remote:** `public/lib/` has the signaling, WebRTC and message code that the desktop, terminal and file viewers share.
- **Databases:** one driver per file in `server/drivers/`.

## Checks

`npm run check` runs the linter and all tests; CI runs the same before building an image. Unit tests sit next to the code. `server/tests/modules.test.js` checks every import, since no bundler does.

`npm run test:browser` walks through the real app in headless Chrome, with made-up data and a stand-in SSH host (`dev/demo/`). CI runs it as a separate job. The database drivers have one too, with real servers (plugins/databases/server/drivers.test.js). Set `OUT` to a folder to get a screenshot of each failed step.
